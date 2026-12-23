"""Lo que hay cerca de cada departamento: transporte, plazas y escuelas.

Con datos abiertos de la Ciudad (Buenos Aires Data) y de la Provincia:

- Estaciones de subte, premetro y Metrobús (Ciudad) y de tren (todo el
  Gran Buenos Aires, así que también Vicente López y San Isidro).
- Paradas de colectivo, con sus líneas (Ciudad, 2019).
- Espacios verdes públicos: plazas, parques y plazoletas (Ciudad).
- Escuelas: el padrón de la Ciudad y el de la Provincia (Vicente López
  y San Isidro), con su nivel y si son públicas o privadas.
- Arbolado público: los jacarandás.

Los build_* arman listas livianas (que capas.py guarda en capas.json) y
Near responde qué hay cerca de un punto.
"""

import csv
import io
import json
import re

from . import geo
from .common import to_float
from .geom import (
    Cells,
    Shape,
    bbox,
    gkba_to_lnglat,
    meters,
    rnd,
    simplify,
    wkt_point,
    wkt_polygons,
)

# Rectángulo de la Ciudad, Vicente López y San Isidro, con margen
AREA = (-58.62, -34.72, -58.33, -34.42)
RADIO = 1000  # m: lo que está más lejos no se cuenta como "cerca"
JACARANDA_RADIO = 60  # m: "en la cuadra"


def fix_mojibake(text):
    """Arregla un UTF-8 leído dos veces ("NUÃ‘EZ" → "NUÑEZ")."""
    if "Ã" not in text:
        return text
    for enc in ("cp1252", "latin-1"):
        try:
            return text.encode(enc).decode("utf-8")
        except UnicodeError:
            continue
    return text


def in_area(lng, lat):
    """Dice si un punto cae en la zona que busca Jacarandá."""
    return AREA[0] <= lng <= AREA[2] and AREA[1] <= lat <= AREA[3]


_SMALL = {"de", "del", "la", "las", "los", "el", "en", "y"}
_WORD = re.compile(r"[^\W\d_º°ª]+")


def nice(name):
    """Bien escrito: "PLAZA DE MISERERE" → "Plaza de Miserere".

    Cada palabra (también entre comillas o pegada a un número), con
    mayúscula inicial; "de", "la"… en minúscula; las que mezclan
    mayúsculas y minúsculas ("McDonald"), como vienen.
    """
    text = re.sub(r"\s+", " ", str(name or "")).strip()

    def word(m):
        w, low = m.group(), m.group().lower()
        if m.start() and low in _SMALL:
            return low
        if w.isupper() or w.islower() or w[1:].islower():
            return low[:1].upper() + low[1:]
        return w

    return _WORD.sub(word, text)


def _rows(text, **kwargs):
    """Las filas de un CSV (con polígonos enormes, como los parques)."""
    csv.field_size_limit(2**31 - 1)  # el máximo que acepta Windows
    return csv.DictReader(io.StringIO(text), **kwargs)


# ----------------------------------------------------------------------
# Transporte
# ----------------------------------------------------------------------
# El corredor de cada parada del Metrobús, por la calle donde está
_CORREDOR = {
    "cerrito": "9 de Julio",
    "carlos pellegrini": "9 de Julio",
    "lima": "9 de Julio",
    "bernardo de irigoyen": "9 de Julio",
    "paseo colon": "Paseo Colón",
    "leandro n alem": "Alem",
    "juan b justo": "Juan B. Justo",
    "san martin": "San Martín",
    "gral francisco fernandez de la cruz": "Fernández de la Cruz",
    "cnel roca": "Coronel Roca",
    "almte brown": "Almirante Brown",
    "intedente francisco rabanal": "Rabanal",
    "juan bautista alberdi": "Alberdi",
    "int bullrich": "Bullrich",
}
_LINEA_TREN = {"san martin": "San Martín", "tren de la costa": "Tren de la Costa"}


def _corredor(calle):
    key = re.sub(r"[^a-z ]", "", geo.fold(calle)).replace(" av", "").strip()
    key = re.sub(r"\s+", " ", key)
    return _CORREDOR.get(key) or nice(key)


