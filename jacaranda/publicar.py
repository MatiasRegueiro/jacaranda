"""Arma los archivos que lee la página.

Van a la rama «publicado» del repositorio de datos (privado). La página
los lee con el token de GitHub de cada persona:

- meta.json: datos generales (barrios, características, dólar…).
- lista.json.gz: un renglón por departamento y las estaciones, plazas y
  escuelas a las que apuntan (lo que hay cerca de cada uno).
- buscar.json.gz: las palabras de cada departamento, para buscar.
- fichas/XX.json.gz: el detalle de cada departamento, repartido en
  64 archivos según su número (ver ficha_bucket).
- lista-cambios.json.gz, buscar-cambios.json.gz y fichas-cambios/X: lo
  que cambió desde que se publicaron los tres anteriores (ver
  cambios.py). Los tres se arman de nuevo una vez por día.
- lista-huellas.json.gz y base-huellas.json.gz: para armar los
  anteriores la próxima vez.
- evolucion.json.gz: el m² por barrio a lo largo del tiempo.
- capas.json y capas/*.png: riesgo hídrico, ruido, boliches y delitos.
- jacarandas.json.gz: los jacarandás de la Ciudad (para el mapa).
- geo/*.json: límites de barrios, comunas y partidos.
"""

import gzip
import hashlib
import json
import re
import shutil
from pathlib import Path

from . import cambios, capas, geo, historia, lista, zonaprop
from . import db as dbm
from .common import (
    FULL_EVERY_DAYS,
    QUICK_OK,
    SOURCE_LABEL,
    SOURCES,
    load_config,
    miles,
    now_iso,
)
from .normalize import FEATURES, fold

BUCKETS = 64
# Lo que se publica entero una vez por día
BASE = ("lista.json.gz", "buscar.json.gz", "base-huellas.json.gz", "fichas/")
# Subir si cambia la forma de las fichas o de las palabras
FORMATO = 1


def ficha_bucket(cid):
    """Archivo de fichas de un departamento ("00" a "3f").

    FNV-1a de 32 bits sobre el texto en UTF-8: la página hace la misma
    cuenta (datos.js) para saber qué archivo pedir.
    """
    h = 0x811C9DC5
    for b in str(cid).encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return f"{h % BUCKETS:02x}"


