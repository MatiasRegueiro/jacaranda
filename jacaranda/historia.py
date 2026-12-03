"""Precio del m² por barrio a lo largo del tiempo.

Dos fuentes:

- Las series oficiales del Instituto de Estadística y Censos de la
  Ciudad (IDECBA): precio promedio de publicación del m² en dólares de
  departamentos en venta, por barrio y por trimestre, desde 2006 (1
  ambiente, desde 2017). Se bajan del banco de datos y se renuevan
  solas.
- Una foto diaria de los avisos que junta Jacarandá, con la misma
  medida (precio dividido por la superficie cubierta), para seguir la
  evolución entre un informe oficial y el siguiente.
"""

import io
import json
import re
import time
import zipfile

# Python 3.12 trae expat >= 2.6: no sigue entidades externas y frena las
# "bombas" de entidades, así que leer el Excel oficial es seguro.
from xml.etree import ElementTree  # nosec B405

from . import db as dbm
from .common import DATA, now_iso, read_url
from .geo import COMUNA_DE
from .normalize import official_barrio

FILE = DATA / "geo" / "m2_historia.json"
BANCO = "https://www.estadisticaciudad.gob.ar/eyc/banco-datos/"
UPLOADS = "https://www.estadisticaciudad.gob.ar/eyc/wp-content/uploads/"
_PAGE = (
    "precio-promedio-de-publicacion-del-metro-cuadrado-dolares-de-departamentos-en-venta-de-"
    "{0}-por-barrio-ciudad-de-buenos-aires-{1}-2do-trimestre-de-2024/"
)
# clave: (ambientes y estado, desde cuándo, archivo, carpeta conocida)
SERIES = {
    "1u": ("1-ambiente-usados", "1er-trimestre-de-2017", "MI_DVP_AX10", "2025/01"),
    "1e": ("1-ambiente-a-estrenar", "1er-trimestre-de-2017", "MI_DVP_AX09", "2025/01"),
    "2u": ("2-ambientes-usados", "4to-trimestre-de-2006", "MI_DVP_AX03", "2026/01"),
    "2e": ("2-ambientes-a-estrenar", "4to-trimestre-de-2006", "MI_DVP_AX01", "2026/01"),
    "3u": ("3-ambientes-usados", "4to-trimestre-de-2006", "MI_DVP_AX04", "2026/01"),
    "3e": ("3-ambientes-a-estrenar", "4to-trimestre-de-2006", "MI_DVP_AX02", "2026/01"),
}
SEG_LABEL = {
    "1u": "1 ambiente usado",
    "1e": "1 ambiente a estrenar",
    "2u": "2 ambientes usados",
    "2e": "2 ambientes a estrenar",
    "3u": "3 ambientes usados",
    "3e": "3 ambientes a estrenar",
}
MAX_AGE_DAYS = 15  # el informe es trimestral: se mira cada dos semanas
# nombres del instituto distintos de los de los límites oficiales
ALIAS = {
    "boca": "La Boca",
    "paternal": "La Paternal",
    "pompeya": "Nueva Pompeya",
    "villa gral. mitre": "Villa General Mitre",
    "villa gral mitre": "Villa General Mitre",
}
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
MAX_XML = 40_000_000  # bytes de una hoja ya descomprimida


def barrio_name(name):
    """Nombre del barrio como lo usa Jacarandá (None si no lo es)."""
    name = " ".join(str(name or "").split())
    return ALIAS.get(name.lower()) or official_barrio(name)


def _col(ref):
    """Número de columna de una celda ("B4" -> 2, "AA7" -> 27)."""
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n


def _xml(z, name):
    """Lee un XML de dentro del archivo, con un tope de tamaño.

    El archivo viene del sitio oficial por https. La versión de expat
    que trae Python (2.4.1 o más nueva) frena la expansión de entidades
    en cadena y ElementTree no resuelve entidades externas.
    """
    if z.getinfo(name).file_size > MAX_XML:
        raise ValueError("planilla demasiado grande")
    return ElementTree.fromstring(z.read(name))  # noqa: S314 # nosec B314


def read_xlsx(raw):
    """Primera hoja de un archivo Excel: {fila: {columna: texto}}.

    Lee el archivo como lo que es (un zip con XML), sin librerías
    externas.
    """
    tag = f"{{{NS['m']}}}t"
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = _xml(z, "xl/sharedStrings.xml")
            shared = [
                "".join(t.text or "" for t in si.iter(tag)) for si in root.findall("m:si", NS)
            ]
        root = _xml(z, "xl/worksheets/sheet1.xml")
    rows = {}
    for row in root.iter(f"{{{NS['m']}}}row"):
        cells = {}
        for c in row.findall("m:c", NS):
            kind = c.get("t")
            v = c.find("m:v", NS)
            if kind == "inlineStr":
                text = "".join(t.text or "" for t in c.iter(tag))
            elif v is None:
                continue
            elif kind == "s":
                text = shared[int(v.text)]
            else:
                text = v.text
            cells[_col(c.get("r"))] = text
        rows[int(row.get("r"))] = cells
    return rows


