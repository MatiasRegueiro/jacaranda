"""Cuándo vale que la descripción nombre una característica.

No alcanza con que aparezca la palabra: puede estar negada ("sin
encargado"), ofrecerse aparte ("baulera opcional"), ser una idea ("ideal
para escritorio"), estar en el edificio o en el barrio ("cerca de
gimnasios"), o ser otra cosa ("placard con baulera").
"""

import re
from typing import NamedTuple

# Donde empieza la frase (o el renglón) de una mención
CORTE = re.compile(r"[.;:!?¡¿•*|\n]| [-–—+/] |^[-–]")
HASTA = re.compile(r"[.;\n|]| [-–—] ")
_VERBO = (
    r"(?:es|son|esta|ser|resulta|tiene|tienen|tener|tendra|hay|habra|posee|poseen|poseer|"
    r"cuentan? con|contar con|disponen? de|incluyen?|lleva|se (?:acepta|admite|permite|incluye|"
    r"vende)n?|depende(?:r|n)? del?)"
)
_GAP = r"(?: (?!con\b|y\b|e\b|o\b|en\b|es\b|pero\b|aunque\b|cuenta\b|tiene\b|posee\b)[\w°º/#]+)"
_SIN = (
    r"sin(?! (?:dud|expens|salir|interm|comis|igual|neces|inter|estren|uso|perder|resign|"
    r"sacrific|antic))"
)
# "sin encargado", "no cuenta con servicio de encargado", "ni pileta"
NIEGA = re.compile(
    rf"(?:\b(?:{_SIN}|ni){_GAP}{{0,3}}"
    rf"|\bno {_VERBO}{_GAP}{{0,4}}|\bno|\bfaltan?{_GAP}{{0,2}}) ?$"
)
# "Cochera fija: no calefacción: aire caliente": ese "no" es de lo otro
_RESPUESTA = re.compile(r": ?no ?$")
# "no cuenta con amenities, laundry, SUM ni pileta": todo lo del medio
_LISTA_NO = re.compile(rf"\b(?:{_SIN}|no {_VERBO})\b(?!.*\b(?:con|pero)\b)")
# Cuando lo dice después: "Sauna: no", "Apto profesional no."
DESPUES_NO = re.compile(r"\w{0,3} ?:\s?no\b(?! (?:confirm|inclu))|\w{0,3} no ?(?:[.,;\n]|$)")
# Lo que se ofrece aparte ("baulera opcional") o no está confirmado
_APARTE = re.compile(
    r"\w{0,2},? ?[(-]? ?(?:opcional|optativ|no inclu|no se incluy|a cotizar|: ?no (?:conf|inc))"
)
COCHERA_APARTE = re.compile(
    r"\b(?:opcional\w*|optativ\w*|opc|opcion|posibilidad|posible|adquirir\w*|alquil\w+|comprar|"
    r"disponib\w+|con o sin|adicional\w*)\b[^,]{0,25}$|\bhay\b[^,]{0,12}$"
)
COCHERA_PRECIO = re.compile(
    r"\b(?:opcional\w*|optativ\w*|disponib\w+|(?:no|sin) (?:esta )?inclu\w+|a la venta|aparte|"
    r"por separado|a cotizar|consult\w+|posibilidad|adquir\w+|adicional\w*|usd|"
    r"valor(?! (?:agregad|diferencial|inclu)))\b|u\$|\$ ?\d"
)
# "posibilidad de toilette", "futuro gimnasio", "ideal para vestidor"
_QUIZAS = re.compile(
    rf"\b(?:opcional(?:es)?|optativ[oa]s?|(?:posibilidad|opcion)(?:es)? (?:de|a){_GAP}{{0,3}}|"
    rf"futur[oa]s?{_GAP}{{0,3}}|proximamente{_GAP}{{0,2}}|ideal (?:para|como){_GAP}{{0,2}}|"
    rf"destinarl[oa] a{_GAP}{{0,2}}) ?$"
)
# "ideal como dormitorio, vestidor o escritorio", "puede usarse como…"
_IDEAL = re.compile(
    r"\b(?:ideal(?:es)?|puede\w*|podria\w*|permit\w+|utiliza\w+|usa(?:r|rse|do|da)|aprovecha\w*|"
    r"destina\w*|adapta\w*|posible|funciona\w*|flexible|versatil|convert\w+|proyectar)\b"
    r"[^.;\n]{0,80}(?:\b(?:o|u|como|para|de|a|y/o|un|una)|(?P<coma>,)|[/(]) ?$"
)
_LUGAR_PARA = re.compile(rf"\b(?:espacio|lugar|sector|instalacion)\w* (?:p/|para){_GAP}{{0,3}} ?$")
_CERCA_DE = re.compile(
    r"\b(?:cerca|cercan\w+|proxim(?:o|a|os|as|idad)|rodead\w+|barrio|zona|clubes?|"
    r"vista (?:a|al)|a (?:\w+ )?(?:metros|mts|pasos|cuadras?))\b[^.;\n]{0,60}$"
)
_COMUN = re.compile(
    r"\w{0,2},? (?:\w+ )?(?:(?:de|en) (?:uso )?comun|comun(?:es|itari\w)?\b(?! de uso excl)|"
    r"compartid|(?:del|en el) edificio|en (?:la )?(?:terraza|azotea|planta baja|pb|subsuelo)|"
    r"(?:para|de) (?:mascotas|perros))"
)
# Lo que vale aunque sea "posible" (financiar, vender con muebles) o
# "ideal para" (ser oficina)
_OFRECE = frozenset(
    {"financiacion", "amoblado", "apto_credito", "apto_profesional", "mascotas", "lavarropas"}
)

