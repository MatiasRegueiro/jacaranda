"""Las fotos de los favoritos, para el PDF que se descarga en la página.

Los portales dejan ver sus fotos desde otro sitio, pero no leerlas: la
página no puede ponerlas en un PDF. Las baja la PC (Chrome, desde el
servidor de cada portal), achicadas: seis distintas por departamento.
Quedan en la carpeta de datos y se publican en fotos/ con lo demás, en
el repositorio privado.

Se bajan una vez: al leer los favoritos de Zonaprop (cada hora y al
abrir la página) y al terminar cada búsqueda, solo las que faltan. Las
de los que dejan de ser favoritos se borran.
"""

import asyncio
import functools
import gzip
import json
import re
import shutil
from collections import defaultdict
from datetime import datetime
from urllib.parse import urlsplit

from . import candado, perfiles, scrape
from . import db as dbm
from .common import DATA, PKG, now, now_iso

FOLDER = DATA / "fotos"
CHROME = DATA / "fotos-chrome"  # (se borra al terminar)
EACH = 6  # fotos por departamento
TRIES = 14  # las que se prueban, si algunas ya no están o se repiten
SIDE = 600  # píxeles del lado más largo: en la hoja, unos 250 por pulgada
QUALITY = 0.74
# hasta cuántos puntos de la huella cambian en la misma foto, achicada o
# comprimida por otro portal
SAME = 6
# favoritos con fotos preparadas, entre todos los perfiles
MOST = 250
# un portal que no las da tantas veces seguidas: no se insiste
GIVE_UP = 25
# si no se pudo bajar ninguna, cada cuánto se vuelve a probar
RETRY_HOURS = 20


def file_name(cid):
    """El archivo de un departamento (la página usa el mismo)."""
    return re.sub(r"[^\w.-]", "-", cid, flags=re.ASCII) + ".json.gz"


def favorites(con):
    """Los uid marcados como favoritos: en la página o en Zonaprop."""
    if perfiles.all_read():
        dbm.sync_marks(con, perfiles.marks_by_profile())
    uids = [r[0] for r in con.execute("SELECT DISTINCT uid FROM marks WHERE fav=1 ORDER BY uid")]
    for cuenta in ((dbm.meta_get(con, "zonaprop") or {}).get("cuentas") or {}).values():
        if cuenta.get("estado") != "desconectada":
            uids += [f["uid"] for f in cuenta.get("favoritos") or []]
    return list(dict.fromkeys(uids))