def build_estaciones(subte, premetro, metrobus, trenes):
    """Estaciones: [{m: modo, l: línea, n: nombre, la, lo}].

    m: "s" subte, "p" premetro, "m" Metrobús, "t" tren. Del Metrobús,
    una parada por nombre y corredor (las dos manos están juntas).
    """
    out = []

    def add(modo, linea, nombre, lng, lat):
        if lng is not None and in_area(lng, lat):
            out.append(
                {"m": modo, "l": linea, "n": nombre, "la": round(lat, 6), "lo": round(lng, 6)}
            )

    for row in _rows(subte):
        p = wkt_point(row.get("geometry"))
        if p:
            add("s", (row.get("linea") or "").strip().upper(), nice(row.get("estacion")), *p)
    for f in json.loads(premetro).get("features", []):
        c = (f.get("geometry") or {}).get("coordinates") or [None, None]
        add("p", "", nice((f.get("properties") or {}).get("nombre")), c[0], c[1])
    seen = set()
    for row in _rows(metrobus):
        try:
            lng, lat = float(row["X"]), float(row["Y"])
        except (KeyError, TypeError, ValueError):
            continue
        key = (_corredor(row.get("CALLE")), nice(row.get("NOMBRE PAR")))
        if key[1] and key not in seen:
            seen.add(key)
            add("m", *key, lng, lat)
    for row in _rows(trenes):
        p = wkt_point(row.get("geometry"))
        linea = geo.fold((row.get("linea") or "").split(",")[0])
        if p and linea:
            add("t", _LINEA_TREN.get(linea) or nice(linea), nice(row.get("nombre")), *p)
    return out


MIN_PARADAS = 1000  # con menos, el archivo vino mal


def build_colectivos(text):
    """Paradas de colectivo de la Ciudad: [[lat, lng, [líneas]], …].

    El archivo es de agosto de 2019: las líneas cambian poco, pero
    alguna parada puede haberse mudado.
    """
    out = []
    for f in json.loads(text).get("features", []):
        lng, lat = ((f.get("geometry") or {}).get("coordinates") or [None, None])[:2]
        if lng is None or not in_area(lng, lat):
            continue
        props = {k.lower(): v for k, v in (f.get("properties") or {}).items()}
        lineas = {int(n) for i in range(1, 7) if (n := to_float(props.get(f"l{i}")) or 0) > 0}
        if lineas:
            out.append([round(lat, 5), round(lng, 5), sorted(lineas)])
    if len(out) < MIN_PARADAS:
        raise ValueError(f"paradas de colectivo: solo {len(out)}")
    return out


# ----------------------------------------------------------------------
# Plazas y parques
# ----------------------------------------------------------------------
_VERDES = {
    "plaza": "Plaza",
    "parque": "Parque",
    "parque semipublico": "Parque",
    "plazoleta": "Plazoleta",
    "jardin botanico": "Jardín Botánico",
    "jardin": "Jardín",
    "paseo": "Paseo",
}
VERDE_MIN_M2 = 1000  # los canteros y las plazoletas chicas no cuentan


def build_verdes(text):
    """Plazas y parques: [{n: nombre, k: tipo, p: polígonos, b: caja}].

    Sin canteros ni plazoletas chicas (menos de VERDE_MIN_M2).
    """
    out = []
    for row in _rows(text):
        kind = _VERDES.get(geo.fold(row.get("clasificac")))
        try:
            area = float(row.get("area") or 0)
        except ValueError:
            area = 0
        wkt = row.get("geometry") or ""
        if not kind or area < VERDE_MIN_M2 or "POLYGON" not in wkt.upper():
            continue
        polys = [[simplify(r) for r in p] for p in wkt_polygons(wkt)]
        polys = [p for p in polys if len(p[0]) >= 4]
        if not polys:
            continue
        name = nice(row.get("nombre"))
        out.append({"n": name, "k": kind, "p": rnd(polys), "b": rnd(bbox(polys))})
    return out


