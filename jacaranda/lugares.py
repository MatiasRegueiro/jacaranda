"""Los barrios de la Ciudad, los partidos de al lado y las calles.

Cómo se llama cada lugar en serio y cómo lo escriben los portales, el
Banco Ciudad o los archivos oficiales.
"""

import re

from .common import fold

# Partidos del Gran Buenos Aires que se buscan, con su código del INDEC
PARTIDOS = {"Vicente López": "06861", "San Isidro": "06756"}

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


# Las palabras que no dicen qué calle es
PALABRAS_DE_CALLE = frozenset({
    "avenida", "avda", "av", "bv", "boulevard", "pje", "pasaje", "calle", "teniente", "tte",
    "cnel", "coronel", "capitan", "pte", "presidente", "pres", "intendente", "mariscal",
    "almirante", "comodoro", "fray", "profesor", "doctor", "dr", "general", "gral",
    "ingeniero", "ing", "santa", "san", "del", "de", "la", "las", "los", "el", "y", "e", "al",
    "piso", "depto", "dto", "entre", "esq", "esquina", "casi", "altura", "nro", "numero",
})  # fmt: skip


def is_partido(name):
    """Dice si el nombre es de un partido del Gran Buenos Aires."""
    return name in PARTIDOS


def pretty_barrio(name):
    """Nombre de un barrio o un partido, bien escrito.

    Los archivos oficiales vienen en mayúsculas y sin tildes.
    """
    return official_barrio(name) or " ".join(
        w if i and w in ("del", "de", "la") else w.capitalize()
        for i, w in enumerate(str(name).lower().split())
    )
