"""Dónde está en el edificio: frente, orientación, piso y unidad."""

import re

from ..common import fold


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


_AL_CONTRA = re.compile(r"\bcontra ?-?frente\b|\bc/ ?(?:frente|fte)\b")
_AL_FRENTE = re.compile(
    r"(?:\b(?:al|a la|(?:departamento|depto|unidad|amb\w*|piso|es) de|disposicion:?|externo|"
    r"piso(?: \d+)?(?: ?[°º])?(?: \"?[a-z]\"?)?)[ ,–-]*)\bfrente\b"
    r"(?! (?:a(?! (?:reciclar|refaccionar|estrenar|nuevo))|al|de la|del|integral|vidriad\w+)\b"
    r"(?! edif))|\bfrente a la calle\b"
)
_LATERAL = re.compile(
    r"\b(?:al|(?:disposicion|orientacion|ubicacion)(?: es)?:?|departamento|depto|dpto|unidad|"
    r"\d ?amb\w*|ambientes?|ambiente unico|monoamb\w*|piso) lateral\b"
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
# (la del living, si es la única que dice, vale: es el ambiente
# principal, donde está el balcón)
_DEL_LIVING = re.compile(r"\bliving\b(?!.*\b(?:dormitorio|habitacion|cocina)\b)[^.;\n]*$")


def _hacia_donde(text):
    """Frente o contrafrente, si el texto dice uno solo de los dos."""
    contra, frente = bool(_AL_CONTRA.search(text)), bool(_AL_FRENTE.search(text))
    if contra == frente:
        return None
    return "Contrafrente" if contra else "Frente"


def set_layout(r, title_f, desc_f):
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
        if not dice and _LATERAL.search(text) and not _AL_CONTRA.search(text):
            dice = None if _AL_FRENTE.search(text) else "Lateral"
        r["disposicion"], r["disposicion_desc"] = dice, bool(dice)
    elif (
        dice
        and {dice, r["disposicion"]} in ({"Frente", "Contrafrente"}, {"Frente", "Interno"})
        and _hacia_donde(title_f + " \n " + desc_f[:600])
    ):
        r["disposicion"], r["disposicion_desc"] = dice, True
    antes = [
        (norm_orientacion(m.group(1)), text[max(0, m.start() - 60) : m.start()])
        for m in _ORIENTADO.finditer(text)
    ]
    dichas = [o for o, a in antes if not _DE_UN_CUARTO.search(a)]
    if not dichas and not r.get("orientacion"):
        dichas = [o for o, a in antes if _DEL_LIVING.search(a)]
    if dichas and (len(set(dichas)) == 1 or not r.get("orientacion")):
        r["orientacion"] = dichas[0]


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
