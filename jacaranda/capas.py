"""Capas del entorno con datos oficiales.

Vienen de Buenos Aires Data:

- Áreas de prevención de riesgo hídrico del Código Urbanístico (plano
  7.2.8.3.1)
- Sitios pasibles de anegamiento por precipitación (2019)
- Arroyos entubados y conductos pluviales
- Mapa de ruido 2025 (día y noche; tránsito y trenes)
- Locales bailables inscriptos en el registro de la Ciudad
- Mapa del delito: robos y hurtos denunciados en el último año publicado
- Lo que hay cerca (cerca.py): estaciones, paradas de colectivo, plazas,
  escuelas y arbolado; las escuelas de Vicente López y San Isidro, del
  catálogo de la Provincia
- Los edificios en construcción (obras.py)
- La altura de los edificios, para la sombra (alturas.py)

Se bajan una vez a data/geo (y se renuevan cada tanto), se procesan acá
y la página las usa para marcar cada departamento y para dibujar las
capas en el mapa.
"""

import csv
import hashlib
import io
import json
import math
import re
import struct
import time
import zlib
from array import array
from bisect import bisect_left
from datetime import datetime
from itertools import pairwise
from pathlib import Path
from urllib.error import HTTPError, URLError

from . import alturas, cerca, geo, geom, obras
from .common import (
    fold,
    now,
    now_iso,
    open_url,
    read_json,
    read_url,
    to_float,
    write_file,
    write_json,
)
from .geom import (
    KX,
    KY,
    LAT0,
    LAT1,
    LON0,
    LON1,
    bbox,
    gkba_to_lnglat,
    in_polys,
    meters,
    polygons,
    rnd,
    seg_dist,
    wkt_lines,
    wkt_polygons,
)

CDN = "https://cdn.buenosaires.gob.ar/datosabiertos/datasets/"
URLS = {
    "riesgo": CDN + "secretaria-de-desarrollo-urbano/riesgo-hidrico/riesgo-hidrico.geojson",
    "anegamiento": CDN + "ministerio-de-justicia-y-seguridad/sitios-posibles-anegamiento/"
    "sitios-pasibles-de-anegamiento-por-precipitacion-2019.csv",
    "arroyos": CDN + "secretaria-de-desarrollo-urbano/arroyos/arroyos_y_tuneles.csv",
    "boliches": CDN + "agencia-gubernamental-de-control/locales-bailables/locales_bailables.csv",
    "ruido_diurno": CDN
    + "agencia-de-proteccion-ambiental/mapa-ruido/medicion_de_ruido_diurno.geojson",
    "ruido_nocturno": CDN
    + "agencia-de-proteccion-ambiental/mapa-ruido/medicion_de_ruido_nocturno.geojson",
    "subte": CDN + "sbase/subte-estaciones/estaciones_de_subte.csv",
    "premetro": CDN + "sbase/premetro/estaciones_de_premetro.geojson",
    "metrobus": CDN + "transporte-y-obras-publicas/metrobus/estaciones-de-metrobus.csv",
    "trenes": CDN
    + "transporte-y-obras-publicas/estaciones-ferrocarril/estaciones_ferroviarias.csv",
    "colectivos": CDN
    + "transporte-y-obras-publicas/colectivos-paradas/paradas-de-colectivo.geojson",
    "verdes": CDN + "secretaria-de-desarrollo-urbano/espacios-verdes/espacio_verde_publico.csv",
    "escuelas": CDN
    + "ministerio-de-educacion/establecimientos-educativos/padron-establecimientos.csv",
    # cambia de nombre al actualizarse: se busca en el catálogo
    "escuelas_pba": "https://catalogo.datos.gba.gob.ar/api/3/action/package_show"
    "?id=establecimientos-educativos",
    "delitos": CDN + "ministerio-de-justicia-y-seguridad/delitos/delitos_{anio}.csv",
    "obras": CDN + "agencia-gubernamental-de-control/obras-iniciadas/obras_iniciadas.csv",
    "arbolado": CDN
    + "atencion-ciudadana/arbolado-publico-lineal/arbolado-publico-lineal-2017-2018.csv",
    "alturas": CDN + "secretaria-de-desarrollo-urbano/tejido-urbano/tejido.geojson",
    "arbolado_ev": CDN + "ministerio-de-espacio-publico-e-higiene-urbana/arbolado-espacios-verdes/"
    "arbolado-en-espacios-verdes.csv",
}
MAX_AGE_DAYS = {
    "riesgo": 180,
    "anegamiento": 180,
    "arroyos": 180,
    "boliches": 30,
    "ruido_diurno": 120,
    "ruido_nocturno": 120,
    "estaciones": 90,
    "verdes": 180,
    "escuelas": 90,
    "delitos": 30,  # el año nuevo se publica a mitad de año
    "obras": 15,  # se publica todos los meses
    "jacarandas": 365,
    "colectivos": 365,
    "alturas": 3650,  # datos hasta 2021: no cambia más
}
# Versión de cómo se arma cada capa (1 si no figura): al subirla, la
# próxima búsqueda la rehace (aunque no esté vieja o haya fallado)
VERSIONS = {
    "boliches": 2,
    "estaciones": 2,
    "verdes": 2,
    "escuelas": 2,
    "jacarandas": 2,
    "delitos": 2,
}
RETRY_AFTER_HOURS = 3  # si una capa falla, no se reintenta antes
RETRY_LATER = {"alturas": 24 * 7}  # las muy pesadas esperan más
NOISE = ("ruido_diurno", "ruido_nocturno")
VECTOR_FILE = "capas.json"
# Lo que hay alrededor de cada punto, para no calcularlo en cada
# publicación (ver Layers.save)
CACHE_FILE = "entorno.json"

