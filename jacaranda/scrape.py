"""Actualiza la base con los avisos de los portales.

Recorre los listados de los portales EN PARALELO y baja las fichas
nuevas.

Cada portal tiene su propia pestaña y su propio ritmo (pedidos por
segundo). Si un portal frena las consultas, se espera, se baja el ritmo
y se sigue; el ritmo aprendido se guarda para la próxima vez.

Para ir rápido sin que los portales frenen:
  - Los pedidos salen parejos (uno cada 1/ritmo segundos), no en
    ráfagas.
  - Búsqueda rápida: entre búsquedas completas, cada listado (ordenado
    por más nuevos) se lee solo hasta que deja de haber avisos nuevos.
    La primera búsqueda del día es completa (bajas y cambios de
    precio).
  - No se baja la ficha de un aviso que ya tiene ficha en otro portal
    (es el mismo departamento).

Uso (sin opciones: rápida o completa, según cuándo fue la última
completa):
    python -m app.scrape
    python -m app.scrape --completa
    python -m app.scrape --solo-listados
    python -m app.scrape --portal zonaprop
"""

import asyncio
import json
import signal
import threading
import time
import traceback

try:  # patchright: playwright con parches contra la detección de robots
    from patchright.async_api import async_playwright

    ENGINE = "patchright"
except ImportError:  # pragma: no cover (instalaciones viejas)
    from playwright.async_api import async_playwright

    ENGINE = "playwright"

from . import db as dbm
from . import geo
from . import zonaprop as cuenta
from .common import (
    BROWSER_PROFILE,
    FULL_EVERY_DAYS,
    PKG,
    QUICK_OK,
    SOURCE_LABEL,
    SOURCES,
    Log,
    Progress,
    load_config,
    slugify,
)
from .dolar import dolar_due, fetch_dolar, save_dolar
from .lista import is_new_dept
from .rebuild import rebuild
from .ventana import WINDOWS, Hider

EXTRACTORS = (PKG / "extractors.js").read_text(encoding="utf-8")
CODES = {"zonaprop": "zp", "argenprop": "ap", "cabaprop": "cp", "mercadolibre": "ml"}
START = {
    "zonaprop": "https://www.zonaprop.com.ar/",
    "argenprop": "https://www.argenprop.com/",
    "cabaprop": "https://cabaprop.com.ar/",
    "mercadolibre": "https://inmuebles.mercadolibre.com.ar/departamentos/venta/capital-federal/",
}
# Mercado Libre sirve las fichas desde otro dominio: se bajan desde una
# ficha (la portada de ese dominio pide iniciar sesión)
DETAIL_ON_ITEM = {"mercadolibre"}
# Avisos que faltaron en el listado y se verifican abriendo su
# ficha (por portal y corrida)
VERIFY_MAX = 800
# Segundos que se espera a que el portal deje pasar su verificación:
# sola o, en Windows, con alguien que tilde la casilla en la ventana.
VERIFY_WAIT = 90
VERIFY_WAIT_SHOWN = 300
READY_JS = """() =>
  !/just a moment|un momento|attention required|verificando|checking your browser/i
    .test(document.title)
  && !document.querySelector('#challenge-form, #cf-challenge-running, #challenge-stage, '
    + '.cf-turnstile, #turnstile-wrapper')
  && !!document.body && document.body.innerText.length > 200"""

# Ritmo inicial (pedidos por segundo), máximo, pedidos simultáneos y
# espera si el portal frena. Argenprop usa la protección de Amazon (AWS
# WAF): cuenta los pedidos de los últimos minutos (5 por defecto),
# revisa cada ~10 s y bloquea hasta que el conteo baja. Por eso, si
# frena, se esperan 5 minutos. Medido: Zonaprop aguanta >15/s; Argenprop
# corta cerca de 5/s sostenidos (protección de Amazon); Cabaprop cerca
# de 8/s; Mercado Libre anduvo bien a 5/s (cada página tarda ~1 s, por
# eso más pedidos simultáneos). Cuando un portal frena, se guarda un
# "techo" (90 % del ritmo que lo hizo frenar) que no se vuelve a pasar.
DEFAULTS = {
    "zonaprop": {"ritmo": 14.0, "ritmo_max": 22.0, "simultaneos": 12, "espera_si_frena_seg": 90},
    "argenprop": {"ritmo": 4.5, "ritmo_max": 4.8, "simultaneos": 6, "espera_si_frena_seg": 300},
    "cabaprop": {"ritmo": 6.0, "ritmo_max": 7.5, "simultaneos": 8, "espera_si_frena_seg": 120},
    "mercadolibre": {"ritmo": 4.0, "ritmo_max": 6.0, "simultaneos": 8, "espera_si_frena_seg": 120},
}
# avisos máximos que deja recorrer por búsqueda
CAP = {
    "zonaprop": 5400,
    "argenprop": 8000,
    "cabaprop": 960,
    "mercadolibre": 2000,
}
PAGE_SIZE = {"zonaprop": 30, "argenprop": 20, "cabaprop": 24, "mercadolibre": 48}
BOGUS = (
    20000  # si un barrio devuelve más que esto, su código está mal (el portal ignora el filtro)
)
# Fichas que se vuelven a bajar: las de más de una semana, las más
# viejas primero, unos 2 minutos y medio por portal en cada búsqueda.
# Así se renuevan fotos y datos y se ven los avisos finalizados que el
# portal todavía muestra en sus listados (la ficha responde 410).
REFRESH_DAYS, REFRESH_SECONDS = 7, 150
# Fichas de avisos cuyo departamento ya tiene ficha en otro portal: unos
# 7 minutos por portal en cada búsqueda, hasta tenerlas todas (antes no
# se bajaban, y sin la ficha propia el aviso se juntaba peor)
FILL_SECONDS = 420


class Stop(Exception):  # noqa: N818 (no es un error: es la forma de cortar la búsqueda)
    """Se pidió detener la búsqueda."""


class BrowserError(Exception):
    """El navegador no responde."""


SKIPPED = ("emprendimiento salteado", "emprendimientos salteados")


def num(n):
    """'2.345': con punto de miles."""
    return f"{n:,}".replace(",", ".")


def dec(v):
    """'4,5': un decimal, con coma."""
    return f"{v:.1f}".replace(".", ",")


def plural(n, one, many):
    """'1 aviso', '2.345 avisos'."""
    return f"{num(n)} {one if n == 1 else many}"


# Se pide detener cancelando la corrida en GitHub (llega como señal)
STOP = threading.Event()


def check_stop():
    """Corta la búsqueda si se pidió detenerla."""
    if STOP.is_set():
        raise Stop()


