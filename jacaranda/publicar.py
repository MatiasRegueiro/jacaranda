"""Arma los archivos que lee la página.

Van a la rama «publicado» del repositorio de datos (privado). La página
los lee con el token de GitHub de cada persona:

- meta.json: datos generales (barrios, características, dólar…).
- lista.json.gz: un renglón por departamento y las estaciones, plazas y
  escuelas a las que apuntan (lo que hay cerca de cada uno).
- lista-cambios.json.gz: lo que cambió en las últimas publicaciones,
  para no bajar la lista entera cada vez (ver cambios.py).
- lista-huellas.json.gz: para armar el anterior la próxima vez.
- buscar.json.gz: las palabras de cada departamento, para buscar.
- fichas/XX.json.gz: el detalle de cada departamento, repartido en
  64 archivos según su número (ver ficha_bucket).
- evolucion.json.gz: el m² por barrio a lo largo del tiempo.
- capas.json y capas/*.png: riesgo hídrico, ruido, boliches y delitos.
- jacarandas.json.gz: los jacarandás de la Ciudad (para el mapa).
- geo/*.json: límites de barrios, comunas y partidos.
"""

import gzip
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


def publish(out, log=print, previo=None, lista_previa=None):
    """Escribe todo en la carpeta out (se borra antes).

    previo y lista_previa: las huellas y el sha de la lista publicadas
    la vez anterior, para armar lista-cambios.json.gz.
    """
    out = Path(out)
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    cfg = load_config()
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
        _write(
            out / "lista.json.gz",
            {
                "version": version,
                "items": [cambios.compactar(x, indice) for x in items],
                "entorno": entorno,
                "prefijos": prefijos,
            },
            gz=True,
        )
        huellas, hubo = cambios.calcular(items, entorno, previo, lista_previa)
        _write(out / "lista-huellas.json.gz", huellas, gz=True)
        if hubo:
            hubo["pone"] = [[v, cambios.compactar(x, indice)] for v, x in hubo["pone"]]
            _write(
                out / "lista-cambios.json.gz",
                {"version": version, "prefijos": prefijos, **hubo},
                gz=True,
            )
            log(f"  Cambios desde las últimas publicaciones: {len(hubo['pone'])} departamentos")
        _write(
            out / "buscar.json.gz",
            {"version": version, "palabras": {c: search_words(t) for c, t in texts.items()}},
            gz=True,
        )
        buckets = {}
        for cid, detail in listing_details(con, [x["id"] for x in items]).items():
            buckets.setdefault(ficha_bucket(cid), {})[cid] = detail
        for name, data in buckets.items():
            _write(out / "fichas" / f"{name}.json.gz", data, gz=True)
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
    log(f"  Publicado: {miles(len(items))} departamentos, {mb} MB")
    return out
