"""Convierte los datos crudos de cada portal en una ficha unificada.

Cada característica queda marcada según de dónde salió:
  1 = el portal la informa como dato 2 = se detectó en la descripción
  del aviso
 -1 = la descripción la niega explícitamente ("no apto crédito")
"""

import html
import math
import re
import unicodedata
from functools import lru_cache

from .common import now as now_local
from .geo import COMUNA_DE

# ----------------------------------------------------------------------
# Taxonomía de características (lo que se ve como filtros en la página)
# key, etiqueta, grupo, patrones en datos del portal, patrones en
# descripción, negaciones en descripción Todos los patrones se aplican
# sobre texto en minúscula y SIN acentos.
# ----------------------------------------------------------------------
FEATURES = [
    # Características de la propiedad
    (
        "apto_credito",
        "Apto crédito",
        "Propiedad",
        [r"apto credito"],
        [r"apto (a |al |para )?(un )?credito", r"acepta credito"],
        [
            r"no (es |esta |resulta )?apto (a |al |para )?(un )?credito",
            r"no acepta credito",
            r"no apto cred",
        ],
    ),
    (
        "apto_profesional",
        "Apto profesional",
        "Propiedad",
        [r"apto profesi"],
        [r"apto (uso )?profesional"],
        [r"no (es )?apto (uso )?profesional"],
    ),
    (
        "mascotas",
        "Permite mascotas",
        "Propiedad",
        [r"mascota"],
        [r"(acepta|permite|admite)n? mascotas", r"apto mascotas", r"pet ?friendly"],
        [r"no (se )?(acepta|permite|admite)n? mascotas", r"sin mascotas"],
    ),
    (
        "luminoso",
        "Luminoso",
        "Propiedad",
        [r"luminos"],
        [r"luminos", r"mucha luz", r"excelente luz"],
        [r"poco luminos"],
    ),
    (
        "vista_abierta",
        "Vista abierta",
        "Propiedad",
        [r"vista (abierta|panoramica|despejada)"],
        [r"vista (abierta|panoramica|despejada|al rio|al parque)"],
        [],
    ),
    (
        "reciclado",
        "Reciclado",
        "Propiedad",
        [r"reciclad"],
        [r"reciclad", r"a nuevo\b", r"renovad"],
        [],
    ),
    (
        "amoblado",
        "Amoblado",
        "Propiedad",
        [r"amoblad", r"amueblad"],
        [r"(se vende |venta )(totalmente |completamente )?(amoblad|amueblad|con muebles)"],
        [r"sin muebles"],
    ),
    (
        "accesible",
        "Apto movilidad reducida",
        "Propiedad",
        [r"movilidad reducida", r"accesib", r"rampa", r"silla de ruedas"],
        [r"movilidad reducida"],
        [],
    ),
    (
        "financiacion",
        "Ofrece financiación",
        "Propiedad",
        [r"financiacion"],
        [r"financiacion", r"\bfinancia\b", r"cuotas"],
        [r"sin financiacion", r"no (se )?financia"],
    ),
    # Ambientes "balcón francés" es solo una baranda frente a una
    # ventana: no cuenta como balcón
    (
        "balcon",
        "Balcón",
        "Ambientes",
        [r"balcon(?!(es)?:? frances)"],
        [r"balcon(?!(es)? frances)"],
        [r"sin balcon"],
    ),
    (
        "terraza",
        "Terraza",
        "Ambientes",
        [r"terraza"],
        [r"terraza (propia|privada|exclusiva)", r"con terraza", r"terraza de uso exclusivo"],
        [],
    ),
    (
        "patio",
        "Patio",
        "Ambientes",
        [r"\bpatio(?! de luz)"],
        [r"patio (propio|privado|exclusivo)", r"con patio(?! de luz)"],
        [],
    ),
    (
        "jardin",
        "Jardín",
        "Ambientes",
        [r"(?<!^a )jardin"],  # "a jardín" es hacia dónde da, no un jardín
        [r"jardin (propio|privado)", r"con jardin"],
        [],
    ),
    ("lavadero", "Lavadero", "Ambientes", [r"lavadero"], [r"lavadero"], [r"sin lavadero"]),
    (
        "lavarropas",
        "Conexión para lavarropas",
        "Ambientes",
        [r"lavarrop", r"lava ?ropa"],
        [
            r"lavarrop",
            r"lava ?ropas",
            r"(conexion|instalacion|toma|bajada|desague)( de agua)? (p/? ?|para |de )(el )?lava",
        ],
        [
            r"sin (lugar|espacio|conexion|instalacion) (p/? ?|para )(el )?lavarrop",
            r"no (tiene|hay) (lugar|espacio|conexion) (p/? ?|para )(el )?lavarrop",
        ],
    ),
    ("living_comedor", "Living comedor", "Ambientes", [r"living"], [r"living[ -]?comedor"], []),
    (
        "comedor_diario",
        "Comedor diario",
        "Ambientes",
        [r"comedor (de )?diario", r"desayunador"],
        [r"comedor (de )?diario"],
        [],
    ),
    (
        "cocina_separada",
        "Cocina separada",
        "Ambientes",
        [r"cocina (separada|independiente)"],
        [r"cocina (separada|independiente)"],
        [],
    ),
    # Horno: ningún portal lo carga como dato, sale de la descripción.
    # Muchos departamentos nuevos traen solo anafe. No cuentan el horno
    # de barro o pizzero del quincho ni el microondas.
    (
        "horno",
        "Horno",
        "Ambientes",
        [r"\bhorno\b"],
        [r"\bhorno\b(?! (de barro|a lena|pizzero|(a )?microondas))"],
        [
            r"\bsin horno\b",
            r"\bno (tiene|posee|cuenta con|incluye) horno\b",
            r"\b(solo|solamente|unicamente) (con )?anafe",
        ],
    ),
    (
        "solo_anafe",
        "Solo anafe (sin horno)",
        "Ambientes",
        [],
        [
            r"\A(?![\s\S]*\bhorno\b(?! (de barro|a lena|pizzero|(a )?microondas)))[\s\S]*\banafe",
            r"\bsin horno\b",
            r"\b(solo|solamente|unicamente) (con )?anafe",
        ],
        [],
    ),
    ("suite", "Dormitorio en suite", "Ambientes", [r"suite"], [r"en suite"], []),
    ("vestidor", "Vestidor", "Ambientes", [r"vestidor"], [r"vestidor"], []),
    ("toilette", "Toilette", "Ambientes", [r"toilette"], [r"toilette"], []),
    (
        "dependencia",
        "Dependencia de servicio",
        "Ambientes",
        [r"dependencia"],
        [r"dependencia de servicio"],
        [],
    ),
    ("baulera", "Baulera", "Ambientes", [r"baulera"], [r"baulera"], []),
    ("escritorio", "Escritorio", "Ambientes", [r"escritorio"], [r"\bescritorio\b"], []),
    # Edificio y amenities
    # "cochera optativa": se vende aparte
    ("cochera", "Cochera", "Edificio", [r"cochera(?!s? (optativa|opcional))"], [], []),
    (
        "ascensor",
        "Ascensor",
        "Edificio",
        [r"ascensor"],
        [r"ascensor"],
        [r"sin ascensor", r"no (tiene|posee) ascensor", r"por escalera"],
    ),
    (
        "encargado",
        "Encargado",
        "Edificio",
        [r"encargad", r"portero"],
        [r"encargad", r"portero"],
        [],
    ),
    (
        "seguridad",
        "Seguridad o vigilancia",
        "Edificio",
        [r"vigilancia", r"seguridad"],
        [r"vigilancia (24|permanente|privada)", r"seguridad (24|privada|las 24)"],
        [],
    ),
    # "pileta" también es la pileta de la cocina o de lavar
    (
        "pileta",
        "Pileta",
        "Edificio",
        [r"pileta", r"piscina"],
        [
            r"piscina",
            (
                r"pileta(?! (de |para )?(lavar|la cocina|cocina|lavadero|acero|bano|colgar)|s? "
                r"(doble|simple|colgante))"
            ),
        ],
        [],
    ),
    ("parrilla", "Parrilla", "Edificio", [r"parrilla"], [r"parrilla"], []),
    (
        "sum",
        "SUM",
        "Edificio",
        [r"\bsum\b", r"salon de usos"],
        [r"\bs\.?u\.?m\.?\b", r"salon de usos multiples"],
        [],
    ),
    ("gimnasio", "Gimnasio", "Edificio", [r"gimnasio", r"\bgym\b"], [r"gimnasio", r"\bgym\b"], []),
    ("solarium", "Solárium", "Edificio", [r"solarium"], [r"solarium"], []),
    ("laundry", "Laundry", "Edificio", [r"laundry", r"^lavanderia$"], [r"laundry"], []),
    ("quincho", "Quincho", "Edificio", [r"quincho"], [r"quincho"], []),
    ("cancha", "Cancha de deportes", "Edificio", [r"cancha"], [r"cancha de"], []),
    (
        "spa",
        "Sauna, spa o hidromasaje",
        "Edificio",
        [r"sauna", r"\bspa\b", r"hidromasaje", r"jacuzzi"],
        [r"sauna", r"\bspa\b", r"hidromasaje", r"jacuzzi"],
        [],
    ),
    ("cowork", "Cowork", "Edificio", [r"cowork"], [r"co-?work"], []),
    ("bicicletero", "Bicicletero", "Edificio", [r"bicicletero"], [r"bicicletero"], []),
    # Servicios
    (
        "gas",
        "Gas natural",
        "Servicios",
        [r"gas natural"],
        [r"gas natural"],
        [r"sin gas", r"no (tiene|hay) gas"],
    ),
    ("agua_corriente", "Agua corriente", "Servicios", [r"agua corriente"], [], []),
    (
        "electricidad",
        "Electricidad",
        "Servicios",
        [r"electricidad", r"^luz( electrica)?$"],
        [],
        [],
    ),
    (
        "calefaccion",
        "Calefacción",
        "Servicios",
        [r"calefaccion", r"radiante", r"caldera", r"radiador", r"tiro balanceado"],
        [r"calefaccion", r"(losa|piso) radiante", r"radiadores", r"tiro balanceado"],
        [r"sin calefaccion"],
    ),
    (
        "losa_radiante",
        "Losa radiante",
        "Servicios",
        [r"(losa|piso) radiante"],
        [r"(losa|piso) radiante"],
        [],
    ),
    (
        "aire",
        "Aire acondicionado",
        "Servicios",
        [r"aire acondicionado", r"\bsplit"],
        [r"aire acondicionado", r"\bsplits?\b", r"\ba/?a\b"],
        [],
    ),
    (
        "agua_caliente_central",
        "Agua caliente central",
        "Servicios",
        [r"agua caliente central"],
        [r"agua caliente central"],
        [],
    ),
    ("termotanque", "Termotanque", "Servicios", [r"termotanque"], [r"termotanque"], []),
    ("calefon", "Calefón", "Servicios", [r"calefon\b"], [r"calefon\b"], []),
    (
        "internet",
        "Internet",
        "Servicios",
        [r"internet", r"wi-?fi", r"fibra"],
        [r"fibra optica"],
        [],
    ),
    ("cable", "TV por cable", "Servicios", [r"cable"], [], []),
    ("telefono", "Teléfono", "Servicios", [r"telefono"], [], []),
]