# ---- El aire: la preinstalación no alcanza ----
_PRE = r"pre ?-? ?inst?al\w*"
_PREINST = re.compile(
    rf"\b(?:{_PRE}|instalacion(?:es)? (?:completa |electrica )?(?:p/|para)|preparad\w+|"
    r"preparacion|previsi\w+|previst\w+|(?:para )?(?:colocar|instalar|recibir|la colocacion|"
    r"la instalacion|colocacion|futura instalacion))\b[^.;:\n]{0,48}$"
    r"|\b(?:conexion|toma|espacio|lugar|base|caneria|circuito)(?:e?s)?(?: \w+)? "
    r"(?:p/|para|de)[^.;:,\n]{0,28}$|\bcircuito $"
)
# ...salvo que venga con el equipo ("preinstalación y equipos split")
_CON_EQUIPO = re.compile(r"(?:\by|\be|\+|/) (?:\w+ )?equipos?\b[^.;:\n]*$")
# Cuando lo aclara después: "aire acondicionado (preinstalación)"
_PRE_DESPUES = re.compile(
    r"(?: tipo)?(?: splits?)?(?: (?:frio ?[/-]? ?calor|inverter))?(?:[^\w.]{0,4}(?:(?:con|solo|"
    rf"la) )*{_PRE}\b(?! (?:para|de|p/) ?(?:el |la )?(?:lava|laund|termo|cocina|anafe|cable|tv))|"
    r" ?: ?(?:instalacion (?:prevista|para)|prevision|preparad))"
)
_EQUIPO_AIRE = (
    r"(?:aires? ?acond\w*|acond\w* de aire|\b(?:multi ?-?)?splits?\b|\ba/?a\b|\ba/c\b|\baacc\b)"
)
PRE_AIRE = re.compile(
    rf"\b{_PRE}[^.;:\n]{{0,60}}?(?:{_EQUIPO_AIRE}|\baires?\b(?! libre)|\bclimatiz)"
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
# Listas de lo que se llevan ("no se incluyen: muebles, aires…")
_NO_INCLUYE = re.compile(r"\bno (?:se )?(?:encuentran? |estan? )?inclu\w+[^.\n]{0,100}$")

# ---- Lo de los espacios comunes ----
# Lo que tiene el SUM, el gimnasio o el laundry no es del departamento:
# "SUM equipado con heladera, horno eléctrico y toilette". La lista va
# hasta el final de la frase o hasta que habla de otra cosa.
_SALON = (
    r"\b(?:s\.? ?u\.? ?m\b\.?|salon(?:es)? (?:de usos?(?: multiples?)?|multiusos?|"
    r"de (?:eventos|fiestas|reuniones))|quinchos?|co-? ?work(?:ing)?|laundry|gimnasio|gym|"
    r"microcine)(?: ?\(?sum\)?)?(?:,? (?:(?:total|completa|integra|plena)mente|super|muy|bien|"
    r"(?:equipad|amoblad|climatizad)[oa]s?|reservable|cubierto|cerrado|completo|salon|amplio|"
    r"vidriado))*"
)
_OTRA_COSA = (
    r"(?:,|/|\by\b|\be\b) ?(?:(?:la|el|las|los|una?|su|amplia|moderna|gran) )*"
    r"(?:cocinas?|kitchenettes?|living|comedor|balcon(?:es)?)\b|\b(?:departamentos?|de?ptos?|"
    r"unidad(?:es)?|monoambientes?|ambientes?|\d amb|dormitorios?|terminaciones|pileta|piscina|"
    r"laundry|gimnasio|gym|solarium|cocheras?|bauleras?|seguridad|vigilancia|bicicleter\w+|"
    r"encargado|ascensor(?:es)?|expensas)\b| [-–—+] "
)
_DEL_SALON = re.compile(
    rf"({_SALON})(?:(?: ?[:,(-])? ?(?:cuentan? )?(?:con|c/)|(?<=completo):|(?<=equipado):)(?= )"
    rf"(?:(?!{_OTRA_COSA})[^.:;!?\n•*|])*"
)
_AMENITY = re.compile(
    r"\b(?<!balcon )(?<!balcon a)(?:terrazas?(?! (?:propia|privada|exclusiva))|rooftop|azotea|"
    r"solarium|s\.?u\.?m|usos multiples|piscinas?|(?<!mi )pileta(?!s? (?:de|en) (?:acero|cocina|"
    r"lava|bano)|s? (?:simple|doble|johnson|mi ))|gimnasio|gym|amenit\w*|parrillas|"
    r"parriller\w+|jacuzzi|co-? ?work\w*|laundry|reuniones|quincho|bicicleter\w*|encuentros)\b"
)
_DEPTO = re.compile(
    r"\b(?:departamento|depto|dpto|unidad|monoambiente|ambientes?|living|comedor|dormitorios?|"
    r"habitaci\w+|balcon|cocina|bano|ph|duplex|planta alta|propiedad)\b"
)
# "horno en deptos de 2 ambientes", "las unidades de 2 y 3 ambientes
# tienen toilette": cuando este es de otra cantidad, no lo dice de este
_CUANTOS = r"(?P<{}>(?:(?:\d|un|uno|dos|tres|cuatro)\b(?: ?(?:,|y|e|o|/|a) ?)?)+) ?amb\w*"
_LAS = r"(?:unidades|departamentos|deptos|dptos|semipisos)(?: de)?"
_DE_OTRO_TAMANIO = re.compile(
    rf"\b{_LAS} {_CUANTOS.format('a')}[^.;\n•*|]*"
    rf"|[^.;,\n•*|]*\ben (?:las |los )?{_LAS} {_CUANTOS.format('b')}"
    rf"|[^.;,\n•*|]*\((?:solo|solamente|unicamente) (?:en )?(?:las |los )?(?:de )?"
    rf"{_CUANTOS.format('c')}\)"
)
_HAY_OTROS = re.compile(rf"\b{_LAS} (?:\d|un|dos|tres|cuatro)\b|\((?:sol|unic)")
_NUMEROS = {"un": 1, "uno": 1, "dos": 2, "tres": 3, "cuatro": 4}


def _otro_tamanio(m, ambientes):
    """Lo que queda de eso: nada, si es de otra cantidad."""
    dichos = m["a"] or m["b"] or m["c"]
    ns = [_NUMEROS.get(x) or int(x) for x in re.findall(r"\d|uno?|dos|tres|cuatro", dichos)]
    if " a " in dichos:  # "de 1 a 4 ambientes"
        ns = range(min(ns), max(ns) + 1)
    return m[0] if ambientes in ns else " "


def del_departamento(text, ambientes=None):
    """El texto sin lo que tienen el SUM y las unidades más grandes."""
    text = _DEL_SALON.sub(r"\1 ", text)
    if ambientes and _HAY_OTROS.search(text):
        text = _DE_OTRO_TAMANIO.sub(lambda m: _otro_tamanio(m, ambientes), text)
    return text


def ultimo(rx, text):
    """Dónde termina la última vez que aparece (o -1)."""
    return max((m.end() for m in rx.finditer(text)), default=-1)


def _en_comun(frase):
    """Si la frase viene hablando de los espacios comunes."""
    return ultimo(_AMENITY, frase) > ultimo(_DEPTO, frase)


# ---- Lo que cada una tiene de particular ----
_NO_ES_ESCRITORIO = re.compile(
    r"\b(?:cama|sillas?|mesa|heladera|sommier|sillon|colchon\w*|muebles?(?: de)?(?: tv)?|tv|"
    r"placard-)\b[^.;\n]{0,25}$"
)
_EN_LA_AZOTEA = re.compile(
    r"(?<!balcon )\b(?:azotea|terraza) (?:comun|con|la cual|en)\b[^,]*$|"
    r"\bla terraza .*$|\bterraza, parrilla .*$"
)
# El estante de arriba del placard
_BAULERA_DE_PLACARD = re.compile(
    r"\b(?:placa\w*|interiores|cajoner\w+|ropero)\b[^.;,\n]{0,45}(?:\b(?:con|c/|y|mas|tipo)|\+)"
    r"(?: \w+){0,2} ?$|\btipo $"
)
_BAULERA_ARRIBA = re.compile(r" (?:superior|en alt\w+|compartida|comun)\b")
_PARA_PARRILLA = re.compile(
    r"\b(?:(?:lugar|espacio|conexion|autorizacion|preparad\w+|previst\w+|instalacion)(?: \w+){0,2}"
    r" (?:para|p/)(?: (?!y\b)\w+){0,2}|apto|"
    r"(?:instalar|poner|colocar|agregar|incorporar|sumar|hacer|armar|incorporacion de)"
    r"(?: una| la| su)?|hornallas?[^.;\n]{0,15}|horno (?:y|e|/))[ ,]*$"
)
_A_METROS = re.compile(r"\b(?:a (?:\w+ )?(?:metros|mts|pasos|cuadras?)|cerca)\b[^.;,\n]{0,25}$")
_PILETA_DE_LAVAR = re.compile(
    r"\b(?:lavaderos?|isla|mesada|barra|kitchen\w*|cocina|inodoro)\b[^.;,\n]{0,30}"
    r"(?:\b(?:con|c/)(?: una| gran| doble)?|,) ?$|\bequipado con $"
)
_Y_DESAGUE = re.compile(r"s?,? ?(?:y|e|con)? ?(?:descarga|desague|conexion|tender|canilla)\b")
_TEXTO_LEGAL = re.compile(
    r"\b(?:(?<!cuenta con )condiciones|informacion|segun|establecid\w+|consult\w+|"
    r"ley 5115 sobre)\b[^.;\n]*$|\bley de $"
)
# El préstamo de un banco o de una financiera, no del que vende
_DEL_BANCO = re.compile(
    r"\b(?:lendar|innova|re/?max|prestamos?|hipoteca\b|simulacion de)|"
    r"\bfinanciar? hasta (?:el |un )?\d+ ?% (?:del|de su) valor"
)
_DEL_CREDITO = re.compile(r"[^.;\n]{0,30}\b(?:bancari|hipotecari|credito)")
_DEL_VENDEDOR = re.compile(
    r"\b(?:anticipo|cuotas|propi[ao]|direct[ao]|constructora|duen[oa]|adelanto|saldo|boleto)\b"
)
_CALEFACCION_PARA = re.compile(r"\b(?:instalacion|preparad\w+|conexion(?:es)?)(?: para)? ?$")
_CALEFACCION_NO = re.compile(r" ?: ?(?:instalacion (?:para|prevista)|preinst)")
_CENTRAL = re.compile(r"\bcentral\w*\b[^.;\n]{0,60}$")
_FUERA_DE_USO = re.compile(r"s? (?:no operativ|en (?:el )?(?:sector|sum|azotea))")
_NO_ES_AMOBLADO = re.compile(
    r"\b(?:cocina|kitchen\w*|sum|s\.u\.m|hall|salon|lobby|palier|co-?work\w*|imagen\w*|fotos?|"
    r"render\w*|banos?|vestidor|placard|espacios|areas|gimnasio)\b[^.;,\n]{0,40}$|"
    r"\bcon $"
)
_AMOBLADO_DIGITAL = re.compile(r"[^.;\n]{0,15}\b(?:digital|virtual|ilustrativ|alacena|bajo mes)")


# "laundry con lavarropas"; no "laundry, gimnasio, las unidades cuentan
# con conexión para lavarropas"
_DEL_LAUNDRY = re.compile(
    r"\b(?:laundry|(?<!espacio de )lavanderia)\b(?:(?:(?!\bunidad(?:es)?\b|\bdepartamentos?\b|"
    r"\bcocinas?\b)[^.;\n])*|[.:\s]*\()$"
)


def sin_aire(antes, despues):
    """Si esa mención del aire no es la de un equipo que ya está."""
    pre = _PREINST.search(antes)
    return bool(
        (pre and not _CON_EQUIPO.search(antes[pre.start() :]))
        or _PRE_DESPUES.match(despues)
        or _NO_INCLUYE.search(antes)
        or _OPCIONAL_AIRE.search(antes)
        or _SIN_EQUIPO.match(despues)
    )


def _es_una_idea(frase, despues):
    """Si es un uso posible: "ideal como dormitorio o escritorio"."""
    m = _IDEAL.search(frase)
    return bool(m and (not m["coma"] or re.match(r"[^.;\n]{0,40}\b(?:o|u)\b", despues)))


class _Mencion(NamedTuple):
    """El texto que rodea a una mención."""

    antes: str  # los 110 caracteres de antes
    frase: str  # de esos, los de la misma frase
    tramo: str  # …y desde la última coma
    despues: str  # los 70 que siguen


def _uso_posible(c):
    return (
        _LUGAR_PARA.search(c.tramo)
        or _es_una_idea(c.frase, c.despues)
        or _en_comun(c.frase)
        or _FUERA_DE_USO.match(c.despues)
    )


# "baulera propia", "baulera incluida en el valor"
_BAULERA_PROPIA = re.compile(r"s? (?:propias?|incluidas?|individual(?:es)?)\b(?!.*\bno inclu)")
# "un espacio de almacenamiento adicional", "el valor de las expensas"
_NO_ES_PRECIO = re.compile(
    r"\b(?:almacenamiento|guardado|espacio) adicional|\bvalor (?:consignado|de (?:las )?expensas)"
)


def _baulera_no(c):
    if _BAULERA_PROPIA.match(c.despues) and not COCHERA_APARTE.search(c.frase):
        return False
    return (
        COCHERA_APARTE.search(c.frase)
        or COCHERA_PRECIO.search(HASTA.split(_NO_ES_PRECIO.sub("", c.despues)[:45])[0])
        or _BAULERA_DE_PLACARD.search(c.antes[-90:])
        or _BAULERA_ARRIBA.match(c.despues)
        or re.search(r"\bcomo (?:una )?$", c.frase)
        or (_en_comun(c.tramo) and not c.despues.startswith(" propia"))
    )


def _escritorio_no(c):
    return (
        _uso_posible(c)
        or _NO_ES_ESCRITORIO.search(c.frase)
        or re.match(r"(?: ?, | y )(?:mesa|silla|cama|cortina)", c.despues)
    )


def _calefaccion_no(c):
    return (
        _CALEFACCION_PARA.search(c.antes)
        or _CALEFACCION_NO.match(c.despues)
        or _NO_INCLUYE.search(c.antes)
    )


def _financiacion_no(c):
    cerca = f"{c.antes}financiar{c.despues}"
    banco = (
        _DEL_BANCO.search(cerca)
        or re.search(r"\bcreditos?\b", c.frase)
        or _DEL_CREDITO.match(c.despues)
    )
    return banco and not _DEL_VENDEDOR.search(c.frase + c.despues)


# Clave: si esa mención no vale
_NO_VALE = {
    "aire": lambda c: sin_aire(c.antes, c.despues),
    "horno": lambda c: _LUGAR_PARA.search(c.tramo) or _en_comun(c.frase),
    "toilette": _uso_posible,
    "vestidor": _uso_posible,
    "escritorio": _escritorio_no,
    "quincho": lambda c: _LUGAR_PARA.search(c.tramo) or _es_una_idea(c.frase, c.despues),
    "cowork": lambda c: _es_una_idea(c.frase, c.despues),
    "comedor_diario": lambda c: _es_una_idea(c.frase, c.despues),
    "gimnasio": lambda c: _CERCA_DE.search(c.antes),
    "cancha": lambda c: _CERCA_DE.search(c.antes),
    "laundry": lambda c: _A_METROS.search(c.antes),
    "bicicletero": lambda c: re.match(r"\w* de la ciudad", c.despues),
    "spa": lambda c: re.search(r"\bapto $", c.antes),
    "parrilla": lambda c: _PARA_PARRILLA.search(c.frase) or _A_METROS.search(c.antes),
    "pileta": lambda c: _PILETA_DE_LAVAR.search(c.frase) or _Y_DESAGUE.match(c.despues),
    "baulera": _baulera_no,
    "vista_abierta": lambda c: (
        _en_comun(c.frase) or (not c.frase.strip() and _AMENITY.search(c.antes[-45:]))
    ),
    "amoblado": lambda c: _NO_ES_AMOBLADO.search(c.frase) or _AMOBLADO_DIGITAL.match(c.despues),
    "accesible": lambda c: _TEXTO_LEGAL.search(c.frase),
    "financiacion": _financiacion_no,
    "calefaccion": _calefaccion_no,
    "termotanque": lambda c: _CENTRAL.search(c.frase),
    # "ideal para quien quiere evitar escaleras y ascensores"
    "ascensor": lambda c: re.search(r"\b(?:prescindir|evitar)\b", c.frase),
    "seguridad": lambda c: re.search(r"\b(?:zona|barrio)\b", c.frase),
    "lavadero": lambda c: _COMUN.match(c.despues) or _EN_LA_AZOTEA.search(c.tramo),
    "lavarropas": lambda c: (
        _DEL_LAUNDRY.search(c.antes) or re.match(r"\w{0,2},? (?:y|e) secar", c.despues)
    ),
}


def dice(key, rx, text):
    """Si el texto dice que lo tiene: 2 (sí), -1 (no) o None (nada).

    Alcanza con una mención que valga.
    """
    niega = False
    no_vale = _NO_VALE.get(key)
    for m in rx.finditer(text):
        antes = text[max(0, m.start() - 110) : m.start()]
        frase = CORTE.split(antes)[-1]
        tramo = frase.rsplit(",", 1)[-1]
        despues = text[m.end() : m.end() + 70]
        if key == "accesible" and re.search(r"\b(?:puede|pueden|podria) no\b", antes):
            # "el edificio puede no contar con rampa para personas con
            # movilidad reducida": un texto legal, no dice nada
            continue
        if (
            (NIEGA.search(tramo) and not _RESPUESTA.search(antes))
            or DESPUES_NO.match(despues)
            or (_LISTA_NO.search(frase) and re.match(r"[^.;!?\n]{0,60}\bni\b", despues))
            or (key == "accesible" and re.search(r"\b(?:no|sin|ni)\b", frase))
        ):
            niega = True
            continue
        if key not in ("financiacion", "amoblado") and _APARTE.match(despues):
            continue
        if key not in _OFRECE and _QUIZAS.search(tramo):
            continue
        if no_vale and no_vale(_Mencion(antes, frase, tramo, despues)):
            continue
        return 2
    return -1 if niega else None


# ---- Reciclado: el departamento, no la cocina ni la piscina ----
_RECICLADO = re.compile(
    r"\b(?:reciclad|renovad|refaccionad|remodelad)(?P<fin>[oa]s?)\b|\ba nuevo\b|"
    r"\bse (?:reciclo|refacciono|remodelo|renovo)\b"
)
_A_RECICLAR = re.compile(r"\b(?:a|para) (?:reciclar|refaccionar|remodelar)\b")
_UNA_PARTE = re.compile(
    r"\b(?:banos?|cocina|kitchen\w*|toilette|canerias?|canos?|instalacion\w*|electricidad|"
    r"electric[ao]s?|cableado|pisos|parquet|aberturas|ventan\w+|techos?(?! alt)|"
    r"ascensor\w*|hall|palier|"
    r"palieres|fachada|frentes?|piscina|pileta|gimnasio|sum|contrato|edificio|calefon|ingreso|"
    r"entrada|agua|gas|pint\w+|mesada|muebles|placard\w*|anafe|artefactos?|comunes|amenities|"
    r"deck|espacios|equipad[oa]|plastificad\w+|grifer\w+|certificado|alquiler|barrio)\b"
)
_ENTERO = re.compile(
    r"\b(?:departamento|depto|dpto|unidad|amb\w*|\d ?amb\w*|monoamb\w*|propiedad|ph|inmueble|"
    r"semipiso|duplex|loft|piso|todo|vivienda|integral)\b"
)
_NO_ES_RECICLADO = re.compile(
    r"\w* (?:de (?:residuos|basura|agua)|patio|polo|hall|banos?|cocina|pisos|shopping|ascensor|"
    r"sum|edificio)\b"
)


def reciclado(text):
    """2: el departamento está reciclado; -1: es "a reciclar"; None."""

    def entero(m):
        frase = CORTE.split(text[max(0, m.start() - 110) : m.start()])[-1]
        if _NO_ES_RECICLADO.match(text[m.end() : m.end() + 40]) or NIEGA.search(frase):
            return False
        parte, todo = ultimo(_UNA_PARTE, frase), ultimo(_ENTERO, frase)
        if re.search(r"\bcocina\b", frase) and re.search(r"\bbanos?\b", frase):
            return True  # cocina y baño: es lo que se recicla
        if frase.endswith((", ", ",")) and (m.groupdict().get("fin") or "o") == "o":
            return True  # "con cocina separada, reciclado a nuevo"
        return todo >= parte

    if any(entero(m) for m in _RECICLADO.finditer(text)):
        return 2
    return -1 if any(entero(m) for m in _A_RECICLAR.finditer(text)) else None
