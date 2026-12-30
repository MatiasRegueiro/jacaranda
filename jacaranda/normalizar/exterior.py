"""De quién son la terraza, el patio y el jardín que dice el aviso.

En los avisos se nombran igual: "2 ambientes con patio" es del
departamento; "edificio con terraza", "patio de juegos" o "vista al
jardín", no. Y el casillero del portal suele quedar tildado por la
terraza común o por un balcón terraza.
"""

import re

from .menciones import ultimo

_NOMBRE = {
    "terraza": re.compile(r"\bterra[zc]as?\b"),
    "patio": re.compile(r"\bpatios?\b"),
    "jardin": re.compile(r"\bjardin(?:es)?\b"),
}
_HAY_COMUN = re.compile(
    r"\bterra[zc]as?(?: \w+){0,2} (?:de uso )?(?:comun|compartid|en comun)|"
    r"\bterra[zc]a(?: \w+)? pertenece al"
)
_HAY_JARDIN_COMUN = re.compile(
    r"\bjardin(?:es)?(?: \w+){0,3} (?:de uso )?"
    r"(?:comun|compartid|en comun|del (?:edificio|complejo))"
)
# Lo que se llama igual y es otra cosa ("balcón terraza", "jardín de
# invierno")
_BALCON_TERRAZA = re.compile(r"\bbalcon(?:es)?(?: a)?(?: ?[/–-] ?| )$")
# "balcón tipo patio", "ideal para armar un jardín", "pisos de balcón y
# terraza de cerámica"
_NO_ES = re.compile(
    r"\b(?:tipo|destinad[oa] a|ex|(?:armar|crear|hacer|proyectar|implementar) (?:un|una)(?: \w+)?|"
    r"(?:pisos?|barandas?|revestimientos?) (?:de|en)\b[^.;\n]{0,50}) $"
)
_OTRO_DESPUES = re.compile(
    r" (?:de (?:invierno|infantes|luz|comidas|los|las|la|juegos?|maniobras|carruajes)|botan\w*|"
    r"japones|zoologico|gastronomico|ingles|bullrich|vertical|urbano|hiroki)\b"
)
# El jardín de infantes del barrio, o el pulmón al que da
_ESCUELA = re.compile(r"\b(?:colegios?|escuelas?|guarderias?)\b|\bpulmon $")
# "salón de juegos con expansión a jardín de uso exclusivo"
_DE_UN_SALON = re.compile(
    r"\b(?:salon(?:es)?|salas?|s\.?u\.?m|co[ -]?work\w*|lounge)\b[^.;\n]{0,60}$"
)
# De quién es, cuando lo dice
_PROPIO_DESPUES = re.compile(
    r"(?: (?!y\b|con\b|en\b|de\b|a\b)\w+){0,2}(?: (?:de|para))?(?: uso)? ?\(?"
    r"(?:propi[oa]s?|privad[oa]s?|privativ[oa]s?|exclusiv[oa]s?)\b"
    r"(?! (?:para|de) (?:los|todos)| del edificio)"
)
_PROPIO_ANTES = re.compile(r"\b(?:propi[oa]s?|privad[oa]s?|exclusiv[oa]s?) (?:y \w+ )?$")
_MEDIDA_ANTES = re.compile(r"\d ?(?:m|m2|m²|mts?2?\.?|metros)(?: cuadrados)? de (?:\w+ )?$")
# Con la medida al lado, como "patio de 26 metros"
_MEDIDA_DESPUES = re.compile(
    r"[ :(-]{1,4}(?:de )?(?:aprox\w*\.? )?\d{1,3}(?:[.,]\d{1,2})? ?"
    r"(?:m2|m²|mts?2?\b|metros|(?:m |mts |metros )?x ?\d)"
)
# "monoambiente con patio", "planta baja con amplio jardín"
_CON_EL = re.compile(
    r"\b(?:departamento|de?pto|unidad|monoambiente|amb\w*|ph|planta baja|pb|contra ?-?frente|"
    r"interno|duplex)\.?,? (?:con|c/|\+|mas)"
    r"(?: (?:un|gran|ampli[oa]|hermoso|lindo|pequeno|excelente|importante|dos|2))* $"
)
_NIEGA = re.compile(r"\b(?:ni|sin|no (?:posee|tiene|cuenta con))\b[^.;,\n]{0,25}$")
_COMUN_DESPUES = re.compile(
    r"[^.;\n]{0,45}?\b(?:comun(?:es|itari[oa]s?)?|compartid[oa]s?|(?:del|en el) (?:edificio|"
    r"complejo)|para (?:todos|los|tod[ao] el) |de los (?:propietarios|residentes)|"
    r"con reglamento)\b"
)
_DEL_EDIFICIO = re.compile(
    r"\b(?:edificio|complejo|torres?|emprendimiento|proyecto|desarrollo|consorcio|condominio|"
    r"amenit\w*|servicios|s\.?u\.?m|usos multiples|laundry|lavanderia|solariums?|gimnasio|gym|"
    r"piscina|pileta|co[ -]?work\w*|parrillas|parrilleros?|ascensor(?:es)?|bicicleter\w+|"
    r"bicicletas|hall|rooftop|azotea|seguridad|vigilancia|jacuzzi|quincho|bauleras|cocheras|"
    r"comun(?:es)?|residentes|vecinos|parque|plaza|barrio|metros de|cuadras? de|encargado)\b"
)
_DE_TODOS = re.compile(
    r" (?:verdes?|transitables?|accesibles?|parrilleros?|parquizad[oa]s?|central|interno del|"
    r"interior del|con [^.;\n]{0,25}\b(?:piscina|pileta|solarium|jacuzzi|parrillas|amenities))\b"
)
_ARRIBA = re.compile(
    r" (?:en|del?) (?:el |la )?(?:ultimo|piso|planta \d|\d{1,2}(?:[°º]|er|do|to|mo|no| piso)|"
    r"noveno|decimo|octavo|septimo)"
)
# Lo que se ve o el lugar donde está otra cosa ("vista al patio",
# "parrilla en la terraza")
_DONDE = re.compile(
    r"\b(?:en|desde|sobre|hacia|por|vistas? (?:a|al|hacia)|da|dan|mira|miran|ventan\w+ (?:a|al)|"
    r"al|a la|a un|a una|del?|de la|de un|de una)(?: (?:el|la|los|las|un|una|su|gran|amplio|"
    r"amplia|hermoso|hermosa|verde))* $"
)
_VISTA = re.compile(r"\bvistas? (?:\w+ ){0,2}(?:a|al|hacia)\b[^.;\n]*$")
_SALIDA = re.compile(
    r"\b(?:salidas?|acceso|accede|sale|expansion|abre|abierto)\b[^.;,\n]{0,22}\b(?:a|al|hacia)"
    r"(?: (?:un|una|su|gran|amplio|hermoso|lindo|pequeno))* $"
)
# Las unidades del edificio, no esta ("algunas con terraza propia")
_DE_VARIAS = re.compile(
    r"\b(?:unidades|departamentos|monoambientes|algun[oa]s|tipologias?|opciones|alternativas|"
    r"semipisos|balcones)\b[^.;\n]{0,90}$"
)
_TODAS = re.compile(r"\btod[oa]s (?:las|los)\b")
# Lo del departamento, para saber de qué viene hablando la frase
_DEL_DEPTO = re.compile(
    r"\b(?:departamento|de?pto|dto|mono\w*|amb\w*|\d ?amb\w*|ph|duplex|triplex|loft|unidad|"
    r"semipiso|casa|cocina|kitchen\w*|dormitorios?|habitaci\w+|living|comedor|bano|toilette|"
    r"lavadero|balcon|baulera|vestidor|escritorio|propiedad|inmueble|planta alta)\b"
)
_ENLACE = re.compile(
    r"(?:^|[,+/|:•*–—(-]|\b(?:con|c/|mas|y|e|un|una|dos|tres|\d|gran|grande|ampli[oa]s?|"
    r"hermos[oa]s?|lind[oa]s?|excelente|comod[oa]|pequen[oa]|enorme|su|luminos[oa]|"
    r"espectacular|importante|generos[oa]|increible|estupend[oa]|posee|tiene|incluye|suma)) ?$"
)
# Dónde empieza lo del edificio y dónde lo del departamento, en un aviso
# con listas
_TITULO_EDIFICIO = re.compile(
    r"amenit|areas? comun|espacios? comun|edificio|rooftop|servicios del|instalaciones|proyecto"
)
_TITULO_DEPTO = re.compile(
    r"\bla unidad\b|\bel (?:departamento|depto|dpto)\b|distribucion|composicion|"
    r"\bambientes?\b|planta alta|dormitorio|living|cocina|\bbanos?\b"
)
_VECINOS = re.compile(
    r"\b(?:laundry|solarium|parrillas|s\.?u\.?m|gimnasio|gym|pileta|piscina|fogoner\w*|"
    r"bicicleter\w+|cocheras|espejo de agua|reposeras|co[ -]?work\w*|amenit\w*|encargado|"
    r"ascensor(?:es)?|jacuzzis?)\b"
)
_EL_EDIFICIO_TIENE = re.compile(
    r"\b(?:edificio|complejo|torre|emprendimiento) (?:\w+ )?(?:cuenta con|posee|tiene|ofrece|con)"
    r"(?: \w+){0,3} $"
)
_FRASE = re.compile(r"[.;!?¡¿•*|\n]")