def _any_of(pats):
    """Una sola expresión regular con todas las variantes.

    Es mucho más rápido que probarlas de a una.
    """
    return re.compile("|".join(f"(?:{p})" for p in pats), re.MULTILINE) if pats else None


_COMPILED = [(k, _any_of(lp), _any_of(dp), _any_of(np)) for k, _, _, lp, dp, np in FEATURES]


CABAPROP_BARRIOS = {
    1: "Abasto",
    2: "Agronomía",
    3: "Almagro",
    4: "Almagro Norte",
    5: "Almagro Sur",
    6: "Balvanera",
    7: "Balvanera Congreso",
    8: "Balvanera Once",
    9: "Barracas",
    10: "Barrio Norte",
    11: "Barrio Norte La Isla",
    12: "Barrio Norte Parque Las Heras",
    13: "Barrio Norte Recoleta",
    14: "Belgrano",
    15: "Belgrano Barrancas",
    16: "Belgrano C",
    17: "Belgrano La Imprenta",
    18: "Belgrano R",
    19: "Boedo",
    20: "Caballito",
    21: "Caballito Barrio Inglés",
    22: "Caballito Cid Campeador",
    23: "Caballito Norte",
    24: "Caballito Parque Rivadavia",
    25: "Caballito Primera Junta",
    26: "Caballito Sur",
    27: "Chacarita",
    28: "Coghlan",
    29: "Colegiales",
    30: "Constitución",
    31: "Flores",
    32: "Flores Norte",
    33: "Flores Sur",
    34: "Floresta",
    35: "Floresta Norte",
    36: "Floresta Sur",
    37: "La Boca",
    38: "La Paternal",
    39: "Liniers",
    40: "Mataderos",
    41: "Microcentro / Centro",
    42: "Monserrat",
    43: "Monte Castro",
    44: "Nuñez",
    45: "Nuñez Lomas",
    46: "Nuñez River",
    47: "Palermo",
    48: "Palermo Botánico",
    49: "Palermo Boulevard",
    50: "Palermo Chico",
    51: "Palermo Hollywood",
    52: "Palermo Las Cañitas",
    53: "Palermo Pacífico",
    54: "Palermo Plaza Italia",
    55: "Palermo Soho",
    56: "Palermo Viejo",
    57: "Parque Avellaneda",
    58: "Parque Centenario",
    59: "Parque Chacabuco",
    60: "Parque Chas",
    61: "Parque Patricios",
    62: "Pompeya",
    63: "Primera Junta",
    64: "Puerto Madero",
    65: "Retiro",
    66: "Retiro Catalinas",
    67: "Retiro Plaza San Martín",
    68: "Saavedra",
    69: "San Cristóbal",
    70: "San Nicolás",
    71: "San Nicolás Tribunales",
    72: "San Telmo",
    73: "Vélez Sarsfield",
    74: "Versalles",
    75: "Villa Crespo",
    76: "Villa del Parque",
    77: "Villa Devoto",
    78: "Villa General Mitre",
    79: "Villa Lugano",
    80: "Villa Luro",
    81: "Villa Ortúzar",
    82: "Villa Pueyrredón",
    83: "Villa Real",
    84: "Villa Riachuelo",
    85: "Villa Santa Rita",
    86: "Villa Soldati",
    87: "Villa Urquiza",
    88: "Recoleta",
}

MESES = (
    "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|"
    "octubre|noviembre|diciembre"
)


# Marcas de acento (lo que queda separado después de descomponer con
# NFD). Con una expresión regular es varias veces más rápido que
# recorrer letra por letra, y da exactamente lo mismo.
_MARKS = re.compile(
    "[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f]"
)


def _fold(s):
    if s.isascii():
        return s.lower()
    return _MARKS.sub("", unicodedata.normalize("NFD", s)).lower()


_fold_short = lru_cache(maxsize=20000)(_fold)  # rótulos que se repiten mucho ("Balcón", "Palermo")


def fold(s):
    """Pasa a minúsculas y saca los acentos.

    minúsculas y sin acentos
    """
    if not s:
        return ""
    s = str(s)
    return _fold_short(s) if len(s) < 80 else _fold(s)


def num(v):
    """Número de un texto o valor (o None)."""
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return None if math.isnan(v) else float(v)
    m = re.search(r"-?\d[\d.,]*", str(v))  # el primer número ("41 m2" → 41, no 412)
    if not m:
        return None
    t = m.group(0).rstrip(".,")
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")
    try:
        return float(t)
    except ValueError:
        return None


def intval(v):
    """Número entero de un texto o valor (o None)."""
    n = num(v)
    return round(n) if n is not None else None