async def sleep_stoppable(sec):
    """Espera, pero corta si se pide detener."""
    end = time.monotonic() + sec
    while time.monotonic() < end:
        check_stop()
        await asyncio.sleep(min(2.0, end - time.monotonic()))


# ----------------------------------------------------------------------
class Browser:
    """El navegador que recorre los portales.

    Chrome (o Edge) con ventana, porque así los portales lo tratan como
    a una persona. En Windows la ventana se oculta mientras busca y
    aparece solo si un portal pide una verificación; en Linux corre
    dentro de una pantalla virtual (xvfb-run).
    """

    def __init__(self, cfg, log, profile=None, visible=False):
        """Prepara el navegador (todavía no lo abre).

        profile: carpeta del perfil de Chrome (la de la búsqueda, si no
        se dice otra). visible: con la ventana a la vista (para entrar a
        una cuenta).
        """
        self.cfg = cfg.get("navegador", {})
        self.log = log
        self.profile = profile or BROWSER_PROFILE
        self.visible = visible
        oculto = self.cfg.get("oculto", True) and not visible
        self.hider = Hider() if WINDOWS and oculto else None
        self._hiding = None

    async def __aenter__(self):
        """Abre el navegador."""
        self.pw = await async_playwright().start()
        self.engine = ENGINE
        canal = (self.cfg.get("canal") or "auto").lower()
        if canal != "auto":
            channels = [None if canal == "chromium" else canal]
        else:
            channels = ["chrome", "msedge", None] if WINDOWS else ["chrome", None]
        # que las pestañas de atrás (o la ventana oculta) no se frenen
        args = [
            "--disable-background-timer-throttling",
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            # lo que guarda de los portales (páginas, imágenes): 100 MB
            f"--disk-cache-size={100 * 1024 * 1024}",
        ]
        if self.hider:
            args.append("--start-minimized")
        last = None
        for ch in channels:
            try:
                kw = {
                    "user_data_dir": str(self.profile / (ch or "chromium")),
                    "headless": False,
                    "no_viewport": True,
                    "args": args,
                }
                if ch:
                    kw["channel"] = ch
                self.ctx = await self.pw.chromium.launch_persistent_context(**kw)
                self.channel = ch or "chromium"
                hidden = await self._hide_now()
                if self.profile == BROWSER_PROFILE:
                    self.log(
                        f"Navegador: {self.channel} ({self.engine})"
                        + (", con la ventana oculta" if hidden else "")
                    )
                if hidden:
                    self._hiding = asyncio.create_task(self._keep_hidden())
                return self
            except Exception as e:
                last = e
        await self.pw.stop()
        raise BrowserError(f"No pude abrir Chrome ni Edge: {last}")

    async def _hide_now(self):
        """Oculta la ventana recién abierta (espera hasta 5 s)."""
        if not self.hider or not self.hider.ok:
            return False
        for _ in range(20):
            if self.hider.tick(refresh_pids=True):
                return True
            if not self.hider.ok:
                return False
            await asyncio.sleep(0.25)
        return False

    async def _keep_hidden(self):
        """Oculta las ventanas que abra el navegador mientras busca."""
        n = 0
        while True:
            await asyncio.sleep(1.0)
            n += 1
            self.hider.tick(refresh_pids=n % 15 == 0)

    async def __aexit__(self, *a):
        """Cierra el navegador."""
        if self._hiding:
            self._hiding.cancel()
        for close in (self.ctx.close, self.pw.stop):
            try:
                await close()
            except Exception:
                pass  # ya estaba cerrado

    async def window(self, page, state):
        """Muestra u oculta la ventana del navegador (solo Windows).

        Estados: 'normal' (para tildar una verificación) o 'minimized'.
        """
        if not self.hider:
            return
        if state == "normal":
            self.hider.show()
        else:
            self.hider.done()
        try:
            cdp = await self.ctx.new_cdp_session(page)
            w = await cdp.send("Browser.getWindowForTarget")
            await cdp.send(
                "Browser.setWindowBounds",
                {"windowId": w["windowId"], "bounds": {"windowState": state}},
            )
            await cdp.detach()
            if state == "normal":
                await page.bring_to_front()
        except Exception:
            pass  # la ventana se cerró: sigue sin mostrarla

    async def front(self, page):
        """Pone la ventana adelante, de tamaño normal."""
        try:
            cdp = await self.ctx.new_cdp_session(page)
            w = await cdp.send("Browser.getWindowForTarget")
            await cdp.send(
                "Browser.setWindowBounds",
                {"windowId": w["windowId"], "bounds": {"windowState": "normal"}},
            )
            await cdp.detach()
            await page.bring_to_front()
        except Exception:
            pass  # sin CDP: queda como la abrió Chrome

    async def fetch_text(self, url):
        """Abre una página y devuelve su contenido."""
        page = await self.ctx.new_page()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            return await page.evaluate("async () => (await fetch(location.href)).text()")
        finally:
            await page.close()


