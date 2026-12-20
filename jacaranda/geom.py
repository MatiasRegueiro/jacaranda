"""Geometría liviana para los datos del entorno (sin dependencias).

Puntos, líneas y polígonos en lng/lat, distancias en metros (alcanza
con la aproximación plana: todo está dentro de unos 30 km), lectura de
WKT (lo que traen los CSV de la Ciudad) y un índice por celdas para no
medir contra todo.
"""

import math
import re
from collections import defaultdict

# metros por grado en Buenos Aires (latitud -34,6)
KX, KY = 91600.0, 111320.0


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
    """Distancia en metros entre dos puntos."""
    return math.hypot((lng2 - lng1) * KX, (lat2 - lat1) * KY)


def seg_dist(px, py, ax, ay, bx, by):
    """Metros de un punto (lng, lat) a un segmento."""
    px, py, ax, ay, bx, by = px * KX, py * KY, ax * KX, ay * KY, bx * KX, by * KY
    dx, dy = bx - ax, by - ay
    len2 = dx * dx + dy * dy
    t = 0.0 if len2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def in_ring(x, y, ring):
    """Dice si un punto cae dentro de un anillo (regla par-impar)."""
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-15) + xi:
            inside = not inside
        j = i
    return inside


def in_polys(x, y, polys):
    """Dice si un punto cae en alguno de los polígonos.

    polys: [[anillo exterior, huecos...], ...]
    """
    return any(in_ring(x, y, p[0]) and not any(in_ring(x, y, h) for h in p[1:]) for p in polys)


def poly_dist(x, y, polys):
    """Metros de un punto al borde de unos polígonos (0 adentro)."""
    if in_polys(x, y, polys):
        return 0.0
    px, py = x * KX, y * KY
    best = math.inf
    for p in polys:
        for ring in p:
            ax, ay = ring[0][0] * KX, ring[0][1] * KY
            for pt in ring[1:]:
                bx, by = pt[0] * KX, pt[1] * KY
                dx, dy = bx - ax, by - ay
                len2 = dx * dx + dy * dy
                t = ((px - ax) * dx + (py - ay) * dy) / len2 if len2 else 0.0
                t = 0.0 if t < 0 else 1.0 if t > 1 else t
                ex, ey = px - ax - t * dx, py - ay - t * dy
                d2 = ex * ex + ey * ey
                best = min(best, d2)
                ax, ay = bx, by
    return math.sqrt(best)


def _seg_d2(px, py, pts, best):
    """La menor distancia² de un punto a los tramos de pts (o best)."""
    ax, ay = pts[0]
    for bx, by in pts[1:]:
        dx, dy = bx - ax, by - ay
        len2 = dx * dx + dy * dy
        t = ((px - ax) * dx + (py - ay) * dy) / len2 if len2 else 0.0
        t = 0.0 if t < 0 else 1.0 if t > 1 else t
        ex, ey = px - ax - t * dx, py - ay - t * dy
        d2 = ex * ex + ey * ey
        if d2 < best:  # noqa: PLR1730 (más rápido que min() en este lazo)
            best = d2
        ax, ay = bx, by
    return best


class Shape:
    """Unos polígonos listos para medir muchas distancias.

    Guarda la caja de cada anillo (un punto fuera de la caja no está
    adentro) y los bordes en metros, de a CHUNK tramos con su caja: un
    punto solo mide los tramos que pueden quedar más cerca que lo
    mejor que ya encontró. Da lo mismo que poly_dist, mucho más rápido
    con plazas grandes (un parque tiene miles de vértices).
    """

    CHUNK = 16

    def __init__(self, polys):
        """polys: [[anillo exterior, huecos...], ...] en lng/lat."""
        self.polys = [[(_box(r), r) for r in p] for p in polys]
        self.chunks = []
        for p in polys:
            for ring in p:
                pts = [(pt[0] * KX, pt[1] * KY) for pt in ring]
                for k in range(0, max(1, len(pts) - 1), self.CHUNK):
                    part = pts[k : k + self.CHUNK + 1]
                    xs, ys = [q[0] for q in part], [q[1] for q in part]
                    self.chunks.append((min(xs), min(ys), max(xs), max(ys), part))

    def contains(self, x, y):
        """Dice si el punto (lng, lat) cae adentro."""

        def inside(box, ring):
            return box[0] <= x <= box[2] and box[1] <= y <= box[3] and in_ring(x, y, ring)

        return any(inside(*p[0]) and not any(inside(*h) for h in p[1:]) for p in self.polys)

    def dist(self, x, y):
        """Metros del punto (lng, lat) al borde (0 adentro)."""
        if self.contains(x, y):
            return 0.0
        px, py = x * KX, y * KY
        near = []
        for x0, y0, x1, y1, part in self.chunks:
            dx = x0 - px if px < x0 else px - x1 if px > x1 else 0.0
            dy = y0 - py if py < y0 else py - y1 if py > y1 else 0.0
            near.append((dx * dx + dy * dy, part))
        near.sort(key=lambda t: t[0])
        best = math.inf
        for gap, part in near:
            if gap >= best:
                break
            best = _seg_d2(px, py, part, best)
        return math.sqrt(best)