# ----------------------------------------------------------------------
# Escuelas
# ----------------------------------------------------------------------
# Niveles: "i" inicial (jardín), "p" primaria, "s" secundaria (comunes)
_NIVELES = (
    ("i", re.compile(r"inicial")),
    ("p", re.compile(r"primari")),
    ("s", re.compile(r"secundari")),
)
_COMUN = re.compile(r"adultos|especial|superior|formacion|complementari|artistic")


def _niveles(text):
    out = ""
    for part in re.split(r"[,|]", geo.fold(text)):
        if _COMUN.search(part):
            continue
        out += "".join(k for k, rx in _NIVELES if rx.search(part) and k not in out)
    return "".join(k for k in "ips" if k in out)


def build_escuelas(caba, pba, partidos=("Vicente López", "San Isidro")):
    """Escuelas: [{n: nombre, v: niveles, g: gestión, la, lo}].

    g: "E" pública (estatal) o "P" privada.

    caba: el padrón de la Ciudad (coordenadas de la Ciudad); pba: el de
    la Provincia (solo los partidos que se buscan). Una escuela con
    varias ofertas en el mismo edificio queda una vez, con todos sus
    niveles.
    """
    by_spot = {}

    def add(nombre, niveles, publica, lng, lat):
        if not niveles or lng is None or lat is None or not in_area(lng, lat):
            return
        key = (nice(nombre), round(lng, 4), round(lat, 4))
        e = by_spot.setdefault(
            key,
            {
                "n": key[0],
                "v": "",
                "g": "E" if publica else "P",
                "la": round(lat, 6),
                "lo": round(lng, 6),
            },
        )
        e["v"] = "".join(k for k in "ips" if k in e["v"] + niveles)

    for row in _rows(caba, delimiter=";"):
        if geo.fold(row.get("estado_loc_desc")) not in ("activo", ""):
            continue
        x, y = to_float(row.get("point_x")), to_float(row.get("point_y"))
        if not x or not y:
            continue
        lng, lat = gkba_to_lnglat(x, y)
        add(
            row.get("nombre_est"),
            _niveles(row.get("Oferta_CABA")),
            "estatal" in geo.fold(row.get("sector_desc")),
            lng,
            lat,
        )
    wanted = {geo.fold(p) for p in partidos}
    for row in _rows(pba):
        if geo.fold(row.get("municipio_nombre")) not in wanted:
            continue
        add(
            row.get("establecimiento_nombre"),
            _niveles(f"{row.get('nivel')} {row.get('modalidad')}"),
            "estatal" in geo.fold(row.get("sector")),
            to_float(row.get("longitud")),
            to_float(row.get("latitud")),
        )
    return list(by_spot.values())


# ----------------------------------------------------------------------
# Jacarandás
# ----------------------------------------------------------------------
def build_jacarandas(*texts):
    """Los jacarandás del arbolado público: [[lng, lat], ...]."""
    out = []
    for text in texts:
        for row in _rows(text):
            name = row.get("nombre_cientifico") or row.get("nombre_cie") or ""
            if not geo.fold(name).startswith("jacaranda"):
                continue
            lng, lat = to_float(row.get("long")), to_float(row.get("lat"))
            if lng and lat and in_area(lng, lat):
                out.append([round(lng, 5), round(lat, 5)])
    return out