OFFICIAL_RULES = [
    # (prefijo o texto, barrio oficial). Se evalúan en orden.
    ("barrio norte", "Recoleta"),
    ("la isla", "Recoleta"),
    ("recoleta", "Recoleta"),
    ("palermo", "Palermo"),
    ("las canitas", "Palermo"),
    ("botanico", "Palermo"),
    ("barrio parque", "Palermo"),
    ("villa freud", "Palermo"),
    ("parque las heras", "Palermo"),
    ("alto palermo", "Palermo"),
    ("plaza italia", "Palermo"),
    ("pacifico", "Palermo"),
    ("bajo belgrano", "Belgrano"),
    ("barrancas de belgrano", "Belgrano"),
    ("belgrano", "Belgrano"),
    ("lomas de nunez", "Núñez"),
    ("nunez", "Núñez"),
    ("river", "Núñez"),
    ("caballito", "Caballito"),
    ("primera junta", "Caballito"),
    ("parque centenario", "Caballito"),
    ("parque rivadavia", "Caballito"),
    ("cid campeador", "Caballito"),
    ("barrio ingles", "Caballito"),
    ("almagro", "Almagro"),
    ("abasto", "Balvanera"),
    ("once", "Balvanera"),
    ("congreso", "Balvanera"),
    ("balvanera", "Balvanera"),
    ("microcentro", "San Nicolás"),
    ("tribunales", "San Nicolás"),
    ("centro", "San Nicolás"),
    ("san nicolas", "San Nicolás"),
    ("montserrat", "Monserrat"),
    ("monserrat", "Monserrat"),
    ("retiro", "Retiro"),
    ("colegiales", "Colegiales"),
    ("coghlan", "Coghlan"),
    ("villa crespo", "Villa Crespo"),
    # como los escribe Argenprop: "Pompeya", "Paternal", "Flores Norte"…
    ("pompeya", "Nueva Pompeya"),
    ("paternal", "La Paternal"),
    ("boca", "La Boca"),
    ("santa rita", "Villa Santa Rita"),
    ("villa gral mitre", "Villa General Mitre"),
    ("urquiza", "Villa Urquiza"),
    ("floresta", "Floresta"),
    ("flores", "Flores"),
    ("plaza san martin", "Retiro"),
    ("barrio naon", "Mataderos"),
]


def _place_words(name):
    """El nombre en minúsculas, sin tildes ni signos: "munro este"."""
    return " ".join(re.sub(r"[^a-z0-9]+", " ", fold(name)).split())


_OFFICIAL_EXACT = {_place_words(b): b for b in COMUNA_DE}
_OFFICIAL_RX = [(re.compile(rf"\b{pref}\b"), b) for pref, b in OFFICIAL_RULES]


def official_barrio(name):
    """Barrio oficial de la Ciudad para un nombre del portal.

    Nombre que usa el portal → barrio oficial de la Ciudad (o None si
    no se reconoce).
    """
    f = _place_words(name)
    if not f:
        return None
    if f in _OFFICIAL_EXACT:
        return _OFFICIAL_EXACT[f]
    return next((b for rx, b in _OFFICIAL_RX if rx.search(f)), None)


# Partidos del Gran Buenos Aires que se buscan y sus localidades (las
# del municipio). Villa Adelina queda afuera: está repartida entre los
# dos; ahí manda el punto en el mapa.
LOCALIDADES = {
    "Vicente López": [
        "Vicente López",
        "Olivos",
        "La Lucila",
        "Florida Oeste",
        "Florida",
        "Munro",
        "Carapachay",
        "Villa Martelli",
    ],
    "San Isidro": ["San Isidro", "Martínez", "Acassuso", "Béccar", "Boulogne"],
}
SHARED_LOCALITIES = ["Villa Adelina"]  # repartida entre Vicente López y San Isidro


def partido_locality(name):
    """Partido y localidad de un nombre del portal.

    "Olivos Maipú/Uzal" → ("Vicente López", "Olivos"); "Partido de San
    Isidro" → ("San Isidro", "San Isidro"); (None, None) si no es de un
    partido que se busca.
    """
    f = _place_words(name).removeprefix("partido de ")
    if not f:
        return None, None
    for partido, locs in LOCALIDADES.items():
        for loc in locs:  # "Florida Oeste" va antes que "Florida"
            lf = _place_words(loc)
            if f == lf or f.startswith(lf + " "):
                return partido, loc
    return None, None


def zona_label(name):
    """Nombre de zona bien escrito."""
    if not name:
        return None
    name = str(name).strip()
    return name.title() if name.isupper() else name


def norm_disposicion(v):
    """Disposición normalizada (frente, contrafrente...)."""
    f = fold(v)
    if not f:
        return None
    if "contrafrente" in f:
        return "Contrafrente"
    if "frente" in f or "a la calle" in f:
        return "Frente"
    if "intern" in f:
        return "Interno"
    if "lateral" in f:
        return "Lateral"
    return None


_ORIENT = {
    "norte": "N",
    "sur": "S",
    "este": "E",
    "oeste": "O",
    "noreste": "NE",
    "nordeste": "NE",
    "noroeste": "NO",
    "sudeste": "SE",
    "sureste": "SE",
    "sudoeste": "SO",
    "suroeste": "SO",
    "n": "N",
    "s": "S",
    "e": "E",
    "o": "O",
    "w": "O",
    "ne": "NE",
    "no": "NO",
    "nw": "NO",
    "se": "SE",
    "so": "SO",
    "sw": "SO",
}


def norm_orientacion(v):
    """Orientación normalizada (norte, sur...)."""
    f = fold(v).strip().replace(".", "")
    if not f:
        return None
    if f in _ORIENT:
        return _ORIENT[f]
    for k in sorted(_ORIENT, key=len, reverse=True):
        if len(k) > 2 and k in f:
            return _ORIENT[k]
    return None


def parse_antiguedad(raw):
    """Devuelve (años, estado_obra)."""
    if raw is None:
        return None, None
    f = fold(raw)
    if "estrenar" in f:
        return 0, None
    if "pozo" in f:
        return 0, "En pozo"
    if "construcc" in f:
        return 0, "En construcción"
    n = num(f)
    if n is None:
        return None, None
    n = int(n)
    year = now_local().year
    if 1850 <= n <= year:
        return year - n, None
    if 0 <= n <= 200:
        return n, None
    return None, None


def _photos(*lists):
    out = []
    for lst in lists:
        for p in lst or []:
            if p and p not in out:
                out.append(p)
    return out


# ----------------------------------------------------------------------
# Extracción por portal → diccionario base + lista de "textos de
# características"
# ----------------------------------------------------------------------


def _from_zonaprop(lst, det):
    r = {}
    src = dict(lst)
    if det:  # la ficha manda sobre el listado, salvo el precio (el listado es más nuevo)
        src.update(
            {
                k: v
                for k, v in det.items()
                if v not in (None, "", [], {}) and k not in ("price", "currency", "ok")
            }
        )
    r.update(
        {
            k: src.get(k)
            for k in ("title", "address", "lat", "lng", "publisher", "published_at", "modified_at")
        }
    )
    r["description"] = src.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    exp, expc = lst.get("expensas"), lst.get("expensas_currency")
    r["expensas_ars"] = exp if exp and (expc in (None, "$", "ARS")) else None
    # De lo más chico a lo más grande: ["Palermo Soho", "Palermo",
    # "Capital Federal", "Argentina"] u ["Olivos", "Vicente López",
    # "GBA Norte", "Argentina"]
    chain = src.get("loc_chain") or []
    barrio_raw = sub_raw = gba = None
    top = next((x for x in chain if x == "Capital Federal" or x.startswith("GBA")), None)
    if top:
        gba = top != "Capital Federal"
        i = chain.index(top)
        if i >= 1:
            barrio_raw = chain[i - 1]
        if i >= 2:
            sub_raw = chain[i - 2]
    elif chain:
        barrio_raw = chain[0]
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = barrio_raw, sub_raw, gba
    for k in (
        "ambientes",
        "dormitorios",
        "banos",
        "toilettes",
        "cocheras",
        "sup_total",
        "sup_cubierta",
    ):
        r[k] = src.get(k)
    r["_antig_raw"] = src.get("antiguedad_raw")
    r["disposicion"] = norm_disposicion(src.get("disposicion"))
    r["orientacion"] = norm_orientacion(src.get("orientacion"))
    lum = fold(src.get("luminosidad"))
    r["_lum"] = None if not lum else "poco" not in lum
    r["photos"] = _photos(det.get("photos") if det else None, lst.get("photos"))
    r["reserved"] = bool(src.get("reserved"))
    flags = list(dict.fromkeys((lst.get("flags") or []) + ((det or {}).get("flags") or [])))
    texts = [t.split("»", 1)[-1].strip() for t in (src.get("features") or [])] + flags
    r["_flags"] = flags
    r["_kind"] = lst.get("kind")
    return r, texts


