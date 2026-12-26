"""Convierte los datos crudos de cada portal en una ficha unificada.

Cada característica queda marcada según de dónde salió:

- 1: el portal la informa como dato.
- 2: se detectó en la descripción del aviso.
- -1: la descripción la niega ("no apto crédito").
"""

import html
import math
import re
import unicodedata
from datetime import timedelta
from functools import lru_cache

from .common import MESES, miles
from .common import now as now_local
from .geo import COMUNA_DE

# ----------------------------------------------------------------------
# Taxonomía de características (lo que se ve como filtros en la página)
# (clave, etiqueta, grupo, patrones en los datos del portal, patrones en
# la descripción, negaciones en la descripción). Todos los patrones se
# aplican sobre texto en minúsculas y sin acentos. Las menciones
# negadas ("sin encargado"), opcionales o de la preinstalación no hace
# falta sacarlas acá: ver _dice.
# ----------------------------------------------------------------------
FEATURES = [
    # Características de la propiedad
    (
        "apto_credito",
        "Apto crédito",
        "Propiedad",
        [r"apto credito"],
        [r"apt[oa]s? (a |al |para )?(un )?credito", r"acepta credito"],
        [
            r"no (es |esta |resulta )?apto (a |al |para )?(un )?credito",
            r"no acepta credito",
            r"no apt[oa]s? cred",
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
        [r"(acepta|permite|admite)n? mascotas", r"apto mascotas", r"pet ?-?friendly"],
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
    # Ambientes. (Un "balcón francés" es solo una baranda frente a una
    # ventana: no cuenta como balcón)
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
    (
        "living_comedor",
        "Living comedor",
        "Ambientes",
        [r"living[ -]?comedor"],
        [r"living[ -]?comedor"],
        [],
    ),
    (
        "comedor_diario",
        "Comedor diario",
        "Ambientes",
        [r"comedor (de )?diario"],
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
    (
        "escritorio",
        "Escritorio",
        "Ambientes",
        [r"escritorio", r"^estudio$"],
        [r"\bescritorio\b"],
        [],
    ),
    # Edificio y amenities
    # "cochera optativa": se vende aparte
    ("cochera", "Cochera", "Edificio", [r"cochera(?!s? (optativa|opcional|de cortesia))"], [], []),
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
        [r"encargad[oa](?! virtual)"],
        [
            r"\bencargad[oa]s?\b(?! (virtual|de (la |las )?(venta|comerc|obra)))",
            (
                r"\bportero\b(?! ?-?(electr|visor|v/|c/|con (visor|camara|video)|automat|digital|"
                r"inteligent|virtual|domotic|llamad))"
            ),
        ],
        [],
    ),
    (
        "seguridad",
        "Seguridad o vigilancia",
        "Edificio",
        # ("Encargado / Vigilancia", de Zonaprop, es el encargado)
        [r"(?<!/ )vigilancia", r"seguridad"],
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
                r"pileta(?!s? ((de|en|para|con|son|seran?|es) )?(de |en |la |una |1 )?(sola )?"
                r"(lava|cocina|acero|bano|bacha|colga|apoyar|doble|simple|marca|johnson))"
                r"(?!s?,? ([yeo] )?(similar|grifer|johnson))"
                r"(?!s? [ye] (espacio|esp\.?|lugar|conexion|instalacion) ?((de|para) )?"
                r"((el|la|un) )?(lava|tender))"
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
    (
        "gimnasio",
        "Gimnasio",
        "Edificio",
        [r"gimnasio", r"\bgym\b"],
        [r"gimnasio\b", r"\bgym\b"],
        [],
    ),
    ("solarium", "Solárium", "Edificio", [r"solarium"], [r"solarium"], []),
    ("laundry", "Laundry", "Edificio", [r"laundry", r"^lavanderia$"], [r"laundry"], []),
    ("quincho", "Quincho", "Edificio", [r"quincho"], [r"quincho"], []),
    (
        "cancha",
        "Cancha de deportes",
        "Edificio",
        [r"cancha"],
        [
            (
                r"cancha de(?!l? (club|boca|river|velez|ferro|racing|atlanta|argentinos|huracan|"
                r"san lorenzo))"
            )
        ],
        [],
    ),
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
        [r"sin gas\b", r"no (tiene|hay) gas\b"],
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
        [
            r"\baires? (acondicionado|frio)",
            r"acondicionadores? de aire",
            r"\bsplits?\b",
            r"\ba/?a\b",
            r"\ba/c\b",
        ],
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
    ("telefono", "Teléfono", "Servicios", [r"telefono", r"linea telefonica"], [], []),
    # Los portales tienen un solo casillero para el aire, y muchos lo
    # tildan con la preinstalación: sale de la descripción (ver
    # _set_aire). Va al final: en lo publicado cada una va por su número
    ("aire_pre", "Preinstalación de aire", "Servicios", [], [], []),
]


def _any_of(pats):
    """Una sola expresión regular con todas las variantes.

    Es mucho más rápido que probarlas de a una.
    """
    return re.compile("|".join(f"(?:{p})" for p in pats), re.MULTILINE) if pats else None


_COMPILED = [
    (k, _any_of(lp), _any_of(dp), _any_of([rf"\b{p}" if p[0] != "\\" else p for p in np]))
    for k, _, _, lp, dp, np in FEATURES
]
_TEXTO_AIRE = next(dp for k, _, dp, _ in _COMPILED if k == "aire")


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

_MES_N = {m: i for i, m in enumerate(MESES, 1)} | {"setiembre": 9}
_MES = "|".join(_MES_N)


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
    """Pasa a minúsculas y saca los acentos."""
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
    """El barrio oficial de un nombre del portal (o None)."""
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
    f = re.sub(r"\b(nor|sur|sud)[ -]+(o?este)", r"\1\2", fold(v).strip().replace(".", ""))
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
        {k: src.get(k) for k in ("title", "address", "lat", "lng", "publisher", "published_at")}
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
# -- qué dice una mención en la descripción ----------------------------

# Donde empieza la frase (o el renglón) de una mención
_CORTE = re.compile(r"[.;:!?¡¿•*|\n]| [-–—+/] |^[-–]")
_VERBO = (
    r"(?:es|son|esta|ser|resulta|tiene|tienen|tener|tendra|hay|habra|posee|poseen|poseer|"
    r"cuentan? con|contar con|disponen? de|incluyen?|lleva|se (?:acepta|admite|permite|incluye|"
    r"vende)n?|depende(?:r|n)? del?)"
)
_GAP = r"(?: (?!con\b|y\b|e\b|o\b|en\b|es\b|pero\b|aunque\b|cuenta\b|tiene\b|posee\b)[\w°º/#]+)"
# "sin encargado", "no cuenta con servicio de encargado", "ni pileta"
_NIEGA = re.compile(
    r"(?:\b(?:sin(?! (?:dud|expens|salir|interm|comis|igual|neces|inter|estren|uso|perder|resign|"
    rf"sacrific|antic))|ni){_GAP}{{0,3}}"
    rf"|\bno {_VERBO}{_GAP}{{0,4}}|\bno|\bfaltan?{_GAP}{{0,2}}) ?$"
)
# "no cuenta con amenities, laundry, SUM ni pileta": todo lo del medio
_LISTA_NO = re.compile(rf"\b(?:sin|no {_VERBO})\b(?!.*\b(?:con|pero)\b)")
# Cuando lo dice después: "Sauna: no", "Apto profesional no."
_DESPUES_NO = re.compile(r"\w{0,3} ?: ?no\b(?! (?:confirm|inclu))|\w{0,3} no ?(?:[.,;\n]|$)")
# Lo que se ofrece aparte ("baulera opcional") o no está confirmado
_APARTE = re.compile(
    r"\w{0,2},? ?[(-]? ?(?:opcional|optativ|no inclu|no se incluy|a cotizar|: ?no (?:conf|inc))"
)
# "posibilidad de toilette", "futuro gimnasio", "ideal para vestidor"
_QUIZAS = re.compile(
    rf"\b(?:opcional(?:es)?|optativ[oa]s?|(?:posibilidad|opcion)(?:es)? (?:de|a){_GAP}{{0,3}}|"
    rf"futur[oa]s?{_GAP}{{0,3}}|proximamente{_GAP}{{0,2}}|ideal para{_GAP}{{0,2}}) ?$"
)
_LUGAR_PARA = re.compile(rf"\b(?:espacio|lugar|sector|instalacion)\w* (?:p/|para){_GAP}{{0,3}} ?$")
# El aire: la preinstalación no alcanza ("preinstalación para split")
_PREINST = re.compile(
    r"\b(?:pre ?-?instal\w*|instalacion(?:es)? (?:completa |electrica )?(?:p/|para)|preparad\w+|"
    r"preparacion|previsi\w+|previst\w+|(?:para )?(?:colocar|instalar|recibir|la colocacion|"
    r"la instalacion|colocacion|futura instalacion))\b[^.;:\n]{0,48}$"
    r"|\b(?:conexion|toma|espacio|lugar|base|caneria)(?:e?s)? (?:p/|para|de)[^.;:,\n]{0,28}$"
)
# ...salvo que venga con el equipo ("preinstalación y equipos split")
_CON_EQUIPO = re.compile(r"(?:\by|\be|\+|/) (?:\w+ )?equipos?\b[^.;:\n]*$")
# Cuando lo aclara después: "aire acondicionado (preinstalación)"
_PRE_DESPUES = re.compile(
    r"(?: tipo)?(?: splits?)?(?: (?:frio ?[/-]? ?calor|inverter))?[^\w.]{0,4}(?:(?:con|solo|la) )*"
    r"pre ?-? ?instal\w*\b(?! (?:para|de|p/) ?(?:el |la )?"
    r"(?:lava|laund|termo|cocina|anafe|cable|tv))"
)
_EQUIPO_AIRE = (
    r"(?:aires? ?acond\w*|acond\w* de aire|\b(?:multi ?-?)?splits?\b|\ba/?a\b|\ba/c\b|\baacc\b)"
)
_PRE_AIRE = re.compile(
    rf"\bpre ?-? ?instal\w*[^.;:\n]{{0,60}}?(?:{_EQUIPO_AIRE}|\baires?\b(?! libre)|\bclimatiz)"
    r"|\b(?:instalacion(?:es)? (?:completa |electrica )?(?:p/|para)|prepara(?:d\w+|cion) para|"
    r"previsi\w+ (?:p/|para|de)|previst\w+ para|(?:conexion|canerias?)(?:es)? (?:p/|para))\b"
    rf"[^.;:\n]{{0,40}}?{_EQUIPO_AIRE}"
    rf"|{_EQUIPO_AIRE}{_PRE_DESPUES.pattern}"
)
_SIN_EQUIPO = re.compile(
    r"[^.;\n]{0,40}?(?:no se prov|no inclu|no forma|sin equipo|sin (?:la )?prov"
    r"|a (?:exclusivo )?cargo de)"
)
# El equipo, aparte: "opcionales: provisión de aire acondicionado"
_OPCIONAL_AIRE = re.compile(r"\bopcional(?:es)?\b(?!\))[^.\n]{0,60}$")
_CERCA_DE = re.compile(
    r"\b(?:cerca|cercan\w+|proxim\w+|rodead\w+|barrio|zona|clubes?|vista (?:a|al)|"
    r"a (?:\w+ )?(?:metros|mts|pasos|cuadras?))\b[^.;\n]{0,60}$"
)
_COMUN = re.compile(
    r"\w{0,2},? (?:\w+ )?(?:(?:de|en) (?:uso )?comun|comun(?:es|itari\w)?\b(?! de uso excl)|"
    r"compartid|(?:del|en el) edificio|en (?:la )?(?:terraza|azotea))"
)
# De quién es: lo del edificio no cuenta como del departamento
_PROPIOS = frozenset({"terraza", "patio", "jardin", "lavadero"})
# Lo que vale aunque sea "posible" (financiar, vender con muebles) o
# "ideal para" (ser oficina)
_OFRECE = frozenset(
    {"financiacion", "amoblado", "apto_credito", "apto_profesional", "mascotas", "lavarropas"}
)
# Listas de lo que se llevan ("no se incluyen: muebles, aires…")
_NO_INCLUYE = re.compile(r"\bno (?:se )?(?:encuentran? |estan? )?inclu\w+[^.\n]{0,100}$")


def _sin_aire(antes, despues):
    """Si esa mención del aire no es la de un equipo que ya está."""
    pre = _PREINST.search(antes)
    return bool(
        (pre and not _CON_EQUIPO.search(antes[pre.start() :]))
        or _PRE_DESPUES.match(despues)
        or _NO_INCLUYE.search(antes)
        or _OPCIONAL_AIRE.search(antes)
        or _SIN_EQUIPO.match(despues)
    )


def _dice(key, rx, text):
    """Si el texto dice que lo tiene: 2 (sí), -1 (no) o None (nada).

    Alcanza con una mención que valga. No valen las negadas, las que lo
    ofrecen aparte o como posible, ni las del barrio.
    """
    niega = False
    for m in rx.finditer(text):
        antes = text[max(0, m.start() - 110) : m.start()]
        frase = _CORTE.split(antes)[-1]
        tramo = frase.rsplit(",", 1)[-1]
        despues = text[m.end() : m.end() + 70]
        if key == "accesible":
            # "el edificio puede no contar con rampa para personas con
            # movilidad reducida": un texto legal, no dice nada
            if re.search(r"\b(?:puede|pueden|podria) no\b", antes):
                continue
            if re.search(r"\b(?:no|sin|ni)\b", frase) or _DESPUES_NO.match(despues):
                niega = True
                continue
            return 2
        if (
            _NIEGA.search(tramo)
            or _DESPUES_NO.match(despues)
            or (_LISTA_NO.search(frase) and re.match(r"[^.;!?\n]{0,60}\bni\b", despues))
        ):
            niega = True
            continue
        if key not in ("financiacion", "amoblado") and _APARTE.match(despues):
            continue
        if key not in _OFRECE and _QUIZAS.search(tramo):
            continue
        if key == "aire" and _sin_aire(antes, despues):
            continue
        if key in ("horno", "toilette", "vestidor", "escritorio") and _LUGAR_PARA.search(tramo):
            continue
        if key in ("gimnasio", "cancha") and _CERCA_DE.search(antes):
            continue
        if key == "baulera" and (
            _COCHERA_APARTE.search(frase) or _COCHERA_PRECIO.search(_HASTA.split(despues[:45])[0])
        ):
            continue
        if key in _PROPIOS and _COMUN.match(despues):
            continue
        if key == "lavarropas" and re.search(r"\b(?:laundry|lavanderia)\b", tramo):
            continue
        return 2
    return -1 if niega else None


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
        elif dpat and (v := _dice(key, dpat, joined_desc)):
            feats[key] = v
    _set_aire(feats, joined_desc)
    return feats


def dice_equipo(text):
    """Si el texto (sin acentos) habla de un aire ya instalado."""
    return _dice("aire", _TEXTO_AIRE, text) == 2


def _set_aire(feats, text):
    """Separa el equipo instalado de la preinstalación (los caños).

    El casillero del portal no alcanza: si la descripción solo habla de
    la preinstalación, no hay equipo.
    """
    if _PRE_AIRE.search(text):
        feats["aire_pre"] = 2
        if not dice_equipo(text):
            feats.pop("aire", None)


# Lo que hay en el edificio, no lo que es este ("unidades de 1 y 2
# ambientes y dúplex", "ideal para hacer un loft")
_DE_OTRAS = re.compile(
    r"\b(?:unidades|departamentos|monoambientes|tipologias|pisos|ideal|potencial)\b[^.;\n]{3,80}$"
)


def detect_subtipo(tipo_unidad, title_f, desc_f, ambientes):
    """Tipo de departamento (monoambiente, dúplex...)."""
    tu = fold(tipo_unidad)
    if re.search(r"\bsemi ?-?piso\b", title_f):
        return "Semipiso"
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
        # (no "Piso 12, con balcón" ni "Piso alto")
        (r"^\s*piso (?:de|en|al|con|\d amb)\b|\bpiso (exclusivo|completo|entero|unico)\b", "Piso"),
        (r"\bph\b", "PH"),
    ):
        if re.search(pat, title_f):
            return name
    for pat, name in (
        (r"\bduplex\b", "Dúplex"),
        (r"\btriplex\b", "Tríplex"),
        (r"\bloft\b", "Loft"),
        (r"pent ?house", "Penthouse"),
        (r"\bsemi ?piso\b", "Semipiso"),
    ):
        for m in re.finditer(pat, desc_f[: 150 if name == "Penthouse" else 600]):
            if not _DE_OTRAS.search(desc_f[max(0, m.start() - 100) : m.start()]):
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


# Cuándo se entrega: "marzo de 2027", "dic. 2027", "marzo-abril 2027",
# "03/2027", "31/12/28", "01/27", "3º trimestre 2027", "fines de 2027" o
# "2027"
_MES_CORTO = {m[:3]: n for m, n in _MES_N.items()} | {"sept": 9}
_MESES = rf"(?:{_MES}|(?:{'|'.join(sorted(_MES_CORTO, key=len, reverse=True))})\b\.?)"
_CUANDO = (
    r"(?:(?:(?P<mes>" + _MESES + r")(?:\s*(?:-|/|a|o|y|u)\s*(?P<mes2>" + _MESES + r"))?"
    r"|(?P<tri>[1-4]|primer|segundo|tercer|cuarto|ultimo)(?:er|ro|do|to|°|º)?\.? ?trimestre"
    r"|(?P<sem>[12]|primer|segundo)(?:er|do|°|º)?\.? ?semestre"
    r"|(?P<fin>finales|fines|fin|principios|comienzos|primeros meses|mediados?))?"
    r"[\s,/-]*(?:de |del )?(?:ano )?(?P<anio>20[2-4]\d)"
    r"|(?:\d{1,2} ?[/-] ?)?(?P<num>0?[1-9]|1[0-2]) ?[/-] ?(?P<anio2>20[2-4]\d)"
    r"|(?:\d{1,2}/)?(?P<num3>0?[1-9]|1[0-2])/(?P<anio3>2[5-9]|3\d)(?! ?(?:meses|cuotas|%|/)))\b"
)
_ENTREGA = (
    r"entregas?|(?:proxim[oa]s? )?a entregar(?:se)?|entregarse|posesion|se entregan?"
    r"|finalizacion|finaliza[nr]?|terminacion|fin(?:al)? de (?:la )?obra"
    r"|fecha (?:estimada|aproximada|prevista)"
)
# (entre la palabra y la fecha no puede haber otra cosa: "30 % a la
# entrega y cuotas hasta marzo de 2029")
_OTRA_COSA = (
    r"inicio|comienzo|cuotas?|saldo|cronograma|inmediata|financia\w*|renta|alquil\w*|contrato"
)
_HASTA_LA_FECHA = rf"\b(?:(?!\b(?:{_OTRA_COSA})\b)(?:aprox\.|est\.|[^.\n])){{0,60}}?\b"
_ENTREGA_FECHA = re.compile(rf"\b(?:{_ENTREGA}){_HASTA_LA_FECHA}{_CUANDO}")
_OBRA_FECHA = re.compile(rf"\b(?:{_ENTREGA}|inicio de (?:la )?obra){_HASTA_LA_FECHA}{_CUANDO}")


def _cuando(m):
    """(año, mes) de una fecha encontrada; el mes es None si no lo dice.

    De un período va el último mes: en un trimestre, el tercero.
    """
    if m["anio2"]:
        return int(m["anio2"]), int(m["num"])
    if m["anio3"]:
        return 2000 + int(m["anio3"]), int(m["num3"])
    mes = None
    if m["mes"]:
        dice = (m["mes2"] or m["mes"]).rstrip(".")
        mes = _MES_N.get(dice) or _MES_CORTO[dice]
    elif m["tri"]:
        cual = {"p": 1, "s": 2, "t": 3, "c": 4, "u": 4}
        mes = 3 * (cual.get(m["tri"][0]) or int(m["tri"]))
    elif m["sem"]:
        mes = 6 if m["sem"][0] in "1p" else 12
    elif m["fin"]:
        mes = {"f": 12, "m": 6}.get(m["fin"][0], 3)
    return int(m["anio"]), mes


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
        year, mes = _cuando(m)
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


def detect_posesion(flags, text):
    """Para cuándo se entrega ("Marzo 2027" o "2027"), si lo dice.

    Manda lo que cargó el portal; en el texto, una fecha con el mes.
    """
    fechas = [m for f in flags or [] if (m := re.search(rf"\b{_CUANDO}", fold(f)))]
    fechas = [_cuando(m) for m in fechas or _ENTREGA_FECHA.finditer(text)]
    if not fechas:
        return None
    anio, mes = next((f for f in fechas if f[1]), fechas[0])
    return f"{MESES[mes - 1].capitalize()} {anio}" if mes else str(anio)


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
            best = (round(price + n * c, -2), f"{n} cuotas de USD {miles(c)}")
    return best


def detect_anticipo(price, text, sizes=()):
    """Detecta si el precio publicado es solo el anticipo de un pozo.

    Devuelve None si no, o (total, estimado): el precio total si el
    aviso lo dice, el de la unidad en la lista de unidades (se busca por
    su superficie: sizes), una estimación con el % de anticipo o las
    cuotas, o 0 si no se sabe.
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


_OTRA_COSA = re.compile(
    r"^\W*(?:oportunidad\W+)?(?:venta |vendo |en venta )?(?:de )?(oficina|local|consultorio)s?\b"
)
_ES_VIVIENDA = re.compile(r"\b(?:departamento|depto|dpto|\w*amb\w*|loft|vivienda|airbnb)\b")


def detect_otra_cosa(title_f):
    """Si el título dice que es una oficina, un local o un consultorio.

    Los portales los listan igual entre los departamentos en venta.
    """
    m = _OTRA_COSA.match(title_f)
    return m[1] if m and not _ES_VIVIENDA.search(title_f) else None


def detect_estado_venta(title_f, desc_f, reserved=False):
    """'Vendido' o 'Reservado', si lo dice el aviso.

    En el título o al empezar la descripción.
    """
    # no cuentan, por ejemplo, «80 % vendido» ni «frente al Senado»
    found = [
        m.group(1)
        for m in _ESTADO_VENTA.finditer(title_f)
        if not re.search(r"(%|\b(el|del|al|la)) ?$", title_f[max(0, m.start() - 5) : m.start()])
    ]
    m = re.match(r"\W*(reservad[oa]|vendid[oa]|senad[oa])\b", desc_f) or re.search(
        r"\b(?:propiedad|unidad|departamento|depto|oferta|operacion|inmueble)"
        r"(?: (?:ya )?(?:se encuentra|esta|fue))? (reservad[oa]|vendid[oa])\b"
        r"(?! (?:par|con|a |en ))",
        title_f + " \n " + desc_f[:300],
    )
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
            r["price_usd"], r["moneda"] = r["price"], "dudosa"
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


# -- ambientes, medidas y expensas que dice el texto -------------------

_CUANTOS = {"dos": 2, "tres": 3, "cuatro": 4, "cinco": 5}
_AMBIENTES = re.compile(
    r"(?P<lista>\b(?:[1-9]|uno?|dos|tres) ?(?:,|y|e|o|u|/|a|-|al|&)? ?)?"
    r"\b(?P<n>[1-9]|dos|tres|cuatro|cinco) ?-?amb(?:s|ientes?)?\b"
)
_MONOAMB = re.compile(r"\bmono ?-?amb\w*|\bun ambiente\b")
# "1 ambiente y medio", "convertible a 3 ambientes": no se sabe
_CASI_AMB = re.compile(
    r"\b(?:y (?:medio|1/2)|1/2|convertible|transformable|posib\w+|hasta|divisible (?:a|en)|"
    r"dividido en)\b|½"
)


def ambientes_dichos(text):
    """Cuántos ambientes dice un texto, si dice una sola cantidad.

    None si es una lista de las unidades del edificio ("1, 2 y 3
    ambientes") o no se sabe ("1 ambiente y medio").
    """
    dichos = {1} if _MONOAMB.search(text) else set()
    for m in _AMBIENTES.finditer(text):
        if m["lista"] or _CASI_AMB.search(text[max(0, m.start() - 22) : m.end() + 10]):
            return None
        dichos.add(_CUANTOS.get(m["n"]) or int(m["n"]))
    return dichos.pop() if len(dichos) == 1 else None


def _set_rooms(r, title_f, desc_f):
    """Ambientes: los del portal, salvo que el aviso diga otra cosa.

    Muchos cargan 1 en "Departamento 2 ambientes" (es lo que viene
    puesto en Argenprop) o 2 en "Monoambiente divisible". Vale el
    título, si la descripción no le da la razón al portal.
    """
    campo, sup = r.get("ambientes"), r.get("sup_cubierta") or r.get("sup_total")
    if campo is not None and (not 1 <= campo <= 15 or (campo > 6 and sup and sup / campo < 9)):
        campo = None  # "13 ambientes" en 43 m²
    titulo, texto = ambientes_dichos(title_f), ambientes_dichos(desc_f[:400])
    if titulo and campo and titulo != campo:
        dorm = r.get("dormitorios")
        if texto != campo and (texto == titulo or campo == 1 or dorm in (None, 0, titulo - 1)):
            campo = titulo
    elif campo == 1 and not titulo and (texto or 0) > 1 and not _MONOAMB.search(title_f + desc_f):
        campo = texto
    r["ambientes"] = campo or titulo or texto


_M2 = r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts2?|mts\.?|metros(?: cuadrados)?|m)(?![\w/])\.? ?"
_DE_CUBIERTA = re.compile(
    rf"(?<![\d.,]){_M2}(?:de )?(?:sup\w*\.? )?cub\w*\b(?! y|[ .:=-]*\d)|"
    r"\b(?:sup\w*\.? |metros )?cub(?:iert[oa]s?)?\b[ .:=-]*(?:de |aprox\w*\.? |es de )?"
    r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts|metros|m\b)"
)
_DE_TOTAL = re.compile(
    rf"(?<![\d.,]){_M2}(?:de )?(?:sup\w*\.? )?tot(?:al(?:es)?)?\b(?! cub|[ .:=-]*\d)|"
    r"\b(?:sup\w*\.? |metros )?total(?:es)?\b[ .:=-]*(?:de |aprox\w*\.? |es de )?"
    r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts|metros|m\b)(?! (?:cub|semi|desc))"
)


def _medida(rx, text):
    """La única medida de ese tipo que dice el texto (o None)."""
    vistas = {float((m[1] or m[2]).replace(",", ".")) for m in rx.finditer(text) if (m[1] or m[2])}
    vistas = {v for v in vistas if 12 <= v <= 500}
    return vistas.pop() if len(vistas) == 1 else None


def _sizes_from_text(r, text):
    """Completa o corrige las superficies con las que dice el texto.

    La que falta (Argenprop suele traer solo la cubierta). Y, si una
    coincide con la del portal, vale también la otra: "35 m² totales, 30
    cubiertos" donde el portal cargó 35 y 35.
    """
    cub, tot = _medida(_DE_CUBIERTA, text), _medida(_DE_TOTAL, text)
    sc, st = r.get("sup_cubierta"), r.get("sup_total")
    if cub and tot and cub > tot:
        return

    def igual(x, y):
        return bool(x and y and abs(x - y) <= 1.5)

    if tot and (not st or (igual(cub, sc) and not igual(tot, st))) and tot >= (sc or 0) - 1:
        r["sup_total"] = max(tot, sc or 0)
    if cub and (not sc or (igual(tot, st) and not igual(cub, sc))) and cub <= (st or cub) + 1:
        r["sup_cubierta"] = cub


_EXPENSAS = re.compile(
    r"\bexpensas?\b(?! (?:de (?:la )?)?(?:cochera|extra))[^\n.;$\d]{0,30}"
    r"\$ ?(\d{2,3}[.,]\d{3}|\d{5,6})\b(?![.,]\d|(?:,-?)? ?(?:/|x|por) ?m(?!es))"
    r"(?=(?P<cola>.{0,45}))"
)


def expensas_dichas(desc_f):
    """Las expensas que dice la descripción, en pesos (o None).

    No valen las viejas ("$ 100.000, marzo 2025").
    """
    desde = (now_local() - timedelta(days=150)).year
    vistas = {
        int(re.sub(r"\D", "", m[1]))
        for m in _EXPENSAS.finditer(desc_f)
        if not any(int(a) < desde for a in re.findall(r"\b20\d\d\b", m["cola"]))
    }
    return vistas.pop() if len(vistas) == 1 and min(vistas) >= 10_000 else None


def _set_sizes(r, title_f, desc_f):
    """Ambientes, dormitorios, baños y superficies."""
    for k in ("ambientes", "dormitorios", "banos", "toilettes", "cocheras"):
        r[k] = intval(r.get(k))
    for k in ("sup_total", "sup_cubierta"):
        v = num(r.get(k))
        # (10 m² justos es relleno: Century 21 lo manda como total a
        # Mercado Libre, con la superficie cubierta bien)
        r[k] = v if v and 8 <= v <= 2000 and v != 10 else None
    if r.get("sup_total") and r.get("sup_cubierta") and r["sup_cubierta"] > r["sup_total"] * 1.02:
        r["sup_total"], r["sup_cubierta"] = r["sup_cubierta"], r["sup_total"]
    _sizes_from_text(r, title_f + " \n " + desc_f[:1500])
    _set_rooms(r, title_f, desc_f)
    # 0 es un dato sin cargar: todo departamento tiene baño y, con dos
    # ambientes o más, algún dormitorio
    if r.get("banos") == 0 or (r.get("banos") or 0) > max(3, (r.get("ambientes") or 9)):
        r["banos"] = None  # (o "9 baños" en un monoambiente)
    if r.get("dormitorios") == 0 and (r.get("ambientes") or 0) >= 2:
        r["dormitorios"] = None


_ANIOS = re.compile(
    r"\b(?:edificio|inmueble|propiedad|departamento|unidad|depto)\b[^.\n]{0,40}? (\d{1,3}) anos\b"
    r"(?! (?:de )?(?:garant|experien|plazo|financ|de contrato|en el))|\b(\d{1,3}) anos de antig|"
    r"\bantiguedad(?: aprox\w*\.?| estimada| del edificio)?:? ?(?:de )?(?:unos |aprox\w*\.? )?"
    r"(\d{1,3}) anos\b|\bconstruid[oa] en (?:el ano )?((?:19|20)\d\d)\b"
)
# "a estrenar", o en obra: de verdad es nuevo
_NUEVO = re.compile(
    r"\bestren|\bsin uso\b|\bpozo\b|\bpre ?-?venta|\bentrega|\bposesion|\bemprendimiento|"
    r"\bconstruccion|\bobra\b|\bdesarroll(?:o|ador)|\bproyecto|\bnuev[oa] (?:edificio|unidad)|"
    r"\bedificio nuevo|\bescritura inmediata|\bfideicomiso"
)
_USADO = re.compile(
    r"\b(?:reciclad|refaccionad|remodelad)[oa]\b(?! de residuos)|"
    r"(?<!gimnasio )\b(?:total|completa|integra|recien)(?:mente)? renovad[oa]\b|"
    r"\b(?:reciclar|refaccionar|modernizar)\b|\b(?:hecho|todo) a nuevo\b|\bmuy buen estado\b|"
    r"\b(?:buen|excelente) estado de conservacion\b|"
    r"\bedificio (?:antiguo|de epoca|clasico|frances|tradicional)\b"
)


def _no_es_nuevo(text, r):
    """Los años de uno cargado como "a estrenar" (0) que no lo es.

    Es lo que queda si no se carga la antigüedad en algunos portales. Si
    el aviso dice los años, van esos; si dice "reciclado a nuevo" y nada
    de estrenar, obra o entrega, no se sabe. Devuelve (años, si salió
    del texto).
    """
    if _NUEVO.search(text):
        return 0, r["antiguedad_desc"]
    for m in _ANIOS.finditer(text):
        n = int(m[1] or m[2] or m[3] or 0) if not m[4] else now_local().year - int(m[4])
        if 2 < n <= 150:
            return n, True
    return (None, False) if _USADO.search(text) else (0, r["antiguedad_desc"])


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
    if antig == 0:
        antig, r["antiguedad_desc"] = _no_es_nuevo(title_f + " \n " + desc_f, r)
    r["antiguedad"] = antig
    flags = r.pop("_flags", [])
    r["estado_obra"] = estado_ant or detect_estado_obra(
        flags, r.pop("_estado", None), desc_f, title_f
    )
    futura = (
        detect_obra_desc(r.get("description"), desc_f, title_f) if antig in (None, 0, 1) else None
    )
    # Sin decir "a estrenar" (o si el portal carga "1 año"), solo cuenta
    # una entrega con su fecha: "Entrega: julio 2027"
    con_fecha = bool(futura and re.search(r"\b20\d\d\b", futura))
    if antig == 1 and not con_fecha:
        futura = None
    # Dice "a estrenar" pero la descripción habla de pozo, preventa o
    # entrega futura: se avisa (no se cambia el dato)
    en_obra = r["estado_obra"] == "Terminado" and (antig == 0 or con_fecha)
    r["obra_desc"] = futura if en_obra else None
    dice = r["estado_obra"] != "Terminado" or (en_obra and con_fecha)
    r["posesion"] = detect_posesion(flags, title_f + " \n " + desc_f) if dice else None
    # Todavía no está terminado (para no juntarlo con uno que sí, en
    # duplicados): lo dice el portal o la descripción ("Entrega 2029")
    r["entrega_futura"] = r["estado_obra"] in ("En pozo", "En construcción") or bool(futura)
    r["subtipo"] = detect_subtipo(r.pop("_tipo_unidad", None), title_f, desc_f, r.get("ambientes"))
    r.pop("_kind", None)


_AL_CONTRA = re.compile(r"\bcontra ?-?frente\b|\bc/ ?(?:frente|fte)\b")
_AL_FRENTE = re.compile(
    r"(?:\b(?:al|a la|(?:departamento|depto|unidad|amb\w*|piso|es) de|disposicion:?|externo|"
    r"piso(?: \d+)?(?: ?[°º])?(?: \"?[a-z]\"?)?)[ ,–-]*)\bfrente\b"
    r"(?! (?:a|al|de la|del|integral|vidriad\w+)\b(?! edif))|\bfrente a la calle\b"
)
_INTERNO = re.compile(
    r"(?<!patio )(?<!patio propio )(?<!balcon )(?<!jardin )(?<!pulmon )(?<!parque )(?<!verde )"
    r"(?<!aereo )(?<!pasillo )(?<!espacio )(?<!hall )(?<!palier )(?<!reglamento )(?<!corredor )"
    r"(?<!sector )(?<!telefono )(?<!numero )(?<!comedor )(?<!lavadero )(?<!ambiente )"
    r"\b(?:interno|(?:unidad|disposicion|ubicacion):? interna)\b"
    r"(?! (?:del|de la|al|y|con|que|funcional|practica|comoda|permite|optim\w+)\b)"
)
_ORIENTADO = re.compile(
    r"orientacion(?: (?:es|al|hacia|cardinal|predominante|solar))?\s*(?:al |hacia el |hacia |: ?|"
    r"- ?|– ?)?(nor ?-?este|nor ?-?oeste|su[dr] ?-?este|su[dr] ?-?oeste|norte|sur|este|oeste)\b"
    r"(?! ?[/-] ?(?:n|s|e|o))"
)
_DE_UN_CUARTO = re.compile(r"\b(?:dormitorio|habitacion|cuarto|cocina|living|patio)\b[^.;\n]*$")


def _hacia_donde(text):
    """Frente o contrafrente, si el texto dice uno solo de los dos."""
    contra, frente = bool(_AL_CONTRA.search(text)), bool(_AL_FRENTE.search(text))
    if contra == frente:
        return None
    return "Contrafrente" if contra else "Frente"


def _set_layout(r, title_f, desc_f):
    """Disposición y orientación.

    El desplegable del portal suele quedar mal cargado (dos unidades del
    mismo edificio con la misma, aunque el texto diga "3° B frente" y
    "4° B contrafrente") y Mercado Libre solo tiene los cuatro puntos
    cardinales: si el título o el primer párrafo dicen otra cosa, vale
    lo que dicen.
    """
    r["disposicion_desc"] = False
    text = desc_f + " " + title_f
    dice = _hacia_donde(title_f) or _hacia_donde(title_f + " \n " + desc_f[:300])
    if not r.get("disposicion"):
        if not dice and not (dice := _hacia_donde(text)) and _INTERNO.search(text):
            dice = None if _AL_CONTRA.search(text) or _AL_FRENTE.search(text) else "Interno"
        r["disposicion"], r["disposicion_desc"] = dice, bool(dice)
    elif (
        dice
        and {dice, r["disposicion"]} in ({"Frente", "Contrafrente"}, {"Frente", "Interno"})
        and _hacia_donde(title_f + " \n " + desc_f[:600])
    ):
        r["disposicion"], r["disposicion_desc"] = dice, True
    dichas = [
        norm_orientacion(m.group(1))
        for m in _ORIENTADO.finditer(text)
        if not _DE_UN_CUARTO.search(text[max(0, m.start() - 60) : m.start()])
    ]
    if dichas and (len(set(dichas)) == 1 or not r.get("orientacion")):
        r["orientacion"] = dichas[0]


# -- piso y departamento ----------------------------------------------

_ORDINALES = (
    *("primer", "segundo", "tercer", "cuarto", "quinto", "sexto"),
    *("septimo", "octavo", "noveno", "decimo", "undecimo", "duodecimo"),
)
_PISO = (
    r"(?:piso\s*:?\s*(?:n[°º]\s*)?(?P<p1>\d{1,2})(?!\d)\s*(?:[°º]|(?:er|do|to|mo|vo|no)\b)?|"
    r"(?P<p2>\d{1,2})\s*[°º](?:\s*piso)?|(?P<p5>\d{1,2}) ?(?:er|do|ro|to|mo|vo|no)\.? piso|"
    rf"(?P<p4>{'|'.join(_ORDINALES)})o? piso|"
    r"(?:(?<=en )|(?<=,)|(?<=, )|(?<=piso )|^)(?P<p3>pb|planta baja))"
)
_LETRA = (
    r"(?:[\s,–/-]*(?:"
    r"(?:depto|dpto|dto|departamento|unidad|uf)\.?\s*[\"“'´]*(?P<l1>[a-z]|\d{1,3})(?![\w°º])|"
    r"[\"“'´]+(?P<l2>[a-z]|\d{1,3})[\"”'´]+|"
    r"(?P<l3>[a-z])(?=\s*(?:[.,;:|)\n\"”–-]|$))))?"
)
_UNIDAD = re.compile(
    rf"(?<![\w,.]){_PISO}{_LETRA}"
    r"(?!\s*,?\s*(?:amb|dorm|pisos|m2|m²|mts|metros|%|(?:y|al?|o|e|,|/|-) \d{1,2} ?[°º]))"
)
# El piso de otra cosa ("SUM en 9° piso", "edificio de 12 pisos")
_OTRO_PISO = re.compile(
    r"\b(?:sum|terraza|pileta|piscina|solarium|laundry|amenities|cocheras?|bauleras?|parrilla|"
    r"edificio|gimnasio|gym|lavadero|desde|del?|distribuid\w+|local(?:es)?|patio|"
    r"unidades|vivienda|encargado)\b[^.;\n]{0,40}$"
)


_Y_OTRO = re.compile(r"\b(?:y|e|o|u|al?|hasta|entre) (?:en |el |la |un |de )?$")


def detect_unidad(title_f, desc_f, address=None):
    """El piso y el departamento, si el aviso los dice: "3° B".

    Sirve para distinguir los avisos de un mismo edificio. Se mira el
    título y el principio de la descripción; si nombra dos unidades (una
    lista de las que hay en venta), no se sabe cuál es.
    """
    vistos = {}
    for text in (fold(address or ""), title_f, desc_f[:450]):
        for m in _UNIDAD.finditer(text):
            antes = text[max(0, m.start() - 45) : m.start()]
            if _Y_OTRO.search(antes):  # "del 2° al 5° piso"
                return None
            if _OTRO_PISO.search(antes):
                continue
            n = m["p1"] or m["p2"] or m["p5"] or (m["p4"] and _ORDINALES.index(m["p4"]) + 1)
            piso = f"{int(n)}°" if n else "PB"
            letra = (m["l1"] or m["l2"] or m["l3"] or "").upper()
            vistos.setdefault(piso, set()).update({letra} - {""})
    if len(vistos) != 1:
        return None
    ((piso, letras),) = vistos.items()
    if len(letras) > 1 or not (piso == "PB" or 0 < int(piso[:-1]) <= 50):
        return None
    return " ".join([piso, *letras])


# -- cochera ----------------------------------------------------------

_COCHERA = re.compile(r"\b(?:cochera|garage|garaje)(s?)\b(?! (?:comercial|de cortesia))")
_COCHERA_TIPO = re.compile(
    r" (?:fija|propia|cubierta|descubierta|semicubierta|semi cubierta|individual)\b"
)
# "con cochera", "+ cochera", "c/cochera"
_CON_COCHERA = re.compile(
    r"(?:\b(?:con|tiene|posee|dispone de|su|c/|y|mas)(?: una| 1)?|\+(?: 1)?) ?$"
)
_INCLUYE_COCHERA = re.compile(r"\b(?<!no )inclu(?:ye|yendo)(?: (?:una?|1|la|2|dos))? ?$")
# Se vende aparte ("cochera opcional", "posibilidad de cochera")
_COCHERA_APARTE = re.compile(
    r"\b(?:opcional\w*|optativ\w*|opc|opcion|posibilidad|posible|adquirir\w*|alquil\w+|comprar|"
    r"disponib\w+|con o sin|adicional\w*)\b[^,]{0,25}$|\bhay\b[^,]{0,12}$"
)
_COCHERA_PRECIO = re.compile(
    r"\b(?:opcional\w*|optativ\w*|disponib\w+|(?:no|sin) (?:esta )?inclu\w+|a la venta|aparte|"
    r"por separado|a cotizar|consult\w+|posibilidad|adquir\w+|adicional\w*|usd|"
    r"valor(?! (?:agregad|diferencial|inclu)))\b|u\$|\$ ?\d"
)
# Del edificio, no de este departamento
_COCHERA_AJENA = re.compile(
    r"\bedificio (?:cuenta|posee|tiene|ofrece|dispone|con)|\b(?:para|porton|acceso a|en|a las?)$"
)


_HASTA = re.compile(r"[.;\n|]| [-–—] ")


def dice_cochera(text):
    """Si el texto dice que la cochera viene con el departamento.

    1: sí; 0: se vende aparte ("cochera opcional"); -1: no tiene; None:
    no lo dice (o habla de las cocheras del edificio).
    """
    dice = set()
    for m in _COCHERA.finditer(text):
        antes = _CORTE.split(text[max(0, m.start() - 70) : m.start()])[-1]
        despues = _HASTA.split(text[m.end() : m.end() + 45])[0]
        if _COCHERA_APARTE.search(antes):
            dice.add(0)
        elif _NIEGA.search(antes.rsplit(",", 1)[-1]) or _DESPUES_NO.match(text[m.end() :][:12]):
            dice.add(-1)
        elif _INCLUYE_COCHERA.search(antes) or re.match(
            r"(?!.{0,22}\bno\b)[\w ]{0,20} incluid[oa]", despues
        ):
            return 1
        elif _COCHERA_PRECIO.search(despues):
            dice.add(0)
        elif (
            not m[1]
            and not _COCHERA_AJENA.search(antes.rstrip())
            and (_CON_COCHERA.search(antes) or _COCHERA_TIPO.match(despues))
        ):
            dice.add(1)
    return next((v for v in (0, 1, -1) if v in dice), None)


def _set_cochera(r, feats, text):
    """La cochera, si viene con el departamento.

    El campo del portal no alcanza: con "cochera opcional" muchos cargan
    una, y otros ponen las que tiene todo el edificio (30).
    """
    dice = dice_cochera(text)
    if (r.get("cocheras") or 0) > 3 and dice != 1:
        r["cocheras"] = None
        feats.pop("cochera", None)
    campo = r.get("cocheras") or feats.get("cochera") == 1
    if campo and dice in (None, 1):
        feats["cochera"] = 1
        return
    r["cocheras"] = None
    feats.pop("cochera", None)
    if dice == 1:
        feats["cochera"] = 2
    elif dice == -1:
        feats["cochera"] = -1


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
    _set_cochera(r, feats, title_f + " \n " + desc_f)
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
    r["otra_cosa"] = detect_otra_cosa(title_f)
    r["expensas_ars"] = num(r.get("expensas_ars"))
    # (menos de $ 1.000 no son expensas: "$ 1" es un dato de relleno)
    if r.get("expensas_ars") is not None and r["expensas_ars"] < 1000:
        r["expensas_ars"] = None
    # si el portal no las trae (o trae "$ 4.000"), las de la descripción
    if (r["expensas_ars"] or 0) < 10_000:
        r["expensas_ars"] = expensas_dichas(desc_f) or r["expensas_ars"]

    _set_place(r)
    _set_sizes(r, title_f, desc_f)
    _set_age(r, title_f, desc_f)
    _set_layout(r, title_f, desc_f)
    r["unidad"] = detect_unidad(title_f, desc_f, r.get("address"))
    _set_features(r, texts, title_f, desc_f)
    return r