# Grilla del mapa de ruido: celdas de ~20 m sobre toda la Ciudad (fila 0
# = norte)
DLON, DLAT = 0.00022, 0.00018
W = round((LON1 - LON0) / DLON)
H = round((LAT1 - LAT0) / DLAT)

BOLICHE_RADIO = 300  # m: "boliches cerca"
ARROYO_RADIO = 200  # m: se menciona el arroyo entubado más cercano


def _dir():
    return geo.GEO_DIR


def ruta(name):
    """El archivo de una capa, en data/geo."""
    return _dir() / name


# ----------------------------------------------------------------------
# Descargas
# ----------------------------------------------------------------------
RETRY_WAIT = (20, 60)  # segundos antes de cada reintento


def _retrying(fn, *args, **kwargs):
    """Llama a fn y, si el servidor está ocupado o se corta, reintenta.

    El servidor de datos de la Ciudad a veces contesta 503 después de
    varias descargas seguidas: esperar un rato alcanza.
    """
    for wait in (*RETRY_WAIT, None):
        try:
            return fn(*args, **kwargs)
        except HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or wait is None:
                raise
        except URLError, TimeoutError, ConnectionError:
            if wait is None:
                raise
        time.sleep(wait)
    return None  # no llega: el último intento devuelve o levanta