# ----------------------------------------------------------------------
# Consulta por punto
# ----------------------------------------------------------------------
class Near:
    """Qué hay cerca de un punto."""

    def __init__(self, capas):
        """capas: lo guardado en capas.json ("estaciones"…)."""
        self.estaciones = capas.get("estaciones") or []
        self.verdes = capas.get("verdes") or []
        self.escuelas = capas.get("escuelas") or []
        self._est, self._ver, self._esc, self._jac = Cells(), Cells(), Cells(), Cells(0.002)
        self._shapes = {}  # plaza → Shape (se arma la primera vez que hace falta)
        for i, e in enumerate(self.estaciones):
            self._est.add(i, e["lo"], e["la"])
        for i, v in enumerate(self.verdes):
            self._ver.add(i, *v["b"])
        for i, e in enumerate(self.escuelas):
            self._esc.add(i, e["lo"], e["la"])
        for lng, lat in capas.get("jacarandas") or []:
            self._jac.add((lng, lat), lng, lat)

    def __bool__(self):
        """Dice si hay algo cargado."""
        return bool(self.estaciones or self.verdes or self.escuelas or self._jac.cells)

    def transporte(self, lat, lng, top=3):
        """[[estación, metros], ...]: la más cercana de 3 líneas.

        Y la de cada tipo que no haya entrado (subte, tren, metrobús),
        para los filtros: con tres metrobuses más cerca, un subte a 400
        m también cuenta.
        """
        best = {}
        for i in self._est.near(lng, lat, RADIO):
            e = self.estaciones[i]
            d = meters(lat, lng, e["la"], e["lo"])
            key = (e["m"], e["l"])
            if d <= RADIO and (key not in best or d < best[key][1]):
                best[key] = (i, d)
        near, modos = [], set()
        for i, d in sorted(best.values(), key=lambda t: t[1]):
            if len(near) < top or self.estaciones[i]["m"] not in modos:
                near.append([i, int(round(d, -1))])
                modos.add(self.estaciones[i]["m"])
        return near

    def verde(self, lat, lng):
        """[plaza, metros] de la plaza o parque más cercano, o None."""
        # de la caja más cercana a la más lejana: el borde nunca está
        # más cerca que su caja, así que cuando la caja queda más lejos
        # que la mejor plaza, se termina
        boxes = []
        for i in self._ver.near(lng, lat, RADIO):
            x0, y0, x1, y1 = self.verdes[i]["b"]
            gap = meters(lat, lng, min(max(lat, y0), y1), min(max(lng, x0), x1))
            if gap <= RADIO:
                boxes.append((gap, i))
        best = None
        for gap, i in sorted(boxes):
            if best and gap >= best[1]:
                break
            shape = self._shapes.get(i)
            if shape is None:
                shape = self._shapes[i] = Shape(self.verdes[i]["p"])
            d = shape.dist(lng, lat)
            if d <= RADIO and (best is None or d < best[1]):
                best = (i, d)
        return [best[0], int(round(best[1], -1))] if best else None

    def escuela(self, lat, lng):
        """{nivel: [escuela, metros]}: la más cercana de cada nivel."""
        best = {}
        for i in self._esc.near(lng, lat, RADIO):
            e = self.escuelas[i]
            d = meters(lat, lng, e["la"], e["lo"])
            if d > RADIO:
                continue
            for k in e["v"]:
                if k not in best or d < best[k][1]:
                    best[k] = (i, d)
        return {k: [i, int(round(d, -1))] for k, (i, d) in best.items()}

    def jacarandas(self, lat, lng):
        """Cuántos jacarandás hay a menos de JACARANDA_RADIO metros."""
        return sum(
            1
            for jl, jt in self._jac.near(lng, lat, JACARANDA_RADIO)
            if meters(lat, lng, jt, jl) <= JACARANDA_RADIO
        )

    def at(self, lat, lng, caba=True):
        """Lo que hay cerca: tp, pv, es y ja.

        tp: transporte; pv: plaza o parque; es: escuelas; ja:
        jacarandás. Las plazas y los jacarandás son datos de la Ciudad:
        fuera de ella no se buscan (no hay datos, y "no hay" sería
        falso).
        """
        out = {}
        if tp := self.transporte(lat, lng):
            out["tp"] = tp
        if es := self.escuela(lat, lng):
            out["es"] = es
        if caba:
            if pv := self.verde(lat, lng):
                out["pv"] = pv
            if ja := self.jacarandas(lat, lng):
                out["ja"] = ja
        return out

    def tables(self):
        """Las tablas a las que apuntan los índices de at()."""
        return {
            "estaciones": [[e["m"], e["l"], e["n"], e["la"], e["lo"]] for e in self.estaciones],
            "verdes": [[v["n"], v["k"]] for v in self.verdes],
            "escuelas": [[e["n"], e["v"], e["g"], e["la"], e["lo"]] for e in self.escuelas],
        }