def parse_series(raw):
    """Convierte la planilla del instituto en un diccionario.

    trimestres: ["2006-4", "2007-1", …]; provisorios: los trimestres
    con dato provisorio; barrios: {nombre: [valor o None]}, con la
    Ciudad entera como "Ciudad". Los valores van redondeados.
    """
    rows = read_xlsx(raw)
    head = next(r for r in sorted(rows) if len(_years(rows[r])) >= 2)  # la fila de los años
    years, quarters = _years(rows[head]), rows.get(head + 1, {})
    cols, year = [], None
    for c in sorted(quarters):
        if c == 1:
            continue
        year = years.get(c, year)  # el año va en la primera columna de cada grupo
        m = re.match(r"\s*([1-4])", quarters[c])
        if year and m:
            cols.append((c, f"{year}-{m.group(1)}", "*" in quarters[c]))
    if not cols:
        raise ValueError("la planilla no tiene el formato esperado")
    out = {"trimestres": [q for _, q, _ in cols], "provisorios": [q for _, q, p in cols if p]}
    barrios, unknown = {}, []
    for r in sorted(rows):
        name = " ".join((rows[r].get(1) or "").split())
        if r <= head + 1 or not name:
            continue
        cells = rows[r]
        key = "Ciudad" if name.lower() == "total" else barrio_name(name)
        if not key:
            if any(c in cells for c, _, _ in cols):
                unknown.append(name)  # fila con datos de un nombre que no reconozco
            continue
        vals = []
        for c, _, _ in cols:
            try:
                vals.append(round(float(cells.get(c))))
            except (TypeError, ValueError):
                vals.append(None)  # "///": pocos avisos para dar un valor
        if any(v is not None for v in vals):
            barrios[key] = vals
    out["barrios"] = barrios
    if unknown:
        out["sin_reconocer"] = unknown
    return out


def _years(cells):
    """{columna: año} de una fila (vacío si no es la de los años)."""
    out = {}
    for c, v in cells.items():
        m = re.fullmatch(r"\s*((?:19|20)\d\d)(?:\.0)?\s*\*?", str(v))
        if c > 1 and m:
            out[c] = int(m.group(1))
    return out


def _download(key):
    """Baja una serie del instituto.

    Busca el archivo en su página (cambia de carpeta en cada
    actualización) y, si no puede, prueba la dirección conocida.
    """
    what, since, fname, folder = SERIES[key]
    page = BANCO + _PAGE.format(what, since)
    url = UPLOADS + f"{folder}/{fname}.xlsx"
    try:
        html = read_url(page, timeout=30, max_bytes=3_000_000).decode("utf-8", "replace")
        m = re.search(r'href="(https://[^"]+/' + fname + r'\.xlsx)"', html)
        if m:
            url = m.group(1)
    except Exception:  # noqa: S110 (sin la página se prueba la dirección conocida)
        pass
    data = parse_series(read_url(url, timeout=60, max_bytes=5_000_000))
    data.update(titulo=SEG_LABEL[key], pagina=page, archivo=url)
    return data


def load():
    """Las series guardadas ({} si todavía no se bajaron)."""
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def ensure(log=print, force=False):
    """Baja o renueva las series oficiales; True si cambió algo.

    Si no hay internet o el sitio cambió, queda lo que había.
    """
    old = load()
    series = dict(old.get("series") or {})
    age = time.time() - FILE.stat().st_mtime if FILE.exists() else None
    fresh = age is not None and age < MAX_AGE_DAYS * 86400
    if not force and fresh and all(k in series for k in SERIES):
        return False
    got, errors = 0, []
    for key in SERIES:
        try:
            series[key] = _download(key)
            got += 1
        except Exception as e:
            errors.append(f"{SEG_LABEL[key]}: {e.__class__.__name__}")
    if errors:
        log(f"  (no pude bajar el precio del m² oficial de {', '.join(errors)})")
    if not got:
        return False  # sin cambios: se reintenta en la próxima vuelta
    data = {"fecha": now_iso(), "series": series}
    FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(FILE)
    return series != (old.get("series") or {})


# ----------------------------------------------------------------------
# Foto diaria de los avisos de Jacarandá
# ----------------------------------------------------------------------
def segment(item):
    """Segmento comparable con la serie oficial ("2u": 2 amb. usado)."""
    amb = item.get("am")
    if amb not in (1, 2, 3):
        return None
    if item.get("an") == 0 and item.get("eo") == "Terminado":
        return f"{amb}e"
    if (item.get("an") or 0) >= 1:
        return f"{amb}u"
    return None


def snapshot(con, items):
    """Guarda (o actualiza) el m² promedio de hoy por barrio y segmento.

    Misma medida que la oficial: precio en dólares dividido por la
    superficie cubierta. Se descarta el 10 % de cada punta para que no
    pesen los avisos mal cargados.
    """
    groups = {}
    for x in items:
        seg, sc, price, barrio = segment(x), x.get("sc"), x.get("p"), x.get("b")
        if not (seg and sc and price and barrio) or x.get("gn") or x.get("aq") or x.get("alq"):
            continue
        m2 = price / sc
        if 400 <= m2 <= 15000:
            groups.setdefault((barrio, seg), []).append(m2)
            if barrio in COMUNA_DE:  # Vicente López y San Isidro no son parte de la Ciudad
                groups.setdefault(("Ciudad", seg), []).append(m2)
    day = now_iso()[:10]
    rows = []
    for (barrio, seg), vals in groups.items():
        if len(vals) < 10:
            continue
        vals.sort()
        cut = len(vals) // 10
        core = vals[cut : len(vals) - cut]
        rows.append((day, barrio, seg, len(vals), round(sum(core) / len(core))))
    with dbm.tx(con):
        con.executemany(
            "INSERT OR REPLACE INTO m2_hist(day, barrio, seg, n, prom) VALUES(?,?,?,?,?)", rows
        )
    return len(rows)


def own_history(con):
    """Las fotos guardadas.

    {segmento: {barrio: [[día, promedio, avisos], …]}}
    """
    out = {}
    for r in con.execute("SELECT day, barrio, seg, n, prom FROM m2_hist ORDER BY day"):
        out.setdefault(r["seg"], {}).setdefault(r["barrio"], []).append(
            [r["day"], r["prom"], r["n"]]
        )
    return out
