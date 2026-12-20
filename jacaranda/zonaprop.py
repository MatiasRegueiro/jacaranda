"""Los favoritos de tu cuenta de Zonaprop, en Jacarandá.

Para leerlos hace falta entrar una vez a la cuenta en la PC de la
búsqueda («python -m jacaranda zonaprop entrar»; lo lanza la página
desde Ajustes): se abre Chrome con un perfil aparte, no el que recorre
los portales, y la persona escribe su usuario y su contraseña en esa
ventana. Jacarandá no los ve ni los guarda: queda la sesión en ese
perfil, como en cualquier Chrome.

En cada búsqueda se leen los favoritos con esa sesión y:

- se publican para la página (en meta.json, «zonaprop»), que los marca
  como favoritos en el perfil elegido y desmarca los que se sacaron en
  Zonaprop (si la sesión venció, no cambia nada y lo avisa);
- los que Jacarandá no tenía (de otro barrio, fuera del rango de
  precios) se suman a la base y se baja su ficha.

    python -m jacaranda zonaprop {entrar,leer,salir}
"""

import asyncio
import functools
import shutil
import time
from urllib.parse import urlsplit

from . import db as dbm
from . import scrape
from .common import DATA, Log, load_config, now_iso, settings

ACCOUNT = DATA / "cuenta-zonaprop"
HOME = "https://www.zonaprop.com.ar/"
# sin sesión muestra el formulario para entrar; después, los favoritos
LOGIN = "https://www.zonaprop.com.ar/panel/actividad/favoritos"
LOGIN_MINUTES = 10
META = "zonaprop"


def connected(con=None):
    """Si hay una sesión guardada en esta PC (y no se desconectó)."""
    if not (ACCOUNT.is_dir() and any(ACCOUNT.iterdir())):
        return False
    # (en Windows, borrar el perfil puede dejar algún archivo trabado)
    return con is None or (dbm.meta_get(con, META) or {}).get("estado") != "desconectada"


@functools.cache
def _favorites_js():
    return "async () => {\n" + scrape.EXTRACTORS + "\n;return await window.__BD.zp.favorites();\n}"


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


def save(con, res):
    """Guarda lo leído para la página (y lo devuelve).

    Si no se pudo leer, queda la última lista buena con el estado del
    intento: la página no cambia nada hasta que vuelva a leerse bien.
    """
    prev = dbm.meta_get(con, META) or {}
    st = res.get("status")
    data = {"fecha": now_iso()}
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
    dbm.meta_set(con, META, data)
    con.commit()
    return data


def forget(con):
    """Desconecta la cuenta: borra su perfil de Chrome y la sesión."""
    shutil.rmtree(ACCOUNT, ignore_errors=True)
    data = {"estado": "desconectada", "fecha": now_iso(), "favoritos": []}
    dbm.meta_set(con, META, data)
    con.commit()
    return data


def for_page(con):
    """Lo que ve la página: lo último leído y a qué perfil se pasa."""
    data = dbm.meta_get(con, META)
    if not data:
        return None
    if not connected(con):
        data = {**data, "estado": "desconectada"}
    perfil = (settings().get("zonaprop") or {}).get("perfil")
    return {**data, "perfil": perfil if isinstance(perfil, str) else None}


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


async def read(cfg, log, tries=3):
    """Lee los favoritos con la sesión guardada (ventana oculta).

    Si la página falla o Zonaprop pide una verificación (suele pasar
    sola en unos segundos), prueba de nuevo.
    """
    async with scrape.Browser(cfg, log, profile=ACCOUNT) as br:
        page = br.ctx.pages[0] if br.ctx.pages else await br.ctx.new_page()
        res = {}
        for attempt in range(tries):
            if attempt:
                await asyncio.sleep(5)
            try:
                await page.goto(HOME, wait_until="domcontentloaded", timeout=90000)
                res = await page.evaluate(_favorites_js())
            except Exception as e:
                res = {"status": "error", "error": str(e).split("\n")[0][:100]}
            if res.get("status") != "error":
                break
        return res


def _report(log, data):
    st = data["estado"]
    if st == "ok":
        n = len(data["favoritos"])
        log(f"Zonaprop: {n} {'favorito' if n == 1 else 'favoritos'} en tu cuenta")
    elif st == "sin-sesion":
        log("Zonaprop: no hay sesión abierta (o venció); para pasar los favoritos, volvé a entrar")
    else:
        log(f"Zonaprop: no pude leer los favoritos ({data.get('error')})")


async def sync(con, run_id, cfg, log):
    """Al empezar una búsqueda: lee los favoritos y suma los nuevos."""
    res = await read(cfg, log)
    data = save(con, res)
    _report(log, data)
    if data["estado"] == "ok":
        n = add_missing(con, run_id, res.get("items") or [])
        if n:
            log(f"  {n} que Jacarandá no tenía: se suman a esta búsqueda")
    return data


async def login(log, minutes=LOGIN_MINUTES):
    """Abre Chrome en la PC para entrar a la cuenta y espera.

    La persona escribe su usuario y su contraseña en la ventana; acá
    solo se pregunta cada unos segundos si ya hay favoritos para leer.
    Devuelve lo leído (o "sin-sesion" si no entró a tiempo, "cerrada"
    si cerró la ventana).
    """
    async with scrape.Browser(load_config(), log, profile=ACCOUNT, visible=True) as br:
        page = br.ctx.pages[0] if br.ctx.pages else await br.ctx.new_page()
        await page.goto(LOGIN, wait_until="domcontentloaded", timeout=90000)
        await br.front(page)
        log(
            "Se abrió Chrome en la PC: entrá a tu cuenta de Zonaprop en esa ventana "
            f"(tenés {minutes:g} {'minuto' if minutes == 1 else 'minutos'})."
        )
        js, end = _favorites_js(), time.monotonic() + minutes * 60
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


def run(accion):
    """Entrar, leer los favoritos o salir (desde la terminal)."""
    log = Log("zonaprop")
    con = dbm.connect()
    try:
        if accion == "salir":
            forget(con)
            log("Listo: se cerró la sesión de Zonaprop en esta PC.")
            return 0
        if accion == "leer" and not connected(con):
            log("No hay una sesión de Zonaprop en esta PC: primero hay que entrar a la cuenta.")
            return 1
        try:
            res = asyncio.run(login(log) if accion == "entrar" else read(load_config(), log))
        except Exception as e:
            res = {"status": "error", "error": f"{e.__class__.__name__}: {e}"[:120]}
        if accion == "entrar" and res.get("status") == "cerrada":
            log("Se cerró la ventana antes de entrar a la cuenta.")
        elif accion == "entrar" and res.get("status") == "sin-sesion":
            log("No se entró a la cuenta a tiempo; probá de nuevo.")
        data = save(con, res)
        _report(log, data)
        return 0 if data["estado"] == "ok" else 1
    finally:
        con.close()