def _download_text(url, timeout=120, big=False):
    """Baja un texto (big: a disco primero; read_url corta en 60 MB)."""
    if big:
        tmp = ruta("_descarga.tmp")  # siempre el mismo: si se corta, la próxima vez se pisa
        try:
            _retrying(_download_file, url, tmp, timeout=timeout)
            raw = tmp.read_bytes()
        finally:
            tmp.unlink(missing_ok=True)
    else:
        raw = _retrying(read_url, url, timeout=timeout)
    for enc in ("utf-8-sig", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def _download_file(url, dest, timeout=300, max_bytes=600_000_000):
    """Baja un archivo grande directo a disco (el de ruido, 100 MB)."""
    size = 0
    with (
        open_url(url, timeout=timeout) as r,
        Path(dest).open("wb") as f,
    ):
        while chunk := r.read(1 << 20):
            size += len(chunk)
            if size > max_bytes:
                raise ValueError(f"Archivo demasiado grande: {url}")
            f.write(chunk)


# ----------------------------------------------------------------------
# Procesamiento de cada capa
# ----------------------------------------------------------------------
def build_riesgo(text):
    """Áreas de riesgo hídrico, desde el GeoJSON oficial."""
    gj = json.loads(text)
    out = []
    for f in gj.get("features", []):
        conv = [
            [[list(gkba_to_lnglat(x, y)) for x, y, *_ in ring] for ring in poly]
            for poly in polygons(f.get("geometry"))
            if poly
        ]
        conv = [p for p in conv if p and len(p[0]) >= 3]
        if conv:
            out.append({"p": rnd(conv), "b": rnd(bbox(conv))})
    return out


def build_anegamiento(text):
    """Sitios con anegamiento, desde el CSV oficial."""
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        wkt = row.get("WKT") or row.get("wkt") or ""
        polys = wkt_polygons(wkt) if "POLYGON" in wkt.upper() else []
        if polys:
            critico = "crit" in fold(row.get("Clasif"))
            out.append({"p": rnd(polys), "b": rnd(bbox(polys)), "c": "c" if critico else "m"})
    return out


def build_arroyos(text):
    """Arroyos entubados, desde el CSV oficial."""
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        lines = [ln for ln in wkt_lines(row.get("geometry") or "") if len(ln) >= 2]
        if lines:
            out.append(
                {
                    "n": (row.get("nombre") or "").strip(),
                    "t": (row.get("tipo") or "").strip(),
                    "l": rnd(lines),
                }
            )
    return out


_ACTIVO = re.compile(r"^(renovad[oa]|inscripcion)\s+(\d{4})")
# Calles mal escritas en el registro: así no las encuentra nadie
_ERRATAS = {
    "cabrerea": "Cabrera",
    "hipoilito": "Hipólito",
    "irigoyen": "Yrigoyen",
    "torquinst": "Tornquist",
}


def boliches_activos(text, year=None):
    """Locales bailables con la inscripción al día.

    Los que renovaron o se inscribieron este año o el anterior.
    """
    year = year or now().year
    rows = list(csv.reader(io.StringIO(text), delimiter=";"))
    head = [fold(h).strip() for h in rows[0]] if rows else []

    def col(*names):
        for nm in names:
            if nm in head:
                return head.index(nm)
        return None

    i_nom, i_dom, i_num, i_cap, i_est = (
        col("nombre"),
        col("domicilio"),
        col("nº", "n°", "no"),
        col("capacidad"),
        col("estado"),
    )
    if None in (i_dom, i_num, i_est):
        raise ValueError("el CSV de locales bailables cambió de formato")
    out = []
    for r in rows[1:]:
        if len(r) <= max(i_dom, i_num, i_est):
            continue
        m = _ACTIVO.match(fold(r[i_est]).strip())
        if not m or int(m.group(2)) < year - 1:
            continue
        num = re.match(r"\d+", r[i_num].strip())
        street = re.sub(r"\s+", " ", r[i_dom]).strip()
        street = re.sub(r"^(av|avda|avenida)\.?\s+", "", street, flags=re.IGNORECASE)
        street = re.sub(r"\s+s/n$", "", street, flags=re.IGNORECASE)
        street = " ".join(_ERRATAS.get(fold(w), w) for w in street.split())
        if not num or not street:
            continue
        cap = re.match(r"\d+", (r[i_cap] if i_cap is not None and i_cap < len(r) else "").strip())
        out.append(
            {
                "n": re.sub(r"\s+", " ", r[i_nom]).strip().title() if i_nom is not None else "",
                "d": f"{street.title()} {num.group(0)}",
                "cap": int(cap.group(0)) if cap else None,
            }
        )
    return out


def locate_boliches(items, con, log=print):
    """Ubica cada local bailable en el mapa.

    Usa el normalizador de la Ciudad y guarda el resultado en geocache.
    Los que no se encontraron se vuelven a buscar cada vez: un boliche
    que falta es un «Ninguno» que no es cierto.
    """
    con_lugar = "SELECT q, lat, lng FROM geocache WHERE lat IS NOT NULL"
    have = {r[0]: (r[1], r[2]) for r in con.execute(con_lugar)}
    out, missing = [], []
    for b in items:
        # "R. Obligado Y Salguero 1221": con la esquina y sin ella
        formas = (b["d"], re.sub(r" y .*(?= \d+$)", "", b["d"], flags=re.IGNORECASE))
        q = next((f for f in formas if f in have), None)
        for f in () if q else dict.fromkeys(formas):
            res = geo.geocode_one(f)
            if res == "error":
                raise ConnectionError("sin conexión con el mapa de la Ciudad")
            with con:
                con.execute(
                    "INSERT OR REPLACE INTO geocache(q, lat, lng, at) "
                    "VALUES(?,?,?,datetime('now'))",
                    (f, *(res or (None, None))),
                )
            if res:
                q, have[f] = f, res
                break
        if q is None:
            missing.append(b["n"])
            continue
        lat, lng = have[q]
        out.append(dict(b, la=round(lat, 6), lo=round(lng, 6)))
    if missing:
        log(f"  (locales bailables sin ubicar: {', '.join(missing)})")
    return out


# --- mapa de ruido → grilla ------------------------------------------
def tramos(polys, w, h, dlon, dlat):
    """Qué celdas de una grilla (fila 0 = norte) cubren unos polígonos.

    Da (fila, primera columna, última columna). Cuenta los centros de
    las celdas (regla par-impar: los huecos quedan afuera).
    """
    rows = {}
    for poly in polys:
        for ring in poly:
            if len(ring) < 3:
                continue
            px = (ring[-1][0] - LON0) / dlon
            py = (LAT1 - ring[-1][1]) / dlat
            for pt in ring:
                x = (pt[0] - LON0) / dlon
                y = (LAT1 - pt[1]) / dlat
                if y != py:
                    lo, hi = (py, y) if py < y else (y, py)
                    r0 = max(0, math.ceil(lo - 0.5))
                    r1 = min(h - 1, math.ceil(hi - 0.5) - 1)
                    if r0 <= r1:
                        k = (x - px) / (y - py)
                        for r in range(r0, r1 + 1):
                            rows.setdefault(r, []).append(px + (r + 0.5 - py) * k)
                px, py = x, y
    for r, xs in rows.items():
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            c0 = max(0, math.ceil(xs[i] - 0.5))
            c1 = min(w - 1, math.ceil(xs[i + 1] - 0.5) - 1)
            if c0 <= c1:
                yield r, c0, c1


def fill_polys(grid, polys, val, w=W, h=H, dlon=DLON, dlat=DLAT):
    """Pinta polígonos en una grilla con el valor val.

    Por defecto, la grilla del mapa de ruido.
    """
    val = bytes([val])
    for r, c0, c1 in tramos(polys, w, h, dlon, dlat):
        grid[r * w + c0 : r * w + c1 + 1] = val * (c1 - c0 + 1)


def rasterize(features_iter):
    """Pinta cada polígono de ruido con su nivel (dBA mínimo del rango).

    Devuelve (grilla, colores).
    """
    grid = bytearray(W * H)
    colors = {}
    for f in features_iter:
        props = f.get("properties") or {}
        try:
            level = int(float(props.get("dba_low")))
        except TypeError, ValueError:
            continue
        level = max(1, min(level, 250))
        rgb = [int(v) for v in re.findall(r"\d+", str(props.get("color") or ""))[:3]]
        if len(rgb) == 3:
            colors[level] = rgb
        fill_polys(grid, polygons(f.get("geometry")), level)
    return grid, colors


def png(grid, colors, alpha=150, w=None, h=None):
    """Arma un PNG con paleta (liviano) para dibujar encima del mapa.

    grid: un byte por celda (fila 0 = norte; 0 = transparente);
    colors: {valor: [r, g, b]}. Por defecto, del tamaño del mapa de
    ruido.
    """
    w, h = w or W, h or H
    levels = sorted(colors)
    idx = {lv: i + 1 for i, lv in enumerate(levels)}
    lut = bytes(idx.get(v, 0) for v in range(256))
    palette = b"\x00\x00\x00" + b"".join(bytes(colors[lv]) for lv in levels)
    trns = b"\x00" + bytes([alpha]) * len(levels)
    raw = bytearray()
    for r in range(h):
        raw += b"\x00" + grid[r * w : (r + 1) * w].translate(lut)

    def chunk(kind, data):
        c = struct.pack(">I", len(data)) + kind + data
        return c + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
        + chunk(b"PLTE", palette)
        + chunk(b"tRNS", trns)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def build_noise(kind):
    """Baja el mapa de ruido y arma la grilla y el PNG."""
    # siempre el mismo: si se corta, la próxima vez se pisa (no se
    # acumulan restos)
    tmp = ruta("_descarga.tmp")
    try:
        _retrying(_download_file, URLS[kind], tmp)
        grid, colors = rasterize(alturas.rasgos(tmp))
    finally:
        tmp.unlink(missing_ok=True)
    if not any(grid):
        raise ValueError("el mapa de ruido quedó vacío")
    for name, blob in ((kind + ".bin", bytes(grid)), (kind + ".png", png(grid, colors))):
        write_file(ruta(name), blob)
    return {str(k): v for k, v in sorted(colors.items())}


# --- mapa del delito → grilla ----------------------------------------
# Celdas de ~46 x 51 m sobre la misma zona que el mapa de ruido
DEL_W, DEL_H = 410, 400
DEL_DLON, DEL_DLAT = (LON1 - LON0) / DEL_W, (LAT1 - LAT0) / DEL_H
DELITOS_RADIO = 300  # m: se cuentan los hechos a esta distancia de cada punto
# Colores: [desde el percentil, [r, g, b]] (más oscuro = más hechos)
DELITOS_CLASES = [
    [0, [254, 229, 217]],
    [25, [252, 174, 145]],
    [50, [251, 106, 74]],
    [75, [222, 45, 38]],
    [90, [165, 15, 21]],
]


def build_alturas():
    """Baja el tejido urbano y arma la grilla de alturas."""
    tmp = ruta("_descarga.tmp")
    try:
        _retrying(_download_file, URLS["alturas"], tmp, max_bytes=2_000_000_000)
        return alturas.armar(tmp, ruta("alturas"), tramos)
    finally:
        tmp.unlink(missing_ok=True)


def _radius_rows():
    """[(dy, k)]: filas vecinas y columnas a cada lado en el radio."""
    cw, ch = DEL_DLON * KX, DEL_DLAT * KY
    n = int(DELITOS_RADIO // ch)
    return [
        (dy, int(math.sqrt(DELITOS_RADIO**2 - (dy * ch) ** 2) // cw)) for dy in range(-n, n + 1)
    ]


def delitos_counts(text):
    """Robos y hurtos por celda: (conteos, año, total)."""
    counts = [0] * (DEL_W * DEL_H)
    years, total = {}, 0
    for row in csv.DictReader(io.StringIO(text)):
        if fold(row.get("tipo")).strip() not in ("robo", "hurto"):
            continue
        lat, lng = to_float(row.get("latitud")), to_float(row.get("longitud"))
        if not lat or not lng:
            continue
        c, r = int((lng - LON0) / DEL_DLON), int((LAT1 - lat) / DEL_DLAT)
        if 0 <= c < DEL_W and 0 <= r < DEL_H:
            n = int(to_float(row.get("cantidad")) or 1)
            counts[r * DEL_W + c] += n
            total += n
            y = str(row.get("anio") or "")[:4]
            years[y] = years.get(y, 0) + 1
    return counts, max(years, key=years.get) if years else None, total


def delitos_sums(counts):
    """Los hechos a menos de DELITOS_RADIO de cada celda.

    Con sumas acumuladas por fila: unas 13 cuentas por celda.
    """
    pref = []
    for r in range(DEL_H):
        acc, row = 0, [0]
        for v in counts[r * DEL_W : (r + 1) * DEL_W]:
            acc += v
            row.append(acc)
        pref.append(row)
    offs = _radius_rows()
    sums = array("H", bytes(2 * DEL_W * DEL_H))
    for r in range(DEL_H):
        rows = [(pref[r + dy], k) for dy, k in offs if 0 <= r + dy < DEL_H]
        base = r * DEL_W
        for c in range(DEL_W):
            sums[base + c] = min(
                65535, sum(p[min(DEL_W, c + k + 1)] - p[max(0, c - k)] for p, k in rows)
            )
    return sums


def caba_mask():
    """Grilla del mapa del delito con 1 en las celdas de la Ciudad."""
    mask = bytearray(DEL_W * DEL_H)
    gj = json.loads(geo.path("barrios").read_text(encoding="utf-8"))
    for f in gj.get("features", []):
        fill_polys(mask, polygons(f.get("geometry")), 1, DEL_W, DEL_H, DEL_DLON, DEL_DLAT)
    return mask


def build_delitos(text, mask):
    """Arma la grilla y el PNG del mapa del delito.

    Devuelve lo que se guarda en capas.json: el año, el total de hechos
    y la distribución de la Ciudad (los hechos a menos de 300 m de cada
    celda, de menor a mayor, en 1000 pasos) para saber, de cualquier
    punto, qué parte de la Ciudad tiene menos.
    """
    counts, anio, total = delitos_counts(text)
    if total < 1000:
        raise ValueError("el mapa del delito vino casi vacío")
    sums = delitos_sums(counts)
    ref = sorted(sums[i] for i in range(len(sums)) if mask[i])
    ref = [ref[i * len(ref) // 1000] for i in range(1000)]
    grid = bytearray(DEL_W * DEL_H)
    for i, v in enumerate(sums):
        if mask[i]:
            pct = bisect_left(ref, v) // 10
            grid[i] = 1 + sum(1 for desde, _ in DELITOS_CLASES[1:] if pct >= desde)
    colors = {i + 1: rgb for i, (_, rgb) in enumerate(DELITOS_CLASES)}
    for name, blob in (
        ("delitos.bin", sums.tobytes()),
        ("delitos.png", png(grid, colors, 140, DEL_W, DEL_H)),
    ):
        write_file(ruta(name), blob)
    return {"anio": anio, "total": total, "ref": ref}


def _delitos_text():
    """El último año publicado del mapa del delito."""
    year = now().year
    for anio in (year - 1, year - 2):
        try:
            return _download_text(URLS["delitos"].format(anio=anio), timeout=300)
        except HTTPError as e:
            if e.code != 404:
                raise
    raise ValueError("no encontré el mapa del delito de los últimos dos años")


def _pba_escuelas_text():
    """El padrón de escuelas de la Provincia (desde el catálogo)."""
    info = json.loads(_download_text(URLS["escuelas_pba"]))
    url = next(
        r["url"]
        for r in info["result"]["resources"]
        if str(r.get("format")).upper() == "CSV" and str(r.get("url", "")).startswith("https://")
    )
    return _download_text(url, timeout=300)


# ----------------------------------------------------------------------
# Descarga y actualización
# ----------------------------------------------------------------------
def _load_vectors():
    return read_json(ruta(VECTOR_FILE)) or {"capas": {}, "fechas": {}}


def ensure(con, log=print):
    """Baja o renueva lo que falte o esté viejo.

    Devuelve True si algo cambió. Si no hay internet, sigue con lo que
    haya.
    """
    _dir().mkdir(parents=True, exist_ok=True)
    data = _load_vectors()
    fechas = data.setdefault("fechas", {})
    capas = data.setdefault("capas", {})
    errores = data.setdefault("errores", {})
    versiones = data.setdefault("versiones", {})
    changed = False

    def age(stamp):
        """Segundos desde una fecha de now_iso() (o inf)."""
        try:
            return (now() - datetime.fromisoformat(stamp[:19])).total_seconds()
        except TypeError, ValueError:
            return math.inf

    def due(kind, files=()):
        if versiones.get(kind, 1) != VERSIONS.get(kind, 1):
            return True  # cambió cómo se arma: se rehace
        err = errores.get(kind)
        if err and age(err) < RETRY_LATER.get(kind, RETRY_AFTER_HOURS) * 3600:
            return False  # falló hace poco: se reintenta más tarde
        at = fechas.get(kind)
        if not at or any(not ruta(f).exists() for f in files):
            return True
        return age(at) > MAX_AGE_DAYS[kind] * 86400

    def done(kind, error=None):
        """Anota cómo terminó una capa (con su versión)."""
        versiones[kind] = VERSIONS.get(kind, 1)
        if error is None:
            fechas[kind] = now_iso()
            errores.pop(kind, None)
        else:
            errores[kind] = f"{now_iso()} {error.__class__.__name__}: {error}"[:300]

    def text(kind, timeout=120, big=False):
        return _download_text(URLS[kind], timeout=timeout, big=big)

    builders = {
        "riesgo": lambda: build_riesgo(text("riesgo")),
        "anegamiento": lambda: build_anegamiento(text("anegamiento")),
        "arroyos": lambda: build_arroyos(text("arroyos")),
        "boliches": lambda: locate_boliches(boliches_activos(text("boliches")), con, log),
        "estaciones": lambda: cerca.build_estaciones(
            text("subte"), text("premetro"), cerca.fix_mojibake(text("metrobus")), text("trenes")
        ),
        "colectivos": lambda: cerca.build_colectivos(text("colectivos", 300)),
        "verdes": lambda: cerca.build_verdes(text("verdes", 300)),
        "obras": lambda: obras.build(text("obras")),
        "escuelas": lambda: cerca.build_escuelas(text("escuelas", 300), _pba_escuelas_text()),
        "jacarandas": lambda: cerca.build_jacarandas(
            text("arbolado", 600, big=True), text("arbolado_ev", 300)
        ),
    }
    names = {
        "riesgo": "zonas de riesgo hídrico",
        "anegamiento": "sitios de anegamiento",
        "arroyos": "arroyos",
        "boliches": "locales bailables",
        "estaciones": "estaciones de subte, tren y Metrobús",
        "colectivos": "paradas de colectivo",
        "verdes": "plazas y parques",
        "escuelas": "escuelas",
        "obras": "edificios en construcción",
        "jacarandas": "jacarandás",
        "ruido_diurno": "mapa de ruido de día",
        "ruido_nocturno": "mapa de ruido de noche",
        "delitos": "mapa del delito",
        "alturas": "altura de los edificios",
    }
    for kind, build in builders.items():
        if not due(kind):
            continue
        try:
            capas[kind] = build()
            done(kind)
            changed = True
            log(f"  Capa del entorno actualizada: {names[kind]} ({len(capas[kind])})")
        except Exception as e:
            done(kind, e)
            changed = True
            log(
                f"  (no pude actualizar {names[kind]}: {e.__class__.__name__}; queda la versión "
                "anterior)"
            )

    def save():
        data["grilla"] = {"lon0": LON0, "lon1": LON1, "lat0": LAT0, "lat1": LAT1, "w": W, "h": H}
        write_json(ruta(VECTOR_FILE), data)

    if changed:
        save()  # lo liviano queda guardado aunque después se corte la descarga del mapa de ruido
    for kind in NOISE:
        if not due(kind, (kind + ".bin", kind + ".png")):
            continue
        try:
            log(f"  Bajando el {names[kind]} (unos 100 MB, una sola vez)…")
            t0 = time.time()
            data.setdefault("ruido_colores", {})[kind] = build_noise(kind)
            done(kind)
            changed = True
            log(f"  Capa del entorno actualizada: {names[kind]} ({time.time() - t0:.0f} s)")
        except Exception as e:
            done(kind, e)
            changed = True
            log(
                f"  (no pude actualizar el {names[kind]}: {e.__class__.__name__}; queda la "
                "versión anterior)"
            )
        save()
    solas = {}  # las que se guardan en su propio archivo
    if geo.path("barrios").exists():
        solas["delitos"] = (
            ("delitos.bin", "delitos.png"),
            lambda: build_delitos(_delitos_text(), caba_mask()),
        )
    solas["alturas"] = (("alturas",), build_alturas)
    for kind, (files, build) in solas.items():
        if not due(kind, files):
            continue
        try:
            t0 = time.time()
            data[kind] = build()
            done(kind)
            log(f"  Capa del entorno actualizada: {names[kind]} ({time.time() - t0:.0f} s)")
        except Exception as e:
            done(kind, e)
            log(f"  (no pude actualizar {names[kind]}: {e.__class__.__name__}: {e})")
        changed = True
        save()
    return changed


def for_page():
    """Capas para dibujar en el mapa de la página.

    Sin las cajas que solo sirven para buscar.
    """
    data = _load_vectors()
    capas = data.get("capas") or {}
    return {
        "riesgo": [x["p"] for x in capas.get("riesgo") or []],
        "anegamiento": [{"p": x["p"], "c": x["c"]} for x in capas.get("anegamiento") or []],
        "arroyos": [x for x in capas.get("arroyos") or [] if fold(x.get("t")).strip() == "arroyo"],
        "boliches": capas.get("boliches") or [],
        "ruido": {k: ruta(k + ".png").exists() for k in NOISE},
        "ruido_colores": data.get("ruido_colores") or {},
        "delitos": {
            "anio": (data.get("delitos") or {}).get("anio"),
            "total": (data.get("delitos") or {}).get("total"),
            "png": ruta("delitos.png").exists(),
            "clases": DELITOS_CLASES,
        },
        "alturas": data.get("alturas"),
        "grilla": data.get("grilla"),
        "fechas": data.get("fechas") or {},
        "errores": data.get("errores") or {},
    }


def delitos_anio():
    """El año del mapa del delito guardado, o None."""
    return (_load_vectors().get("delitos") or {}).get("anio")


def puntos(kind):
    """Una capa de puntos: jacarandás, colectivos u obras."""
    return (_load_vectors().get("capas") or {}).get(kind) or []


# ----------------------------------------------------------------------
# Consulta por punto
# ----------------------------------------------------------------------
def _dentro(zona, x, y):
    """Si el punto está en la zona (primero, por el rectángulo)."""
    x0, y0, x1, y1 = zona["b"]
    return x0 <= x <= x1 and y0 <= y <= y1 and in_polys(x, y, zona["p"])


class Layers:
    """Datos del entorno de un punto.

    Riesgo hídrico, anegamiento, ruido, arroyo cercano, boliches, robos
    y hurtos (de la Ciudad) y lo que hay cerca (cerca.Near).
    """

    def __init__(self):
        """Lee las capas guardadas en disco."""
        data = _load_vectors()
        capas = data.get("capas") or {}
        self.near = cerca.Near(capas)
        self.delitos = None
        d = data.get("delitos") or {}
        p = ruta("delitos.bin")
        if d.get("ref") and p.exists() and p.stat().st_size == 2 * DEL_W * DEL_H:
            self.delitos = array("H", p.read_bytes())
            self.del_ref = d["ref"]
        self.riesgo = capas.get("riesgo") or []
        self.aneg = capas.get("anegamiento") or []
        self.boliches = capas.get("boliches") or []
        self.noise = {}
        g = data.get("grilla") or {}
        if (g.get("w"), g.get("h")) == (W, H):
            for k in NOISE:
                p = ruta(k + ".bin")
                if p.exists() and p.stat().st_size == W * H:
                    self.noise[k] = p.read_bytes()
        # arroyos: segmentos repartidos en celdas de ~250 m para no
        # medir contra todos
        self.cell = 0.0025
        self.segs = {}
        for a in capas.get("arroyos") or []:
            if fold(a.get("t")).strip() != "arroyo":
                continue
            for line in a["l"]:
                for (ax, ay), (bx, by) in pairwise(line):
                    for cx in range(
                        int(min(ax, bx) // self.cell) - 1, int(max(ax, bx) // self.cell) + 2
                    ):
                        for cy in range(
                            int(min(ay, by) // self.cell) - 1, int(max(ay, by) // self.cell) + 2
                        ):
                            self.segs.setdefault((cx, cy), []).append((a["n"], ax, ay, bx, by))
        # lo calculado para cada punto; lo de otras veces sirve si no
        # cambiaron las capas ni las cuentas
        self.cache, self.errors = {}, 0
        self.key = self._key()
        saved = read_json(ruta(CACHE_FILE)) or {}
        self.saved = saved.get("puntos", {}) if saved.get("clave") == self.key else {}

    @staticmethod
    def _key():
        h = hashlib.blake2b(digest_size=16)
        for name in (VECTOR_FILE, "delitos.bin", *(k + ".bin" for k in NOISE)):
            p = ruta(name)
            h.update(p.read_bytes() if p.exists() else b"-")
        for module in (__file__, cerca.__file__, geom.__file__):
            h.update(Path(module).read_bytes())
        return h.hexdigest()

    def save(self):
        """Guarda lo calculado, para la próxima publicación."""
        if not self.errors and self.cache.keys() - self.saved.keys():
            write_json(ruta(CACHE_FILE), {"clave": self.key, "puntos": self.cache})

    def __bool__(self):
        """Dice si hay alguna capa cargada."""
        return bool(
            self.riesgo or self.aneg or self.boliches or self.noise or self.segs or self.near
        )

    def tables(self):
        """Estaciones, plazas y escuelas a las que apunta at()."""
        return self.near.tables() if self.near else {}

    def _delitos(self, lat, lng):
        """[robos y hurtos a 300 m, % de la Ciudad con menos] o None."""
        if self.delitos is None:
            return None
        c, r = int((lng - LON0) / DEL_DLON), int((LAT1 - lat) / DEL_DLAT)
        if not (0 <= c < DEL_W and 0 <= r < DEL_H):
            return None
        v = self.delitos[r * DEL_W + c]
        return [v, bisect_left(self.del_ref, v) // 10]

    def _noise(self, kind, lat, lng):
        """Nivel de ruido de la calle más cercana a un punto.

        El mapa oficial estima el ruido sobre la calzada: adentro de las
        manzanas no tiene datos. Se busca en anillos de ~20 m hasta
        ~60 m; en una esquina, el más alto de las dos calles.
        """
        grid = self.noise.get(kind)
        if not grid:
            return None
        c = int((lng - LON0) / DLON)
        r = int((LAT1 - lat) / DLAT)
        for d in range(4):
            best = 0
            for rr in range(r - d, r + d + 1):
                if not 0 <= rr < H:
                    continue
                edge = rr in (r - d, r + d)
                for cc in range(c - d, c + d + 1) if edge else (c - d, c + d):
                    if 0 <= cc < W:
                        best = max(best, grid[rr * W + cc])
            if best:
                return best
        return None

    def at(self, lat, lng, caba=True):
        """Datos del entorno de un punto (con caché por punto).

        Fuera de la Ciudad (caba=False), solo lo que cubre también el
        Gran Buenos Aires: el tren y las escuelas.
        """
        key = f"{lat:.5f},{lng:.5f},{caba:d}"
        hit = self.cache.get(key, self.saved.get(key))
        if hit is not None:
            self.cache[key] = hit
            return hit
        out = {}
        if self.near:
            try:
                out = self.near.at(lat, lng, caba)
            except Exception:  # un dato raro no frena la publicación: se cuenta y se avisa
                self.errors += 1
        if not caba:
            self.cache[key] = out
            return out
        if dl := self._delitos(lat, lng):
            out["dl"] = dl
        x, y = lng, lat
        if any(_dentro(z, x, y) for z in self.riesgo):
            out["rh"] = 1
        if sitios := {z["c"] for z in self.aneg if _dentro(z, x, y)}:
            out["sa"] = "c" if "c" in sitios else "m"  # crítico o medio
        for kind, k in (("ruido_diurno", "rd"), ("ruido_nocturno", "rn")):
            v = self._noise(kind, lat, lng)
            if v:
                out[k] = v
        cell = (int(x // self.cell), int(y // self.cell))
        best = None
        for name, ax, ay, bx, by in self.segs.get(cell, ()):
            d = seg_dist(x, y, ax, ay, bx, by)
            if d <= ARROYO_RADIO and (best is None or d < best[1]):
                best = (name, d)
        if best:
            out["ar"] = [best[0], int(round(best[1], -1))]
        near = sorted(
            (meters(lat, lng, b["la"], b["lo"]), b["n"])
            for b in self.boliches
            if abs(b["la"] - lat) < 0.006 and abs(b["lo"] - lng) < 0.007
        )
        close = [d for d, _ in near if d <= BOLICHE_RADIO]
        if near and near[0][0] <= 500:
            out["bo"] = [len(close), int(round(near[0][0], -1)), near[0][1]]
        self.cache[key] = out
        return out
