"""Límites de barrios, comunas y partidos, y ubicación de direcciones.

Los límites de la Ciudad vienen de Buenos Aires Data; los de los
partidos del Gran Buenos Aires, del Instituto Geográfico Nacional.
"""

import json
import re
import time
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from .common import DATA, read_url

GEO_DIR = DATA / "geo"
# Partidos del Gran Buenos Aires que se buscan, con su código del INDEC
PARTIDOS = {"Vicente López": "06861", "San Isidro": "06756"}
URLS = {
    "barrios": "https://cdn.buenosaires.gob.ar/datosabiertos/datasets/innovacion-transformacion-digital/barrios/barrios.geojson",
    "comunas": "https://cdn.buenosaires.gob.ar/datosabiertos/datasets/innovacion-transformacion-digital/comunas/comunas.geojson",
    "partidos": "https://wms.ign.gob.ar/geoserver/ign/ows?service=WFS&version=1.0.0&request=GetFeature"
    "&typeName=ign:departamento&outputFormat=application/json&CQL_FILTER="
    + urllib.parse.quote("in1 IN (" + ",".join(f"'{c}'" for c in PARTIDOS.values()) + ")"),
}
UA = "BuscadorDeptos/1.0 (uso personal)"

# Nombres oficiales con acentos (el archivo oficial viene sin acentos)
PRETTY = {
    "agronomia": "Agronomía",
    "constitucion": "Constitución",
    "nunez": "Núñez",
    "san cristobal": "San Cristóbal",
    "san nicolas": "San Nicolás",
    "velez sarsfield": "Vélez Sársfield",
    "villa gral. mitre": "Villa General Mitre",
    "villa general mitre": "Villa General Mitre",
    "paternal": "La Paternal",
    "la paternal": "La Paternal",
    "villa ortuzar": "Villa Ortúzar",
    "villa pueyrredon": "Villa Pueyrredón",
    "villa del parque": "Villa del Parque",
    "boca": "La Boca",
    "la boca": "La Boca",
    "pompeya": "Nueva Pompeya",
    "nueva pompeya": "Nueva Pompeya",
}

COMUNA_DE = {  # comuna de cada barrio oficial (buenosaires.gob.ar)
    "Retiro": 1,
    "San Nicolás": 1,
    "Puerto Madero": 1,
    "San Telmo": 1,
    "Monserrat": 1,
    "Constitución": 1,
    "Recoleta": 2,
    "Balvanera": 3,
    "San Cristóbal": 3,
    "La Boca": 4,
    "Barracas": 4,
    "Parque Patricios": 4,
    "Nueva Pompeya": 4,
    "Almagro": 5,
    "Boedo": 5,
    "Caballito": 6,
    "Flores": 7,
    "Parque Chacabuco": 7,
    "Villa Soldati": 8,
    "Villa Riachuelo": 8,
    "Villa Lugano": 8,
    "Liniers": 9,
    "Mataderos": 9,
    "Parque Avellaneda": 9,
    "Villa Real": 10,
    "Monte Castro": 10,
    "Versalles": 10,
    "Floresta": 10,
    "Vélez Sársfield": 10,
    "Villa Luro": 10,
    "Villa General Mitre": 11,
    "Villa Devoto": 11,
    "Villa del Parque": 11,
    "Villa Santa Rita": 11,
    "Coghlan": 12,
    "Saavedra": 12,
    "Villa Urquiza": 12,
    "Villa Pueyrredón": 12,
    "Núñez": 13,
    "Belgrano": 13,
    "Colegiales": 13,
    "Palermo": 14,
    "Chacarita": 15,
    "Villa Crespo": 15,
    "La Paternal": 15,
    "Villa Ortúzar": 15,
    "Agronomía": 15,
    "Parque Chas": 15,
}


def fold(s):
    """Pasa a minúsculas y saca los acentos."""
    s = unicodedata.normalize("NFD", str(s or ""))
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower().strip()


