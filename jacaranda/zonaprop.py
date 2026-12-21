"""Los favoritos de las cuentas de Zonaprop, en Jacarandá.

Cada perfil de Jacarandá (Matías, Camila…) puede conectar su cuenta de
Zonaprop; la PC de la búsqueda la usa con un perfil de Chrome para esa
cuenta (no el que recorre los portales). Hay dos formas de conectarla:

- con el email y la contraseña («guardar»): la página los cifra con la
  clave pública de la PC (jacaranda/cuenta.js arma el par de claves) y
  la PC los guarda en el Administrador de credenciales de Windows
  (jacaranda/secretos.py). Cuando la sesión de Zonaprop vence, la PC
  vuelve a entrar sola;
- en la PC («entrar»): se abre Chrome y la persona entra en esa ventana
  (sirve también para cuentas de Google). Cuando vence, hay que volver.

En cada búsqueda se leen los favoritos de cada cuenta y:

- se publican para la página (en meta.json, «zonaprop»), que los marca
  como favoritos en el perfil de la cuenta y desmarca los que se sacaron
  en Zonaprop (si la sesión venció, no cambia nada y lo avisa);
- los que Jacarandá no tenía (de otro barrio, fuera del rango de
  precios) se suman a la base y se baja su ficha.

    python -m jacaranda zonaprop {entrar,guardar,leer,salir,clave}

El perfil y lo cifrado llegan en JACARANDA_PERFIL y JACARANDA_CUENTA
(variables de entorno: así no quedan en la línea de comandos).
"""

import asyncio
import functools
import os
import shutil
import time
from datetime import datetime
from urllib.parse import urlsplit

from . import candado, scrape, secretos
from . import db as dbm
from .common import DATA, PKG, Log, load_config, now, now_iso, settings, slugify

ACCOUNTS = DATA / "zonaprop"
OLD_ACCOUNT = DATA / "cuenta-zonaprop"  # la de antes, cuando había una sola
KEY_PROFILE = ACCOUNTS / "_clave"
HOME = "https://www.zonaprop.com.ar/"
# para leer los favoritos alcanza con estar en el sitio: una página
# de texto carga en una décima de segundo (la de inicio, en varios)
LIGHT = HOME + "robots.txt"
# sin sesión muestra el formulario para entrar; después, los favoritos
LOGIN = "https://www.zonaprop.com.ar/panel/actividad/favoritos"
LOGIN_MINUTES = 10
META = "zonaprop"
KEY_META = "zonaprop_clave"  # la clave pública, para la página
KEY_NAME = "Zonaprop/clave"  # (dónde se guarda la privada, en la PC)
# si volver a entrar falló sin respuesta de Zonaprop, en las búsquedas
# se reintenta después de unas horas («Leer ahora» prueba siempre)
RETRY_HOURS = 6
# cuánto se espera a que otra tarea de la PC suelte la cuenta (con dos
# runners, por ejemplo, la búsqueda la está leyendo)
LOCK_WAIT = 180
# una página https cualquiera, sin internet (crypto.subtle pide un
# sitio seguro)
SAFE = "https://jacaranda.invalid/"


def account_dir(perfil):
    """La carpeta del Chrome de la cuenta de ese perfil."""
    return ACCOUNTS / (slugify(perfil) or "perfil")


def _secret(perfil):
    return f"Zonaprop/{perfil}"


def _lock(perfil, log, wait=LOCK_WAIT):
    """El candado del Chrome de la cuenta (no se abre dos veces)."""
    why = f"la cuenta de Zonaprop de {perfil} está en uso"
    return candado.alock(f"zonaprop-{perfil}", wait=wait, log=log, why=why)


def mask(email):
    """El email para mostrar: «ma•••@gmail.com»."""
    user, _, domain = str(email or "").partition("@")
    return f"{user[:2]}•••@{domain}" if domain else "•••"


