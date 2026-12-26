"""La base de Jacarandá y lo publicado, guardados en GitHub.

- traer: si en esta compu no hay base, baja la última copia guardada.
- guardar: sube una copia comprimida de la base a la versión «estado»
  (Releases) y deja solo las 3 más nuevas. Una por semana, o cuando se
  pide desde Ajustes («copia» en datos/ajustes.json: cuándo se pidió).
- publicar: arma los archivos de la página y los deja en la rama
  «publicado», en un solo commit sin historia (así el repositorio no
  crece con cada búsqueda). Se suben solo los que cambiaron.

Todo con la API de GitHub: anda igual en Windows y en Linux, sin git.
"""

import gzip
import json
import tarfile
import tempfile
import threading
import time
from base64 import b64decode, b64encode
from compression import zstd
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from . import cambios, candado, capas, eventos, publicar
from . import db as dbm
from .common import DATA, DB_PATH, now, settings
from .gh import GitHubError

TAG = "estado"
PREFIX = "estado-"
KEEP = 3
BRANCH = "publicado"
# Cómo se comprime la copia: buscando lo que se repite en 128 MB (la
# descripción de un aviso está también en su ficha y en otros portales)
ZSTD = {
    zstd.CompressionParameter.compression_level: 9,
    zstd.CompressionParameter.window_log: 27,
    zstd.CompressionParameter.enable_long_distance_matching: 1,
}
# Cuántos archivos se suben a la vez, y segundos entre que empieza uno y
# el siguiente: GitHub acepta unos 80 pedidos de estos por minuto
BLOBS_AT_ONCE = 3
BLOB_PAUSE = 0.8
# lo más que se espera a que otra tarea de la PC termine de publicar
PUBLISH_WAIT = 900


def _release(gh, create=False):
    try:
        return gh.call("GET", f"/releases/tags/{TAG}")
    except GitHubError as e:
        if e.status != 404 or not create:
            if e.status == 404:
                return None
            raise
    return gh.call(
        "POST",
        "/releases",
        {
            "tag_name": TAG,
            "target_commitish": "main",
            "name": "Estado de Jacarandá",
            "body": "Copias de la base de avisos (las 3 más nuevas). No borrar.",
            "make_latest": "false",
        },
    )


def _copies(release):
    """Copias guardadas, de la más nueva a la más vieja."""
    assets = [a for a in (release or {}).get("assets", []) if a["name"].startswith(PREFIX)]
    return sorted(assets, key=lambda a: a["created_at"], reverse=True)


def traer(gh, log=print):
    """Baja la última copia, si en esta compu no hay base."""
    if DB_PATH.exists():
        return False
    copies = _copies(_release(gh))
    if not copies:
        log("No hay copias guardadas: la búsqueda empieza de cero.")
        return False
    last = copies[0]
    log(f"Bajando la base guardada ({last['name']}, {last['size'] / 1e6:.0f} MB)…")
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / last["name"]
        gh.download_asset(last["id"], f)
        # (las de antes de diciembre de 2026 son .gz)
        opener = zstd.open if f.suffix == ".zst" else gzip.open
        with opener(f, "rb") as z, tarfile.open(fileobj=z, mode="r|") as tar:
            tar.extractall(DATA, filter="data")  # nada fuera de la carpeta
    return True


def _pedida(last):
    """Si desde Ajustes se pidió una copia después de la última."""
    try:
        return datetime.fromisoformat(str(settings().get("copia"))) > last
    except TypeError, ValueError:
        return False


def guardar(gh, log=print, every_days=0):
    """Sube una copia de la base.

    Si pasaron every_days o más desde la última, o se pidió una.
    """
    if not DB_PATH.exists():
        log("No hay base para guardar.")
        return False
    release = _release(gh, create=True)
    copies = _copies(release)
    if copies and every_days:
        last = datetime.fromisoformat(copies[0]["created_at"])
        days = (datetime.now(last.tzinfo) - last).total_seconds() / 86400
        if days < every_days and not _pedida(last):
            log(f"Copia de la base: hay una de hace {days:.0f} días, no hace falta otra.")
            return False
    name = f"{PREFIX}{now():%Y%m%d-%H%M}.tar.zst"
    with tempfile.TemporaryDirectory() as tmp:
        snap = Path(tmp) / "buscador.db"
        con = dbm.connect()
        try:
            dbm.copy_to(con, snap)
        finally:
            con.close()
        pack = Path(tmp) / name
        with (
            zstd.open(pack, "wb", options=ZSTD) as z,
            tarfile.open(fileobj=z, mode="w|") as tar,
        ):
            tar.add(snap, arcname="buscador.db")
            if (DATA / "geo").is_dir():
                # (menos lo que se calcula de nuevo)
                tar.add(
                    DATA / "geo",
                    arcname="geo",
                    filter=lambda f: None if f.name.endswith(capas.CACHE_FILE) else f,
                )
        size = pack.stat().st_size / 1e6
        log(f"Subiendo una copia de la base ({size:.0f} MB)…")
        gh.upload_asset(release["id"], name, pack)
    for old in _copies(gh.call("GET", f"/releases/{release['id']}"))[KEEP:]:
        gh.call("DELETE", f"/releases/assets/{old['id']}")
    log("Copia de la base guardada.")
    return True