_AP_KEYS = {
    "cant. ambientes": "ambientes",
    "ambientes": "ambientes",
    "cant. dormitorios": "dormitorios",
    "dormitorios": "dormitorios",
    "cant. banos": "banos",
    "banos": "banos",
    "cant. toilettes": "toilettes",
    "toilettes": "toilettes",
    "toilette": "toilettes",
    "cant. cocheras": "cocheras",
    "cocheras": "cocheras",
    "cochera": "cocheras",
    "antiguedad": "_antig_raw",
    "disposicion": "disposicion",
    "orientacion": "orientacion",
    "expensas": "expensas",
    "sup. cubierta": "sup_cubierta",
    "sup. total": "sup_total",
    "tipo de unidad": "_tipo_unidad",
    "estado": "_estado",
}


def _from_argenprop(lst, det):
    r = {k: lst.get(k) for k in ("title", "address", "publisher")}
    det = det or {}
    r["description"] = det.get("description") or lst.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = lst.get("expensas") if lst.get("expensas_currency") != "USD" else None
    for k in (
        "ambientes",
        "dormitorios",
        "banos",
        "toilettes",
        "cocheras",
        "sup_total",
        "sup_cubierta",
    ):
        r[k] = lst.get(k)
    r["_antig_raw"] = lst.get("antiguedad_raw")
    for t in lst.get("card_features") or []:
        if re.search(r"pozo|construcc", fold(t)):
            r["_antig_raw"] = t  # "En pozo" / "En construcción" → estado de obra
        elif not r.get("disposicion") and norm_disposicion(t):
            r["disposicion"] = t
    texts = []
    for items in (det.get("sections") or {}).values():
        for it in items or []:
            if ":" in it:
                key, val = it.split(":", 1)
                kk = _AP_KEYS.get(fold(key).strip())
                if kk:
                    val = val.strip()
                    if kk in (
                        "disposicion",
                        "orientacion",
                        "_tipo_unidad",
                        "_estado",
                        "_antig_raw",
                    ):
                        r[kk] = val
                    elif kk == "expensas":
                        if "usd" not in fold(val):
                            r["expensas_ars"] = num(val)
                    else:
                        r[kk] = num(val)
                    if kk == "_estado":
                        texts.append(val)
                    continue
            texts.append(it)
    for m in det.get("main") or []:
        t, title = m.get("t") or "", fold(m.get("title") or "")
        if title.startswith("antig") and not r.get("_antig_raw"):
            r["_antig_raw"] = t
        elif title.startswith("orient") and not r.get("orientacion"):
            r["orientacion"] = t
        elif title.startswith("dispos") and not r.get("disposicion"):
            r["disposicion"] = t
        elif title.startswith("cochera"):
            r["cocheras"] = r.get("cocheras") or num(t) or 1
        elif title:
            texts.append(m.get("title"))
    r["disposicion"] = norm_disposicion(r.get("disposicion"))
    r["orientacion"] = norm_orientacion(r.get("orientacion"))
    if det.get("address"):
        r["address"] = det["address"]
    elif r.get("address") and "," in r["address"]:
        r["address"] = r["address"].split(",")[0].strip()
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    # Migas de la ficha: [..., "CABA", "Palermo", título] o [...,
    # "Buenos Aires", "Partido de San Isidro", "Martínez", título]
    crumbs = det.get("crumbs") or []
    barrio_raw = sub_raw = gba = None
    region = det.get("ld_region")
    gba_at = next((i for i, c in enumerate(crumbs) if fold(c).startswith("partido de ")), None)
    if "CABA" in crumbs:
        gba = False
        rest = list(crumbs[len(crumbs) - 1 - crumbs[::-1].index("CABA") + 1 :])
        rest = list(dict.fromkeys(rest))
        if rest:
            barrio_raw = rest[0]
        if region and barrio_raw and fold(region) != fold(barrio_raw):
            sub_raw = region
    elif gba_at is not None:
        gba = True
        barrio_raw = crumbs[gba_at]
        rest = crumbs[gba_at + 1 : -1]  # sin el título del aviso
        sub_raw = rest[0] if rest else region
    if not barrio_raw:
        addr = lst.get("address") or ""
        barrio_raw = addr.split(",")[-1].strip() if "," in addr else region
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = barrio_raw, sub_raw, gba
    own = [p for p in (lst.get("photos") or []) if not re.search(r"static-content/[^/]+_a/", p)]
    # "gallery": fotos de la ficha, versión corregida del extractor
    r["photos"] = _photos(det.get("gallery"), own)
    texts += lst.get("card_features") or []
    return r, texts


def _from_cabaprop(lst, det):
    det = det or {}
    r = {k: lst.get(k) for k in ("title", "address", "publisher", "published_at", "description")}
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = (
        lst.get("expensas") if lst.get("expensas_currency") in (None, "ARS") else None
    )
    for k in ("ambientes", "dormitorios", "banos", "cocheras", "sup_total", "sup_cubierta"):
        r[k] = lst.get(k)
    if r.get("cocheras") == 0:
        r["cocheras"] = None  # Cabaprop pone 0 por defecto: no es un dato confiable
    r["toilettes"] = det.get("toilettes")
    ant = num(det.get("antiquity"))
    if ant == 0 and not re.search(
        r"estrenar|pozo|construcc|entrega|primer uso|nuevo",
        fold((lst.get("title") or "") + " " + (lst.get("description") or "")),
    ):
        ant = None  # Cabaprop pone 0 cuando no se cargó la antigüedad
    r["_antig_raw"] = str(int(ant)) if ant is not None else None
    sf = det.get("surfaces") or {}
    r["sup_total"] = r.get("sup_total") or sf.get("total")
    r["sup_cubierta"] = r.get("sup_cubierta") or sf.get("covered")
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    name = CABAPROP_BARRIOS.get(lst.get("cp_barrio_id"))
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = name, None, False
    texts = list(det.get("extras") or [])
    disp = None
    for g in det.get("extraGroups") or []:
        title = fold(g.get("title"))
        for it in g.get("items") or []:
            if title.startswith(("vista", "disposic")):
                disp = disp or norm_disposicion(it)
            texts.append(it)
    if det.get("aptCredito") is True:
        texts.append("Apto crédito")
    if det.get("aptProfesional") is True:
        texts.append("Apto profesional")
    if det.get("aptMascota") is True:
        texts.append("Permite mascotas")
    if det.get("accessible") is True:
        texts.append("Acceso para personas con movilidad reducida")
    r["disposicion"] = disp
    r["orientacion"] = None
    r["photos"] = lst.get("photos") or []
    return r, texts


_ML_KEYS = {
    "ambientes": "ambientes",
    "dormitorios": "dormitorios",
    "banos": "banos",
    "toilettes": "toilettes",
    "cocheras": "cocheras",
    "superficie total": "sup_total",
    "superficie cubierta": "sup_cubierta",
    "antiguedad": "_antig_raw",
    "disposicion": "disposicion",
    "orientacion": "orientacion",
    "tipo de departamento": "_tipo_unidad",
    "expensas": "expensas",
}