def order(ads):
    """Las fotos a probar, en orden: ads = [las fotos de cada aviso].

    Del aviso que más tiene, seis repartidas (las primeras suelen ser
    todas del mismo ambiente; la última, un plano o un logo); después,
    las demás.
    """
    ads = sorted(ads, key=len, reverse=True)
    first = ads[0] if ads else []
    spread = [first[i * len(first) // EACH] for i in range(EACH)] if len(first) > EACH else first
    out = {}
    for url in (*spread, *(u for ad in ads for u in ad)):
        clean = re.sub(r"[?#].*$", "", url)
        if clean.startswith("https://"):
            out.setdefault(clean, None)
    return list(out)


def wanted(con):
    """{departamento: las fotos a probar} de los favoritos."""
    groups = defaultdict(list)
    for uid in favorites(con):
        row = con.execute("SELECT cluster FROM listings WHERE uid=?", (uid,)).fetchone()
        if not row or (row[0] or uid) in groups:
            continue
        cid = row[0] or uid
        for r in con.execute(
            "SELECT norm_json FROM listings WHERE (cluster=? OR uid=?) AND norm_json IS NOT NULL "
            "ORDER BY active DESC, uid",
            (cid, cid),
        ):
            groups[cid].append(dbm.load(r[0]).get("photos") or [])
        if len(groups) >= MOST:
            break
    return {cid: order(ads) for cid, ads in groups.items()}


def _read(path):
    try:
        return json.loads(gzip.decompress(path.read_bytes()))
    except OSError, ValueError, EOFError:
        return None


def ready(path, urls):
    """Si lo que hay guardado sirve (y no hace falta bajarlas)."""
    have = _read(path)
    if not have:
        return False
    if any(f["url"] not in urls for f in have["fotos"]):
        return False  # el aviso las cambió
    if len(have["fotos"]) >= min(EACH, len(urls)) or have["probadas"] == urls[:TRIES]:
        return bool(have["fotos"]) or _hours(have["fecha"]) < RETRY_HOURS
    return False


def _hours(iso):
    return (now() - datetime.fromisoformat(iso)).total_seconds() / 3600


@functools.cache
def _js():
    code = (PKG / "fotos.js").read_text(encoding="utf-8")
    return f"async (a) => {{\n{code}\n;return await globalThis.__JF.foto(a);\n}}"


class Reader:
    """Baja fotos con Chrome, con una pestaña en cada servidor."""

    def __init__(self, br):
        """br: el navegador, ya abierto."""
        self.br = br
        self.pages = {}
        self.failed = defaultdict(int)

    async def _open(self, url):
        """Una pestaña del servidor de esa foto (abre la foto misma)."""
        host = urlsplit(url).netloc
        if host in self.pages or self.failed[host] >= GIVE_UP:
            return
        page = await self.br.ctx.new_page()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            self.pages[host] = page
        except Exception:
            self.failed[host] += 1
            await page.close()

    async def photo(self, url):
        """Una foto achicada, o None si no se pudo bajar."""
        host = urlsplit(url).netloc
        if host not in self.pages or self.failed[host] >= GIVE_UP:
            return None
        arg = {"url": url, "lado": SIDE, "calidad": QUALITY}
        try:
            res = await asyncio.wait_for(self.pages[host].evaluate(_js(), arg), 40)
        except Exception as e:
            res = {"error": str(e)[:100]}
        if res.get("error"):
            self.failed[host] += 1
            return None
        self.failed[host] = 0
        return {"url": url, **res}

    async def home(self, urls):
        """Hasta seis fotos distintas de un departamento."""
        out, todo = [], urls[:TRIES]
        while todo and len(out) < EACH:
            n = EACH - len(out)
            batch, todo = todo[:n], todo[n:]
            for u in batch:
                await self._open(u)
            for f in await asyncio.gather(*map(self.photo, batch)):
                if f and all(distance(f["huella"], o["huella"]) > SAME for o in out):
                    out.append(f)
        return out


def distance(a, b):
    """En cuántos puntos difieren dos huellas."""
    return sum(x != y for x, y in zip(a, b, strict=True))


async def _download(cfg, log, todo):
    n = 0
    async with scrape.Browser(cfg, log, profile=CHROME) as br:
        reader = Reader(br)
        for cid, urls in todo.items():
            fotos = await reader.home(urls)
            data = {
                "fecha": now_iso(),
                "probadas": urls[:TRIES],
                "fotos": [{k: f[k] for k in ("url", "w", "h", "jpg")} for f in fotos],
            }
            body = json.dumps(data, separators=(",", ":")).encode()
            (FOLDER / file_name(cid)).write_bytes(gzip.compress(body, 6, mtime=0))
            n += len(fotos)
    return n


def update(con, cfg, log=print):
    """Baja las fotos que faltan y borra las que ya no van."""
    with candado.lock("fotos", wait=300, log=log, why="está bajando fotos"):
        want = wanted(con)
        FOLDER.mkdir(parents=True, exist_ok=True)
        names = {file_name(cid) for cid in want}
        for f in FOLDER.iterdir() if want else ():  # (vacía: recién se borró todo)
            if f.name not in names:
                f.unlink(missing_ok=True)
        todo = {c: u for c, u in want.items() if u and not ready(FOLDER / file_name(c), u)}
        if not todo:
            return 0
        try:
            n = asyncio.run(_download(cfg, log, todo))
        finally:
            shutil.rmtree(CHROME, ignore_errors=True)
        what = "un favorito" if len(todo) == 1 else f"{len(todo)} favoritos"
        log(f"Fotos para el PDF: {n} de {what}")
        return n


def try_update(con, cfg, log=print):
    """Como update; si falla, lo anota y sigue (no frena lo demás)."""
    try:
        return update(con, cfg, log)
    except Exception as e:
        log(f"No pude bajar las fotos para el PDF ({e.__class__.__name__}: {e})")
        return 0


def publish(out):
    """Copia a la carpeta para publicar las que hay."""
    for f in FOLDER.glob("*.json.gz"):
        (out / "fotos").mkdir(parents=True, exist_ok=True)
        shutil.copyfile(f, out / "fotos" / f.name)