def _box(ring):
    xs, ys = [pt[0] for pt in ring], [pt[1] for pt in ring]
    return (min(xs), min(ys), max(xs), max(ys))


def bbox(polys):
    """[lng0, lat0, lng1, lat1] de unos polígonos."""
    xs = [pt[0] for p in polys for pt in p[0]]
    ys = [pt[1] for p in polys for pt in p[0]]
    return [min(xs), min(ys), max(xs), max(ys)]


def rnd(c, nd=5):
    """Redondea coordenadas (sueltas o anidadas)."""
    if isinstance(c, (int, float)):
        return round(c, nd)
    return [rnd(v, nd) for v in c]


def simplify(ring, tol=4.0):
    """Saca los vértices a menos de tol metros del anterior."""
    out = [ring[0]]
    for pt in ring[1:-1]:
        if meters(out[-1][1], out[-1][0], pt[1], pt[0]) >= tol:
            out.append(pt)
    out.append(ring[-1])
    return out


# ----------------------------------------------------------------------
# WKT
# ----------------------------------------------------------------------
_NUM_PAIR = re.compile(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)")


def wkt_coords(txt):
    """[[lng, lat], ...] de un trozo de WKT."""
    return [[float(a), float(b)] for a, b in _NUM_PAIR.findall(txt)]


def wkt_point(wkt):
    """(lng, lat) de un POINT, o None."""
    m = _NUM_PAIR.search(wkt or "")
    return (float(m.group(1)), float(m.group(2))) if m else None


def wkt_polygons(wkt):
    """POLYGON o MULTIPOLYGON → [[anillo, huecos...], ...]."""
    body = wkt[wkt.index("(") :]
    polys = []
    for poly in re.findall(r"\(\s*(\([^()]*\)(?:\s*,\s*\([^()]*\))*)\s*\)", body):
        rings = [wkt_coords(r) for r in re.findall(r"\(([^()]*)\)", poly)]
        if rings and len(rings[0]) >= 3:
            polys.append(rings)
    return polys


def wkt_lines(wkt):
    """LINESTRING o MULTILINESTRING → [[[lng, lat], ...], ...]."""
    if wkt.strip().upper().startswith("MULTI"):
        return [wkt_coords(p) for p in re.findall(r"\(([^()]*)\)", wkt)]
    return [wkt_coords(wkt)]


# ----------------------------------------------------------------------
# Índice por celdas
# ----------------------------------------------------------------------
class Cells:
    """Reparte cosas en celdas de ~500 m para buscar solo cerca."""

    def __init__(self, cell=0.005):
        """cell: lado de la celda, en grados."""
        self.cell = cell
        self.cells = defaultdict(list)
        self.spread = False  # si algo quedó en más de una celda

    def add(self, item, x0, y0, x1=None, y1=None):
        """Agrega algo con su punto o su rectángulo (lng, lat)."""
        x1 = x0 if x1 is None else x1
        y1 = y0 if y1 is None else y1
        c = self.cell
        xs, ys = range(int(x0 // c), int(x1 // c) + 1), range(int(y0 // c), int(y1 // c) + 1)
        self.spread = self.spread or len(xs) * len(ys) > 1
        for cx in xs:
            for cy in ys:
                self.cells[(cx, cy)].append(item)

    def near(self, x, y, radius):
        """Lo de las celdas a menos de radius metros (sin repetir)."""
        c = self.cell
        rx, ry = math.ceil(radius / (c * KX)), math.ceil(radius / (c * KY))
        cx, cy = int(x // c), int(y // c)
        get, out = self.cells.get, []
        for i in range(cx - rx, cx + rx + 1):
            for j in range(cy - ry, cy + ry + 1):
                if got := get((i, j)):
                    out.extend(got)
        if self.spread:  # (los puntos están en una sola celda: no se repiten)
            seen = set()
            out = [it for it in out if id(it) not in seen and not seen.add(id(it))]
        return out