def is_partido(name):
    """Dice si el nombre es de un partido del Gran Buenos Aires."""
    return name in PARTIDOS


def pretty_barrio(name):
    """Nombre de barrio bien escrito."""
    f = fold(name)
    if f in PRETTY:
        return PRETTY[f]
    if f == "monserrat" or f == "montserrat":
        return "Monserrat"
    words = str(name).lower().split()
    return " ".join(
        w if i and w in ("del", "de", "la") else w.capitalize() for i, w in enumerate(words)
    )


def _download(url, timeout=60):
    return read_url(url, headers={"User-Agent": UA}, timeout=timeout)


def path(kind):
    """Archivo donde se guardan los límites de ese tipo."""
    return GEO_DIR / f"{kind}.geojson"


def ensure(log=print, browser_fetch=None, max_age_days=180):
    """Baja los GeoJSON oficiales si faltan.

    browser_fetch(url) -> texto, como plan B.
    """
    GEO_DIR.mkdir(parents=True, exist_ok=True)
    ok = True
    for kind, url in URLS.items():
        p = path(kind)
        if p.exists() and (time.time() - p.stat().st_mtime) < max_age_days * 86400:
            continue
        data = None
        try:
            data = _download(url)
            json.loads(data)
        except Exception as e:
            data = None
            if browser_fetch:
                try:
                    txt = browser_fetch(url)
                    json.loads(txt)
                    data = txt.encode("utf-8")
                except Exception as e2:
                    log(f"  No pude bajar los límites de {kind}: {e2}")
            else:
                log(f"  No pude bajar los límites de {kind}: {e}")
        if data:
            p.write_bytes(data)
            log(f"  Límites oficiales de {kind} descargados")
        elif not p.exists():
            ok = False
    return ok


def save(kind, text):
    """Guarda un GeoJSON de límites."""
    json.loads(text)  # valida
    GEO_DIR.mkdir(parents=True, exist_ok=True)
    path(kind).write_text(text, encoding="utf-8")


def _rings(geom):
    t = geom.get("type")
    if t == "Polygon":
        return [geom["coordinates"]]
    if t == "MultiPolygon":
        return geom["coordinates"]
    return []


class Index:
    """Ubica un punto en el barrio oficial que lo contiene."""

    def __init__(self):
        """Lee los límites de los barrios y de los partidos.

        Primero los barrios: en el borde con la General Paz manda el
        límite de la Ciudad.
        """
        self.items = []
        self.kinds = []
        for kind in ("barrios", "partidos"):
            p = path(kind)
            if not p.exists():
                continue
            try:
                gj = json.loads(p.read_text(encoding="utf-8"))
            except ValueError:  # archivo cortado: se vuelve a bajar
                p.unlink(missing_ok=True)
                continue
            n = len(self.items)
            for f in gj.get("features", []):
                self._add(kind, f)
            if len(self.items) > n:
                self.kinds.append(kind)

    def _add(self, kind, f):
        props = f.get("properties") or {}
        if kind == "partidos":
            nice = props.get("nam")
            if nice not in PARTIDOS:
                return
            comuna = None
        else:
            name = props.get("nombre") or props.get("BARRIO") or props.get("barrio")
            if not name:
                return
            nice = pretty_barrio(name)
            comuna = props.get("comuna") or props.get("COMUNA") or COMUNA_DE.get(nice)
            try:
                comuna = int(float(str(comuna).replace("Comuna", "").strip()))
            except Exception:
                comuna = COMUNA_DE.get(nice)
        polys = _rings(f.get("geometry") or {})
        xs = [pt[0] for poly in polys for pt in poly[0]]
        ys = [pt[1] for poly in polys for pt in poly[0]]
        if xs:
            self.items.append((nice, comuna, polys, (min(xs), min(ys), max(xs), max(ys))))

    def __bool__(self):
        """Dice si hay límites de barrios cargados."""
        return "barrios" in self.kinds

    def signature(self):
        """Qué límites se cargaron ("barrios+partidos").

        Si cambia (por ejemplo, se bajaron los de los partidos), hay
        que volver a ubicar todos los avisos.
        """
        return "+".join(self.kinds)

    def has(self, name):
        """Dice si hay límites para ese barrio (o partido)."""
        return any(it[0] == name for it in self.items)

    def neighbors(self, name):
        """Barrios vecinos de un barrio (aproximado).

        Barrios vecinos (aproximado: los rectángulos que los contienen
        se tocan).
        """
        if not hasattr(self, "_nb"):
            self._nb = {}
            pad = 0.002
            for a, _, _, (ax0, ay0, ax1, ay1) in self.items:
                self._nb[a] = {
                    b
                    for b, _, _, (bx0, by0, bx1, by1) in self.items
                    if b != a
                    and ax0 - pad <= bx1
                    and bx0 - pad <= ax1
                    and ay0 - pad <= by1
                    and by0 - pad <= ay1
                }
        return self._nb.get(name, set())

    @staticmethod
    def _in_ring(x, y, ring):
        inside = False
        n = len(ring)
        j = n - 1
        for i in range(n):
            xi, yi = ring[i][0], ring[i][1]
            xj, yj = ring[j][0], ring[j][1]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-15) + xi:
                inside = not inside
            j = i
        return inside

    def locate(self, lat, lng):
        """Barrio y comuna oficiales de un punto."""
        if lat is None or lng is None:
            return None, None
        x, y = lng, lat
        for name, comuna, polys, (x0, y0, x1, y1) in self.items:
            if not (x0 <= x <= x1 and y0 <= y <= y1):
                continue
            for poly in polys:
                if self._in_ring(x, y, poly[0]) and not any(
                    self._in_ring(x, y, h) for h in poly[1:]
                ):
                    return name, comuna
        return None, None