# ----------------------------------------------------------------------
class Portal:
    """La búsqueda en un portal: listados y fichas."""

    def __init__(self, src, br, con, cfg, log, prog, run_id, shared, full=False):
        """Prepara la búsqueda en un portal."""
        self.src, self.br, self.con, self.cfg, self.log, self.prog, self.run_id = (
            src,
            br,
            con,
            cfg,
            log,
            prog,
            run_id,
        )
        self.shared = shared
        last_full = dbm.meta_get(con, f"completa_{src}")
        # avisos que faltaron en una búsqueda leída casi entera: se
        # abre su ficha para ver si se finalizaron
        self.to_verify = set()
        self.quick = (
            not full
            and src in QUICK_OK
            and last_full is not None
            and dbm.days_since(last_full, calendar=True) < FULL_EVERY_DAYS
        )
        self.code, self.label = CODES[src], SOURCE_LABEL[src]
        o = DEFAULTS[src]
        self.rate_max = float(o["ritmo_max"])
        self.ceiling = min(
            self.rate_max, float(dbm.meta_get(con, f"techo_{src}") or self.rate_max)
        )
        learned = dbm.meta_get(con, f"ritmo_{src}")
        self.rate = min(float(learned or o["ritmo"]), self.ceiling)
        self.conc = int(o["simultaneos"])
        self.cool = int(o["espera_si_frena_seg"])
        self.page = None
        self.prev_cap = None
        self.prev_floor = None
        self.start_url = START[src]
        self.blocks = 0
        self.calm_since = time.monotonic()  # último freno (o inicio)
        self.stats = {
            "avisos": 0,
            "total": 0,
            "nuevos": 0,
            "precio": 0,
            "bajas_precio": 0,
            "bajas": 0,
            "completo": False,
            "fichas": 0,
            "fichas_ok": 0,
            "unidades": 0,  # de emprendimientos, leídas en su ficha
        }

    # -- navegador -----------------------------------------------------
    async def ready(self, force=False):
        """Deja abierta una pestaña del portal."""
        if self.page is None or self.page.is_closed():
            self.page = await self.br.ctx.new_page()
            force = True
        if not force:
            return self.page
        for _ in range(3):
            check_stop()
            try:
                await self.page.goto(self.start_url, wait_until="domcontentloaded", timeout=90000)
            except Exception as e:
                self.log(
                    f"  {self.label}: no cargó la página ({e.__class__.__name__}), reintento…"
                )
                await sleep_stoppable(5)
                continue
            t0, shown = time.monotonic(), False
            wait = VERIFY_WAIT_SHOWN if self.br.hider else VERIFY_WAIT
            while time.monotonic() - t0 < wait:
                check_stop()
                try:
                    if await self.page.evaluate(READY_JS):
                        if shown:
                            await self.br.window(self.page, "minimized")
                            self.log(f"  {self.label}: verificación superada")
                            self.prog.portal(
                                self.src, fase="listados", mensaje="Verificación superada, sigo…"
                            )
                        await asyncio.sleep(1.0)
                        return self.page
                except Exception:
                    pass  # la página todavía está cargando
                if not shown and time.monotonic() - t0 > 10:
                    shown = True
                    self.log(f"  {self.label} pide una verificación anti-robots")
                    self.prog.portal(
                        self.src,
                        fase="verificacion",
                        mensaje=(
                            "Pide confirmar que no sos un robot: en la PC que busca se abrió "
                            "Chrome para tildar la casilla"
                            if self.br.hider
                            else "Pide una verificación anti-robots; espero un poco"
                        ),
                    )
                    await self.br.window(self.page, "normal")
                await asyncio.sleep(2)
            raise BrowserError(f"{self.label} no dejó pasar la verificación")
        raise BrowserError(f"No pude abrir {self.label}: revisá la conexión a internet")

    async def call(self, body, arg):
        """Ejecuta código en la pestaña del portal."""
        expr = (
            "async (a) => {\n"
            + EXTRACTORS
            + "\n;return await (async () => { "
            + body
            + " })();\n}"
        )
        for attempt in range(3):
            check_stop()
            page = await self.ready()
            try:
                return await page.evaluate(expr, arg)
            except Exception as e:
                msg = str(e).split("\n")[0][:160]
                self.log(f"  {self.label}: error en la página ({msg}); recargo y reintento")
                await sleep_stoppable(3 + attempt * 4)
                await self.ready(force=True)
        return {"error": "page"}

    def gap(self):
        """Pausa entre pedidos según el ritmo actual.

        Milisegundos entre el arranque de un pedido y el siguiente.
        """
        return round(1000 / self.rate)

    async def paced(self, n, coro):
        """Ejecuta respetando el ritmo del portal.

        Ejecuta y, si terminó antes de lo que permite el ritmo, espera
        lo que falta. Cada 3 minutos sin frenos, acelera un 10 % (hasta
        el máximo del portal).
        """
        if time.monotonic() - self.calm_since > 180 and self.rate < self.ceiling:
            self.rate = round(min(self.ceiling, self.rate * 1.1), 2)
            self.calm_since = time.monotonic()
        t = time.monotonic()
        res = await coro
        rest = n / self.rate - (time.monotonic() - t)
        if rest > 0:
            await asyncio.sleep(rest)
        return res

    async def blocked(self):
        """Espera y baja el ritmo si el portal frenó."""
        self.blocks += 1
        self.calm_since = time.monotonic()
        if self.blocks > 4:
            raise BrowserError(
                f"{self.label} sigue frenando las consultas; lo que falta queda para la próxima"
            )
        self.ceiling = max(0.8, round(self.rate * 0.9, 2))
        self.rate = max(0.8, round(self.rate * 0.7, 2))
        dbm.meta_set(self.con, f"ritmo_{self.src}", self.rate)
        dbm.meta_set(self.con, f"techo_{self.src}", self.ceiling)
        self.con.commit()
        mins = max(1, round(self.cool / 60))
        self.log(
            f"  {self.label} frenó las consultas. Espero {mins} min y sigo más despacio "
            f"({self.rate}/s)."
        )
        prev = dict(self.prog.d["portals"][self.src])
        self.prog.portal(
            self.src,
            fase="pausa",
            mensaje=f"El portal pidió una pausa: sigue en {mins} min, un poco más despacio",
        )
        await sleep_stoppable(self.cool)
        await self.ready(force=True)
        self.prog.portal(
            self.src, fase=prev.get("fase", "fichas"), mensaje=prev.get("mensaje", "")
        )

    # -- listados ------------------------------------------------------
    def codes(self, b):
        """Las búsquedas de un barrio en este portal.

        Devuelve [(código, zona)]. La primera es el barrio; las demás,
        zonas que el portal publica aparte (Congreso y Once en
        Balvanera, Palermo Soho en Mercado Libre…).
        """
        v = b.get(self.src)
        if self.src == "cabaprop":
            return [(v, None)] if v else []
        if not v and self.src == "mercadolibre":
            v = slugify(b["nombre"])
        out = []
        for i, c in enumerate(v if isinstance(v, list) else [v] if v else []):
            code, label = (c[0], c[1]) if isinstance(c, list) else (c, None)
            out.append((str(code), (label or str(code)) if i else None))
        return out

    def seg_opts(self, code, lo, hi):
        """Opciones de búsqueda de un barrio y rango de precio."""
        if self.src == "zonaprop":
            return {"cityIds": code, "priceMin": lo, "priceMax": hi}
        if self.src == "argenprop":
            rng = f"dolares-{lo}-{hi}" if lo else f"dolares-hasta-{hi}"
            return {"basePath": f"/departamentos/venta/{code}/{rng}"}
        if self.src == "mercadolibre":
            return {"slug": code, "priceMin": lo, "priceMax": hi}
        return {"barrioIds": sorted(int(i) for i in code), "priceMin": lo, "priceMax": hi}

    def store(self, items, seen, baseline=False, seg=None):
        """Guarda avisos de un listado.

        Devuelve cuántos no se conocían. Los cambios de precio no
        cuentan: aparecen en cualquier parte del listado, así que no
        sirven para saber hasta dónde leer en la búsqueda rápida.
        """
        fresh = 0
        with dbm.tx(self.con):
            for it in items:
                # Si se agrandó el rango de precios (tope más alto o
                # piso más bajo), lo que entra ya estaba publicado: no
                # es "nuevo"
                usd = str(it.get("currency") or "").upper() in ("USD", "U$S", "US$", "U$D")
                price = it.get("price") or 0
                outside = usd and (
                    (self.prev_cap and price > self.prev_cap)
                    or (self.prev_floor and 0 < price < self.prev_floor)
                )
                r = dbm.upsert_list_item(self.con, self.run_id, it, baseline or outside, seg)
                if r in ("nuevo", "base"):
                    fresh += 1
                if r == "revisar":
                    self.to_verify.add(f"{self.src[:2]}:{it['id']}")
                if r == "nuevo":
                    self.stats["nuevos"] += 1
                elif r == "baja":
                    self.stats["bajas_precio"] += 1
                    self.stats["precio"] += 1
                elif r == "precio":
                    self.stats["precio"] += 1
                seen.add(it["id"])
            # las unidades de un emprendimiento no aparecen solas en el
            # listado: siguen publicadas mientras aparezca él
            devs = [
                f"{self.src[:2]}:{it['id']}" for it in items if it.get("kind") == "DEVELOPMENT"
            ]
            if devs:
                dbm.touch_units(self.con, self.run_id, devs)
        return fresh

    def save_units(self, dev_uid, units):
        """Guarda las unidades de un emprendimiento (de su ficha)."""
        dolar = (dbm.meta_get(self.con, "dolar") or {}).get("venta")
        r = dbm.save_units(
            self.con,
            self.run_id,
            dev_uid,
            units,
            int(self.cfg.get("precio_min_usd") or 0),
            int(self.cfg["precio_max_usd"]),
            dolar,
        )
        self.stats["nuevos"] += r.get("nuevo", 0)
        self.stats["bajas_precio"] += r.get("baja", 0)
        self.stats["precio"] += r.get("baja", 0) + r.get("precio", 0)
        self.stats["unidades"] += r.get("nuevo", 0) + r.get("base", 0)
        self.stats["bajas"] += r.get("gone", 0)

    async def run_list(self):
        """Recorre los listados de todos los barrios."""
        pmax = int(self.cfg["precio_max_usd"])
        pmin = int(self.cfg.get("precio_min_usd") or 0)
        cap = dbm.meta_get(self.con, f"tope_{self.src}")
        self.prev_cap = int(cap) if cap and int(cap) < pmax else None
        floor = dbm.meta_get(self.con, f"piso_{self.src}")
        self.prev_floor = int(floor) if floor and int(floor) > pmin else None
        # Una búsqueda por barrio y por cada zona extra del portal.
        # "key" identifica la búsqueda: la primera vez que se recorre,
        # lo que trae no cuenta como "nuevo" (ya estaba publicado antes
        # de que Jacarandá lo buscara).
        queue = [
            {
                "barrio": b,
                "code": code,
                "zona": zona,
                "lo": pmin or None,
                "hi": pmax,
                "key": b["nombre"] if not zona else f"{b['nombre']} · {zona}",
            }
            for b in self.cfg["barrios"]
            for code, zona in self.codes(b)
        ]
        n_barrios = len(queue)
        seen, totals, incomplete = set(), 0, []
        # por búsqueda: avisos vistos, total que informa el portal y si
        # alguna parte falló (para saber qué se dio de baja)
        segs = {s["key"]: {"seen": set(), "total": 0, "skip": 0, "failed": False} for s in queue}
        skipped = (
            0  # avisos que el portal muestra pero no se guardan (emprendimientos en Mercado Libre)
        )
        # barrios ya recorridos alguna vez
        known = set(dbm.meta_get(self.con, f"barrios_{self.src}") or [])
        done_names = set()
        await self.ready(force=True)
        done_barrios = 0
        while queue:
            check_stop()
            seg = queue.pop(0)
            b = seg["barrio"]
            rng = (
                f" (USD {seg['lo']:,} a {seg['hi']:,})"
                if seg["lo"] and (seg["lo"] > pmin or seg["hi"] < pmax)
                else (f" (hasta USD {seg['hi']:,})" if seg["hi"] < pmax else "")
            )
            name = (
                b["nombre"] + (f" ({seg['zona']})" if seg["zona"] else "") + rng.replace(",", ".")
            )
            opts = self.seg_opts(seg["code"], seg["lo"], seg["hi"])
            self.prog.portal(
                self.src,
                fase="listados",
                mensaje=f"Leyendo avisos de {name}",
                hechas=done_barrios,
                total=n_barrios,
            )
            # página 1: total y decisión de dividir
            res, tries = None, 0
            while tries < 4:
                res = await self.paced(
                    1,
                    self.call(
                        f"return await window.__BD.{self.code}.list(a.o, a.p);",
                        {"o": opts, "p": 1},
                    ),
                )
                if isinstance(res, dict) and not res.get("error"):
                    break
                tries += 1
                if isinstance(res, dict) and res.get("error") == "codigo":
                    break  # el portal no reconoce el barrio: no tiene sentido reintentar
                if isinstance(res, dict) and res.get("error") == "challenge":
                    await self.blocked()
                else:
                    await sleep_stoppable(3 * tries)
            if isinstance(res, dict) and res.get("error") == "codigo":
                self.log(
                    f"  {self.label} no reconoce “{name}” (código {seg['code']}); lo salteo. "
                    "Avisame para corregirlo."
                )
                segs[seg["key"]]["failed"] = True
                continue
            if not isinstance(res, dict) or res.get("error"):
                self.log(
                    f"  {self.label} · {name}: no se pudo leer "
                    f"({(res or {}).get('error') if isinstance(res, dict) else 'sin respuesta'})"
                )
                incomplete.append(name)
                segs[seg["key"]]["failed"] = True
                continue
            total = res.get("total") or 0
            if total > BOGUS:
                self.log(
                    f"  {name}: el portal devolvió {total} avisos; el código de este barrio "
                    "parece estar mal. Lo salteo."
                )
                incomplete.append(name)
                segs[seg["key"]]["failed"] = True
                continue
            lo, hi = seg["lo"] or 0, seg["hi"]
            if total > CAP[self.src] and hi - lo > 4000:
                mid = (lo + hi) // 2
                queue[0:0] = [dict(seg, lo=lo or None, hi=mid), dict(seg, lo=mid + 1, hi=hi)]
                n_barrios += 1
                continue
            totals += total
            seg_seen = set()
            seg_skip = res.get("skipped") or 0
            base = seg["key"] not in known
            quick = self.quick and not base  # un barrio que nunca se recorrió se lee entero
            n_inc = len(incomplete)
            fresh = self.store(res.get("items") or [], seg_seen, base, seg["key"])
            pages = list(range(2, max(1, -(-total // PAGE_SIZE[self.src])) + 1))
            retries = {}
            if quick and not fresh:
                # la primera página (la más nueva) no trajo nada nuevo:
                # el resto ya se conoce
                pages = []
            while pages:
                check_stop()
                step = self.conc if quick else self.conc * 2
                chunk, pages = pages[:step], pages[step:]
                out = await self.paced(
                    len(chunk),
                    self.call(
                        "return await window.__BD.lists(a.s, a.o, a.p, a.c, a.g);",
                        {"s": self.code, "o": opts, "p": chunk, "c": self.conc, "g": self.gap()},
                    ),
                )
                if not isinstance(out, list):
                    out = [{"page": p, "error": "page"} for p in chunk]
                failed = [r["page"] for r in out if r.get("error")]
                chal = sum(1 for r in out if r.get("error") == "challenge")
                fresh = read = 0
                for r in out:
                    if not r.get("error"):
                        fresh += self.store(r.get("items") or [], seg_seen, base, seg["key"])
                        seg_skip += r.get("skipped") or 0
                        read += len(r.get("items") or [])
                # Ya no traen nada nuevo: corto acá. Uno o dos sueltos
                # no cuentan: son avisos viejos que recién entran (por
                # ejemplo, bajaron de precio); no hace falta leer todo
                # el listado por ellos, los ve la completa del día.
                if quick and fresh < max(2, read // 100):
                    pages = []
                seen |= seg_seen
                self.prog.portal(self.src, avisos=len(seen), nuevos=self.stats["nuevos"])
                if chal > len(chunk) / 3:
                    await self.blocked()
                for p in failed:
                    retries[p] = retries.get(p, 0) + 1
                    if retries[p] <= 3:
                        pages.append(p)
                    else:
                        incomplete.append(f"{name} p.{p}")
            seen |= seg_seen
            skipped += seg_skip
            done_barrios += 1
            st = segs[seg["key"]]
            st["seen"] |= seg_seen
            st["total"] += total
            st["skip"] += seg_skip
            if len(incomplete) > n_inc:
                st["failed"] = True
            elif len(seg_seen) + seg_skip >= 0.9 * total:
                done_names.add(seg["key"])
            self.log(
                f"  {self.label} · {name}: {len(seg_seen)} de {total} avisos"
                + (" (rápida: solo lo nuevo)" if quick else "")
                + (f" ({plural(seg_skip, *SKIPPED)})" if seg_skip else "")
            )

        complete = (
            not self.quick
            and not incomplete
            and totals > 0
            and len(seen) + skipped >= 0.9 * totals
        )
        dbm.meta_set(self.con, f"barrios_{self.src}", sorted(known | done_names))
        if not incomplete and not self.quick:  # recorrida completa con este rango
            dbm.meta_set(self.con, f"tope_{self.src}", pmax)
            dbm.meta_set(self.con, f"piso_{self.src}", pmin)
        with dbm.tx(self.con):
            self.con.execute(
                "INSERT OR REPLACE INTO source_runs(run, source, complete, seen, total, new) "
                "VALUES(?,?,?,?,?,?)",
                (
                    self.run_id,
                    self.src,
                    1 if complete else 0,
                    len(seen),
                    totals,
                    self.stats["nuevos"],
                ),
            )
            bajas = 0 if self.quick else self.drop_gone(segs, complete)
            if complete:
                if dbm.meta_get(self.con, f"baseline_{self.src}") is None:
                    dbm.meta_set(self.con, f"baseline_{self.src}", self.run_id)
                dbm.meta_set(self.con, f"completa_{self.src}", dbm.now_iso())
        self.stats.update(avisos=len(seen), total=totals, bajas=bajas, completo=complete)
        tail = (
            " — búsqueda rápida: solo lo nuevo"
            if self.quick and not incomplete
            else ""
            if complete
            else f" — quedó incompleto: {', '.join(incomplete[:6]) or 'faltan avisos'}"
        )
        self.log(
            f"{self.label}: {plural(len(seen), 'aviso', 'avisos')} ("
            f"{plural(self.stats['nuevos'], 'nuevo', 'nuevos')}, "
            f"{plural(self.stats['precio'], 'cambio de precio', 'cambios de precio')}, "
            f"{plural(bajas, 'dado de baja', 'dados de baja')})" + tail
        )

    def drop_gone(self, segs, complete):
        """Da de baja los avisos que dejaron de aparecer.

        Se mira cada búsqueda (barrio o zona) por separado, así una que
        falla no impide dar de baja en las demás:
          - leída entera (vistos = total del portal): lo que falta ya no
            está publicado;
          - leída casi entera (90 % o más; el portal reordena mientras
            se lee): lo que falta se verifica abriendo su ficha (el
            portal responde que se finalizó) y, si no se llega, tiene
            que faltar también en la vez anterior que se leyó;
          - con errores o leída a medias: no se da de baja nada.
        Si en una búsqueda faltaran más de la mitad de golpe, se espera
        a confirmarlo la vez siguiente. Los avisos de búsquedas que ya
        no se hacen se dan de baja como antes: si faltaron en dos
        búsquedas completas seguidas. Devuelve cuántos se dieron de
        baja.
        """
        # búsqueda → última corrida leída entera
        ok_runs = dbm.meta_get(self.con, f"segok_{self.src}") or {}
        now, bajas = dbm.now_iso(), 0
        for key, s in segs.items():
            read = len(s["seen"]) + s["skip"]
            if s["failed"] or read < 0.9 * s["total"]:
                continue
            prev, ok_runs[key] = ok_runs.get(key), self.run_id
            if read < s["total"]:
                # los que faltan: se abre su ficha en esta corrida
                # (las unidades de un emprendimiento, no: se ven en la
                # ficha del emprendimiento)
                self.to_verify.update(
                    r[0]
                    for r in self.con.execute(
                        "SELECT uid FROM listings WHERE source=? AND seg=? AND active=1 "
                        "AND last_run < ? AND parent IS NULL",
                        (self.src, key, self.run_id),
                    )
                )
            cutoff = self.run_id if read >= s["total"] else prev
            if not cutoff:
                continue
            n, gone = self.con.execute(
                "SELECT COUNT(*), SUM(last_run < ?) FROM listings "
                "WHERE source=? AND seg=? AND active=1",
                (cutoff, self.src, key),
            ).fetchone()
            gone = gone or 0
            if gone >= 5 and gone > n / 2 and cutoff == self.run_id:
                self.log(
                    f"  {self.label} · {key}: faltan {gone} de {n} avisos; lo confirmo en la "
                    "próxima búsqueda"
                )
                if not prev:
                    continue
                cutoff = prev
            bajas += self.con.execute(
                "UPDATE listings SET active=0, gone_at=? "
                "WHERE source=? AND seg=? AND active=1 AND last_run < ?",
                (now, self.src, key, cutoff),
            ).rowcount
        dbm.meta_set(self.con, f"segok_{self.src}", ok_runs)
        # avisos sin búsqueda conocida (de versiones anteriores o de
        # barrios que ya no se buscan)
        if complete:
            r = self.con.execute(
                "SELECT MAX(run) m FROM source_runs WHERE source=? AND complete=1 AND run<?",
                (self.src, self.run_id),
            ).fetchone()
            if r and r["m"]:
                keys = list(segs)
                marks = ",".join("?" * len(keys))  # solo signos "?": los datos van aparte
                bajas += self.con.execute(
                    "UPDATE listings SET active=0, gone_at=? WHERE source=? AND active=1 "
                    f"AND last_run < ? AND (seg IS NULL OR seg NOT IN ({marks}))",  # nosec B608
                    (now, self.src, r["m"], *keys),
                ).rowcount
        return bajas

    # -- fichas --------------------------------------------------------
    async def run_details(self, limit=0):
        """Baja las fichas que faltan."""
        only_price = not self.cfg.get("fichas", {}).get("bajar_sin_precio", False)
        # para saber qué avisos son el mismo departamento en otro portal
        await self.shared.recluster(self.log)
        todo, skipped = dbm.details_plan(
            self.con,
            self.src,
            only_with_price=only_price,
            refresh_days=REFRESH_DAYS,
            refresh_max=int(self.rate * REFRESH_SECONDS),
            fill_max=int(self.rate * FILL_SECONDS),
        )
        if skipped:
            self.log(
                f"  {self.label}: {plural(len(skipped), 'ficha queda', 'fichas quedan')} para "
                "las próximas búsquedas (ese departamento ya tiene ficha en otro portal)"
            )
        # los que faltaron en el listado van primero; si su ficha no
        # dice que se finalizó, no se guarda (salvo que hiciera falta)
        verify, planned = set(), {uid for uid, _ in todo}
        # también los que su ficha daba por finalizados y volvieron por
        # el listado antes de que existiera RECHECK_GONE_DAYS
        self.to_verify.update(
            r[0]
            for r in self.con.execute(
                "SELECT uid FROM listings WHERE source=? AND active=1 AND detail_error='baja'",
                (self.src,),
            )
        )
        if self.to_verify:
            # SQLite acepta hasta 32.766 valores por consulta
            uids = sorted(self.to_verify)[:30000]
            q = ",".join("?" * len(uids))  # solo signos "?": los datos van aparte
            check = self.con.execute(
                f"SELECT uid, url FROM listings WHERE source=? AND active=1 AND uid IN ({q}) "  # nosec B608
                "ORDER BY last_seen DESC",
                (self.src, *uids),
            ).fetchall()[:VERIFY_MAX]
            verify = {uid for uid, _ in check}
            self.log(
                f"  {self.label}: {plural(len(check), 'aviso', 'avisos')} que no "
                "aparecieron en el listado: se abre su ficha para ver si siguen publicados"
            )
            todo = [tuple(c) for c in check] + [t for t in todo if t[0] not in verify]
        if limit:
            todo = todo[:limit]
        # las que se piden aunque otro portal ya tenga ficha (ver
        # FILL_SECONDS): no se saltean en el camino
        wanted = dbm.covered_elsewhere(self.con, [u for u, _ in todo][:30000])
        total = len(todo)
        if not total:
            self.prog.portal(
                self.src, fase="fichas", mensaje="No hay fichas nuevas", hechas=0, total=0, eta=0
            )
            return
        self.log(
            f"{self.label}: bajando {plural(total, 'ficha', 'fichas')} a {dec(self.rate)} por "
            "segundo…"
        )
        # una ficha que ya se bajó bien (una borrada no sirve para
        # arrancar)
        if self.src in DETAIL_ON_ITEM:
            row = self.con.execute(
                "SELECT url FROM listings WHERE source=? AND active=1 AND detail_at IS NOT NULL "
                "AND detail_error IS NULL "
                "ORDER BY last_seen DESC LIMIT 1",
                (self.src,),
            ).fetchone()
            self.start_url = row[0] if row else todo[0][1]
        await self.ready(force=True)
        # gone: salteadas porque otro portal ya bajó ese departamento;
        # finished: avisos que el portal dice que se finalizaron
        done = ok = gone = finished = 0
        t0 = time.monotonic()
        i = 0
        again = {}
        while i < len(todo):
            check_stop()
            size = max(self.conc * 2, int(self.rate * 8))
            block = todo[i : i + size]
            # otro portal la bajó mientras tanto
            covered = dbm.covered_elsewhere(self.con, [u for u, _ in block]) - verify - wanted
            if covered:
                with dbm.tx(self.con):
                    dbm.drop_stale_details(self.con, list(covered))
            chunk = [c for c in block if c[0] not in covered]
            if chunk:
                res = await self.paced(
                    len(chunk),
                    self.call(
                        "return await window.__BD.details(a.s, a.u, a.c, a.g);",
                        {
                            "s": self.code,
                            "u": [u for _, u in chunk],
                            "c": self.conc,
                            "g": self.gap(),
                        },
                    ),
                )
                if not isinstance(res, list):
                    res = [{"error": "page"}] * len(chunk)
                chal = [
                    c
                    for c, d in zip(chunk, res, strict=False)
                    if isinstance(d, dict) and d.get("error") == "challenge"
                ]
                if len(chal) > len(chunk) / 3:
                    await self.blocked()
                    continue  # reintenta el mismo lote
                with dbm.tx(self.con):
                    for (uid, _), det in zip(chunk, res, strict=False):
                        if isinstance(det, dict) and det.get("error") == "challenge":
                            continue
                        # un emprendimiento: cada unidad va aparte
                        units = det.pop("units", None) if isinstance(det, dict) else None
                        if units is not None and det.get("ok"):
                            self.save_units(uid, units)
                        if isinstance(det, dict) and det.get("gone"):
                            finished += 1
                        elif uid in verify and uid not in planned:
                            # sigue publicado y no necesitaba ficha
                            self.con.execute(
                                "UPDATE listings SET detail_error=NULL "
                                "WHERE uid=? AND detail_error='baja'",
                                (uid,),
                            )
                            continue
                        dbm.save_detail(self.con, uid, det if isinstance(det, dict) else None)
                        ok += 1 if isinstance(det, dict) and det.get("ok") else 0
                for c in chal:  # los pocos frenados se reintentan al final (hasta 2 veces)
                    again[c[0]] = again.get(c[0], 0) + 1
                    if again[c[0]] <= 2:
                        todo.append(c)
            i += len(block)
            gone += len(covered)
            done = i - gone
            # fijo: las que otro portal ya bajó cuentan como revisadas
            # (antes el total iba bajando)
            total = len(todo)
            el = time.monotonic() - t0
            speed = done / el if el else 0
            # lo que falta, en la proporción que de verdad hubo que
            # bajar hasta ahora
            eta = int((total - i) * (done / i) / speed) if speed and i else None
            msg = f"Fichas: {i:,} de {total:,}" + (
                f" ({gone:,} ya estaban en otro portal)" if gone else ""
            )
            self.prog.portal(
                self.src,
                fase="fichas",
                hechas=i,
                total=total,
                eta=eta,
                ritmo=round(speed, 1),
                mensaje=msg.replace(",", "."),
            )
            if (i // size) % 15 == 1 or i >= len(todo):
                self.log(
                    f"  {self.label}: fichas {num(i)} de {num(total)} · bajadas {num(done)} "
                    f"({num(ok)} bien) · {dec(speed)} por segundo"
                    + (f" · {num(gone)} ya estaban en otro portal" if gone else "")
                )
        if finished:
            no_more = plural(
                finished, "aviso ya no está publicado", "avisos ya no están publicados"
            )
            self.log(f"  {self.label}: {no_more} (dados de baja)")
        if self.stats["unidades"]:
            units = plural(self.stats["unidades"], "unidad", "unidades")
            self.log(
                f"  {self.label}: {units} de emprendimientos que no se conocían "
                "(cada una es un aviso)"
            )
        self.stats["bajas"] += finished
        self.stats.update(fichas=done, fichas_ok=ok)

    async def run(self, only_lists=False, limit=0):
        """Listados y fichas de este portal."""
        try:
            await self.run_list()
            if not only_lists:
                await self.run_details(limit)
            # anduvo bien: la próxima vez más rápido (sin pasar el techo
            # aprendido)
            if self.blocks == 0:
                self.ceiling = round(min(self.rate_max, self.ceiling * 1.05), 2)
                self.rate = round(min(self.ceiling, self.rate * 1.2), 2)
            dbm.meta_set(self.con, f"ritmo_{self.src}", self.rate)
            dbm.meta_set(self.con, f"techo_{self.src}", self.ceiling)
            self.con.commit()
            self.prog.portal(self.src, fase="listo", eta=0, mensaje=self.summary())
            return "ok"
        except Stop:
            self.prog.portal(
                self.src, fase="detenido", eta=None, mensaje="Detenido. Lo bajado quedó guardado."
            )
            return "detenida"
        except BrowserError as e:
            self.log(f"{self.label}: {e}")
            self.prog.portal(self.src, fase="error", eta=None, mensaje=str(e))
            return "parcial"
        except Exception as e:
            self.log(f"{self.label}: ERROR {e}\n{traceback.format_exc()}")
            self.prog.portal(self.src, fase="error", eta=None, mensaje=f"Error inesperado: {e}")
            return "parcial"

    def summary(self):
        """Resumen de la corrida en este portal."""
        s = self.stats
        parts = [plural(s["avisos"], "aviso", "avisos")]
        if s["nuevos"]:
            parts.append(plural(s["nuevos"], "nuevo", "nuevos"))
        if s["bajas_precio"]:
            parts.append(plural(s["bajas_precio"], "bajó de precio", "bajaron de precio"))
        return "Listo: " + ", ".join(parts)


# ----------------------------------------------------------------------
class Shared:
    """Lo que comparten los portales durante una corrida.

    Por ejemplo, reagrupar duplicados sin hacerlo dos veces seguidas.
    """

    def __init__(self):
        """Arranca sin reagrupar."""
        self.lock = asyncio.Lock()
        self.last = 0.0

    async def recluster(self, log, min_gap=90):
        """Reagrupa duplicados (si no se hizo hace poco)."""
        async with self.lock:
            if time.monotonic() - self.last < min_gap:
                return
            try:
                await rebuild_bg(lambda *_: None)
            except Exception as e:
                log(f"  (no pude agrupar duplicados: {e})")
            self.last = time.monotonic()


async def rebuild_bg(log):
    """Recalcula las fichas sin frenar a los portales."""

    def work():
        con = dbm.connect()
        try:
            return rebuild(con, log)
        finally:
            con.close()

    return await asyncio.to_thread(work)


def locate_missing(log, prog=None, limit=3000, budget=240):
    """Ubica por la dirección los avisos sin coordenadas.

    Avisos sin coordenadas: por la dirección. Con tiempo máximo: lo que
    falte lo sigue la página de fondo.
    """
    con = dbm.connect()

    def report(done, total):
        msg = f"Ubicando en el mapa direcciones sin coordenadas: {done:,} de {total:,}"
        prog.set(mensaje=msg.replace(",", "."))

    try:
        return geo.fill_geocache(
            con, log, limit=limit, budget=budget, progress=report if prog else None
        )
    finally:
        con.close()


def run_news(run_id):
    """Departamentos nuevos, sumados y que bajaron de precio.

    Se cuentan como en la página: el mismo departamento en cuatro
    portales es uno, y es nuevo solo si es nuevo en todos (ver
    lista.is_new_dept). "Sumados": aparecieron por primera vez pero no
    se marcan como nuevos porque ese barrio se recorrió por primera vez
    (o se borró todo). Devuelve (nuevos, sumados, bajaron).
    """
    con = dbm.connect()
    try:
        row = con.execute("SELECT started FROM runs WHERE id=?", (run_id,)).fetchone()
        since = row[0] if row else dbm.now_iso()[:10]
        base = {s: dbm.meta_get(con, f"baseline_{s}") for s in SOURCES}
        nuevos = 0
        sumados = con.execute(
            "SELECT COUNT(DISTINCT COALESCE(cluster, uid)) FROM listings l WHERE active=1 "
            "AND first_run=0 AND first_seen>=? AND NOT EXISTS(SELECT 1 FROM listings o "
            "WHERE o.cluster=l.cluster AND o.first_seen<?)",
            (since, since),
        ).fetchone()[0]
        cids = [
            r[0]
            for r in con.execute(
                "SELECT DISTINCT COALESCE(cluster, uid) FROM listings "
                "WHERE first_run=? AND active=1",
                (run_id,),
            )
        ]
        for cid in cids:
            rows = con.execute(
                "SELECT source, first_run, first_seen, norm_json FROM listings "
                "WHERE active=1 AND (cluster=? OR uid=?)",
                (cid, cid),
            ).fetchall()
            recs = [(r, json.loads(r["norm_json"] or "{}")) for r in rows]
            if not recs:
                continue
            pub = min((n["published_at"] for _, n in recs if n.get("published_at")), default=None)
            first = min(r["first_seen"] for r, _ in recs)
            nuevos += first >= since and is_new_dept(recs, base, pub, first)
        # bajas de precio registradas en esta búsqueda, por departamento
        bajaron = set()
        last = {}
        for uid, day, price, cur, cid in con.execute(
            "SELECT p.uid, p.day, p.price, p.currency, COALESCE(l.cluster, l.uid) FROM prices p "
            "JOIN listings l ON l.uid=p.uid WHERE l.active=1 AND p.uid IN "
            "(SELECT uid FROM prices WHERE day>=?) ORDER BY p.uid, p.day",
            (since,),
        ):
            prev = last.get(uid)
            if day >= since and prev and prev[1] == cur and price < prev[0]:
                bajaron.add(cid)
            last[uid] = (price, cur)
        return nuevos, sumados, len(bajaron)
    finally:
        con.close()


async def ensure_geo(br, log):
    """Baja los límites de barrios si faltan."""
    ok = await asyncio.to_thread(geo.ensure, log)
    if ok:
        return
    for kind, url in geo.URLS.items():
        if geo.path(kind).exists():
            continue
        try:
            txt = await br.fetch_text(url)
            geo.save(kind, txt)
            log(f"  Límites oficiales de {kind} descargados (con el navegador)")
        except Exception as e:
            log(f"  No pude bajar los límites de {kind}: {e}")


async def amain(args):
    """Corrida completa: todos los portales en paralelo."""
    log = Log()
    cfg = load_config()
    con = dbm.connect()
    sources = [
        s
        for s in SOURCES
        if cfg.get("portales", {}).get(s, True) and (not args.portal or s == args.portal)
    ]
    # sin avisos guardados (la primera búsqueda o después de borrar
    # todo): se baja todo y nada se marca como nuevo
    empty = con.execute("SELECT 1 FROM listings LIMIT 1").fetchone() is None
    run_id = dbm.start_run(con)
    prog = Progress(run_id, sources)
    if dolar_due(con):  # para pasar a dólares los precios publicados en pesos
        try:
            save_dolar(con, await asyncio.to_thread(fetch_dolar), log)
        except Exception as e:
            log(f"  (no pude consultar el dólar: {e.__class__.__name__}; uso el último conocido)")
    log(
        f"=== Actualización #{run_id} · {', '.join(SOURCE_LABEL[s] for s in sources)} en paralelo "
        "==="
    )
    status, stats, t0 = "ok", {}, time.monotonic()
    if "zonaprop" in sources and cuenta.connected(con):
        # los favoritos de tu cuenta, con otro Chrome (no el que busca)
        prog.set(mensaje="Leyendo tus favoritos de Zonaprop…")
        try:
            await cuenta.sync(con, run_id, cfg, log)
        except Exception as e:
            log(f"Zonaprop: no pude leer los favoritos ({e.__class__.__name__}: {e})")
    try:
        async with Browser(cfg, log) as br:
            prog.set(mensaje="Buscando avisos en los portales…")
            shared = Shared()
            portals = [
                Portal(s, br, con, cfg, log, prog, run_id, shared, full=args.completa)
                for s in sources
            ]
            quick = [p.label for p in portals if p.quick]
            if quick:
                log(
                    f"  Búsqueda rápida en {', '.join(quick)}: solo lo nuevo (la completa se hace "
                    f"cada {FULL_EVERY_DAYS} días)"
                )
            geo_task = asyncio.create_task(ensure_geo(br, log))

            results = await asyncio.gather(
                *(p.run(args.solo_listados, args.max_fichas) for p in portals)
            )
            await geo_task
            stats = {p.src: p.stats for p in portals}
            if "detenida" in results:
                status = "detenida"
            elif "parcial" in results:
                status = "parcial"
    except BrowserError as e:
        status = "error"
        log(f"ERROR: {e}")
        prog.set(error=str(e))
    except KeyboardInterrupt:
        status = "detenida"
    except Exception as e:
        status = "error"
        log("ERROR:", e)
        log(traceback.format_exc())
        prog.set(error=f"Error inesperado: {e}")
    prog.set(mensaje="Ordenando y uniendo avisos…")
    try:
        stats["resumen"] = await rebuild_bg(log)
        # avisos sin coordenadas: por la dirección
        if await asyncio.to_thread(locate_missing, log, prog):
            prog.set(mensaje="Ordenando y uniendo avisos…")
            stats["resumen"] = await rebuild_bg(log)
    except Exception as e:
        log(f"ERROR al reconstruir: {e}")
    try:  # departamentos, no avisos: el mismo puede estar en cuatro portales
        nuevos, sumados, bajas_p = await asyncio.to_thread(run_news, run_id)
    except Exception as e:
        log(f"  (no pude contar las novedades: {e})")
        nuevos = sum(s.get("nuevos", 0) for k, s in stats.items() if k in SOURCES)
        bajas_p = sum(s.get("bajas_precio", 0) for k, s in stats.items() if k in SOURCES)
        sumados = 0
    stats["departamentos_nuevos"], stats["departamentos_bajaron"] = nuevos, bajas_p
    stats["departamentos_sumados"], stats["desde_cero"] = sumados, empty
    stats["minutos"] = round((time.monotonic() - t0) / 60, 1)
    if empty:
        log(f"  Se bajó todo de nuevo: {plural(sumados, 'departamento', 'departamentos')}")
    else:
        extra = f", {num(sumados)} de barrios buscados por primera vez" if sumados else ""
        log(
            f"  Departamentos: {plural(nuevos, 'nuevo', 'nuevos')}, "
            f"{plural(bajas_p, 'bajó de precio', 'bajaron de precio')}{extra}"
        )
    dbm.finish_run(con, run_id, status, stats)
    prog.set(
        state="terminado",
        status=status,
        nuevos=nuevos,
        bajas_precio=bajas_p,
        sumados=sumados,
        desde_cero=empty,
        minutos=stats["minutos"],
        mensaje={
            "ok": "Actualización terminada",
            "parcial": "Terminó, pero algún portal quedó incompleto",
            "detenida": "Actualización detenida. Lo bajado quedó guardado.",
            "error": "No se pudo completar la actualización",
        }.get(status, status),
    )
    log(f"=== Listo ({status}) en {stats['minutos']} min ===")
    return status


def main(args):
    """Busca en los portales (python -m jacaranda buscar).

    Cancelar la corrida en GitHub manda una señal: la búsqueda se
    detiene ordenadamente y lo bajado queda guardado.
    """
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: STOP.set())
    return asyncio.run(amain(args))