# ----------------------------------------------------------------------
# Lo guardado (en la base, para la página)
def _cuentas(con):
    data = dbm.meta_get(con, META) or {}
    if "cuentas" in data:
        return data["cuentas"]
    # antes había una sola cuenta, para el perfil elegido en los ajustes
    perfil = (settings().get("zonaprop") or {}).get("perfil")
    return {perfil: data} if data and isinstance(perfil, str) and perfil else {}


def _put(con, perfil, data):
    dbm.meta_set(con, META, {"cuentas": {**_cuentas(con), perfil: data}})
    con.commit()


def _migrate(con):
    """Pasa la cuenta de antes (una sola) a la de su perfil."""
    data = dbm.meta_get(con, META)
    cuentas = _cuentas(con)
    if data is not None and "cuentas" not in data:
        dbm.meta_set(con, META, {"cuentas": cuentas})
        con.commit()
    if OLD_ACCOUNT.is_dir() and len(cuentas) == 1:
        new = account_dir(next(iter(cuentas)))
        if not new.exists():
            new.parent.mkdir(parents=True, exist_ok=True)
            try:
                OLD_ACCOUNT.rename(new)
            except OSError:
                pass  # (algún archivo trabado: se reintenta la próxima vez)


def connected(con, perfil):
    """Si la cuenta de ese perfil está conectada en esta PC."""
    data = _cuentas(con).get(perfil) or {}
    if data.get("estado") == "desconectada":
        return False
    d = account_dir(perfil)
    # (en Windows, borrar el perfil puede dejar algún archivo trabado)
    return bool(data.get("guardada")) or (d.is_dir() and any(d.iterdir()))


def accounts(con):
    """Los perfiles con su cuenta conectada."""
    return [p for p in _cuentas(con) if connected(con, p)]


@functools.cache
def _js(fn):
    """Una función de cuenta.js (o la que lee los favoritos)."""
    if fn == "favoritos":
        code = scrape.EXTRACTORS
        return f"async () => {{\n{code}\n;return await window.__BD.zp.favorites();\n}}"
    code = (PKG / "cuenta.js").read_text(encoding="utf-8")
    return f"async (a) => {{\n{code}\n;return await globalThis.__JZ.{fn}(...a);\n}}"


def _summary(f):
    """Lo que se guarda de cada favorito para la página."""
    return {
        "uid": f"zo:{f['id']}",
        "tipo": f.get("kind"),
        "online": f.get("online"),
        "titulo": f.get("title"),
        "precio": f.get("price"),
        "moneda": f.get("currency"),
        "zona": (f.get("loc_chain") or [None])[0],
        "direccion": f.get("address"),
        "agregado": f.get("added_at"),
    }


def save(con, perfil, res, **extra):
    """Guarda lo leído de la cuenta de un perfil (y lo devuelve).

    Si no se pudo leer, queda la última lista buena con el estado del
    intento: la página no cambia nada hasta que vuelva a leerse bien.
    extra: lo demás que se guarda (el email, si volvió a entrar sola…).
    """
    prev = _cuentas(con).get(perfil) or {}
    st = res.get("status")
    data = {k: prev[k] for k in ("email", "guardada", "auto", "intento") if k in prev}
    data["fecha"] = now_iso()
    if st == "ok":
        data.update(
            estado="ok",
            leidos=data["fecha"],
            favoritos=[_summary(f) for f in res.get("items") or []],
        )
    else:
        data.update(
            estado="sin-sesion" if st in ("sin-sesion", "cerrada") else "error",
            leidos=prev.get("leidos"),
            favoritos=prev.get("favoritos") or [],
        )
        if data["estado"] == "error":
            data["error"] = str(res.get("error") or st or "")[:120]
    if res.get("login"):  # volvió a entrar (sola o con lo que se guardó)
        login = res["login"]
        data["auto"] = {"fecha": data["fecha"], "resultado": login.get("estado")}
        if login.get("error"):
            data["auto"]["error"] = str(login["error"])[:160]
    data.update(extra)
    _put(con, perfil, data)
    return data