def simplified(kind):
    """Límites simplificados para dibujar en el mapa.

    GeoJSON con coordenadas redondeadas (más liviano para la página).
    """
    p = path(kind)
    if not p.exists():
        return None
    gj = json.loads(p.read_text(encoding="utf-8"))

    def rnd(c):
        if isinstance(c, (int, float)):
            return round(c, 5)
        return [rnd(x) for x in c]

    out = {"type": "FeatureCollection", "features": []}
    for f in gj.get("features", []):
        props = f.get("properties") or {}
        name = (
            props.get("nombre") or props.get("BARRIO") or props.get("barrio") or props.get("nam")
        )
        com = props.get("comuna") or props.get("COMUNAS") or props.get("COMUNA") or props.get("id")
        g = f.get("geometry") or {}
        out["features"].append(
            {
                "type": "Feature",
                "properties": {
                    "nombre": pretty_barrio(name) if name else None,
                    "comuna": com,
                    "barrios": props.get("barrios"),
                },
                "geometry": {
                    "type": g.get("type"),
                    "coordinates": rnd(g.get("coordinates") or []),
                },
            }
        )
    return out


# ----------------------------------------------------------------------
# Búsqueda de direcciones: USIG (oficial de la Ciudad) y, si no
# encuentra, OpenStreetMap
# ----------------------------------------------------------------------
LAST_ERROR = {}  # último error al consultar cada servicio (para mostrar qué pasó)
# si el normalizador de la Ciudad corta la conexión, no se le pregunta
# por un rato
_USIG_DOWN = [0.0]
GEOREF = "https://apis.datos.gob.ar/georef/api/direcciones"


def usig_ok():
    """Dice si el normalizador de la Ciudad está respondiendo."""
    return time.time() >= _USIG_DOWN[0]


def _usig_failed(e):
    LAST_ERROR["usig"] = f"{type(e).__name__}: {e}"[:300]
    _USIG_DOWN[0] = time.time() + 900  # 15 minutos


