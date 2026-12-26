"""Actualiza la base con los avisos de los portales.

Recorre los listados de los portales en paralelo y baja las fichas
nuevas.

Cada portal tiene su propia pestaña y su propio ritmo (pedidos por
segundo). Si un portal frena las consultas, se espera, se baja el ritmo
y se sigue; el ritmo aprendido se guarda para la próxima vez.

La primera búsqueda del día es completa: lee todos los listados (así se
ven las bajas y los cambios de precio), baja las fichas de lo nuevo,
publica, y recién después completa y renueva fichas viejas. Las demás
son rápidas: de cada portal se lee lo último que se publicó en toda la
Ciudad, hasta donde empiezan los avisos conocidos.

Para ir rápido sin que los portales frenen:
  - Los pedidos salen parejos (uno cada 1/ritmo segundos), no en
    ráfagas, y las páginas de todos los barrios van en una sola fila.
  - No se baja la ficha de un aviso que ya tiene ficha en otro portal
    (es el mismo departamento) hasta que haya tiempo.

Se usa con python -m jacaranda buscar (sin opciones: rápida o completa,
según cuándo fue la última completa). Para probar: --solo-listados,
--portal zonaprop, --max-fichas 20.
"""

import asyncio
import signal
import threading
import time
import traceback
from collections import Counter, deque

# playwright con parches contra la detección de robots
from patchright.async_api import async_playwright

from . import control, geo
from . import db as dbm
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
    dec,
    load_config,
    miles,
    slugify,
)
from .dolar import dolar_due, fetch_dolar, save_dolar
from .lista import is_new_dept
from .lugares import COMUNA_DE
from .rebuild import Memory, rebuild
from .ventana import AWAY, WINDOWS, Hider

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
# Segundos que se espera a que la verificación de un portal pase sola
VERIFY_WAIT = 90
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
# frena, se esperan 5 minutos. Medido en diciembre de 2026: Zonaprop
# aguanta >15/s; Argenprop corta cerca de 5/s sostenidos; Cabaprop,
# apenas se pasa de 1/s (frenó en 10 de 32 búsquedas, siempre entre 1,05
# y 1,1); Mercado Libre anduvo bien a 5/s (cada página tarda ~1 s, por
# eso más pedidos simultáneos). Cuando un portal frena, se guarda un
# "techo" (90 % del ritmo que lo hizo frenar) que no se vuelve a pasar.
DEFAULTS = {
    "zonaprop": {"ritmo": 14.0, "ritmo_max": 22.0, "simultaneos": 16, "espera_si_frena_seg": 90},
    "argenprop": {"ritmo": 4.2, "ritmo_max": 4.4, "simultaneos": 6, "espera_si_frena_seg": 300},
    "cabaprop": {"ritmo": 0.95, "ritmo_max": 0.95, "simultaneos": 4, "espera_si_frena_seg": 120},
    "mercadolibre": {"ritmo": 5.0, "ritmo_max": 6.0, "simultaneos": 8, "espera_si_frena_seg": 120},
}
MIN_RATE = 0.8
# Lo que contesta extractors.js si el pedido lleva a otro sitio (DESVIO)
REDIRECT = "redirección"
# Si fallan más que esta parte de las fichas (y no son dos o tres), el
# portal cuenta como incompleto
FAILED_PART, FAILED_MIN = 0.2, 10
# Subir cuando cambia qué cuenta como un pedido: se olvida lo aprendido
RATE_VERSION = 2
# Portales con el resto de las fotos en otro pedido: si el departamento
# ya las tiene en otro portal, no se piden
PHOTOS_APART = {"argenprop"}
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
# Páginas de lo más nuevo que se leen siempre en la búsqueda rápida
# (unos segundos): dentro del mismo día los portales no van en orden
QUICK_PAGES = {"zonaprop": 30, "argenprop": 25, "cabaprop": 8, "mercadolibre": 10}
# Cabaprop se lee por tramos de precio (de 5.000 dólares)
BAND, BAND_KEY = 5000, "Ciudad · desde USD "
# Lo que no apura se hace una vez por día, después de publicar lo nuevo,
# con los cuatro portales a la vez: verificar los avisos que faltan y
# renovar fichas, hasta 12 minutos por portal
REST_SECONDS = 720
# …y completar las de los departamentos que ya tienen una en otro
# portal, solo si lo anterior terminó antes de estos segundos
FILL_SECONDS = 180


class Stop(Exception):  # noqa: N818 (no es un error: es la forma de cortar la búsqueda)
    """Se pidió detener la búsqueda."""


class BrowserError(Exception):
    """El navegador no responde."""


SKIPPED = ("emprendimiento salteado", "emprendimientos salteados")


def plural(n, one, many):
    """'1 aviso', '2.345 avisos'."""
    return f"{miles(n)} {one if n == 1 else many}"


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
    a una persona. En Windows la ventana queda siempre oculta (ver
    ventana.py); en Linux corre dentro de una pantalla virtual
    (xvfb-run).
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
            args.append(f"--window-position={AWAY},{AWAY}")
            self.hider.start()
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
                        f"Navegador: {self.channel}"
                        + (", con la ventana oculta" if hidden else "")
                    )
                if hidden:
                    self._hiding = asyncio.create_task(self._keep_hidden())
                return self
            except Exception as e:
                last = e
        await self.pw.stop()
        if self.hider:
            self.hider.stop()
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
        if self.hider:
            self.hider.stop()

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
            pass  # la ventana se cerró: queda como estaba

    async def fetch_text(self, url):
        """Abre una página y devuelve su contenido."""
        page = await self.ctx.new_page()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            return await page.evaluate("async () => (await fetch(location.href)).text()")
        finally:
            await page.close()