def _current(gh, current, log):
    """Lo publicado ahora: sus huellas y el sha de cada archivo.

    Para publicar solo lo que cambió (ver cambios.py). Si no se puede
    leer, se publica todo.
    """
    tree = (current or {}).get("tree", [])
    shas = {x["path"]: x["sha"] for x in tree if x.get("type") == "blob"}

    def read(path):
        if path not in shas:
            return None
        try:
            blob = gh.call("GET", f"/git/blobs/{shas[path]}")
            return json.loads(gzip.decompress(b64decode(blob["content"])))
        except (GitHubError, OSError, ValueError, KeyError, TypeError) as e:
            log(f"  (no pude leer {path}: {e}; se publica todo)")
            return None

    huellas = cambios.leer_previo(read("lista-huellas.json.gz"), shas.get("lista.json.gz"))
    return {"huellas": huellas, "base": read("base-huellas.json.gz"), "shas": shas}


def publish(gh, log=print, only_meta=False, whole=False):
    """Arma los archivos de la página y los sube a «publicado».

    only_meta: solo meta.json, los eventos y las fotos de los favoritos;
    lo demás queda como está (si todavía no hay nada publicado, se
    publica todo). whole: todo, y no solo lo que
    cambió desde la última vez así. Con un candado: si otra tarea
    de la PC está publicando, se espera y se arma después (con lo de
    las dos), para que la última no borre lo de la otra.
    """
    if not DB_PATH.exists():
        log("No hay base: no hay nada para publicar.")
        return False
    with candado.lock("publicar", wait=PUBLISH_WAIT, log=log, why="está publicando"):
        return _publish(gh, log, only_meta, whole)


def _upload(gh, files):
    """Sube esos archivos, de a varios. Devuelve el sha de cada uno."""
    turn = threading.Lock()
    after = 0.0

    def one(path):
        nonlocal after
        content = b64encode(path.read_bytes()).decode()
        with turn:  # (esperan su turno de a uno)
            time.sleep(max(0, after - time.monotonic()))
            after = time.monotonic() + BLOB_PAUSE
        body = {"content": content, "encoding": "base64"}
        return gh.call("POST", "/git/blobs", body)["sha"]

    with ThreadPoolExecutor(BLOBS_AT_ONCE) as pool:
        # (si uno falla, los que no empezaron no se suben)
        return list(pool.map(one, files))


def _publish(gh, log, only_meta, whole):
    t0, retries = time.monotonic(), getattr(gh, "retries", 0)
    with tempfile.TemporaryDirectory() as tmp:
        try:
            current = gh.call("GET", f"/git/trees/{BRANCH}?recursive=1")
            have = {x["sha"] for x in current["tree"] if x.get("type") == "blob"}
        except GitHubError as e:
            if e.status not in (404, 409):
                raise
            current, have = None, set()
        out, keep = Path(tmp) / "publicado", ()
        if only_meta and current:
            publicar.publish_meta(out)
        else:
            only_meta = False
            actual = _current(gh, current, log)
            keep = publicar.publish(out, log, actual, whole)
        entries = [
            {"path": p, "mode": "100644", "type": "blob", "sha": actual["shas"][p]} for p in keep
        ]
        files = {f: publicar.blob_sha(f.read_bytes()) for f in out.rglob("*") if f.is_file()}
        new = sorted(f for f, sha in files.items() if sha not in have)
        size = sum(f.stat().st_size for f in new)
        files.update(zip(new, _upload(gh, new), strict=True))
        entries += [
            {
                "path": f.relative_to(out).as_posix(),
                "mode": "100644",
                "type": "blob",
                "sha": sha,
            }
            for f, sha in sorted(files.items())
        ]
    # (con base_tree, lo que no se manda queda como estaba: las fotos de
    # los que ya no son favoritos se sacan con sha vacío)
    base = {"base_tree": current["sha"]} if only_meta else {}
    if only_meta:
        stay = {e["path"] for e in entries}
        entries += [
            {"path": x["path"], "mode": "100644", "type": "blob", "sha": None}
            for x in current["tree"]
            if x.get("type") == "blob"
            and x.get("path", "").startswith("fotos/")
            and x["path"] not in stay
        ]
    tree_sha = gh.call("POST", "/git/trees", {"tree": entries, **base})["sha"]
    commit = gh.call(
        "POST", "/git/commits", {"message": "Datos publicados", "tree": tree_sha, "parents": []}
    )["sha"]
    try:
        gh.call("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": commit, "force": True})
    except GitHubError as e:
        if e.status not in (404, 422):
            raise
        gh.call("POST", "/git/refs", {"ref": f"refs/heads/{BRANCH}", "sha": commit})
    mb = f"{size / 1e6:.1f}".replace(".", ",")
    secs = round(time.monotonic() - t0)
    what = (
        f"solo los favoritos; subidos {len(new)}, {mb} MB"
        if only_meta
        else f"{len(entries)} archivos; subidos {len(new)}, {mb} MB"
    )
    again = getattr(gh, "retries", 0) - retries
    log(
        f"Publicado para la página ({what}) en {secs} s"
        + (f", con {again} pedidos repetidos" if again else "")
        + "."
    )
    eventos.add(
        "publicado",
        {
            "archivos": len(new),
            "mb": round(size / 1e6, 1),
            "segundos": secs,
            "repetidos": again,
            "favoritos": only_meta,
        },
    )
    return True
