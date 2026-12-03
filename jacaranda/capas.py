"""Capas del entorno con datos oficiales de la Ciudad.

Vienen de Buenos Aires Data:

- Áreas de prevención de riesgo hídrico del Código Urbanístico (plano
  7.2.8.3.1)
- Sitios pasibles de anegamiento por precipitación (2019)
- Arroyos entubados y conductos pluviales
- Mapa de ruido 2025 (día y noche; tránsito y trenes)
- Locales bailables inscriptos en el registro de la Ciudad

Se bajan una vez a data/geo (y se renuevan cada tanto), se procesan acá
y la página las usa para marcar cada departamento y para dibujar las
capas en el mapa.
"""

import csv
import io
import json
import math
import re
import struct
import time
import zlib
from datetime import date

from . import geo
from .common import now_iso, open_url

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
}
MAX_AGE_DAYS = {
    "riesgo": 180,
    "anegamiento": 180,
    "arroyos": 180,
    "boliches": 30,
    "ruido_diurno": 120,
    "ruido_nocturno": 120,
}
NOISE = ("ruido_diurno", "ruido_nocturno")
VECTOR_FILE = "capas.json"

# Grilla del mapa de ruido: celdas de ~20 m sobre toda la Ciudad (fila 0
# = norte)
LON0, LON1, LAT0, LAT1 = -58.535, -58.330, -34.708, -34.525
DLON, DLAT = 0.00022, 0.00018
W = int(round((LON1 - LON0) / DLON))
H = int(round((LAT1 - LAT0) / DLAT))

BOLICHE_RADIO = 300  # m: "boliches cerca"
ARROYO_RADIO = 200  # m: se menciona el arroyo entubado más cercano


def _dir():
    return geo.GEO_DIR


def _file(name):
    return _dir() / name


# ----------------------------------------------------------------------
# Coordenadas
# ----------------------------------------------------------------------
def gkba_to_lnglat(x, y):
    """Convierte Gauss-Krüger Buenos Aires a lng/lat.

    Es el sistema de coordenadas de la Ciudad. Da lo mismo que el
    convertidor oficial de USIG (que ya incluye el corrimiento de
    datum).
    """
    a, f, k0, lat0, lon0, fe, fn = (
        6378388.0,
        1 / 297.0,
        0.999998,
        -34.629269,
        -58.4633,
        100000.0,
        100000.0,
    )
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    c1, c2, c3, c4 = (
        1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256,
        3 * e2 / 8 + 3 * e2**2 / 32 + 45 * e2**3 / 1024,
        15 * e2**2 / 256 + 45 * e2**3 / 1024,
        35 * e2**3 / 3072,
    )
    p0 = math.radians(lat0)
    m0 = a * (c1 * p0 - c2 * math.sin(2 * p0) + c3 * math.sin(4 * p0) - c4 * math.sin(6 * p0))
    mu = (m0 + (y - fn) / k0) / (a * c1)
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p1 = (
        mu
        + (3 * e1 / 2 - 27 * e1**3 / 32) * math.sin(2 * mu)
        + (21 * e1**2 / 16 - 55 * e1**4 / 32) * math.sin(4 * mu)
        + (151 * e1**3 / 96) * math.sin(6 * mu)
        + (1097 * e1**4 / 512) * math.sin(8 * mu)
    )
    s, c, t = math.sin(p1), math.cos(p1), math.tan(p1)
    cc, tt = ep2 * c * c, t * t
    nn, rr = a / math.sqrt(1 - e2 * s * s), a * (1 - e2) / (1 - e2 * s * s) ** 1.5
    dd = (x - fe) / (nn * k0)
    lat = p1 - (nn * t / rr) * (
        dd * dd / 2
        - (5 + 3 * tt + 10 * cc - 4 * cc * cc - 9 * ep2) * dd**4 / 24
        + (61 + 90 * tt + 298 * cc + 45 * tt * tt - 252 * ep2 - 3 * cc * cc) * dd**6 / 720
    )
    lon = (
        math.radians(lon0)
        + (
            dd
            - (1 + 2 * tt + cc) * dd**3 / 6
            + (5 - 2 * cc + 28 * tt - 3 * cc * cc + 8 * ep2 + 24 * tt * tt) * dd**5 / 120
        )
        / c
    )
    return round(math.degrees(lon), 6), round(math.degrees(lat), 6)


