"""Las características: qué tiene, qué no tiene y qué no se sabe."""

import re

from ..common import fold

# Lo que se ve como filtros en la página: (clave, etiqueta, grupo,
# patrones en los datos del portal, patrones en la descripción,
# negaciones en la descripción). Todos los patrones se aplican sobre
# texto en minúsculas y sin acentos. Las menciones negadas ("sin
# encargado"), opcionales o de la preinstalación no hace falta sacarlas
# acá: ver _dice.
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
        [r"terraza (propia|privada|exclusiva)", r"\bcon terraza", r"terraza de uso exclusivo"],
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
        [r"\bhorno\b(?! (de barro|a lena|pizzero|((a|de) )?microondas))"],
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
            (
                r"\A(?![\s\S]*\bhorno\b(?! (de barro|a lena|pizzero|((a|de) )?microondas)))"
                r"[\s\S]*\banafe"
            ),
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
    rf"futur[oa]s?{_GAP}{{0,3}}|proximamente{_GAP}{{0,2}}|ideal (?:para|como){_GAP}{{0,2}}|"
    rf"destinarl[oa] a{_GAP}{{0,2}}) ?$"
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
    rf"({_SALON})(?: ?[:,(-])? ?(?:cuentan? )?(?:con|c/)(?= )"
    rf"(?:(?!{_OTRA_COSA})[^.:;!?\n•*|])*"
)
_DEL_DEPARTAMENTO = frozenset(
    {
        "horno",
        "solo_anafe",
        "toilette",
        "escritorio",
        "vestidor",
        "aire",
        "calefaccion",
        "losa_radiante",
        "termotanque",
        "calefon",
        "balcon",
        "terraza",
        "patio",
        "jardin",
        "lavarropas",
        "lavadero",
        "cocina_separada",
        "living_comedor",
        "luminoso",
    }
)
# "Piscina, sauna, sanitarios, vestidores": los del gimnasio
_VESTUARIOS = re.compile(r"\b(?:amenit|sauna|gym|gimnasio|piscina|solarium|parriller)")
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
        if key == "vestidor" and _VESTUARIOS.search(frase):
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
    propio = _DEL_SALON.sub(r"\1 ", joined_desc)
    for key, lpat, dpat, npat in _COMPILED:
        texto = propio if key in _DEL_DEPARTAMENTO else joined_desc
        if lpat and lpat.search(labels):
            feats[key] = 1
        elif npat and npat.search(texto):
            feats[key] = -1
        elif dpat and (v := _dice(key, dpat, texto)):
            feats[key] = v
    _set_aire(feats, propio)
    return feats


def dice_equipo(text):
    """Si el texto (sin acentos) habla de un aire ya instalado."""
    return _dice("aire", _TEXTO_AIRE, _DEL_SALON.sub(r"\1 ", text)) == 2


def _set_aire(feats, text):
    """Separa el equipo instalado de la preinstalación (los caños).

    El casillero del portal no alcanza: si la descripción solo habla de
    la preinstalación, no hay equipo.
    """
    if _PRE_AIRE.search(text):
        feats["aire_pre"] = 2
        if not dice_equipo(text):
            feats.pop("aire", None)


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


def set_features(r, texts, title_f, desc_f):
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