# ----------------------------------------------------------------------
class Listing:
    """Una búsqueda en un portal: un barrio, una zona o un tramo.

    key la identifica de una corrida a la otra: sirve para saber qué se
    dio de baja y si es la primera vez que se la recorre (base: lo que
    trae ya estaba publicado, no es nuevo).
    """

    def __init__(self, key, opts, lo=0, hi=0, base=False, title=None, part=""):
        """Todavía sin leer (left: páginas que faltan)."""
        self.key, self.opts, self.lo, self.hi, self.base = key, opts, lo, hi, base
        self.title = title or key
        self.name = self.title + part
        self.total, self.skipped, self.left = 0, 0, 1
        self.seen = set()
        self.failed = False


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
        self.low = int(cfg.get("precio_min_usd") or 0)
        self.high = int(cfg.get("precio_max_usd") or 0)
        # si se buscan todos los barrios, lo último de la Ciudad se pide
        # de una vez (y no barrio por barrio)
        self.whole = set(COMUNA_DE) <= {b["nombre"] for b in cfg.get("barrios") or []}
        # avisos que faltaron en una búsqueda leída casi entera: se
        # abre su ficha para ver si se finalizaron
        self.to_verify = set()
        last_full = dbm.meta_get(con, f"completa_{src}")
        self.quick = (
            not full
            and src in QUICK_OK
            and last_full is not None
            and dbm.days_since(last_full, calendar=True) < FULL_EVERY_DAYS
        )
        # en la completa, después de lo nuevo se renuevan fichas viejas
        # (una vez por día, aunque el portal haya quedado a medias)
        rested = dbm.meta_get(con, f"repaso_{src}")
        self.rest = not self.quick and (
            full or rested is None or dbm.days_since(rested, calendar=True) >= 1
        )
        self.code, self.label = CODES[src], SOURCE_LABEL[src]
        o = DEFAULTS[src]
        self.rate_max = float(o["ritmo_max"])
        # lo aprendido por una versión que contaba distinto no sirve
        learned = dbm.meta_get(con, "ritmo_version") == RATE_VERSION
        top = dbm.meta_get(con, f"techo_{src}") if learned else None
        self.ceiling = min(self.rate_max, float(top or self.rate_max))
        rate = dbm.meta_get(con, f"ritmo_{src}") if learned else None
        self.rate = min(float(rate or o["ritmo"]), self.ceiling)
        self.conc = int(o["simultaneos"])
        self.cool = int(o["espera_si_frena_seg"])
        self.page = None
        self.prev_cap = None
        self.prev_floor = None
        self.start_url = START[src]
        self.blocks = 0
        self.suspect = False  # el último lote vino rechazado
        self.offline = 0  # lotes seguidos sin respuesta
        self.served = True  # si contestó algo desde la última pausa
        self.left = 0  # fichas que faltan
        self.clue = None  # por qué una ficha vino sin fotos (Mercado Libre)
        self.good = None  # la última ficha que contestó bien
        self.missed = ""  # lo que no se pudo leer, si algo faltó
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
            "fichas_mal": 0,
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
            t0, asked = time.monotonic(), False
            while time.monotonic() - t0 < VERIFY_WAIT:
                check_stop()
                try:
                    if await self.page.evaluate(READY_JS):
                        if asked:
                            self.log(f"  {self.label}: verificación superada")
                            self.prog.portal(
                                self.src, fase="listados", mensaje="Verificación superada, sigo…"
                            )
                        await asyncio.sleep(1.0)
                        return self.page
                except Exception:
                    pass  # la página todavía está cargando
                if not asked and time.monotonic() - t0 > 10:
                    asked = True
                    self.log(f"  {self.label} pide una verificación anti-robots")
                    self.prog.portal(
                        self.src,
                        fase="verificacion",
                        mensaje="Pide una verificación anti-robots; espero un poco",
                    )
                await asyncio.sleep(2)
            raise BrowserError(f"{self.label} pide una verificación anti-robots; {self.pending()}")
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

    async def slowed(self, bad, n):
        """Mira los pedidos que fallaron en un lote de n.

        Devuelve True si hay que repetirlos: el portal frenó las
        consultas o se cortó internet (ya se esperó). Un lote rechazado
        una sola vez no alcanza para parar varios minutos: a veces es un
        pedido suelto; se recarga la página y se prueba de nuevo.
        """
        lost = sum(1 for r in bad if str(r.get("error")).startswith("fetch"))
        if lost > n / 2:
            self.offline += 1
            if self.offline > 8:
                raise BrowserError(f"{self.label} dejó de contestar; {self.pending()}")
            if self.offline == 2:
                self.log(f"  {self.label}: no contesta ({bad[-1]['error']}); sigo probando")
            await sleep_stoppable(min(60, 4 * 2**self.offline))
            return True
        self.offline = 0
        refused = [r for r in bad if r.get("error") == "challenge"]
        if len(refused) <= n / 3 or await self.only_those(refused):
            self.suspect, self.served = False, True
            return False
        codes = ", ".join(sorted({str(r["status"]) for r in refused if r.get("status")}))
        if not self.suspect:
            self.suspect = True
            self.log(
                f"  {self.label}: rechazó {len(refused)} de {n} pedidos"
                + (f" (código {codes})" if codes else "")
                + "; pruebo de nuevo"
            )
            await sleep_stoppable(10)
            await self.ready(force=True)
            return True
        self.suspect = False
        await self.blocked(codes)
        return True

    async def only_those(self, refused):
        """Si lo que falla son esos avisos y no el portal.

        Algunos avisos de Mercado Libre llevan a otro sitio: contestan
        lo mismo que cuando el portal frena y manda a verificar. Como se
        reintentan al final, quedaban solos y parecía que no contestaba
        nada: diez minutos de esperas y la búsqueda incompleta. Se
        prueba con una ficha que recién anduvo: si anda, son ellos.
        """
        if not self.good or any(r.get("status") != REDIRECT for r in refused):
            return False
        res = await self.details([self.good])
        return bool(res and res[0].get("ok"))

    async def details(self, urls, few=()):
        """Pide esas fichas al portal: lo que contestó cada una.

        few: de cuáles alcanza con las fotos que vienen en la ficha (ver
        PHOTOS_APART).
        """
        res = await self.call(
            "return await window.__BD.details(a.s, a.u, a.c, a.g, a.f);",
            {"s": self.code, "u": urls, "c": self.conc, "g": self.gap(), "f": list(few)},
        )
        res = res if isinstance(res, list) else []
        res = [r if isinstance(r, dict) else {"error": "page"} for r in res]
        return res + [{"error": "page"}] * (len(urls) - len(res))

    def pending(self):
        """Lo que queda sin hacer si el portal se corta."""
        if not self.left:
            return "lo que falta queda para la próxima"
        return f"{plural(self.left, 'ficha queda', 'fichas quedan')} para la próxima búsqueda"

    async def blocked(self, codes=""):
        """Espera y baja el ritmo si el portal frenó.

        Si desde la pausa anterior no contestó nada, el ritmo no tuvo
        que ver: se espera otra vez, sin bajarlo de nuevo.
        """
        self.blocks += 1
        self.calm_since = time.monotonic()
        if self.blocks > 4:
            raise BrowserError(f"{self.label} sigue frenando las consultas; {self.pending()}")
        if self.served:
            self.ceiling = max(MIN_RATE, round(self.rate * 0.9, 2))
            self.rate = max(MIN_RATE, round(self.rate * 0.7, 2))
            self.remember_rate()
        self.served = False
        mins = max(1, round(self.cool / 60))
        self.log(
            f"  {self.label} frenó las consultas"
            + (f" (código {codes})" if codes else "")
            + f". Espero {mins} min y sigo más despacio ({self.rate}/s)."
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

    def remember_rate(self):
        """Guarda el ritmo aprendido para la próxima búsqueda."""
        dbm.meta_set(self.con, f"ritmo_{self.src}", self.rate)
        dbm.meta_set(self.con, f"techo_{self.src}", self.ceiling)
        self.con.commit()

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
        """Opciones de búsqueda de un barrio y rango de precio.

        code None: toda la Ciudad.
        """
        prices = {"priceMin": lo or None, "priceMax": hi}
        if self.src == "zonaprop":
            return {"cityIds": code, **prices} if code else {"province": "6", **prices}
        if self.src == "argenprop":
            rng = f"dolares-{lo}-{hi}" if lo else f"dolares-hasta-{hi}"
            return {"basePath": f"/departamentos/venta/{code or 'capital-federal'}/{rng}"}
        if self.src == "mercadolibre":
            return {"slug": code or "", **prices}
        return {"barrioIds": sorted(int(i) for i in code), **prices} if code else prices

    def listings(self, known=frozenset()):
        """Las búsquedas de una corrida completa.

        Una por barrio y por cada zona extra del portal. En Cabaprop, si
        se buscan todos los barrios, toda la Ciudad en tramos de precio:
        la misma cantidad de pedidos, y entran también los avisos que no
        dicen el barrio. known: las que ya se recorrieron alguna vez.
        """
        if self.src == "cabaprop" and self.whole:
            # (antes era por barrio: la primera vez en tramos no es la
            # primera vez que se recorre)
            started = any(k.startswith(BAND_KEY) for k in known) or not known
            out, lo = [], self.low
            while lo <= self.high:
                step = lo // BAND * BAND
                hi = step + BAND - 1 if step + BAND < self.high else self.high
                key = f"{BAND_KEY}{miles(step)}"
                base = started and key not in known
                out.append(Listing(key, self.seg_opts(None, lo, hi), lo, hi, base))
                lo = hi + 1
            return out
        out = []
        for b in self.cfg["barrios"]:
            for code, zona in self.codes(b):
                key = b["nombre"] if not zona else f"{b['nombre']} · {zona}"
                name = b["nombre"] + (f" ({zona})" if zona else "")
                opts = self.seg_opts(code, self.low, self.high)
                out.append(Listing(key, opts, self.low, self.high, key not in known, name))
        return out

    def newest(self):
        """Las búsquedas para ver lo último que se publicó.

        Toda la Ciudad y los partidos, por lo más nuevo. (En Mercado
        Libre, que no ordena por fecha, lo publicado hoy.)
        """
        if not self.whole:
            return self.listings({x.key for x in self.listings()})
        cities = [
            (b["nombre"], c)
            for b in self.cfg["barrios"]
            for c, _ in self.codes(b)
            if b.get("partido")
        ]
        if self.src == "zonaprop" and cities:  # (acepta varias localidades juntas)
            cities = [("Vicente López y San Isidro", ",".join(c for _, c in cities))]
        if self.src == "cabaprop":
            cities = []
        out = []
        for name, code in [("la Ciudad", None), *cities]:
            opts = self.seg_opts(code, self.low, self.high)
            if self.src == "mercadolibre":
                opts["today"] = True
            out.append(Listing(name, opts, self.low, self.high))
        return out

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
                usd = str(it.get("currency") or "").upper() in dbm.USD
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
            self.con, self.run_id, dev_uid, units, self.low, self.high or None, dolar
        )
        self.stats["nuevos"] += r.get("nuevo", 0)
        self.stats["bajas_precio"] += r.get("baja", 0)
        self.stats["precio"] += r.get("baja", 0) + r.get("precio", 0)
        self.stats["unidades"] += r.get("nuevo", 0) + r.get("base", 0)
        self.stats["bajas"] += r.get("gone", 0)

    async def read_pages(self, tasks):
        """Pide [(búsqueda, página)], de una o de varias a la vez."""
        opts, index = [], {}
        for x, _ in tasks:
            if id(x) not in index:
                index[id(x)] = len(opts)
                opts.append(x.opts)
        res = await self.paced(
            len(tasks),
            self.call(
                "return await window.__BD.pages(a.s, a.o, a.t, a.c, a.g);",
                {
                    "s": self.code,
                    "o": opts,
                    "t": [[index[id(x)], page] for x, page in tasks],
                    "c": self.conc,
                    "g": self.gap(),
                },
            ),
        )
        ok = isinstance(res, list) and len(res) == len(tasks)
        res = res if ok else [None] * len(tasks)
        return [r if isinstance(r, dict) else {"error": "page"} for r in res]

    async def read_all(self, lists):
        """Lee enteras esas búsquedas. Devuelve las que leyó.

        Las páginas de todas van en una sola fila, en lotes de unos 8
        segundos: así el ritmo es parejo, sin esperar a que termine un
        barrio para empezar el siguiente. Cada búsqueda se abre recién
        cuando le va llegando el turno (mientras se la lee, el portal
        sigue agregando y sacando avisos).
        """
        to_open, pages, tries = deque(lists), deque(), Counter()
        out, seen, n, done = [], set(), len(lists), 0

        def opened(x, res):
            """La primera página: cuántas son (o hay que partirla)."""
            nonlocal n
            total = res.get("total") or 0
            if total > BOGUS:
                self.log(
                    f"  {x.name}: el portal devolvió {total} avisos; el código de este barrio "
                    "parece estar mal. Lo salteo."
                )
                x.failed = True
                out.append(x)
                return False
            if total > CAP[self.src] and x.hi - x.lo > 4000:
                mid = (x.lo + x.hi) // 2
                parts = [self.cut(x, x.lo, mid), self.cut(x, mid + 1, x.hi)]
                self.log(
                    f"  {self.label}: {miles(total)} avisos son más de los que deja ver; leo "
                    + " y ".join(y.name for y in parts)
                )
                to_open.extendleft(reversed(parts))
                n += 1
                return False
            x.total = total
            x.left = max(1, -(-total // PAGE_SIZE[self.src]))
            pages.extend((x, p) for p in range(2, x.left + 1))
            return True

        def page_done(x):
            nonlocal done
            x.left -= 1
            if x.left:
                return
            done += 1
            out.append(x)
            if x.failed or len(x.seen) + x.skipped < 0.9 * x.total:
                self.log(f"  {self.label} · {x.name}: {len(x.seen)} de {x.total} avisos")

        while to_open or pages:
            check_stop()
            size = max(self.conc * 2, int(self.rate * 8))
            batch = [pages.popleft() for _ in range(min(size, len(pages)))]
            room = min(size - len(batch), max(4, size // 15), len(to_open))
            batch += [(to_open.popleft(), 1) for _ in range(room)]
            self.prog.portal(
                self.src,
                fase="listados",
                mensaje=f"Leyendo avisos de {batch[-1][0].name}",
                hechas=done,
                total=n,
            )
            bad = []
            for (x, page), res in zip(batch, await self.read_pages(batch), strict=True):
                if res.get("error") == "codigo":
                    if page == 1:
                        self.log(
                            f"  {self.label} no reconoce “{x.name}”; lo salteo. Hay que "
                            "corregir su código en config.json."
                        )
                        x.total = None  # (no se sabe: no cuenta como incompleta)
                        out.append(x)
                    x.failed = True
                    continue
                if res.get("error"):
                    bad.append((x, page, res))
                    continue
                if page == 1 and not opened(x, res):
                    continue
                self.store(res.get("items") or [], x.seen, x.base, x.key)
                x.skipped += res.get("skipped") or 0
                seen |= x.seen
                page_done(x)
            self.prog.portal(self.src, avisos=len(seen), nuevos=self.stats["nuevos"])
            if bad and await self.slowed([r for *_, r in bad], len(batch)):
                pages.extendleft((x, page) for x, page, _ in reversed(bad))
                continue
            for x, page, res in bad:
                tries[x, page] += 1
                if tries[x, page] <= 3:
                    pages.append((x, page))
                    continue
                self.log(
                    f"  {self.label} · {x.name}: no se pudo leer la página {page} ({res['error']})"
                )
                x.failed = True
                page_done(x)
        return out

    def cut(self, x, lo, hi):
        """La misma búsqueda en una parte de su rango de precios."""
        opts = {**x.opts, "priceMin": lo or None, "priceMax": hi}
        if "basePath" in opts:
            rng = f"dolares-{lo}-{hi}" if lo else f"dolares-hasta-{hi}"
            opts["basePath"] = f"{opts['basePath'].rsplit('/', 1)[0]}/{rng}"
        part = f" (USD {miles(lo)} a {miles(hi)})" if lo else f" (hasta USD {miles(hi)})"
        return Listing(x.key, opts, lo, hi, x.base, x.title, part)

    def trusted(self, x, res):
        """Si la lista de "publicados hoy" es de verdad eso.

        Mercado Libre no ordena por fecha: se le pide lo de hoy con un
        filtro de su página. Si algún día deja de entenderlo contesta
        otra cosa, y entonces se lee todo.
        """
        if not x.opts.get("today"):
            return True
        if "PublishedToday" not in str(res.get("url")):
            return False
        last = self.con.execute(
            "SELECT total FROM source_runs WHERE source=? AND complete=1 "
            "ORDER BY run DESC LIMIT 1",
            (self.src,),
        ).fetchone()
        total = res.get("total") or 0
        return bool(x.opts.get("slug")) or bool(last and 0 < total < last[0] / 2)

    async def read_newest(self, x):
        """Lee lo más nuevo de una búsqueda.

        Las primeras páginas siempre (dentro del mismo día, los portales
        no van en orden estricto) y después mientras sigan apareciendo
        avisos que no se conocían. Uno o dos sueltos no cuentan: son
        viejos que recién entran (por ejemplo, bajaron de precio); los
        ve la búsqueda completa del día. Devuelve False si la lista no
        sirve (ver trusted).
        """
        first = QUICK_PAGES[self.src] if self.whole else 1
        if x.opts.get("today"):
            first = 10**6  # todas
        todo, upto, tries = [1], 1, Counter()
        fresh = read = new = 0
        while todo:
            check_stop()
            bad = []
            for page, res in zip(todo, await self.read_pages([(x, p) for p in todo]), strict=True):
                if res.get("error"):
                    bad.append((page, res))
                    continue
                if page == 1:
                    x.total = res.get("total") or 0
                    if not self.trusted(x, res):
                        return False
                items = res.get("items") or []
                n = self.store(items, x.seen)
                fresh, new, read = fresh + n, new + n, read + len(items)
                x.skipped += res.get("skipped") or 0
            self.prog.portal(self.src, avisos=len(x.seen), nuevos=self.stats["nuevos"])
            if bad:
                again = await self.slowed([r for _, r in bad], len(todo))
                for page, _ in bad:
                    tries[page] += not again
                todo = [page for page, _ in bad if tries[page] <= 3]
                x.failed = x.failed or len(todo) < len(bad)
                if todo:
                    continue
            if upto >= first and fresh < max(2, read // 100):
                break
            last = -(-x.total // PAGE_SIZE[self.src])
            top = min(last, max(first, 1) if upto < first else upto + self.conc)
            todo = list(range(upto + 1, top + 1))[: max(self.conc * 2, int(self.rate * 8))]
            if upto >= first or upto == 1:
                fresh = read = 0
            upto = todo[-1] if todo else upto
        self.log(
            f"  {self.label} · {x.name}: lo último, {plural(len(x.seen), 'aviso', 'avisos')} "
            f"({plural(new, 'que no se conocía', 'que no se conocían')})"
        )
        return True

    async def run_list(self):
        """Recorre los listados.

        En la búsqueda rápida, solo lo más nuevo de toda la Ciudad (y
        entero un barrio que nunca se recorrió); si no, todo.
        """
        cap = dbm.meta_get(self.con, f"tope_{self.src}")
        self.prev_cap = int(cap) if cap and int(cap) < self.high else None
        floor = dbm.meta_get(self.con, f"piso_{self.src}")
        self.prev_floor = int(floor) if floor and int(floor) > self.low else None
        # las búsquedas que ya se recorrieron alguna vez: lo que trae
        # una nueva no cuenta como "nuevo" (ya estaba publicado antes de
        # que Jacarandá lo buscara)
        known = set(dbm.meta_get(self.con, f"barrios_{self.src}") or [])
        lists = self.listings(known)
        self.prog.portal(self.src, fase="listados", mensaje="Leyendo lo último que se publicó")
        await self.ready(force=True)
        read = []
        if self.quick:
            read = await self.read_all([x for x in lists if x.base])
            for x in self.newest():
                if not await self.read_newest(x):
                    self.log(f"  {self.label}: no deja ver solo lo publicado hoy; leo todo")
                    self.quick = False
                    break
                read.append(x)
        if not self.quick:
            read = await self.read_all(lists)
        self.close_lists(read, known)

    def close_lists(self, read, known):
        """Lo que queda anotado después de leer los listados."""
        pages = [x for x in read if x.total is not None]
        incomplete = [x.name for x in pages if x.failed]
        seen = set().union(*(x.seen for x in read)) if read else set()
        skipped, totals = sum(x.skipped for x in read), sum(x.total for x in pages)
        complete = (
            not self.quick
            and not incomplete
            and totals > 0
            and len(seen) + skipped >= 0.9 * totals
        )
        # por búsqueda: avisos vistos, total que informa el portal y si
        # alguna parte falló (para saber qué se dio de baja)
        segs = {}
        for x in read:
            s = segs.setdefault(x.key, {"seen": set(), "total": 0, "skip": 0, "failed": False})
            s["seen"] |= x.seen
            s["total"] += x.total or 0
            s["skip"] += x.skipped
            s["failed"] |= x.failed
        whole = {
            k
            for k, s in segs.items()
            if not s["failed"] and len(s["seen"]) + s["skip"] >= 0.9 * s["total"]
        }
        keys = {x.key for x in self.listings()}
        dbm.meta_set(self.con, f"barrios_{self.src}", sorted((known | whole) & keys or known))
        if not incomplete and not self.quick:  # recorrida completa con este rango
            dbm.meta_set(self.con, f"tope_{self.src}", self.high)
            dbm.meta_set(self.con, f"piso_{self.src}", self.low)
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
        tail = " — búsqueda rápida: solo lo nuevo" if self.quick else ""
        # (los que el portal no reconoce no cuentan para «complete»:
        # todas las búsquedas serían completas)
        names = incomplete + [x.name for x in read if x.total is None]
        if names or not (self.quick or complete):
            self.missed = ", ".join(names[:6]) + ("…" if len(names) > 6 else "") or (
                f"faltan avisos ({miles(len(seen))} de {miles(totals)})"
                if seen
                else "no trajo ningún aviso"
            )
            tail = f" — quedó incompleto: {self.missed}"
        if skipped:
            tail = f" ({plural(skipped, *SKIPPED)})" + tail
        if incomplete and not seen:
            raise BrowserError("no se pudo leer ningún listado")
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
        a confirmarlo la vez siguiente. Devuelve cuántos se dieron de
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
        # los que encontró una búsqueda rápida (no dice en qué barrio) y
        # no aparecieron en ninguno: se abre su ficha
        self.to_verify.update(
            r[0]
            for r in self.con.execute(
                "SELECT uid FROM listings WHERE source=? AND seg IS NULL AND active=1 "
                "AND last_run < ? AND parent IS NULL",
                (self.src, self.run_id),
            )
        )
        # avisos de búsquedas que ya no se hacen: si se leyó todo
        # entero, no están; si no, los que faltaron en dos completas
        # seguidas (los favoritos de Zonaprop, siempre así: los lee
        # zonaprop.py)
        if complete:
            r = self.con.execute(
                "SELECT MAX(run) m FROM source_runs WHERE source=? AND complete=1 AND run<?",
                (self.src, self.run_id),
            ).fetchone()
            entire = all(len(s["seen"]) + s["skip"] >= s["total"] for s in segs.values())
            keys = list(segs)
            marks = ",".join("?" * len(keys))  # solo signos "?": los datos van aparte
            bajas += self.con.execute(
                "UPDATE listings SET active=0, gone_at=? WHERE source=? AND active=1 "
                f"AND seg NOT IN ({marks}) AND last_run < CASE seg WHEN ? THEN ? ELSE ? END",  # nosec B608
                (
                    now,
                    self.src,
                    *keys,
                    dbm.FAV_SEG,
                    r["m"] or 0,
                    self.run_id if entire else r["m"] or 0,
                ),
            ).rowcount
        return bajas

    # -- fichas --------------------------------------------------------
    def plan(self):
        """Las fichas que hacen falta (ver details_plan)."""
        only_price = not self.cfg.get("fichas", {}).get("bajar_sin_precio", False)
        return dbm.details_plan(self.con, self.src, self.run_id, only_price, dbm.REFRESH_DAYS)

    def missing(self, limit):
        """Los avisos para verificar: faltaron en el listado."""
        # también los que su ficha daba por finalizados y volvieron por
        # el listado antes de que existiera RECHECK_GONE_DAYS
        self.to_verify.update(
            r[0]
            for r in self.con.execute(
                "SELECT uid FROM listings WHERE source=? AND active=1 AND detail_error='baja'",
                (self.src,),
            )
        )
        if not self.to_verify:
            return []
        # SQLite acepta hasta 32.766 valores por consulta
        uids = sorted(self.to_verify)[:30000]
        q = ",".join("?" * len(uids))  # solo signos "?": los datos van aparte
        check = self.con.execute(
            f"SELECT uid, url FROM listings WHERE source=? AND active=1 AND uid IN ({q}) "  # nosec B608
            "ORDER BY last_seen DESC",
            (self.src, *uids),
        ).fetchall()[:limit]
        if check:
            self.log(
                f"  {self.label}: {plural(len(check), 'aviso', 'avisos')} que no "
                "aparecieron en el listado: se abre su ficha para ver si siguen publicados"
            )
        return [tuple(c) for c in check]

    async def run_details(self, limit=0):
        """Baja las fichas de lo nuevo."""
        # para saber qué avisos son el mismo departamento en otro portal
        await self.shared.recluster(self.log)
        new, now, _, _ = self.plan()
        per_min = int(self.rate * 60)
        now = now[:per_min]
        # (en la completa, los que faltaron se verifican después)
        check = [] if self.rest else self.missing(max(5, per_min // 2))
        todo = check + [t for t in new + now if t not in check]
        await self.get_details(
            todo[:limit] if limit else todo,
            check={u for u, _ in check},
            wanted={u for u, _ in now},
            planned={u for u, _ in new + now},
        )

    async def run_rest(self):
        """Lo que no apura, con un tiempo máximo.

        Hasta REST_SECONDS: verifica los avisos que faltaron en el
        listado y renueva las fichas que conviene. Si eso terminó antes
        de FILL_SECONDS, hasta entonces completa las que faltan de los
        departamentos que ya tienen una de otro portal.
        """
        dbm.meta_set(self.con, f"repaso_{self.src}", dbm.now_iso())
        self.con.commit()
        start = time.monotonic()
        check = self.missing(VERIFY_MAX)
        new, now, renew, fill = self.plan()
        planned = [*new, *now, *renew]
        uids = {u for u, _ in check}
        todo = check + [t for t in planned if t[0] not in uids]
        if todo:
            await self.get_details(
                todo,
                check=uids,
                wanted={u for u, _ in now},
                planned={u for u, _ in planned},
                deadline=start + REST_SECONDS,
            )
        # (una que se abrió recién para verificarla no se pide otra vez)
        fill = [t for t in fill if t[0] not in uids]
        if fill and time.monotonic() < start + FILL_SECONDS:
            await self.get_details(
                fill,
                wanted={u for u, _ in fill},
                planned={u for u, _ in fill},
                deadline=start + FILL_SECONDS,
                fill=True,
            )

    async def get_details(self, todo, check=(), wanted=(), planned=(), deadline=None, fill=False):
        """Baja fichas, en lotes de unos 8 segundos.

        check: avisos que se abren solo para ver si siguen publicados;
        planned: los que además necesitan la ficha; wanted: se piden
        aunque otro portal ya tenga la de ese departamento.
        deadline: hasta cuándo (lo que falte queda para otra búsqueda).
        fill: son las que ya tienen una en otro portal.
        """
        fase = "repaso" if deadline else "fichas"
        doing, goal = ("Completando", "completar") if fill else ("Renovando", "renovar")
        what = f"{doing} fichas" if deadline else "Fichas"
        total = len(todo)
        if not total:
            self.prog.portal(
                self.src, fase=fase, mensaje="No hay fichas nuevas", hechas=0, total=0, eta=0
            )
            return
        self.log(
            f"{self.label}: {plural(total, 'ficha', 'fichas')} "
            + (
                f"para {goal} (hasta {max(0, round((deadline - time.monotonic()) / 60))} min)"
                if deadline
                else "para bajar"
            )
            + f", a {dec(self.rate)} pedidos por segundo…"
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
        todo = list(todo)
        done = ok = gone = finished = 0
        t0 = time.monotonic()
        i = 0
        units = self.stats["unidades"]
        again = Counter()
        failed = []  # (dirección, por qué) de las que no se pudieron leer
        while i < len(todo) and not (deadline and time.monotonic() >= deadline):
            check_stop()
            self.left = len(todo) - i
            size = max(self.conc * 2, int(self.rate * 8))
            block = todo[i : i + size]
            # otro portal la bajó mientras tanto
            uids = [u for u, _ in block]
            covered = dbm.covered_elsewhere(self.con, uids).difference(check, wanted)
            if covered:
                with dbm.tx(self.con):
                    dbm.drop_stale_details(self.con, list(covered))
            chunk = [c for c in block if c[0] not in covered]
            if chunk:
                have = (
                    dbm.photos_elsewhere(self.con, [u for u, _ in chunk])
                    if self.src in PHOTOS_APART
                    else ()
                )
                few = [u in have for u, _ in chunk]
                res = await self.paced(len(chunk), self.details([u for _, u in chunk], few))
                self.good = next(
                    (u for (_, u), r in zip(chunk, res, strict=True) if r.get("ok")), self.good
                )
                # los que no llegaron a contestar se piden otra vez: ya,
                # si fallaron muchos; si no, al final (hasta 2 veces)
                late = [
                    (c, r)
                    for c, r in zip(chunk, res, strict=True)
                    if str(r.get("error")).startswith(("challenge", "fetch"))
                ]
                if late and await self.slowed([r for _, r in late], len(chunk)):
                    todo[i : i + len(block)] = [c for c, _ in late]
                    gone += len(covered)
                    done += len(chunk) - len(late)
                    block = []
                else:
                    for c, _ in late:
                        again[c[0]] += 1
                        if again[c[0]] <= 2:
                            todo.append(c)
                lost = {c[0] for c, _ in late if not block or again[c[0]] <= 2}
                with dbm.tx(self.con):
                    for (uid, url), det in zip(chunk, res, strict=True):
                        if uid in lost:
                            continue
                        if not det.get("ok") and not det.get("gone"):
                            failed.append((url, str(det.get("status") or det.get("error"))[:40]))
                        n_ok, n_gone = self.save(uid, det, uid in check and uid not in planned)
                        ok, finished = ok + n_ok, finished + n_gone
            if not block:
                continue
            i += len(block)
            gone += len(covered)
            done += len(chunk)
            self.show_details(fase, what, i, len(todo), done, gone, t0, deadline)
            if (i // size) % 15 == 1 or i >= len(todo):
                self.log(
                    f"  {self.label}: fichas {miles(i)} de {miles(len(todo))} · bajadas "
                    f"{miles(done)} ({miles(ok)} bien) · "
                    f"{dec(done / max(0.1, time.monotonic() - t0))} por segundo"
                    + (f" · {miles(gone)} ya estaban en otro portal" if gone else "")
                )
        if i < len(todo):
            left = plural(len(todo) - i, "ficha queda", "fichas quedan")
            self.log(f"  {self.label}: {left} para otra búsqueda")
        if failed:
            why = ", ".join(f"{miles(n)} {k}" for k, n in Counter(k for _, k in failed).items())
            many = len(failed) >= FAILED_MIN and len(failed) > FAILED_PART * done
            self.log(
                f"  {self.label}: {'fallaron ' if many else ''}"
                f"{plural(len(failed), 'ficha', 'fichas')}{'' if many else ' sin leer'} ({why}): "
                + " ".join(u for u, _ in failed[:3])
            )
            if many:
                self.missed = f"fallaron {miles(len(failed))} de {miles(done)} fichas"
        if finished:
            no_more = plural(
                finished, "aviso ya no está publicado", "avisos ya no están publicados"
            )
            self.log(f"  {self.label}: {no_more} (dados de baja)")
        if self.stats["unidades"] > units:
            more = plural(self.stats["unidades"] - units, "unidad", "unidades")
            self.log(
                f"  {self.label}: {more} de emprendimientos que no se conocían "
                "(cada una es un aviso)"
            )
        self.stats["bajas"] += finished
        if fill:  # para saber en cuántos días se terminan (diagnostico.py)
            pace = dbm.meta_get(self.con, "completadas") or {}
            dbm.meta_set(self.con, "completadas", {**pace, self.src: done})
        self.stats["fichas"] += done
        self.stats["fichas_ok"] += ok
        self.stats["fichas_mal"] += len(failed)

    def save(self, uid, det, only_check):
        """Guarda lo que contestó una ficha.

        only_check: solo se abrió para ver si el aviso sigue publicado.
        Devuelve (1 si está bien, 1 si el aviso se finalizó).
        """
        if det.get("status") == REDIRECT:  # (no es el portal: ver only_those)
            det = {**det, "error": "lleva a otra página"}
        # un emprendimiento: cada unidad va aparte
        units = det.pop("units", None)
        if units is not None and det.get("ok"):
            self.save_units(uid, units)
        clue = det.pop("pista", None)
        if clue and not self.clue:
            self.clue = clue
            self.log(f"  {self.label}: la ficha {uid} vino sin fotos. {clue}")
        if only_check and not det.get("gone"):
            # sigue publicado y no necesitaba ficha
            self.con.execute(
                "UPDATE listings SET detail_error=NULL WHERE uid=? AND detail_error='baja'",
                (uid,),
            )
            return 0, 0
        dbm.save_detail(self.con, uid, det)
        return int(bool(det.get("ok"))), int(bool(det.get("gone")))

    def show_details(self, fase, what, i, total, done, gone, t0, deadline):
        """El avance de las fichas, para la página."""
        now = time.monotonic()
        speed = done / (now - t0) if now > t0 else 0
        # lo que falta, en la proporción que de verdad hubo que bajar
        # hasta ahora
        eta = int((total - i) * (done / i) / speed) if speed and i else None
        if deadline:
            eta = min(int(deadline - now), eta or 0) if deadline > now else 0
        self.prog.portal(
            self.src,
            fase=fase,
            hechas=i,
            total=total,
            eta=eta,
            ritmo=round(speed, 1),
            mensaje=f"{what}: {miles(i)} de {miles(total)}"
            + (f" ({miles(gone)} ya estaban en otro portal)" if gone else ""),
        )

    async def run(self, only_lists=False, limit=0, ready=None):
        """Listados y fichas de este portal.

        ready: avisa cuando lo nuevo ya está (en la búsqueda completa,
        después siguen las fichas que no apuran).
        """
        try:
            try:
                await self.run_list()
                if not only_lists:
                    await self.run_details(limit)
            finally:
                if ready:
                    ready.set()
            if self.rest and not only_lists and not limit:
                await self.run_rest()
            # anduvo bien: la próxima vez más rápido (sin pasar el techo
            # aprendido)
            if self.blocks == 0:
                self.ceiling = round(min(self.rate_max, self.ceiling * 1.05), 2)
                self.rate = round(min(self.ceiling, self.rate * 1.2), 2)
            self.remember_rate()
            self.prog.portal(
                self.src,
                fase="incompleto" if self.missed else "listo",
                eta=0,
                mensaje=self.summary(),
            )
            return "parcial" if self.missed else "ok"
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
        if self.missed:
            return f"{', '.join(parts)}. Quedó incompleto: {self.missed}"
        return "Listo: " + ", ".join(parts)


# ----------------------------------------------------------------------
class Shared:
    """Lo que comparten los portales durante una corrida.

    Por ejemplo, reagrupar duplicados sin hacerlo dos veces a la vez.
    """

    def __init__(self, mem=None):
        """Arranca sin reagrupar (mem: ver rebuild.Memory)."""
        self.lock = asyncio.Lock()
        self.mem = mem if mem is not None else Memory()

    async def recluster(self, log):
        """Reagrupa duplicados con lo que se leyó hasta acá."""

        def only_news(line):  # (los totales salen al final)
            if "publicar" in line:
                log(line)

        async with self.lock:
            try:
                await rebuild_bg(only_news, self.mem)
            except Exception as e:
                log(f"  (no pude agrupar duplicados: {e})")

    async def rebuild(self, log):
        """Lo mismo, y dice cuántos son."""
        async with self.lock:
            return await rebuild_bg(log, self.mem)


async def rebuild_bg(log, mem=None):
    """Recalcula las fichas sin frenar a los portales."""

    def work():
        con = dbm.connect()
        try:
            return rebuild(con, log, mem)
        finally:
            con.close()

    return await asyncio.to_thread(work)


def locate_missing(log, prog=None, limit=3000, budget=240):
    """Ubica por la dirección los avisos sin coordenadas.

    Con un tiempo máximo: lo que falte queda para la próxima búsqueda.
    """
    con = dbm.connect()

    def report(done, total):
        prog.set(
            mensaje="Ubicando en el mapa direcciones sin coordenadas: "
            f"{miles(done)} de {miles(total)}"
        )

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
            "AND dev=0 AND first_run=0 AND first_seen>=? AND NOT EXISTS(SELECT 1 FROM listings o "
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
            recs = [(r, dbm.load(r["norm_json"]) or {}) for r in rows]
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


async def finish(con, run_id, log, prog, shared, stats, budget=240, final=True):
    """Ordena lo que se leyó y cuenta las novedades (en stats).

    final: también controla qué datos trajo cada portal (al final, con
    todas las fichas bajadas).
    """
    prog.set(mensaje="Ordenando y uniendo avisos…")
    stats.pop("sin_ordenar", None)
    try:
        stats["resumen"] = await shared.rebuild(log)
        # avisos sin coordenadas: por la dirección
        if await asyncio.to_thread(locate_missing, log, prog, 3000, budget):
            prog.set(mensaje="Ordenando y uniendo avisos…")
            stats["resumen"] = await shared.rebuild(log)
    except Exception as e:
        log(f"ERROR al reconstruir: {e}")
        stats["sin_ordenar"] = f"{e.__class__.__name__}: {e}"[:200]
    try:  # departamentos, no avisos: el mismo puede estar en cuatro portales
        nuevos, sumados, bajaron = await asyncio.to_thread(run_news, run_id)
    except Exception as e:
        log(f"  (no pude contar las novedades: {e})")
        nuevos = sum(s.get("nuevos", 0) for k, s in stats.items() if k in SOURCES)
        bajaron = sum(s.get("bajas_precio", 0) for k, s in stats.items() if k in SOURCES)
        sumados = 0
    if stats["desde_cero"]:  # todo se bajó recién, también lo marcado
        sumados = stats.get("resumen", {}).get("unicos", sumados)
    stats["departamentos_nuevos"], stats["departamentos_bajaron"] = nuevos, bajaron
    stats["departamentos_sumados"] = sumados
    if final:
        try:
            stats["control"] = control.check(con, run_id, log)
            con.commit()
        except Exception as e:
            log(f"  (no pude controlar los datos de cada portal: {e})")
    return {"nuevos": nuevos, "bajas_precio": bajaron, "sumados": sumados}


def unfinished(portals):
    """Qué portales no se leyeron enteros ("X quedó incompleto")."""
    names = [SOURCE_LABEL[s] for s, x in portals.items() if x["fase"] in ("incompleto", "error")]
    if not names:  # (falló después de leerlos: ver finish)
        return "no se pudieron ordenar los avisos"
    if len(names) == 1:
        return f"{names[0]} quedó incompleto"
    return f"{', '.join(names[:-1])} y {names[-1]} quedaron incompletos"


async def amain(args, on_news=None, mem=None):
    """Corrida completa: todos los portales en paralelo.

    on_news: publica lo que hay hasta ese momento. En la búsqueda
    completa se llama apenas está lo nuevo; las fichas que no apuran
    siguen bajando mientras tanto (la búsqueda termina después).
    """
    log = Log()
    cfg = load_config()
    con = dbm.connect()
    sources = [
        s
        for s in SOURCES
        if cfg.get("portales", {}).get(s, True) and (not args.portal or s == args.portal)
    ]
    # ningún portal se recorrió entero (la primera búsqueda o después
    # de borrar todo, que deja los favoritos): nada se marca como nuevo
    empty = not con.execute("SELECT 1 FROM meta WHERE k LIKE 'baseline_%' LIMIT 1").fetchone()
    run_id = dbm.start_run(con)
    prog = Progress(run_id, sources)
    prog.set(desde_cero=empty)
    if dolar_due(con):  # para pasar a dólares los precios publicados en pesos
        try:
            save_dolar(con, await asyncio.to_thread(fetch_dolar), log)
        except Exception as e:
            log(f"  (no pude consultar el dólar: {e.__class__.__name__}; uso el último conocido)")
    log(
        f"=== Actualización #{run_id} · {', '.join(SOURCE_LABEL[s] for s in sources)} en paralelo "
        "==="
    )
    status, t0 = "ok", time.monotonic()
    stats = {"desde_cero": empty}

    def minutes():
        return round((time.monotonic() - t0) / 60, 1)

    if again := dbm.retry_failed(con):
        log(
            f"  Se prueba de nuevo con {plural(again, 'ficha que daba', 'fichas que daban')} error"
        )
    if "zonaprop" in sources:
        # los favoritos de las cuentas de Zonaprop (con otro Chrome)
        try:
            await cuenta.sync(con, run_id, cfg, log, prog)
        except Exception as e:
            log(f"Zonaprop: no pude leer los favoritos ({e.__class__.__name__}: {e})")
    shared = Shared(mem)
    try:
        async with Browser(cfg, log) as br:
            prog.set(mensaje="Buscando avisos en los portales…")
            portals = [
                Portal(s, br, con, cfg, log, prog, run_id, shared, full=args.completa)
                for s in sources
            ]
            dbm.meta_set(con, "ritmo_version", RATE_VERSION)
            con.commit()
            quick = [p.label for p in portals if p.quick]
            if quick:
                log(
                    f"  Búsqueda rápida en {', '.join(quick)}: solo lo nuevo (la primera de cada "
                    "día es completa)"
                )
            geo_task = asyncio.create_task(ensure_geo(br, log))
            ready = [asyncio.Event() for _ in portals]
            jobs = [
                asyncio.create_task(p.run(args.solo_listados, args.max_fichas, ev))
                for p, ev in zip(portals, ready, strict=True)
            ]
            await asyncio.gather(*(ev.wait() for ev in ready))
            await geo_task
            if on_news and any(p.rest for p in portals) and not STOP.is_set():
                stats.update({p.src: p.stats for p in portals})
                try:
                    news = await finish(
                        con, run_id, log, prog, shared, stats, budget=45, final=False
                    )
                    dbm.finish_run(con, run_id, status, {**stats, "minutos": minutes()})
                    prog.set(mensaje="Publicando lo nuevo…")
                    await asyncio.to_thread(on_news)
                    log(f"  Lo nuevo ya está publicado, a los {dec(minutes())} min")
                    prog.set(lo_nuevo=dbm.now_iso(), mensaje="Renovando fichas viejas…", **news)
                except Exception as e:  # (va todo junto al final)
                    log(f"  No pude publicar lo nuevo antes: {e}")
            results = await asyncio.gather(*jobs)
            stats.update({p.src: p.stats for p in portals})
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
    news = await finish(con, run_id, log, prog, shared, stats)
    stats["minutos"] = minutes()
    if stats.get("sin_ordenar") and status in ("ok", "parcial"):
        status = "parcial"  # (la lista queda como estaba)
        prog.set(error=f"No se pudieron ordenar los avisos ({stats['sin_ordenar']}).")
    if empty:
        n = plural(news["sumados"], "departamento", "departamentos")
        log(f"  Se bajó todo de nuevo: {n}")
    else:
        more = news["sumados"]
        extra = f", {miles(more)} de barrios buscados por primera vez" if more else ""
        log(
            f"  Departamentos: {plural(news['nuevos'], 'nuevo', 'nuevos')}, "
            f"{plural(news['bajas_precio'], 'bajó de precio', 'bajaron de precio')}{extra}"
        )
    dbm.finish_run(con, run_id, status, stats)
    prog.set(
        state="terminado",
        status=status,
        **news,
        minutos=stats["minutos"],
        mensaje={
            "ok": "Actualización terminada",
            "parcial": f"Terminó, pero {unfinished(prog.d['portals'])}",
            "detenida": "Actualización detenida. Lo bajado quedó guardado.",
            "error": "No se pudo completar la actualización",
        }.get(status, status),
    )
    log(f"=== Listo ({status}) en {stats['minutos']} min ===")
    con.close()
    return status


def main(args, on_news=None, mem=None):
    """Busca en los portales (python -m jacaranda buscar).

    Cancelar la corrida en GitHub manda una señal: la búsqueda se
    detiene ordenadamente y lo bajado queda guardado.
    """
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: STOP.set())
    return asyncio.run(amain(args, on_news, mem))