def _dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _write(path, data, gz=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    body = _dump(data)
    path.write_bytes(gzip.compress(body, 6, mtime=0) if gz else body)


_PALABRA = re.compile(r"[a-z0-9]+(?:[.,]\d+)*")


def search_words(text):
    """Palabras distintas de un texto, sin mayúsculas, tildes ni signos.

    La página busca las que empiezan con lo que se escribe («balc»
    encuentra «balcón», y «sum» no encuentra «consumo»), así que alcanza
    con cada palabra una vez.
    """
    return " ".join(sorted(set(_PALABRA.findall(fold(text)))))


def listing_details(con, ids):
    """Los avisos de cada departamento, con su historial de precios.

    {departamento: [aviso, ...]}. Solo lo que muestra la ficha de la
    página (de lo normalizado, las características: el resto ya está en
    la lista). Lee la base de una pasada (no un pedido por cada uno).
    """
    want = set(ids)
    groups, hist = {}, {}
    for uid, day, price, currency in con.execute(
        "SELECT uid, day, price, currency FROM prices ORDER BY uid, day"
    ):
        hist.setdefault(uid, []).append({"day": day, "price": price, "currency": currency})
    for r in con.execute(
        "SELECT uid, cluster, source, url, active, norm_json FROM listings ORDER BY rowid"
    ):
        cids = {c for c in (r["cluster"], r["uid"]) if c in want}
        if not cids:
            continue
        n = json.loads(r["norm_json"] or "{}")
        rec = {
            "uid": r["uid"],
            "source": r["source"],
            "label": SOURCE_LABEL.get(r["source"]),
            "url": r["url"],
            "active": r["active"],
            "description": n.get("description"),
            "raw_features": n.get("raw_features"),
            "photos": n.get("photos"),
            "publisher": n.get("publisher"),
            "published_at": n.get("published_at"),
            "price": n.get("price"),
            "currency": n.get("currency"),
            "history": hist.get(r["uid"], []),
            "features": n.get("features") or {},
        }
        for c in cids:
            groups.setdefault(c, []).append(rec)
    return {c: groups.get(c, []) for c in ids}


def meta(con, cfg):
    """Datos generales para la página."""
    last_ok = con.execute(
        "SELECT * FROM runs WHERE status IN ('ok','parcial') ORDER BY id DESC LIMIT 1"
    ).fetchone()
    # la búsqueda completa más vieja de los portales con búsqueda rápida
    # (None: la próxima es completa)
    fulls = [
        dbm.meta_get(con, f"completa_{s}")
        for s in QUICK_OK
        if (cfg.get("portales") or {}).get(s, True)
    ]
    barrios = cfg.get("barrios") or []
    return {
        "features": [{"key": k, "label": lbl, "group": g} for k, lbl, g, *_ in FEATURES],
        "nombre": cfg.get("nombre") or "Jacarandá",
        "comunas": geo.COMUNA_DE,
        "barrios": [b["nombre"] for b in barrios if not b.get("resto") and not b.get("partido")],
        "barrios_resto": [b["nombre"] for b in barrios if b.get("resto")],
        # partidos del Gran Buenos Aires (sus límites, en geo.py)
        "partidos": [
            b["nombre"] for b in barrios if b.get("partido") and geo.is_partido(b["nombre"])
        ],
        "sources": {s: SOURCE_LABEL[s] for s in SOURCES},
        "portales": {s: (cfg.get("portales") or {}).get(s, True) for s in SOURCES},
        "last_ok": dict(last_ok) if last_ok else None,
        "completa": {
            "ultima": None if None in fulls else min(fulls, default=None),
            "cada": FULL_EVERY_DAYS,
        },
        "precio_max": cfg.get("precio_max_usd"),
        "precio_min": cfg.get("precio_min_usd") or None,
        "version": dbm.meta_get(con, "data_version"),
        "publicado": now_iso(),
        "dolar": dbm.meta_get(con, "dolar") or None,
        # año del mapa del delito (de cuándo son los robos y hurtos)
        "delitos_anio": capas.delitos_anio(),
        "uva": dbm.meta_get(con, "uva") or None,
        # tus favoritos de Zonaprop (la página los pasa a tu perfil)
        "zonaprop": zonaprop.for_page(con),
    }


def publish_meta(out):
    """Solo meta.json (cambia al leer los favoritos de Zonaprop)."""
    out = Path(out)
    shutil.rmtree(out, ignore_errors=True)
    con = dbm.connect()
    try:
        _write(out / "meta.json", meta(con, load_config()))
    finally:
        con.close()
    return out


def blob_sha(data):
    """El sha de git de un archivo (es como lo nombra GitHub)."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()


def _json(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def _write_parts(path, parts):
    """Un .json.gz con {clave: texto que ya es JSON}."""
    path.parent.mkdir(parents=True, exist_ok=True)
    body = "{" + ",".join(f"{_json(k)}:{v}" for k, v in parts.items()) + "}"
    path.write_bytes(gzip.compress(body.encode("utf-8"), 6, mtime=0))


def _base_ok(actual):
    """Si lo publicado sirve para mandar solo los cambios."""
    huellas, base, shas = actual["huellas"], actual["base"], actual["shas"]
    return bool(
        huellas
        and isinstance(base, dict)
        and base.get("formato") == FORMATO
        and shas.get("lista.json.gz") in huellas["bases"].values()
        and base.get("lista") == shas.get("lista.json.gz")
        and "buscar.json.gz" in shas
        and sum(p.startswith("fichas/") for p in shas) == base.get("grupos")
    )


def publish(out, log=print, actual=None, whole=True):
    """Escribe los archivos en la carpeta out (se borra antes).

    actual: lo que está publicado ahora (las "huellas", la "base" y los
    "shas": ver estado.py). whole: publicar todo; si no, de la lista,
    las palabras y las fichas, solo lo que cambió (si se puede y no es
    demasiado).
    Devuelve qué archivos de los publicados tienen que quedar.
    """
    out = Path(out)
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    cfg = load_config()
    actual = actual or {"huellas": None, "base": None, "shas": {}}
    con = dbm.connect()
    try:
        env = capas.Layers()
        items, texts = lista.build(con, env)
        if env.errors:
            log(f"  ({env.errors} departamentos sin datos de lo que hay cerca: falló la cuenta)")
        version = dbm.meta_get(con, "data_version")
        entorno = env.tables()
        prefijos = cambios.tabla_de_prefijos(items)
        indice = {c: i for i, c in enumerate(prefijos)}
        fichas = {c: _json(d) for c, d in listing_details(con, [x["id"] for x in items]).items()}
        huellas = cambios.calcular(items, entorno, actual["huellas"])
        base = {
            "formato": FORMATO,
            "f": {c: cambios.huella(t) for c, t in fichas.items()},
            "b": {c: cambios.huella(t) for c, t in texts.items()},
        }
        whole = whole or not _base_ok(actual)
        if not whole:
            sha = actual["shas"]["lista.json.gz"]
            desde = next(int(v) for v, s in huellas["bases"].items() if s == sha)
            nuevas = {
                k: [c for c, x in base[k].items() if actual["base"][k].get(c) != x]
                for k in ("f", "b")
            }
            n = max(cambios.cambiados(huellas, desde), len(nuevas["f"]))
            whole = n > cambios.MUCHO * len(items)
        if whole:
            nuevas = {"f": [], "b": []}
            _write(
                out / "lista.json.gz",
                {
                    "version": version,
                    "ver": huellas["ver"],
                    "items": [cambios.compactar(x, indice) for x in items],
                    "entorno": entorno,
                    "prefijos": prefijos,
                },
                gz=True,
            )
            sha = blob_sha((out / "lista.json.gz").read_bytes())
            huellas["bases"][str(huellas["ver"])] = sha
            words = {c: search_words(t) for c, t in texts.items()}
            _write(out / "buscar.json.gz", {"version": version, "palabras": words}, gz=True)
            groups = {}
            for c, t in fichas.items():
                groups.setdefault(ficha_bucket(c), {})[c] = t
            for name, parts in groups.items():
                _write_parts(out / "fichas" / f"{name}.json.gz", parts)
            base.update(lista=sha, grupos=len(groups))
            _write(out / "base-huellas.json.gz", base, gz=True)
        else:
            changed = {}
            for c in nuevas["f"]:
                # (de a 16: uno por la última letra del grupo entero)
                changed.setdefault(ficha_bucket(c)[-1], {})[c] = fichas[c]
            for name, parts in changed.items():
                _write_parts(out / "fichas-cambios" / f"{name}.json.gz", parts)
            words = {c: search_words(texts[c]) for c in nuevas["b"]}
            _write(out / "buscar-cambios.json.gz", {"palabras": words}, gz=True)
        hubo = cambios.armar(items, entorno, huellas, cambios.elegir_bases(huellas, sha))
        hubo["pone"] = [[v, cambios.compactar(x, indice)] for v, x in hubo["pone"]]
        _write(
            out / "lista-cambios.json.gz",
            {"version": version, "prefijos": prefijos, "fichas": nuevas["f"], **hubo},
            gz=True,
        )
        _write(out / "lista-huellas.json.gz", huellas, gz=True)
        if not whole:
            log(
                f"  Cambió desde la última vez que se subió todo: {miles(n)} de "
                f"{miles(len(items))} departamentos"
            )
        try:
            historia.snapshot(con, items)  # el m² de hoy por barrio, para la evolución
        except Exception as e:
            log(f"  (no pude guardar el m² de hoy: {e})")
        _write(
            out / "evolucion.json.gz",
            {"oficial": historia.load(), "propio": historia.own_history(con)},
            gz=True,
        )
        _write(out / "meta.json", meta(con, cfg))
    finally:
        con.close()
    _write(out / "capas.json", capas.for_page())
    for kind in ("jacarandas", "colectivos"):
        _write(out / f"{kind}.json.gz", capas.puntos(kind), gz=True)
    if capas.ruta("alturas").exists():
        shutil.copytree(capas.ruta("alturas"), out / "alturas")
    for kind in (*capas.NOISE, "delitos"):
        png = capas.ruta(kind + ".png")
        if png.exists():
            (out / "capas").mkdir(exist_ok=True)
            shutil.copyfile(png, out / "capas" / png.name)
    for kind in geo.URLS:
        gj = geo.simplified(kind)
        if gj is not None:
            _write(out / "geo" / f"{kind}.json", gj)
    size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file()) / 1e6
    mb = f"{size:.1f}".replace(".", ",")
    log(f"  Para publicar: {miles(len(items))} departamentos, {mb} MB")
    return () if whole else tuple(p for p in actual["shas"] if p.startswith(BASE))