def _from_mercadolibre(lst, det):
    det = det or {}
    r = {k: lst.get(k) for k in ("title", "publisher")}
    # aproximada ("Publicado hace 4 meses"); el listado no la trae
    r["published_at"] = det.get("published_at")
    r["description"] = det.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = None
    for k in ("ambientes", "dormitorios", "banos", "sup_total", "sup_cubierta"):
        r[k] = lst.get(k)
    texts = list(det.get("features") or [])
    for key, val in (det.get("specs") or {}).items():
        kk = _ML_KEYS.get(fold(key).strip())
        if not kk:
            continue
        if kk == "expensas":
            if "usd" not in fold(val):
                r["expensas_ars"] = num(val)
        elif kk in ("disposicion", "orientacion", "_tipo_unidad", "_antig_raw"):
            r[kk] = val
        else:
            r[kk] = num(val)
    if r.get("cocheras") == 0:
        r["cocheras"] = None  # Mercado Libre pone 0 cuando no se cargó
    if r.get("dormitorios") == 0 and (r.get("ambientes") or 0) > 1:
        r["dormitorios"] = None
    r["disposicion"] = norm_disposicion(r.get("disposicion"))
    r["orientacion"] = norm_orientacion(r.get("orientacion"))
    # Ubicación del listado: "Calle 123, Palermo, Capital Federal" o
    # "Calle 123, Martínez, San Isidro, Bs.As. G.B.A. Norte" (a veces
    # sin la calle o sin la localidad)
    parts = lst.get("ml_loc") or []
    gba = bool(parts) and bool(re.search(r"g\.?\s?b\.?\s?a", fold(parts[-1])))
    addr = det.get("address") or lst.get("address") or ""
    if gba:
        # "Maipú 200, Florida": la localidad ya va en la zona
        street = re.compile(r"\d|\sy\s", re.IGNORECASE)  # calle y altura, o una esquina
        addr = addr.split(",")[0] if street.search(addr.split(",")[0]) else ""
        if not addr and len(parts) >= 3 and street.search(parts[0]):
            addr = parts[0]
    r["address"] = (
        re.sub(
            r",\s*(capital federal|caba|ciudad autonoma.*)$", "", addr, flags=re.IGNORECASE
        ).strip()
        or None
    )
    if r["address"]:
        r["address"] = re.sub(r"\s{2,}", " ", r["address"])
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    if gba:
        sub = parts[-3] if len(parts) >= 4 else None
        if sub is None and len(parts) == 3 and not street.search(parts[0]):
            sub = parts[0]
        # a veces la inmobiliaria mete otra cosa en ese lugar ("Entre
        # Yrigoyen e Italia", "Argentina"): solo vale una localidad
        if sub and not partido_locality(sub)[0] and fold(sub) not in map(fold, SHARED_LOCALITIES):
            sub = None
        r["_barrio_raw"], r["_sub_raw"], r["_gba"] = parts[-2], sub, True
    else:
        r["_barrio_raw"], r["_sub_raw"] = lst.get("ml_barrio"), None
        r["_gba"] = False if parts else None
    r["photos"] = _photos(det.get("gallery"), lst.get("photos"))
    return r, texts


# ----------------------------------------------------------------------
def detect_features(texts, desc_f, title_f):
    """Características que menciona el aviso."""
    feats = {}
    # un rótulo por línea; sin los que dicen que no hay ("Cocheras: 0")
    labels = "\n".join(
        t for t in (fold(x) for x in texts if x) if not re.search(r":\s*(0|no|ninguna?)$", t)
    )
    joined_desc = desc_f + " \n " + title_f
    for key, lpat, dpat, npat in _COMPILED:
        if lpat and lpat.search(labels):
            feats[key] = 1
        elif npat and npat.search(joined_desc):
            feats[key] = -1
        elif dpat and dpat.search(joined_desc):
            feats[key] = 2
    return feats


def detect_subtipo(tipo_unidad, title_f, desc_f, ambientes):
    """Tipo de departamento (monoambiente, dúplex...)."""
    tu = fold(tipo_unidad)
    for pat, name in (
        (r"duplex", "Dúplex"),
        (r"triplex", "Tríplex"),
        (r"loft", "Loft"),
        (r"pent ?house", "Penthouse"),
        (r"semipiso", "Semipiso"),
        (r"\bpiso\b", "Piso"),
        (r"\bph\b", "PH"),
        (r"monoambiente", "Monoambiente"),
        (r"apart ?estudio|apartaestudio", "Apartaestudio"),
    ):
        if tu and re.search(pat, tu):
            return name
    for pat, name in (
        (r"\bduplex\b", "Dúplex"),
        (r"\btriplex\b", "Tríplex"),
        (r"\bloft\b", "Loft"),
        (r"pent ?house", "Penthouse"),
        (r"\bsemi ?piso\b", "Semipiso"),
        (r"^\s*piso\b|\bpiso (exclusivo|completo|entero)\b", "Piso"),
        (r"\bph\b", "PH"),
    ):
        if re.search(pat, title_f):
            return name
    for pat, name in (
        (r"\ben duplex\b|\bduplex\b", "Dúplex"),
        (r"\btriplex\b", "Tríplex"),
        (r"\bloft\b", "Loft"),
        (r"pent ?house", "Penthouse"),
        (r"\bsemi ?piso\b", "Semipiso"),
    ):
        if re.search(pat, desc_f[:600]):
            return name
    if ambientes == 1:
        return "Monoambiente"
    return "Estándar"


# "En el caso de tratarse de un inmueble en construcción...": aclaración
# que algunas inmobiliarias ponen en todos sus avisos
_ACLARACION = re.compile(r"\b(tratarse|que se trate) de un inmueble en (pozo|construccion)")


def _sin_aclaracion(t):
    """Saca esa aclaración (con espacios: no corre las posiciones)."""
    return _ACLARACION.sub(lambda m: " " * len(m[0]), t)


def detect_estado_obra(flags, estado, desc_f, title_f):
    """Estado de la obra: terminado, en pozo o en obra."""
    fl = " ".join(fold(x) for x in (flags or [])) + " " + fold(estado)
    if "pozo" in fl:
        return "En pozo"
    if "construcc" in fl:
        return "En construcción"
    t = _sin_aclaracion(title_f + " " + desc_f[:800])
    if re.search(r"\b(en|desde el) pozo\b", t):
        return "En pozo"
    if re.search(r"\ben (plena )?construccion\b", t) and not re.search(
        r"construccion (finalizada|terminada)", t
    ):
        return "En construcción"
    return "Terminado"


_MES_N = {
    m: i
    for i, m in enumerate(
        [
            "enero",
            "febrero",
            "marzo",
            "abril",
            "mayo",
            "junio",
            "julio",
            "agosto",
            "septiembre",
            "octubre",
            "noviembre",
            "diciembre",
        ],
        1,
    )
}
_MES_N["setiembre"] = 9
_OBRA_FECHA = re.compile(
    r"\b(?:entregas?|(?:proxim[oa]s? )?a entregar(?:se)?|entregarse|posesion|se entrega"
    r"|fecha (?:estimada |prevista )?de (?:entrega|posesion)"
    r"|(?:finalizacion|inicio|terminacion) de (?:la )?obra|fin de obra)"
    r"\b[^.\n]{0,40}?\b(?:(?P<mes>" + MESES + r")"
    r"|(?P<sem>1er|1°|primer|2do|2°|segundo) semestre"
    r"|(?P<fin>fines|fin|principios|mediados) de)?"
    r"\s*(?:de |del )?(?P<anio>20[2-4]\d)\b"
)
_OBRA_TXT = [
    r"\bpre ?-?venta\b",
    r"\b(en|desde el) pozo\b(?! de (aire|luz))",
    (
        r"\b(precio|valor|venta|etapa|compra|inversion|unidad|unidades|departamentos?|deptos?) "
        r"(de |en )?pozo\b(?! de (aire|luz))"
    ),
    r"(^|[-|/·]\s*)pozo\s*($|[-|/·])",  # "a estrenar - pozo - palermo"
    r"\ben (plena )?construccion\b(?! (finalizada|terminada))",
    r"\bavance de obra\b",
    r"\bobra en (curso|marcha|ejecucion)\b",
    r"\bcuotas hasta (la )?(entrega|posesion|finalizacion)\b",
]
# Señales más débiles: no cuentan si el aviso da la posesión ya o una
# entrega que ya pasó
_OBRA_TXT_DEBIL = [
    r"\b(actualmente|edificio|proyecto|todavia|aun|unidad|departamento) en obra\b",
    r"\bproximo a (entregar|entregarse|terminar|finalizar)\b",
    # cuotas que se ajustan por el costo de la construcción (índice CAC)
    r"\b(cuotas|ajust\w*|actualiza\w*|indexad\w*)\b[^.\n]{0,40}?\b(indice )?cac\b",
    r"\bfideicomiso al costo\b",
]
_OBRA_TXT_RE = re.compile("|".join(f"(?:{p})" for p in _OBRA_TXT))
_OBRA_TXT_DEBIL_RE = re.compile("|".join(f"(?:{p})" for p in _OBRA_TXT_DEBIL))
_POSESION_YA = re.compile(
    r"\b(con|toma de|tomar|contra) (la )?posesion\b|\b(posesion|entrega) inmediata\b"
    r"|\bpost? ?-?(entrega|posesion)\b"
    r"|\blisto para (habitar|mudarse|vivir)\b"
)


