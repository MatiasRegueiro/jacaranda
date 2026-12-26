"""Arma los archivos que lee la página.

Van a la rama «publicado» del repositorio de datos (privado). La página
los lee con el token de GitHub de cada persona:

- meta.json: datos generales (barrios, características, dólar…).
- lista.json.gz: un renglón por departamento y las estaciones, plazas y
  escuelas a las que apuntan (lo que hay cerca de cada uno).
- buscar.bin.gz: qué departamentos dicen cada palabra (ver palabras.py).
- fichas/XX.json.gz: el detalle de cada departamento, repartido en
  64 archivos según su número (ver ficha_bucket).
- lista-cambios.json.gz, buscar-cambios.json.gz y fichas-cambios/X: lo
  que cambió desde que se publicaron los tres anteriores (ver
  cambios.py). Los dos primeros se arman de nuevo una vez por día; las
  fichas, cuando cambiaron muchas.
- lista-huellas.json.gz y base-huellas.json.gz: para armar los
  anteriores la próxima vez.
- evolucion.json.gz: el m² por barrio a lo largo del tiempo.
- capas.json y capas/*.png: riesgo hídrico, ruido, boliches y delitos.
- jacarandas.json.gz: los jacarandás de la Ciudad (para el mapa).
- colectivos.json.gz y obras.json.gz: las paradas y los edificios en
  construcción.
- geo/*.json: límites de barrios, comunas y partidos.
- eventos.json.gz: lo que hizo la PC en cada corrida (ver eventos.py) y
  su diagnóstico, para la página de Estado.
"""

import gzip
import hashlib
import json
import shutil
from pathlib import Path

from . import cambios, capas, eventos, fotos, geo, historia, lista, palabras, zonaprop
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
from .lugares import COMUNA_DE, is_partido
from .normalizar.caracteristicas import FEATURES

BUCKETS = 64
# Lo que se publica entero (una vez por día; las fichas, cada tanto)
BASE = ("lista.json.gz", "buscar.bin.gz", "base-huellas.json.gz", "fichas/")
# Subir si cambia la forma de las fichas o de las palabras
FORMATO = 2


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


def ad_details(r, n, hist):
    """Lo que muestra la ficha de un aviso.

    r: su fila; n: lo normalizado; hist: [(día, precio, moneda), ...].
    """
    return {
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
        "history": [{"day": d, "price": p, "currency": c} for d, p, c in hist],
        "features": n.get("features") or {},
    }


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
        "comunas": COMUNA_DE,
        "barrios": [b["nombre"] for b in barrios if not b.get("resto") and not b.get("partido")],
        "barrios_resto": [b["nombre"] for b in barrios if b.get("resto")],
        # partidos del Gran Buenos Aires (sus límites, en geo.py)
        "partidos": [b["nombre"] for b in barrios if b.get("partido") and is_partido(b["nombre"])],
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
        # el m² de cada barrio, al día (ver mercado.py)
        "m2_mercado": dbm.meta_get(con, "m2_mercado") or None,
        # tus favoritos de Zonaprop (la página los pasa a tu perfil)
        "zonaprop": zonaprop.for_page(con),
    }


def _write_events(out, con):
    """Lo que hizo la PC en cada corrida y su diagnóstico (Estado)."""
    data = {"eventos": eventos.for_page(con), "diagnostico": dbm.meta_get(con, "diagnostico")}
    _write(out / "eventos.json.gz", data, gz=True)


def publish_meta(out):
    """Solo meta.json, los eventos y las fotos de los favoritos."""
    out = Path(out)
    shutil.rmtree(out, ignore_errors=True)
    con = dbm.connect()
    try:
        _write(out / "meta.json", meta(con, load_config()))
        _write_events(out, con)
    finally:
        con.close()
    fotos.publish(out)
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
        and "buscar.bin.gz" in shas
        and _fichas_ok(actual)
    )