def meters(lat1, lng1, lat2, lng2):
    """Distancia aproximada en metros.

    Alcanza para distancias cortas dentro de la Ciudad.
    """
    dx = (lng2 - lng1) * 91600.0
    dy = (lat2 - lat1) * 111320.0
    return math.hypot(dx, dy)


def _seg_dist(px, py, ax, ay, bx, by):
    """Distancia de un punto a un segmento, en metros.

    Las coordenadas van en lng/lat.
    """
    kx, ky = 91600.0, 111320.0
    px, py, ax, ay, bx, by = px * kx, py * ky, ax * kx, ay * ky, bx * kx, by * ky
    dx, dy = bx - ax, by - ay
    len2 = dx * dx + dy * dy
    t = 0.0 if len2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def _in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-15) + xi:
            inside = not inside
        j = i
    return inside


def _in_polys(x, y, polys):
    """Dice si un punto cae en alguno de los polígonos.

    polys: [[anillo exterior, huecos...], ...]
    """
    return any(_in_ring(x, y, p[0]) and not any(_in_ring(x, y, h) for h in p[1:]) for p in polys)


def _bbox(polys):
    xs = [pt[0] for p in polys for pt in p[0]]
    ys = [pt[1] for p in polys for pt in p[0]]
    return [min(xs), min(ys), max(xs), max(ys)]


def _rnd(c, nd=5):
    if isinstance(c, (int, float)):
        return round(c, nd)
    return [_rnd(v, nd) for v in c]


# ----------------------------------------------------------------------
# WKT (lo que traen los CSV de la Ciudad)
# ----------------------------------------------------------------------
def _wkt_coords(txt):
    return [
        [float(a), float(b)] for a, b in re.findall(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)", txt)
    ]


def wkt_polygons(wkt):
    """Convierte POLYGON o MULTIPOLYGON en listas.

    MULTIPOLYGON / POLYGON -> [[anillo, huecos...], ...]
    """
    body = wkt[wkt.index("(") :]
    polys = []
    for poly in re.findall(r"\(\s*(\([^()]*\)(?:\s*,\s*\([^()]*\))*)\s*\)", body):
        rings = [_wkt_coords(r) for r in re.findall(r"\(([^()]*)\)", poly)]
        if rings and len(rings[0]) >= 3:
            polys.append(rings)
    return polys


def wkt_lines(wkt):
    """Convierte LINESTRING o MULTILINESTRING en listas.

    LINESTRING / MULTILINESTRING -> [[[lng, lat], ...], ...]
    """
    if wkt.strip().upper().startswith("MULTI"):
        return [_wkt_coords(p) for p in re.findall(r"\(([^()]*)\)", wkt)]
    return [_wkt_coords(wkt)]


# ----------------------------------------------------------------------
# Descargas
# ----------------------------------------------------------------------
def _download_text(url, timeout=120):
    raw = geo._download(url, timeout=timeout)
    for enc in ("utf-8-sig", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def _download_file(url, dest, timeout=300, max_bytes=600_000_000):
    """Baja un archivo grande directo a disco.

    Descarga grande directo a disco (el mapa de ruido pesa ~100 MB).
    """
    size = 0
    with (
        open_url(url, headers={"User-Agent": geo.UA}, timeout=timeout) as r,
        open(dest, "wb") as f,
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
        g = f.get("geometry") or {}
        polys = (
            g["coordinates"] if g.get("type") == "MultiPolygon" else [g.get("coordinates") or []]
        )
        conv = [
            [[list(gkba_to_lnglat(x, y)) for x, y, *_ in ring] for ring in poly]
            for poly in polys
            if poly
        ]
        conv = [p for p in conv if p and len(p[0]) >= 3]
        if conv:
            out.append({"p": _rnd(conv), "b": _rnd(_bbox(conv))})
    return out


def build_anegamiento(text):
    """Sitios con anegamiento, desde el CSV oficial."""
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        wkt = row.get("WKT") or row.get("wkt") or ""
        polys = wkt_polygons(wkt) if "POLYGON" in wkt.upper() else []
        if polys:
            critico = "crit" in geo.fold(row.get("Clasif"))
            out.append({"p": _rnd(polys), "b": _rnd(_bbox(polys)), "c": "c" if critico else "m"})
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
                    "l": _rnd(lines),
                }
            )
    return out