def _usig(q, n=5):
    """Busca una dirección en el normalizador de la Ciudad.

    Direcciones de la Ciudad según el normalizador oficial (USIG):
    [(etiqueta, lat, lng)]. Lanza error si no responde.
    """
    url = "https://servicios.usig.buenosaires.gob.ar/normalizar/?" + urllib.parse.urlencode(
        {"direccion": q, "geocodificar": "true", "srid": "4326", "maxOptions": str(n)}
    )
    data = json.loads(_download(url, timeout=10))
    out = []
    for d in data.get("direccionesNormalizadas") or []:
        if d.get("cod_partido") != "caba":
            continue
        c = d.get("coordenadas") or {}
        try:
            out.append(
                (d.get("direccion", q).replace(", CABA", ""), float(c.get("y")), float(c.get("x")))
            )
        except (TypeError, ValueError):
            continue
    LAST_ERROR.pop("usig", None)
    return out


def _split_partido(q):
    """("Maipú 200", "Vicente López") para "Maipú 200, Vicente López".

    Las direcciones de la Ciudad no llevan partido: ("Maipú 200", None).
    """
    base, _, rest = q.rpartition(", ")
    return (base, rest) if base and rest in PARTIDOS else (q, None)


def georef_many(qs):
    """Ubica varias direcciones con Georef (servicio nacional).

    Georef es el servicio nacional de normalización (datos.gob.ar). Las
    de un partido ("Maipú 200, Vicente López") se buscan en ese partido
    de la Provincia; las demás, en la Ciudad.
    """
    if not qs:
        return []
    items = []
    for q in qs:
        base, partido = _split_partido(q)
        it = {"direccion": base, "provincia": "06" if partido else "02", "max": 1}
        if partido:
            it["departamento"] = PARTIDOS[partido]
        items.append(it)
    body = json.dumps({"direcciones": items}).encode("utf-8")
    try:
        data = json.loads(
            read_url(
                GEOREF, body, {"User-Agent": UA, "Content-Type": "application/json"}, timeout=40
            )
        )
    except Exception as e:
        LAST_ERROR["georef"] = f"{type(e).__name__}: {e}"[:300]
        return ["error"] * len(qs)
    out = []
    for res in data.get("resultados") or []:
        d = (res.get("direcciones") or [None])[0] or {}
        u = d.get("ubicacion") or {}
        out.append(
            (float(u["lat"]), float(u["lon"]))
            if u.get("lat") is not None and u.get("lon") is not None
            else None
        )
    return (out + ["error"] * len(qs))[: len(qs)]


def geocode(q):
    """Busca una dirección o un lugar para el filtro de cercanía.

    Para "Cerca de una dirección o lugar": la Ciudad (USIG), si no el
    servicio nacional (Georef) y, para lugares con nombre (plazas,
    estaciones), OpenStreetMap.
    """
    q = (q or "").strip()
    if not q:
        return []
    out = []
    if usig_ok():
        try:
            out = [{"label": lbl, "lat": la, "lng": lo} for lbl, la, lo in _usig(q, 8)]
        except Exception as e:
            _usig_failed(e)
    if not out and re.search(r"\d", q):
        # la Ciudad y, después, los partidos que se buscan
        for prov, dep in [("02", None)] + [("06", c) for c in PARTIDOS.values()]:
            params = {"direccion": q, "provincia": prov, "max": "5"}
            if dep:
                params["departamento"] = dep
            try:
                url = GEOREF + "?" + urllib.parse.urlencode(params)
                for d in json.loads(_download(url, timeout=12)).get("direcciones") or []:
                    u = d.get("ubicacion") or {}
                    if u.get("lat") is not None:
                        lbl = (d.get("nomenclatura") or q).split(", Comuna")[0]
                        lbl = lbl.replace(", Buenos Aires", "").title()
                        out.append({"label": lbl, "lat": float(u["lat"]), "lng": float(u["lon"])})
            except Exception as e:
                LAST_ERROR["georef"] = f"{type(e).__name__}: {e}"[:300]
                break
            if out:
                break
    if not out:
        # lugares con nombre: primero en la Ciudad y, si no aparece, en
        # la zona norte (Vicente López y San Isidro)
        for suffix, box in (
            (", Ciudad Autónoma de Buenos Aires", "-58.535,-34.525,-58.33,-34.71"),
            (", Buenos Aires", "-58.61,-34.43,-58.45,-34.58"),
        ):
            try:
                url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
                    {
                        "q": q + suffix,
                        "format": "json",
                        "limit": "6",
                        "viewbox": box,
                        "bounded": "1",
                        "accept-language": "es",
                    }
                )
                for d in json.loads(_download(url, timeout=12)):
                    out.append(
                        {
                            "label": ", ".join(d.get("display_name", q).split(", ")[:3]),
                            "lat": float(d["lat"]),
                            "lng": float(d["lon"]),
                        }
                    )
            except Exception:
                break
            if out:
                break
    seen, uniq = set(), []
    for o in out:
        k = (round(o["lat"], 4), round(o["lng"], 4))
        if k not in seen:
            seen.add(k)
            uniq.append(o)
    return uniq[:8]