def forget(con, perfil):
    """Desconecta la cuenta: borra su Chrome y lo guardado."""
    shutil.rmtree(account_dir(perfil), ignore_errors=True)
    try:
        secretos.delete(_secret(perfil))
    except secretos.SecretError:
        pass  # (si no se pudo borrar, igual no se usa: está desconectada)
    data = {"estado": "desconectada", "fecha": now_iso(), "favoritos": []}
    _put(con, perfil, data)
    return data


def for_page(con):
    """Lo que ve la página: la clave de la PC y cada cuenta."""
    cuentas = {}
    for perfil, data in _cuentas(con).items():
        cuentas[perfil] = data if connected(con, perfil) else {**data, "estado": "desconectada"}
    clave = dbm.meta_get(con, KEY_META)
    if not cuentas and not clave:
        return None
    return {"clave": clave, "cuentas": cuentas}


def add_missing(con, run_id, items):
    """Suma a la base los favoritos que la búsqueda no trae.

    Los que ya están (los encontró la búsqueda en su barrio) no se
    tocan. Los demás quedan como avisos de la búsqueda «favoritos de
    Zonaprop»: se baja su ficha, y siguen mientras estén publicados y
    en favoritos (si no, se dan de baja como cualquier aviso). Los
    emprendimientos enteros no: en Jacarandá están sus unidades.
    Devuelve cuántos se sumaron.
    """
    added = 0
    for f in items:
        if f.get("kind") == "DEVELOPMENT" or not f.get("online"):
            continue
        uid = f"zo:{f['id']}"
        row = con.execute("SELECT active, seg FROM listings WHERE uid=?", (uid,)).fetchone()
        if row and row["active"] and row["seg"] != dbm.FAV_SEG:
            continue
        item = {k: v for k, v in f.items() if k not in ("online", "added_at")}
        with dbm.tx(con):
            dbm.upsert_list_item(con, run_id, item, baseline=True, seg=dbm.FAV_SEG)
        if not row or not row["active"]:
            added += 1
    return added


# ----------------------------------------------------------------------
# La clave de la PC y el email y la contraseña guardados
def has_key(con):
    """Si la PC tiene su par de claves (y la página, la pública)."""
    try:
        return bool(dbm.meta_get(con, KEY_META) and secretos.load(KEY_NAME))
    except secretos.SecretError:
        return False


async def _safe_page(ctx):
    async def fulfill(route):
        await route.fulfill(
            status=200, content_type="text/html", body="<!doctype html><title>.</title>"
        )

    await ctx.route(SAFE + "**", fulfill)
    page = await ctx.new_page()
    await page.goto(SAFE)
    return page


async def make_key(con, cfg, log):
    """Arma el par de claves de la PC (lo hace Chrome).

    Con un candado: si otra tarea de la PC la estaba armando, se usa
    esa (dos claves distintas harían que la página cifre con la otra).
    """
    async with candado.alock("zonaprop-clave", log=log, why="armando la clave de la PC"):
        if has_key(con):
            return
        async with scrape.Browser(cfg, log, profile=KEY_PROFILE) as br:
            page = await _safe_page(br.ctx)
            k = await page.evaluate(_js("clave"), [])
    shutil.rmtree(KEY_PROFILE, ignore_errors=True)
    secretos.save(KEY_NAME, "Jacarandá", k["privada"])
    dbm.meta_set(con, KEY_META, k["publica"])
    con.commit()
    log("Zonaprop: la PC preparó su clave para recibir el email y la contraseña de cada cuenta")


def _hours_since(iso):
    try:
        return (now() - datetime.fromisoformat(iso)).total_seconds() / 3600
    except (TypeError, ValueError):
        return float("inf")