def detect_obra_desc(desc, desc_f, title_f, now=None):
    """Detecta un "a estrenar" que en realidad está en obra.

    Avisos "a estrenar" cuya descripción habla de pozo, preventa o una
    entrega futura. Devuelve el pedazo de texto que lo dice (para
    mostrarlo) o None.
    """
    now = now or now_local()
    t = _sin_aclaracion(title_f + " \n " + desc_f)
    found, past = None, False
    for m in _OBRA_FECHA.finditer(t):
        year = int(m["anio"])
        mes = _MES_N.get(m["mes"] or "")
        if m["sem"]:
            mes = 6 if m["sem"][0] in "1p" else 12
        elif m["fin"]:
            mes = {"fines": 12, "fin": 12, "principios": 3, "mediados": 6}[m["fin"]]
        if year > now.year or (year == now.year and mes and mes > now.month):
            found = m
            break
        past = True
    if not found:
        found = _OBRA_TXT_RE.search(t)
    if not found and not past and not _POSESION_YA.search(t):
        found = _OBRA_TXT_DEBIL_RE.search(t)
    if not found:
        return None
    a, b = found.span()
    # El texto original (con acentos) si las posiciones coinciden; si
    # no, el texto sin acentos
    orig, off = desc or "", len(title_f) + 3
    snippet = orig[a - off : b - off] if a >= off and len(desc_f) == len(orig) else t[a:b]
    snippet = re.sub(r"\s+", " ", snippet).strip(" :,-")
    return snippet.capitalize() if snippet.isupper() else snippet[:1].upper() + snippet[1:]


def detect_posesion(flags, desc_f):
    """Fecha o momento de la posesión, si lo dice."""
    for f in flags or []:
        m = re.search(rf"({MESES})\s+(?:de\s+)?(20\d\d)", fold(f))
        if m:
            return f"{m.group(1).capitalize()} {m.group(2)}"
    m = re.search(
        rf"(entrega|posesion)[^.\n]{{0,30}}?\b({MESES})?\s*(?:de\s*)?(20[2-4]\d)\b", desc_f
    )
    if m:
        return (f"{m.group(2).capitalize()} " if m.group(2) else "") + m.group(3)
    return None


# ----------------------------------------------------------------------
# Precio: pesos, anticipos y estado de venta
# ----------------------------------------------------------------------
DOLAR_DEFAULT = 1700  # pesos por dólar (MEP) si todavía no se pudo consultar la cotización
# un "precio en pesos" menor a esto es, en realidad, un precio en
# dólares mal cargado
PESOS_MIN = 3_000_000
USD_CUR = ("USD", "U$S", "US$", "U$D", "DOLARES")

_AMT = r"(\d{1,3}(?:[.,]\d{3})+|\d{4,7})"
_CUR = r"(?:u\$\s?s|u\$d|us\$|usd|u\$|dolares|\$)"
_MONEY = re.compile(_CUR + r"\s*" + _AMT + r"|" + _AMT + r"\s*" + _CUR)
_ANTI_EXPL = re.compile(
    r"(precio|valor|monto|importe)( publicado| de (la )?publicacion| del aviso| informado| "
    r"indicado)?\s+"
    r"(corresponde|pertenece|es|refiere|equivale|representa|hace referencia)\s+(solo |solamente "
    r"|unicamente )?"
    r"(al|a un|a el|del|el)\s+(posible\s+)?(anticipo|adelanto)"
    # "valor de anticipo publicado + 84 cuotas"
    r"|\b(anticipo|adelanto) publicado\b"
)
# Otras formas de decir "anticipo": "ingreso con USD 15.000 y
# cuotas", "a pagar en USD 15.000 y cuotas"
_ANTI_WORD = re.compile(
    r"anticipo|adelanto|\bingres(o|a|as|á) con\b|\bpago inicial\b|\bentrega inicial\b"
    r"|\ba pagar en (?=u\$|usd|us\$)"
)
_TOTAL = re.compile(
    r"(precio|valor|monto|importe|costo)\s+(total|final|de contado|contado|de lista|de "
    r"venta|completo)|\btotal\b|\bcontado\b"
)
_PCT = re.compile(
    r"(?:anticipo|adelanto)\s+(?:del?\s+|minimo\s+(?:del?\s+)?)?(\d{2})\s*%|(\d{2})"
    r"\s*%\s+(?:de\s+)?(?:anticipo|adelanto)"
)
_CUOTAS = re.compile(
    r"(\d{1,3})\s+cuotas\s+(?:\w+\s+){0,3}?de\s+(?:(?:u\$\s?s|u\$d|us\$|usd|u\$)\s*"
    + _AMT
    + r"|"
    + _AMT
    + r"\s*(?:u\$\s?s|u\$d|us\$|usd|dol[a-z]*))"  # "dolares", y con errores: "dolaes"
)
_ESTADO_VENTA = re.compile(r"\b(reservad[oa]|vendid[oa]|senad[oa])\b")
# "u$s 110.000 + 24 cuotas de u$s 5.400": lo publicado es lo que se paga
# al principio, aunque no diga "anticipo"
_MAS_CUOTAS = re.compile(r"\s*(?:\+|mas\b|y\b)\s*(?:en\s+)?(?:\d{1,3}\s+)?cuotas\b")


def _amounts(text):
    return [
        (m.start(), m.end(), float(re.sub(r"[.,]", "", m.group(1) or m.group(2))))
        for m in _MONEY.finditer(text)
    ]


def _plus_cuotas(price, text, ams, tol):
    """Dónde termina "precio + N cuotas" (o None)."""
    return next(
        (b for _, b, v in ams if abs(v - price) <= tol and _MAS_CUOTAS.match(text, b)), None
    )


def _unit_price(price, text, sizes):
    """El precio de la unidad, en el renglón que dice su superficie.

    "1° UF 7 - u$s 220.000 - 4 amb - 74 m²": un aviso de pozo que
    publica el anticipo suele listar las unidades con su precio. Tiene
    que haber uno solo.
    """
    sizes = sorted({int(s) for s in sizes if s})
    if not sizes:
        return None
    sup = re.compile(
        r"\b(?:" + "|".join(map(str, sizes)) + r")(?:[.,]\d+)?\s*(?:m2|m²|mts?|metros)"
    )
    found = {
        v
        for line in text.split("\n")
        if "cuota" not in line and sup.search(line)
        for _, _, v in _amounts(line)
        if price * 1.1 <= v <= price * 15
    }
    return found.pop() if len(found) == 1 else None


def _heavy_cuotas(price, text):
    """Si las cuotas en dólares suman más del doble del precio.

    "Forma de pago: 160 cuotas de 1650 dólares" en un aviso de USD
    70.000: lo publicado no puede ser todo el precio (financiado no se
    paga más del doble); es lo que se paga al principio.
    """
    for m in _CUOTAS.finditer(text):
        n, c = int(m.group(1)), float(re.sub(r"[.,]", "", m.group(2) or m.group(3)))
        if 6 <= n <= 180 and 2 * price <= n * c <= 12 * price:
            return True
    return False


def _cuotas_total(price, text, after):
    """Anticipo + cuotas (la opción más barata de las de ese renglón).

    Devuelve (total, "N cuotas de USD X") o None.
    """
    if after is not None:  # las cuotas del renglón del precio
        end = text.find("\n", after)
        found = list(_CUOTAS.finditer(text, after, end if end >= 0 else len(text)))
    else:
        found = list(_CUOTAS.finditer(text))[:1]
    best = None
    for m in found:
        n, c = int(m.group(1)), float(re.sub(r"[.,]", "", m.group(2) or m.group(3)))
        if 2 <= n <= 180 and n * c <= 12 * price and (best is None or price + n * c < best[0]):
            best = (round(price + n * c, -2), f"{n} cuotas de USD {_miles(c)}")
    return best