# ----------------------------------------------------------------------
# Avisos sin coordenadas: se ubican por la dirección (calle y altura)
# con el normalizador de la Ciudad o, en los partidos, con Georef
# ----------------------------------------------------------------------
def addr_query(addr, said=None):
    """La dirección a buscar de un aviso: "Santa Fe 3000".

    En un partido lleva el nombre ("Maipú 200, Vicente López"): la misma
    calle y altura puede estar en la Ciudad y en la Provincia. None si
    no hay calle y altura.
    """
    q = street_and_number(addr)
    return f"{q}, {said}" if q and said in PARTIDOS else q


def street_and_number(addr):
    """'Av.

    Santa Fe al 3000, Piso 2, Palermo' -> 'Santa Fe 3000'. None si no
    hay calle y altura.
    """
    if not addr:
        return None
    part = re.split(r"[,(]", str(addr))[0]
    part = re.sub(r"\b(piso|dto|depto|departamento|uf|unidad|pb)\b.*$", "", part, flags=re.I)
    m = re.search(
        r"^(.*?[A-Za-zÁÉÍÓÚÑáéíóúñü.]{3,}.*?)\s+(?:al\s+|n[°º]?\s*)?(\d{1,5})\b",
        part.strip(),
        flags=re.I,
    )
    if not m:  # esquina: "Thames y Honduras"
        corner = re.match(
            r"^\s*([^\d]{3,}?)\s+(?:y|esq\.?|esquina)\s+([^\d]{3,})$", part.strip(), flags=re.I
        )
        return f"{corner.group(1).strip()} y {corner.group(2).strip()}" if corner else None
    street = re.sub(r"^(av|avda|avenida)\.?\s+", "", m.group(1).strip(), flags=re.I)
    num = int(m.group(2))
    if num < 1 or num > 20000 or len(street) < 3:
        return None
    return f"{street} {num}"


_STREET_STOP = {
    "av",
    "avda",
    "avenida",
    "pasaje",
    "pje",
    "calle",
    "doctor",
    "dr",
    "de",
    "del",
    "la",
    "el",
    "las",
    "los",
    "gral",
    "general",
    "presidente",
    "pte",
    "mariscal",
    "san",
    "santa",
    "ing",
    "ingeniero",
    "tte",
    "teniente",
    "coronel",
    "cnel",
    "y",
    "esq",
    "esquina",
    "al",
}


def street_key(q):
    """Palabra principal del nombre de la calle ("Av.

    Pres. Figueroa Alcorta 3000" -> "figueroa"): sirve para contar
    calles distintas aunque estén escritas de varias formas.
    """
    if not q:
        return None
    st = re.sub(r"\s\d+$", "", q)
    words = [w for w in re.findall(r"[a-z]+", fold(st)) if w not in _STREET_STOP and len(w) > 2]
    return max(words, key=len) if words else None