def saved_login(con, perfil, log=None, now_too=False):
    """El (email, contraseña) para volver a entrar solo, o None.

    No se usa si Zonaprop ya los rechazó (hasta que se guarden otros).
    Si el último intento falló hace menos de unas horas, tampoco, salvo
    now_too (cuando alguien tocó «Leer ahora»).
    """
    data = _cuentas(con).get(perfil) or {}
    auto = data.get("auto") or {}
    if not data.get("guardada") or auto.get("resultado") == "rechazada":
        return None
    recent = _hours_since(auto.get("fecha")) < RETRY_HOURS
    if auto.get("resultado") == "error" and recent and not now_too:
        return None
    try:
        return secretos.load(_secret(perfil))
    except secretos.SecretError as e:
        if log:
            log(f"Zonaprop ({perfil}): no pude leer la contraseña guardada ({e})")
        return None


# ----------------------------------------------------------------------
# Chrome: leer, volver a entrar, entrar con la ventana a la vista
async def _favorites(page, tries=3):
    """Lee los favoritos.

    Primero desde una página liviana del sitio; si falla o Zonaprop
    pide una verificación (suele pasar sola en unos segundos), prueba
    de nuevo desde la de inicio.
    """
    res = {}
    for attempt in range(tries):
        if attempt:
            await asyncio.sleep(3 + 2 * attempt)
        try:
            url = HOME if attempt else LIGHT
            await page.goto(url, wait_until="domcontentloaded", timeout=90000)
            res = await page.evaluate(_js("favoritos"))
        except Exception as e:
            res = {"status": "error", "error": str(e).split("\n")[0][:100]}
        if res.get("status") != "error":
            break
    return res


async def read(cfg, log, perfil, creds=None, wait=LOCK_WAIT):
    """Lee los favoritos de la cuenta de un perfil (ventana oculta).

    Si la sesión venció y hay email y contraseña guardados (creds),
    vuelve a entrar con ellos y lee de nuevo.
    """
    async with (
        _lock(perfil, log, wait),
        scrape.Browser(cfg, log, profile=account_dir(perfil)) as br,
    ):
        page = br.ctx.pages[0] if br.ctx.pages else await br.ctx.new_page()
        res = await _favorites(page)
        if res.get("status") == "sin-sesion" and creds:
            login = await page.evaluate(_js("entrar"), list(creds))
            if login.get("estado") == "ok":
                log(f"Zonaprop ({perfil}): la sesión había vencido; la PC volvió a entrar sola")
                res = await _favorites(page)
            res["login"] = login
        return res


async def store(cfg, log, perfil, cifrado):
    """Entra con el email y la contraseña de la página y los guarda.

    Llegan cifrados con la clave pública de la PC; se guardan solo si
    Zonaprop los acepta. Devuelve lo leído (con «login» y el email).
    """
    try:
        key = secretos.load(KEY_NAME)
    except secretos.SecretError as e:
        return {"status": "error", "error": f"no pude leer la clave de la PC ({e})"}
    if not key:
        return {"status": "error", "error": "la PC no tiene su clave: volvé a cargar la página"}
    async with _lock(perfil, log), scrape.Browser(cfg, log, profile=account_dir(perfil)) as br:
        safe = await _safe_page(br.ctx)
        try:
            datos = await safe.evaluate(_js("abrir"), [key[1], cifrado])
        except Exception:
            # (otra clave: se armó una nueva después de abrir la página)
            return {"status": "error", "error": "no pude descifrar el email y la contraseña"}
        finally:
            await safe.close()
        if datos.get("perfil") != perfil or not datos.get("email") or not datos.get("password"):
            return {"status": "error", "error": "los datos no son de este perfil"}
        page = br.ctx.pages[0] if br.ctx.pages else await br.ctx.new_page()
        await page.goto(LIGHT, wait_until="domcontentloaded", timeout=90000)
        login = await page.evaluate(_js("entrar"), [datos["email"], datos["password"]])
        if login.get("estado") != "ok":
            return {"status": "sin-sesion", "login": login}
        secretos.save(_secret(perfil), datos["email"], datos["password"])
        res = await _favorites(page)
        return {**res, "login": login, "email": datos["email"]}