def _fichas_ok(actual):
    """Si las fichas publicadas sirven para mandar solo los cambios."""
    base = actual["base"]
    return bool(
        isinstance(base, dict)
        and base.get("formato") == FORMATO
        and sum(p.startswith("fichas/") for p in actual["shas"]) == base.get("grupos")
    )


def publish(out, log=print, actual=None, whole=True):
    """Escribe los archivos en la carpeta out (se borra antes).

    actual: lo que está publicado ahora (las "huellas", la "base" y los
    "shas": ver estado.py). whole: publicar la lista y las palabras
    enteras; si no, solo lo que cambió (si se puede y no es demasiado).
    Las fichas, enteras solo si cambiaron muchas desde la última vez
    que se subieron así.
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
        fichas = {}

        def ficha(cid, ads):
            fichas[cid] = _json([ad_details(*ad) for ad in ads])

        items, texts = lista.build(con, env, ficha)
        env.save()
        if env.errors:
            log(f"  ({env.errors} departamentos sin datos de lo que hay cerca: falló la cuenta)")
        version = dbm.meta_get(con, "data_version")
        entorno = env.tables()
        prefijos = cambios.tabla_de_prefijos(items)
        indice = {c: i for i, c in enumerate(prefijos)}
        huellas = cambios.calcular(items, entorno, actual["huellas"])
        base = {
            "formato": FORMATO,
            "f": {c: cambios.huella(t) for c, t in fichas.items()},
            "b": {c: cambios.huella(t) for c, t in texts.items()},
        }

        def distintas(k):
            return [c for c, x in base[k].items() if actual["base"][k].get(c) != x]

        nuevas = {"f": [], "b": []}
        enteras = not _fichas_ok(actual)  # las fichas
        if not enteras:
            nuevas["f"] = distintas("f")
            enteras = len(nuevas["f"]) > cambios.FICHAS_MUCHO * len(items)
        whole = whole or enteras or not _base_ok(actual)
        if not whole:
            sha = actual["shas"]["lista.json.gz"]
            desde = next(int(v) for v, s in huellas["bases"].items() if s == sha)
            nuevas["b"] = distintas("b")
            n = max(cambios.cambiados(huellas, desde), len(nuevas["f"]))
            whole = n > cambios.MUCHO * len(items)
        if whole:
            nuevas["b"] = []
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
            (out / "buscar.bin.gz").write_bytes(gzip.compress(palabras.index(texts), 6, mtime=0))
            if enteras:
                nuevas["f"] = []
                groups = {}
                for c, t in fichas.items():
                    groups.setdefault(ficha_bucket(c), {})[c] = t
                for name, parts in groups.items():
                    _write_parts(out / "fichas" / f"{name}.json.gz", parts)
                base["grupos"] = len(groups)
            else:  # (siguen siendo las que se subieron la otra vez)
                base.update(f=actual["base"]["f"], grupos=actual["base"]["grupos"])
            base["lista"] = sha
            _write(out / "base-huellas.json.gz", base, gz=True)
        changed = {}
        for c in nuevas["f"]:
            # (de a 16: uno por la última letra del grupo entero)
            changed.setdefault(ficha_bucket(c)[-1], {})[c] = fichas[c]
        for name, parts in changed.items():
            _write_parts(out / "fichas-cambios" / f"{name}.json.gz", parts)
        if not whole:
            words = {c: " ".join(sorted(palabras.words(texts[c]))) for c in nuevas["b"]}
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
        _write_events(out, con)
    finally:
        con.close()
    fotos.publish(out)
    _write(out / "capas.json", capas.for_page())
    for kind in ("jacarandas", "colectivos", "obras"):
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
    # de lo que ya está publicado, lo que no se armó de nuevo
    stay = () if enteras else ("fichas/",) if whole else BASE
    return tuple(p for p in actual["shas"] if stay and p.startswith(stay))