def _de_quien(key, text, m):
    """De quién es esa.

    1: propia, y lo dice; 2: parece propia; 0: no es del departamento;
    None: no se sabe.
    """
    antes = _FRASE.split(text[max(0, m.start() - 170) : m.start()])[-1]
    despues = text[m.end() : m.end() + 90]
    if (
        (key == "terraza" and _BALCON_TERRAZA.search(antes))
        or _NO_ES.search(antes)
        or _OTRO_DESPUES.match(despues)
        or _NIEGA.search(antes)
        or _EL_EDIFICIO_TIENE.search(antes)
        or (key == "jardin" and (m[0] == "jardines" or _VISTA.search(antes)))
        or (key == "jardin" and (_ESCUELA.search(antes) or _DE_UN_SALON.search(antes)))
    ):
        return 0
    propio = _PROPIO_DESPUES.match(despues) or _PROPIO_ANTES.search(antes)
    if not propio and _COMUN_DESPUES.match(despues):
        return 0
    if _DE_VARIAS.search(antes) and not _TODAS.search(antes):
        return None
    if propio or (_MEDIDA_ANTES.search(antes) and not re.search(r"\bcomun", antes)):
        return 1
    if _DE_TODOS.match(despues) or (key == "terraza" and _ARRIBA.match(despues)):
        return 0
    if ultimo(_DEL_EDIFICIO, antes) > ultimo(_DEL_DEPTO, antes):
        return 0
    if key != "terraza" and (
        _SALIDA.search(antes) or _CON_EL.search(antes) or _MEDIDA_DESPUES.match(despues)
    ):
        return 2
    if _DONDE.search(antes) or (key == "patio" and _VISTA.search(antes)):
        # ("vista al patio": puede ser el suyo; vale lo que cargó el
        # portal)
        return None if key == "patio" else 0
    if _VECINOS.search(antes[-45:] + " ... " + _FRASE.split(despues[:25] + ".")[0]):
        return None
    if _DEL_DEPTO.search(antes) and (key != "terraza" or _ENLACE.search(antes)):
        return 2
    if not _ENLACE.search(antes):
        return None
    # en una lista, vale el título que tiene arriba
    arriba = text[max(0, m.start() - 420) : m.start()]
    edificio, depto = ultimo(_TITULO_EDIFICIO, arriba), ultimo(_TITULO_DEPTO, arriba)
    if edificio > depto or _VECINOS.search(text[max(0, m.start() - 45) : m.end() + 45]):
        return 0 if key == "terraza" else None
    return 2 if depto > 0 or key == "patio" else None


def solo_en_lo_ajeno(key, text, propio):
    """Si solo la nombra lo que no es de este departamento.

    text: todo; propio: sin lo del SUM y lo de las otras unidades.
    """
    return bool(_NOMBRE[key].search(text) and not _NOMBRE[key].search(propio))


def de_quien(key, text):
    """Si el texto dice que la terraza, el patio o el jardín es propio.

    1: sí; 0: solo habla de uno que no es del departamento; None: no lo
    nombra o no se sabe.
    """
    dicen = {_de_quien(key, text, m) for m in _NOMBRE[key].finditer(text)}
    if 1 in dicen:
        return 1
    # "parece propia" no alcanza si más abajo dice que la hay en común
    comun = {"terraza": _HAY_COMUN, "jardin": _HAY_JARDIN_COMUN}.get(key)
    if 2 in dicen and not (comun and comun.search(text)):
        return 1
    return 0 if dicen and dicen <= {0, 2} else None