async def login(log, perfil, minutes=LOGIN_MINUTES):
    """Abre Chrome en la PC para entrar a la cuenta y espera.

    La persona escribe su usuario y su contraseña en la ventana; acá
    solo se pregunta cada unos segundos si ya hay favoritos para leer.
    Devuelve lo leído (o "sin-sesion" si no entró a tiempo, "cerrada"
    si cerró la ventana).
    """
    cfg = load_config()
    async with (
        _lock(perfil, log),
        scrape.Browser(cfg, log, profile=account_dir(perfil), visible=True) as br,
    ):
        page = br.ctx.pages[0] if br.ctx.pages else await br.ctx.new_page()
        await page.goto(LOGIN, wait_until="domcontentloaded", timeout=90000)
        await br.front(page)
        log(
            f"Se abrió Chrome en la PC: entrá a la cuenta de Zonaprop de {perfil} en esa "
            f"ventana (tenés {minutes:g} {'minuto' if minutes == 1 else 'minutos'})."
        )
        js, end = _js("favoritos"), time.monotonic() + minutes * 60
        u = urlsplit(LOGIN)
        origin = f"{u.scheme}://{u.netloc}/"
        while time.monotonic() < end:
            # (entrando con Google, por ejemplo, pasa por otras páginas)
            pages = [p for p in br.ctx.pages if p.url.startswith(origin)]
            if not br.ctx.pages:
                return {"status": "cerrada"}
            for p in pages[-1:]:
                try:
                    res = await p.evaluate(js)
                except Exception:
                    res = {}  # cambiando de página
                if res.get("status") == "ok":
                    log("Listo: entraste a tu cuenta de Zonaprop.")
                    await asyncio.sleep(3)  # que vea que entró
                    return res
            await asyncio.sleep(3)
        return {"status": "sin-sesion"}


# ----------------------------------------------------------------------
def _report(log, perfil, data):
    st, who = data["estado"], f"Zonaprop ({perfil})"
    auto = data.get("auto") or {}
    if st == "ok":
        n = len(data["favoritos"])
        log(f"{who}: {n} {'favorito' if n == 1 else 'favoritos'} en la cuenta")
    elif (
        st == "sin-sesion"
        and auto.get("resultado") == "rechazada"
        and auto.get("fecha") == data["fecha"]
    ):
        why = auto.get("error") or "sin detalle"
        log(f"{who}: Zonaprop no aceptó el email y la contraseña guardados ({why})")
    elif st == "sin-sesion":
        log(f"{who}: no hay sesión abierta (o venció); para pasar los favoritos, volvé a conectar")
    else:
        log(f"{who}: no pude leer los favoritos ({data.get('error')})")


async def sync(con, run_id, cfg, log, prog=None):
    """Al empezar una búsqueda: lee los favoritos de cada cuenta."""
    _migrate(con)
    if not has_key(con):
        try:
            await make_key(con, cfg, log)
        except Exception as e:
            log(f"Zonaprop: no pude preparar la clave de la PC ({e.__class__.__name__}: {e})")
    for perfil in accounts(con):
        if prog:
            prog.set(mensaje=f"Leyendo los favoritos de Zonaprop de {perfil}…")
        try:
            # (si otra tarea de la PC la está leyendo, no se la espera)
            res = await read(cfg, log, perfil, saved_login(con, perfil, log), wait=20)
        except candado.BusyError:
            log(f"Zonaprop ({perfil}): la está leyendo otra tarea de la PC; sigo")
            continue
        except Exception as e:
            res = {"status": "error", "error": f"{e.__class__.__name__}: {e}"}
        data = save(con, perfil, res)
        _report(log, perfil, data)
        if data["estado"] == "ok":
            n = add_missing(con, run_id, res.get("items") or [])
            if n:
                log(f"  {n} que Jacarandá no tenía: se suman a esta búsqueda")