def _miles(v):
    """110000 → "110.000"."""
    return f"{v:,.0f}".replace(",", ".")


def detect_anticipo(price, text, sizes=()):
    """Detecta si el precio publicado es solo un anticipo.

    ¿El precio publicado es solo el anticipo de un pozo? Devuelve None
    si no, o (total, estimado): total = precio total si el aviso lo dice
    (o el de la unidad en la lista de unidades, que se busca por su
    superficie: sizes; o una estimación con el % de anticipo o las
    cuotas), 0 si no se sabe.
    """
    if not price:
        return None
    ams = _amounts(text)
    tol = max(10, price * 0.01)
    plus = _plus_cuotas(price, text, ams, tol)
    heavy = _heavy_cuotas(price, text)
    if plus is None and not heavy and not _ANTI_WORD.search(text):
        return None
    totals = []
    for m in _TOTAL.finditer(text):
        # el monto que sigue, en el mismo renglón y sin hablar de otra
        # cosa en el medio ("valor final", otro renglón, "anticipo X")
        v = next(
            (
                v
                for a, _, v in ams
                if 0 <= a - m.end() <= 45
                and not re.search(r"[\n;]|cuota|saldo", text[m.end() : a])
                and not _ANTI_WORD.search(text[m.end() : a])
            ),
            None,
        )
        if v:
            totals.append(v)
    if any(abs(v - price) <= tol for v in totals):
        return None  # el aviso dice que el total es el precio publicado
    for a, b, v in ams:
        if (
            abs(v - price) <= tol
            and re.search(r"(precio|valor)\b[^.\n]{0,20}$", text[max(0, a - 30) : a])
            and not re.search(r"cuota|saldo", text[max(0, a - 40) : a])
            and not _ANTI_WORD.search(text[max(0, a - 40) : b + 30])
            and not _MAS_CUOTAS.match(text, b)
        ):
            return None  # "Precio: USD X" con X = el precio publicado
    anti = plus is not None or heavy or bool(_ANTI_EXPL.search(text))
    if not anti:
        for m in _ANTI_WORD.finditer(text):
            for a, b, v in ams:
                if abs(v - price) > tol:
                    continue
                after = 0 <= a - m.end() <= 45 and not re.search(
                    r"saldo|cuota|total|contado|refuerzo", text[m.end() : a]
                )
                before = 0 <= m.start() - b <= 25 and re.fullmatch(
                    r"\s*(de|como|en concepto de)\s+", text[b : m.start()]
                )
                if after or before:
                    anti = True
                    break
            if anti:
                break
    if not anti:
        return None
    big = [v for v in totals if price * 1.1 <= v <= price * 15]
    if big:
        return big[0], False
    unit = _unit_price(price, text, sizes)
    if unit:
        return unit, False
    m = _PCT.search(text)
    if m:
        pct = int(m.group(1) or m.group(2))
        if 10 <= pct <= 80:
            return round(price * 100 / pct, -2), True
    cuotas = _cuotas_total(price, text, plus)
    if cuotas:
        return cuotas[0], True
    return 0, False


def anticipo_plan(price, text):
    """La forma de pago: las cuotas que siguen al anticipo.

    "24 cuotas de USD 5.400" (si dice "precio + N cuotas de X", la
    opción más barata de ese renglón; si no, las primeras cuotas que
    suman más del doble del precio), o None.
    """
    ams = _amounts(text)
    plus = _plus_cuotas(price, text, ams, max(10, price * 0.01))
    if plus is None and not _heavy_cuotas(price, text):
        return None
    cuotas = _cuotas_total(price, text, plus)
    return cuotas[1] if cuotas else None


def detect_estado_venta(title_f, desc_f, reserved=False):
    """Dice si el aviso está vendido o reservado.

    'Vendido' o 'Reservado' si el aviso lo dice en el título o al
    empezar la descripción.
    """
    # no cuentan, por ejemplo, «80 % vendido» ni «frente al Senado»
    found = [
        m.group(1)
        for m in _ESTADO_VENTA.finditer(title_f)
        if not re.search(r"(%|\b(el|del|al|la)) ?$", title_f[max(0, m.start() - 5) : m.start()])
    ]
    m = re.match(r"\W*(reservad[oa]|vendid[oa]|senad[oa])\b", desc_f)
    if m:
        found.append(m.group(1))
    if any(f.startswith("vendid") for f in found):
        return "Vendido"
    if found or reserved:
        return "Reservado"
    return None


def set_price(r, title_f, desc_f, dolar):
    """Precio en dólares para filtrar y comparar.

    Marca los precios en pesos, los dudosos y los que son solo un
    anticipo.
    """
    price = num(r.get("price"))
    cur = (r.get("currency") or "").upper().strip()
    # "Consultar precio" llega como 1 o vacío
    r["price"] = price if price and price >= 1000 else None
    r["price_usd"] = r["price_ars"] = r["moneda"] = None
    if r["price"]:
        if cur in USD_CUR or not cur:
            r["price_usd"] = r["price"]
        elif r["price"] < PESOS_MIN:
            # dice pesos pero el número es en dólares
            r["price_usd"], r["moneda"] = (
                r["price"],
                "dudosa",
            )
        else:
            r["price_ars"], r["moneda"] = r["price"], "pesos"
            r["price_usd"] = round(r["price"] / (dolar or DOLAR_DEFAULT))
    r["anticipo_usd"] = r["total_estimado"] = r["anticipo_plan"] = None
    text = title_f + " \n " + desc_f
    sizes = (num(r.get("sup_total")), num(r.get("sup_cubierta")))
    anti = detect_anticipo(r["price_usd"], text, sizes) if r["price_usd"] else None
    if anti is not None:
        total, est = anti
        r["anticipo_usd"] = r["price_usd"]
        r["anticipo_plan"] = anticipo_plan(r["price_usd"], text)
        if total:
            r["price_usd"], r["total_estimado"] = total, est


# ----------------------------------------------------------------------
# Zonaprop esconde en la descripción teléfonos y algunos montos detrás
# de un botón "Ver datos"; Cabaprop la manda en HTML
_OCULTO = re.compile(
    r"<span class=['\"]descripcionDatosAnunciante['\"]>.*?</span>", re.DOTALL | re.IGNORECASE
)
_SALTO = re.compile(r"<br\s*/?>", re.IGNORECASE)
_BLOQUE = re.compile(r"(?:\s*</?(?:p|div|li|ul|ol|tr|h\d)\b[^<>]*>\s*)+", re.IGNORECASE)
_TAG = re.compile(r"</?[a-z][^<>]*>", re.IGNORECASE)


def plain_text(v):
    """Texto sin etiquetas HTML ni espacios de más."""
    if not isinstance(v, str):
        return v
    if "<" in v:
        v = _BLOQUE.sub("\n", _OCULTO.sub("[dato oculto] ", v))
        v = _TAG.sub("", _SALTO.sub("\n", v))
    if "&" in v:
        v = html.unescape(v)
    v = v.replace("Ver datos", "[dato oculto]")  # el botón, ya sin etiquetas
    v = re.sub(r"[ \t\u00a0]+", " ", v)
    v = re.sub(r" ?\n ?", "\n", v)
    return re.sub(r"\n{3,}", "\n\n", v).strip()


_FROM = {
    "zonaprop": _from_zonaprop,
    "argenprop": _from_argenprop,
    "cabaprop": _from_cabaprop,
    "mercadolibre": _from_mercadolibre,
}


def _clean_texts(r):
    """Título, descripción, dirección e inmobiliaria, sin HTML."""
    for k in ("title", "description", "address", "publisher"):  # "56 m&sup2;" → "56 m²"
        v = r.get(k)
        for _ in range(2):
            if isinstance(v, str) and "&" in v:
                v = html.unescape(v)
        if isinstance(v, str) and k != "description":
            v = " ".join(v.split()) or None
        r[k] = v
    r["description"] = plain_text(r.get("description"))