def geocode_one(q):
    """Ubica una dirección con el normalizador de la Ciudad.

    Devuelve (lat, lng), None o "error" (si no respondió).
    """
    try:
        hits = _usig(q, 5)
    except Exception as e:
        _usig_failed(e)
        return "error"
    return (hits[0][1], hits[0][2]) if hits else None


def _locate_many(qs, ex):
    """Ubica varias direcciones.

    Las de la Ciudad con USIG si está respondiendo (es el más preciso);
    lo que falle y las de los partidos, con Georef de a muchas por
    pedido.
    """
    # el normalizador de la Ciudad no sirve para los partidos: esas van
    # directo a Georef
    city = [i for i, q in enumerate(qs) if not _split_partido(q)[1]]
    res = ["error"] * len(qs)
    if usig_ok():
        for i, r in zip(city, ex.map(geocode_one, [qs[i] for i in city]), strict=True):
            res[i] = r
    miss = [i for i, r in enumerate(res) if r == "error"]
    if miss:
        alt = georef_many([qs[i] for i in miss])
        for i, r in zip(miss, alt, strict=False):
            res[i] = r
    return res


def fill_geocache(con, log=print, limit=3000, workers=4, budget=None, progress=None):
    """Ubica por dirección los avisos activos que no traen coordenadas.

    Guarda el resultado (también los que no se encontraron, que se
    vuelven a probar a las dos semanas) para no preguntar de más.
    Devuelve cuántas direcciones nuevas se ubicaron. Se saltean los
    avisos de un departamento que ya tiene ubicación por otro portal.
    budget: segundos como máximo (lo que falte queda para la próxima).
    progress(hechas, total): para mostrar avance.
    """
    have = {
        r[0]
        for r in con.execute(
            "SELECT q FROM geocache WHERE lat IS NOT NULL OR at > datetime('now', '-14 days')"
        )
    }
    located, pending = set(), []
    for cl, uid, nj in con.execute(
        "SELECT cluster, uid, norm_json FROM listings WHERE active=1 AND norm_json IS NOT NULL"
    ):
        n = json.loads(nj)
        q = addr_query(n.get("address"), n.get("barrio_aviso"))
        if n.get("coord_check"):  # un punto a confirmar con la dirección
            pending.append((None, q))
        elif n.get("lat") is not None:
            located.add(cl or uid)
        else:
            pending.append((cl or uid, q))
    todo, seen = [], set()
    for key, q in pending:
        if key is not None and key in located:
            continue
        if q and q not in have and q not in seen:
            seen.add(q)
            todo.append(q)
    todo = todo[:limit]
    if not todo:
        return 0
    log(
        f"  Ubicando en el mapa {len(todo)} direcciones de avisos sin coordenadas (o con "
        "coordenadas que hay que confirmar)…"
    )
    found, done, t0 = 0, 0, time.time()
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for i in range(0, len(todo), 60):  # se guarda de a tandas: si se corta, lo hecho queda
            if budget and time.time() - t0 > budget:
                log(f"  (quedan {len(todo) - done} direcciones para la próxima)")
                break
            chunk = todo[i : i + 60]
            results = _locate_many(chunk, ex)
            if all(r == "error" for r in results):
                log(
                    "  No respondió ningún servicio de direcciones "
                    f"({LAST_ERROR.get('georef') or LAST_ERROR.get('usig') or 'sin conexión'}); "
                    "se reintenta la próxima vez"
                )
                break
            with con:
                for q, res in zip(chunk, results, strict=False):
                    if res == "error":
                        continue
                    lat, lng = res if res else (None, None)
                    found += 1 if res else 0
                    con.execute(
                        "INSERT OR REPLACE INTO geocache(q, lat, lng, at) "
                        "VALUES(?,?,?,datetime('now'))",
                        (q, lat, lng),
                    )
            done += len(chunk)
            if progress:
                progress(done, len(todo))
    if done:
        via = (
            ""
            if usig_ok()
            else " (el mapa de la Ciudad no respondió: se usó el servicio nacional Georef)"
        )
        log(f"  {found} de {done} direcciones ubicadas{via}")
    return found