def _store_result(con, perfil, res, was_connected):
    """Lo que queda después de «guardar».

    Si Zonaprop no los aceptó, la cuenta sigue como estaba (y se anota
    el intento, para la página).
    """
    login = res.get("login") or {}
    intento = {"fecha": now_iso(), "resultado": login.get("estado") or res.get("status")}
    if login.get("error") or res.get("error"):
        intento["error"] = str(login.get("error") or res.get("error"))[:160]
    if res.get("email"):
        return save(con, perfil, res, email=mask(res["email"]), guardada=True, intento=intento)
    if was_connected:
        data = {**(_cuentas(con).get(perfil) or {}), "intento": intento}
    else:  # la primera vez: no queda conectada
        shutil.rmtree(account_dir(perfil), ignore_errors=True)
        data = {
            "estado": "desconectada",
            "fecha": intento["fecha"],
            "favoritos": [],
            "intento": intento,
        }
    _put(con, perfil, data)
    return data


def run(accion, perfil=None, cifrado=None):
    """Lo que se pide desde la página (o desde la terminal).

    entrar: Chrome a la vista para entrar a mano; guardar: entrar con el
    email y la contraseña que mandó la página; leer: leer los favoritos
    (de todas las cuentas, si no se dice el perfil); salir: desconectar;
    clave: que la PC prepare su clave (si no la tiene).
    """
    log = Log("zonaprop")
    perfil = perfil if perfil is not None else os.environ.get("JACARANDA_PERFIL") or None
    cifrado = cifrado if cifrado is not None else os.environ.get("JACARANDA_CUENTA") or None
    con = dbm.connect()
    try:
        _migrate(con)
        cfg = load_config()
        if accion in ("entrar", "guardar", "salir") and not perfil:
            log("Falta decir de qué perfil es la cuenta.")
            return 2
        if accion == "guardar" and not cifrado:
            log("No llegaron el email y la contraseña.")
            return 2
        if not has_key(con):
            try:
                asyncio.run(make_key(con, cfg, log))
            except Exception as e:
                log(f"No pude preparar la clave de la PC ({e.__class__.__name__}: {e})")
                if accion in ("clave", "guardar"):
                    return 1
        if accion == "clave":
            return 0
        if accion == "salir":
            forget(con, perfil)
            log(f"Listo: se desconectó la cuenta de Zonaprop de {perfil} en esta PC.")
            return 0
        perfiles = [perfil] if perfil else accounts(con)
        if accion == "leer":
            perfiles = [p for p in perfiles if connected(con, p)]
            if not perfiles:
                log("No hay ninguna cuenta de Zonaprop conectada en esta PC.")
                return 1
        ok = True
        for p in perfiles:
            was_connected = connected(con, p)
            try:
                if accion == "entrar":
                    res = asyncio.run(login(log, p))
                elif accion == "guardar":
                    res = asyncio.run(store(cfg, log, p, cifrado))
                else:
                    # pedido a mano: aunque haya fallado hace poco
                    creds = saved_login(con, p, log, now_too=bool(perfil))
                    res = asyncio.run(read(cfg, log, p, creds))
            except candado.BusyError:
                res = {"status": "error", "error": "otra tarea de la PC está usando la cuenta"}
            except Exception as e:
                res = {"status": "error", "error": f"{e.__class__.__name__}: {e}"[:120]}
            if accion == "guardar":
                data = _store_result(con, p, res, was_connected)
                if not res.get("email"):
                    why = data["intento"].get("error") or data["intento"]["resultado"]
                    log(f"Zonaprop ({p}): no se guardaron ({why})")
                    ok = False
                    continue
            else:
                if accion == "entrar" and res.get("status") == "cerrada":
                    log("Se cerró la ventana antes de entrar a la cuenta.")
                elif accion == "entrar" and res.get("status") == "sin-sesion":
                    log("No se entró a la cuenta a tiempo; probá de nuevo.")
                data = save(con, p, res)
            _report(log, p, data)
            ok = ok and data["estado"] == "ok"
        return 0 if ok else 1
    finally:
        con.close()