def _set_place(r):
    """Barrio, zona y comuna que dice el portal.

    El barrio oficial se recalcula por coordenadas al reconstruir.
    """
    barrio_raw, sub_raw = r.pop("_barrio_raw", None), r.pop("_sub_raw", None)
    gba = r.pop("_gba", None)  # el portal dice Gran Buenos Aires (None: no se sabe)
    if sub_raw and barrio_raw and fold(sub_raw) == fold(barrio_raw):
        sub_raw = None
    pb, lb = partido_locality(barrio_raw) if gba is not False else (None, None)
    ps, ls = partido_locality(sub_raw) if gba is not False else (None, None)
    if pb or ps:
        # Vicente López y San Isidro: el barrio es el partido y la zona,
        # la localidad (Olivos, Martínez…)
        r["barrio"] = pb or ps
        if sub_raw and ps == r["barrio"]:
            r["zona"] = ls
        elif sub_raw and not ps:
            r["zona"] = zona_label(sub_raw)
        else:
            r["zona"] = lb or ls
    else:
        r["zona"] = zona_label(sub_raw or barrio_raw)
        r["barrio"] = None if gba else official_barrio(sub_raw) or official_barrio(barrio_raw)
    r["comuna"] = COMUNA_DE.get(r["barrio"])


def _set_sizes(r, title_f, desc_f):
    """Ambientes, dormitorios, baños y superficies."""
    for k in ("ambientes", "dormitorios", "banos", "toilettes", "cocheras"):
        r[k] = intval(r.get(k))
    for k in ("sup_total", "sup_cubierta"):
        v = num(r.get(k))
        r[k] = v if v and 8 <= v <= 2000 else None
    if r.get("sup_total") and r.get("sup_cubierta") and r["sup_cubierta"] > r["sup_total"] * 1.02:
        r["sup_total"], r["sup_cubierta"] = r["sup_cubierta"], r["sup_total"]
    if r.get("ambientes") is not None and not (1 <= r["ambientes"] <= 15):
        r["ambientes"] = None
    if r.get("ambientes") is None:
        # el título primero; en la descripción, no una lista de las
        # unidades del edificio ("departamentos de 1, 2 o 3 ambientes")
        m = re.search(r"\b([1-9])\s*amb", title_f)
        if m:
            r["ambientes"] = int(m.group(1))
        elif re.search(r"monoambiente", title_f):
            r["ambientes"] = 1
        elif m := re.search(
            r"(?<![\d,] )(?<![\d,])(?<!\b[oy] )\b([1-9])\s*amb(ientes)?\b", desc_f[:400]
        ):
            r["ambientes"] = int(m.group(1))
    # 0 es un dato sin cargar: todo departamento tiene baño y, con dos
    # ambientes o más, algún dormitorio
    if r.get("banos") == 0:
        r["banos"] = None
    if r.get("dormitorios") == 0 and (r.get("ambientes") or 0) >= 2:
        r["dormitorios"] = None


def _set_age(r, title_f, desc_f):
    """Antigüedad, estado de la obra, posesión y tipo de depto."""
    antig, estado_ant = parse_antiguedad(r.pop("_antig_raw", None))
    r["antiguedad_desc"] = False
    if antig is None:
        m = re.search(r"\ba estrenar\b", title_f) or re.search(
            r"(departamento|depto|unidad|edificio|monoambiente|\d\s*amb\w*|propiedad|semipiso)"
            r"\s+(\w+\s+){0,2}a estrenar|^\s*a estrenar",
            desc_f,
        )
        if m:
            antig = 0
            r["antiguedad_desc"] = True
        else:
            m = re.search(r"\b(\d{1,3})\s*anos de antig", desc_f) or re.search(
                r"antiguedad[:\s]+(?:de\s+)?(\d{1,3})\s*anos", desc_f
            )
            if m and int(m.group(1)) <= 150:
                antig = int(m.group(1))
                r["antiguedad_desc"] = True
    r["antiguedad"] = antig
    flags = r.pop("_flags", [])
    r["estado_obra"] = estado_ant or detect_estado_obra(
        flags, r.pop("_estado", None), desc_f, title_f
    )
    r["posesion"] = detect_posesion(flags, desc_f) if r["estado_obra"] != "Terminado" else None
    futura = (
        detect_obra_desc(r.get("description"), desc_f, title_f) if antig in (None, 0) else None
    )
    # Dice "a estrenar" pero la descripción habla de pozo, preventa o
    # entrega futura: se avisa (no se cambia el dato)
    r["obra_desc"] = futura if r["estado_obra"] == "Terminado" and antig == 0 else None
    # Todavía no está terminado (para no juntarlo con uno que sí, en
    # duplicados): lo dice el portal o la descripción ("Entrega 2029")
    r["entrega_futura"] = r["estado_obra"] in ("En pozo", "En construcción") or bool(futura)
    r["subtipo"] = detect_subtipo(r.pop("_tipo_unidad", None), title_f, desc_f, r.get("ambientes"))
    r.pop("_kind", None)


def _set_layout(r, title_f, desc_f):
    """Disposición y orientación (si faltan, de la descripción)."""
    r["disposicion_desc"] = False
    text = desc_f + " " + title_f
    if not r.get("disposicion"):
        if re.search(r"contra ?frente", text):
            r["disposicion"] = "Contrafrente"
        elif re.search(r"\b(al|a la) frente\b|\bfrente a la calle\b", text):
            r["disposicion"] = "Frente"
        elif re.search(r"\b(interno|unidad interna|departamento interno)\b", text):
            r["disposicion"] = "Interno"
        if r.get("disposicion"):
            r["disposicion_desc"] = True
    if not r.get("orientacion"):
        m = re.search(
            r"orientaci[oó]n\s*(?:al\s*|hacia "
            r"el\s*|:\s*)?(norte|sur|este|oeste|noreste|noroeste|sudeste|sureste|sudoeste|suroeste)\b",
            desc_f,
        )
        if m:
            r["orientacion"] = norm_orientacion(m.group(1))


def _set_features(r, texts, title_f, desc_f):
    """Características (balcón, cochera, luminoso…)."""
    feats = detect_features(texts, desc_f, title_f)
    lum = r.pop("_lum", None)
    if lum is True:
        feats["luminoso"] = 1
    elif lum is False:
        feats["luminoso"] = -1
    if r.get("toilettes"):
        feats["toilette"] = 1
    if r.get("cocheras"):
        feats["cochera"] = 1
    elif (
        "cochera" not in feats
        and re.search(
            r"(con|incluye|y) cochera|cochera (fija|propia|cubierta|incluida|en el edificio)",
            desc_f,
        )
        and not re.search(
            r"cochera (opcional|aparte|por separado|a cotizar|no incluida|en venta)|posibilidad "
            r"de (comprar )?cochera|sin cochera",
            desc_f,
        )
    ):
        feats["cochera"] = 2
        r["cocheras"] = None
    if re.search(r"sin cochera", desc_f) and feats.get("cochera") != 1:
        feats["cochera"] = -1
    r["features"] = feats
    r["raw_features"] = sorted({t for t in texts if t})[:80]


def normalize(source, lst, det, dolar=None):
    """Ficha normalizada de un aviso, juntando listado y ficha."""
    r, texts = _FROM[source](lst or {}, det or {})
    _clean_texts(r)
    desc_f = fold(r.get("description"))
    title_f = fold(r.get("title"))

    set_price(r, title_f, desc_f, dolar)
    r["estado_venta"] = detect_estado_venta(title_f, desc_f, r.pop("reserved", False))
    r["alquiler"] = bool(
        re.search(r"\b(en alquiler|se alquila|alquilo|para alquilar ya)\b", title_f)
    )
    r["expensas_ars"] = num(r.get("expensas_ars"))
    # (menos de $ 1.000 no son expensas: "$ 1" es un dato de relleno)
    if r.get("expensas_ars") is not None and r["expensas_ars"] < 1000:
        r["expensas_ars"] = None

    _set_place(r)
    _set_sizes(r, title_f, desc_f)
    _set_age(r, title_f, desc_f)
    _set_layout(r, title_f, desc_f)
    _set_features(r, texts, title_f, desc_f)

    # precio por m² (si es solo el anticipo, el m² no dice nada)
    sup = r.get("sup_cubierta") or r.get("sup_total")
    sin_total = r.get("anticipo_usd") and r["price_usd"] == r["anticipo_usd"]
    r["usd_m2"] = (
        round(r["price_usd"] / sup) if r.get("price_usd") and sup and not sin_total else None
    )
    return r