_ACTIVO = re.compile(r"^(renovad[oa]|inscripcion)\s+(\d{4})")


def boliches_activos(text, year=None):
    """Locales bailables con la inscripción al día.

    Los que renovaron o se inscribieron este año o el anterior.
    """
    year = year or date.today().year
    rows = list(csv.reader(io.StringIO(text), delimiter=";"))
    head = [geo.fold(h) for h in rows[0]] if rows else []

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
        m = _ACTIVO.match(geo.fold(r[i_est]).strip())
        if not m or int(m.group(2)) < year - 1:
            continue
        num = re.match(r"\d+", r[i_num].strip())
        street = re.sub(r"\s+", " ", r[i_dom]).strip()
        street = re.sub(r"^(av|avda|avenida)\.?\s+", "", street, flags=re.I)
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
    """
    have = {r[0]: (r[1], r[2]) for r in con.execute("SELECT q, lat, lng FROM geocache")}
    out, missing = [], 0
    for b in items:
        q = b["d"]
        if q not in have:
            res = geo.geocode_one(q)
            if res == "error":
                raise ConnectionError("sin conexión con el mapa de la Ciudad")
            lat, lng = res if res else (None, None)
            with con:
                con.execute(
                    "INSERT OR REPLACE INTO geocache(q, lat, lng, at) "
                    "VALUES(?,?,?,datetime('now'))",
                    (q, lat, lng),
                )
            have[q] = (lat, lng)
        lat, lng = have[q]
        if lat is None:
            missing += 1
            continue
        out.append(dict(b, la=round(lat, 6), lo=round(lng, 6)))
    if missing:
        log(f"  ({missing} locales bailables sin ubicar)")
    return out


# --- mapa de ruido -> grilla ------------------------------------------
def _features(text):
    """Recorre los features de un GeoJSON enorme.

    Los va leyendo de a uno, sin armar todo el archivo en memoria.
    """
    dec = json.JSONDecoder()
    i = text.index('"features"')
    i = text.index("[", i) + 1
    n = len(text)
    while i < n:
        while i < n and text[i] in " \t\r\n,":
            i += 1
        if i >= n or text[i] == "]":
            return
        obj, i = dec.raw_decode(text, i)
        yield obj


def rasterize(features_iter):
    """Pinta los polígonos de ruido en la grilla.

    Pinta cada polígono en la grilla con su nivel de ruido (dBA mínimo
    del rango). Devuelve (grilla, colores).
    """
    grid = bytearray(W * H)
    colors = {}
    for f in features_iter:
        props = f.get("properties") or {}
        try:
            level = int(float(props.get("dba_low")))
        except (TypeError, ValueError):
            continue
        level = max(1, min(level, 250))
        rgb = [int(v) for v in re.findall(r"\d+", str(props.get("color") or ""))[:3]]
        if len(rgb) == 3:
            colors[level] = rgb
        g = f.get("geometry") or {}
        polys = g.get("coordinates") or []
        if g.get("type") == "Polygon":
            polys = [polys]
        elif g.get("type") != "MultiPolygon":
            continue
        rows = {}
        for poly in polys:
            for ring in poly:
                if len(ring) < 3:
                    continue
                px = (ring[-1][0] - LON0) / DLON
                py = (LAT1 - ring[-1][1]) / DLAT
                for pt in ring:
                    x = (pt[0] - LON0) / DLON
                    y = (LAT1 - pt[1]) / DLAT
                    if y != py:
                        lo, hi = (py, y) if py < y else (y, py)
                        r0 = max(0, math.ceil(lo - 0.5))
                        r1 = min(H - 1, math.ceil(hi - 0.5) - 1)
                        if r0 <= r1:
                            k = (x - px) / (y - py)
                            for r in range(r0, r1 + 1):
                                rows.setdefault(r, []).append(px + (r + 0.5 - py) * k)
                    px, py = x, y
        val = bytes([level])
        for r, xs in rows.items():
            xs.sort()
            base = r * W
            for i in range(0, len(xs) - 1, 2):
                c0 = max(0, math.ceil(xs[i] - 0.5))
                c1 = min(W - 1, math.ceil(xs[i + 1] - 0.5) - 1)
                if c0 <= c1:
                    grid[base + c0 : base + c1 + 1] = val * (c1 - c0 + 1)
    return grid, colors


def png(grid, colors, alpha=150):
    """Arma un PNG con paleta del mapa de ruido.

    PNG con paleta (liviano) para dibujar el mapa de ruido encima del
    mapa.
    """
    levels = sorted(colors)
    idx = {lv: i + 1 for i, lv in enumerate(levels)}
    lut = bytes(idx.get(v, 0) for v in range(256))
    palette = b"\x00\x00\x00" + b"".join(bytes(colors[lv]) for lv in levels)
    trns = b"\x00" + bytes([alpha]) * len(levels)
    raw = bytearray()
    for r in range(H):
        raw += b"\x00" + grid[r * W : (r + 1) * W].translate(lut)

    def chunk(kind, data):
        c = struct.pack(">I", len(data)) + kind + data
        return c + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 3, 0, 0, 0))
        + chunk(b"PLTE", palette)
        + chunk(b"tRNS", trns)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def build_noise(kind, log=print):
    """Baja el mapa de ruido y arma la grilla y el PNG."""
    # siempre el mismo: si se corta, la próxima vez se pisa (no se
    # acumulan restos)
    tmp = _file("_descarga.tmp")
    try:
        _download_file(URLS[kind], tmp)
        text = tmp.read_text(encoding="utf-8")
    finally:
        tmp.unlink(missing_ok=True)
    grid, colors = rasterize(_features(text))
    del text
    if not any(grid[i] for i in range(0, len(grid), 997)):
        raise ValueError("el mapa de ruido quedó vacío")
    for name, blob in ((kind + ".bin", bytes(grid)), (kind + ".png", png(grid, colors))):
        tmp = _file(name + ".tmp")
        tmp.write_bytes(blob)
        tmp.replace(_file(name))  # de una vez: la página nunca lee un archivo a medio escribir
    return {str(k): v for k, v in sorted(colors.items())}


# ----------------------------------------------------------------------
# Descarga y actualización
# ----------------------------------------------------------------------
def _load_vectors():
    p = _file(VECTOR_FILE)
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"capas": {}, "fechas": {}}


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
    changed = False

    def due(kind, files=()):
        err = errores.get(kind)
        if err and err[:10] == now_iso()[:10]:
            return False  # ya falló hoy: se reintenta mañana
        at = fechas.get(kind)
        if not at or any(not _file(f).exists() for f in files):
            return True
        try:
            return (
                time.time() - time.mktime(time.strptime(at[:19], "%Y-%m-%dT%H:%M:%S"))
            ) > MAX_AGE_DAYS[kind] * 86400
        except ValueError:
            return True

    builders = {
        "riesgo": lambda: build_riesgo(_download_text(URLS["riesgo"])),
        "anegamiento": lambda: build_anegamiento(_download_text(URLS["anegamiento"])),
        "arroyos": lambda: build_arroyos(_download_text(URLS["arroyos"])),
        "boliches": lambda: locate_boliches(
            boliches_activos(_download_text(URLS["boliches"])), con, log
        ),
    }
    names = {
        "riesgo": "zonas de riesgo hídrico",
        "anegamiento": "sitios de anegamiento",
        "arroyos": "arroyos",
        "boliches": "locales bailables",
        "ruido_diurno": "mapa de ruido de día",
        "ruido_nocturno": "mapa de ruido de noche",
    }
    for kind, build in builders.items():
        if not due(kind):
            continue
        try:
            capas[kind] = build()
            fechas[kind] = now_iso()
            errores.pop(kind, None)
            changed = True
            log(f"  Capa del entorno actualizada: {names[kind]} ({len(capas[kind])})")
        except Exception as e:
            errores[kind] = f"{now_iso()} {e.__class__.__name__}: {e}"[:300]
            changed = True
            log(
                f"  (no pude actualizar {names[kind]}: {e.__class__.__name__}; queda la versión "
                "anterior)"
            )

    def save():
        data["grilla"] = {"lon0": LON0, "lon1": LON1, "lat0": LAT0, "lat1": LAT1, "w": W, "h": H}
        tmp = _file(VECTOR_FILE + ".tmp")
        tmp.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
        tmp.replace(_file(VECTOR_FILE))

    if changed:
        save()  # lo liviano queda guardado aunque después se corte la descarga del mapa de ruido
    for kind in NOISE:
        if not due(kind, (kind + ".bin", kind + ".png")):
            continue
        try:
            log(f"  Bajando el {names[kind]} (unos 100 MB, una sola vez)…")
            t0 = time.time()
            data.setdefault("ruido_colores", {})[kind] = build_noise(kind, log)
            fechas[kind] = now_iso()
            errores.pop(kind, None)
            changed = True
            log(f"  Capa del entorno actualizada: {names[kind]} ({time.time() - t0:.0f} s)")
        except Exception as e:
            errores[kind] = f"{now_iso()} {e.__class__.__name__}: {e}"[:300]
            changed = True
            log(
                f"  (no pude actualizar el {names[kind]}: {e.__class__.__name__}; queda la "
                "versión anterior)"
            )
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
        "arroyos": [x for x in capas.get("arroyos") or [] if geo.fold(x.get("t")) == "arroyo"],
        "boliches": capas.get("boliches") or [],
        "ruido": {k: _file(k + ".png").exists() for k in NOISE},
        "ruido_colores": data.get("ruido_colores") or {},
        "grilla": data.get("grilla"),
        "fechas": data.get("fechas") or {},
        "errores": data.get("errores") or {},
    }


# ----------------------------------------------------------------------
# Consulta por punto
# ----------------------------------------------------------------------
class Layers:
    """Datos del entorno de un punto.

    Riesgo hídrico, anegamiento, ruido, arroyo cercano y boliches.
    """

    def __init__(self):
        """Lee las capas guardadas en disco."""
        data = _load_vectors()
        capas = data.get("capas") or {}
        self.stamp = data.get("fechas")
        self.riesgo = capas.get("riesgo") or []
        self.aneg = capas.get("anegamiento") or []
        self.boliches = capas.get("boliches") or []
        self.noise = {}
        g = data.get("grilla") or {}
        if (g.get("w"), g.get("h")) == (W, H):
            for k in NOISE:
                p = _file(k + ".bin")
                if p.exists() and p.stat().st_size == W * H:
                    self.noise[k] = p.read_bytes()
        # arroyos: segmentos repartidos en celdas de ~250 m para no
        # medir contra todos
        self.cell = 0.0025
        self.segs = {}
        for a in capas.get("arroyos") or []:
            if geo.fold(a.get("t")) != "arroyo":
                continue
            for line in a["l"]:
                for (ax, ay), (bx, by) in zip(line, line[1:], strict=False):
                    for cx in range(
                        int(min(ax, bx) // self.cell) - 1, int(max(ax, bx) // self.cell) + 2
                    ):
                        for cy in range(
                            int(min(ay, by) // self.cell) - 1, int(max(ay, by) // self.cell) + 2
                        ):
                            self.segs.setdefault((cx, cy), []).append((a["n"], ax, ay, bx, by))
        self.cache = {}

    def __bool__(self):
        """Dice si hay alguna capa cargada."""
        return bool(self.riesgo or self.aneg or self.boliches or self.noise or self.segs)

    def _noise(self, kind, lat, lng):
        """Nivel de ruido de la calle más cercana a un punto.

        Nivel de la calle más cercana (el mapa oficial estima el ruido
        sobre la calzada; adentro de las manzanas no tiene datos). Se
        busca en anillos de ~20 m hasta ~60 m; en una esquina, el más
        alto de las dos calles.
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

    def at(self, lat, lng):
        """Datos del entorno de un punto (con caché por punto)."""
        key = (round(lat, 5), round(lng, 5))
        hit = self.cache.get(key)
        if hit is not None:
            return hit
        out = {}
        x, y = lng, lat
        if any(
            z["b"][0] <= x <= z["b"][2] and z["b"][1] <= y <= z["b"][3] and _in_polys(x, y, z["p"])
            for z in self.riesgo
        ):
            out["rh"] = 1
        for z in self.aneg:
            if (
                z["b"][0] <= x <= z["b"][2]
                and z["b"][1] <= y <= z["b"][3]
                and _in_polys(x, y, z["p"])
            ):
                out["sa"] = "c" if z["c"] == "c" or out.get("sa") == "c" else "m"
        for kind, k in (("ruido_diurno", "rd"), ("ruido_nocturno", "rn")):
            v = self._noise(kind, lat, lng)
            if v:
                out[k] = v
        cell = (int(x // self.cell), int(y // self.cell))
        best = None
        for name, ax, ay, bx, by in self.segs.get(cell, ()):
            d = _seg_dist(x, y, ax, ay, bx, by)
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
