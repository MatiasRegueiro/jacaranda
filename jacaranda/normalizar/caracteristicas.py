"""Las características: qué tiene, qué no tiene y qué no se sabe."""

import re

from ..common import fold
from .exterior import de_quien, solo_en_lo_ajeno
from .menciones import (
    COCHERA_APARTE,
    COCHERA_PRECIO,
    CORTE,
    DESPUES_NO,
    HASTA,
    NIEGA,
    PRE_AIRE,
    del_departamento,
    dice,
    reciclado,
)

# (en plural, los de las unidades: "Hornos" también es una calle)
_HORNO = (
    r"\bhorno\b(?! (de barro|a lena|pizzero|((a|de) )?microondas))"
    r"|\bhornos\b(?= (electric|empotr|a gas|vitro)| ?(y|e|/|,) ?anafes?)"
    r"|\banafes?( \w+)? ?(y|e|/|,) ?hornos\b"
)

# Lo que se ve como filtros en la página: (clave, etiqueta, grupo,
# patrones en los datos del portal, patrones en la descripción,
# negaciones en la descripción). Todos los patrones se aplican sobre
# texto en minúsculas y sin acentos. Las menciones negadas ("sin
# encargado"), opcionales o de la preinstalación no hace falta sacarlas
# acá: ver menciones.py.
FEATURES = [
    # Características de la propiedad
    (
        "apto_credito",
        "Apto crédito",
        "Propiedad",
        [r"apto credito"],
        [
            r"apt[oa]s? (a |al |para )?(un )?credito",
            r"apt[oa]s? (uso )?profesional(,| y| e| /|/| -)* ?credito",
            r"acepta credito",
        ],
        [
            r"no (es |esta |resulta )?apto (a |al |para )?(un )?credito",
            r"no acepta credito",
            r"no apt[oa]s? cred",
            r"no es elegible para (un )?credito",
            r"apto credito[^.\n]{0,20}\bno bancario",
        ],
    ),
    (
        "apto_profesional",
        "Apto profesional",
        "Propiedad",
        [r"apto profesi"],
        [
            r"apt[oa]s?:? (para )?(el )?(uso )?profesional",
            (
                r"apt[oa]s? (credito|vivienda|mascotas)( hipotecario| bancario)?"
                r"(,| y| e| o|/| /| -)* ?(uso )?profesional"
            ),
            r"\ba ?/ ?prof(esional)?\b",
        ],
        [r"no (es )?apt[oa] (para )?(uso )?profesional"],
    ),
    (
        "mascotas",
        "Permite mascotas",
        "Propiedad",
        [r"mascota"],
        [
            r"(acepta|permite|admite)n? (las? |su )?mascota",
            r"apt[oa]:? (para )?mascota",
            r"apt[oa] (credito|profesional|vivienda)( hipotecario| bancario)?(,| y| e)+ mascota",
            r"(acepta|permite|admite)n? (la )?(permanencia|tenencia) (de|con) mascota",
            r"mascotas?:? (si\b|permitidas|bienvenidas|se (permiten|aceptan|admiten))",
            r"pet ?-?friendly",
        ],
        [r"no (se )?(acepta|permite|admite)n? mascotas", r"sin mascotas"],
    ),
    (
        "luminoso",
        "Luminoso",
        "Propiedad",
        [r"luminos"],
        [r"luminos", r"(mucha|excelente|tod[oa]|pura) luz\b", r"todo sol\b", r"muy soleado"],
        [r"poco luminos"],
    ),
    (
        "vista_abierta",
        "Vista abierta",
        "Propiedad",
        [r"vistas? (abierta|panoramica|despejada)"],
        [
            (
                r"vistas? (\w+ y |\w+mente |muy )?"
                r"(abierta|panoramica|despejada|infinita|al rio|al parque\b|(de )?360)"
            )
        ],
        [],
    ),
    (
        "reciclado",
        "Reciclado",
        "Propiedad",
        [r"reciclad"],
        [],  # la descripción, en menciones.reciclado
        [],
    ),
    (
        "amoblado",
        "Amoblado",
        "Propiedad",
        [r"amoblad", r"amueblad"],
        [r"\b(amoblad|amueblad)[oa]s?\b", r"(se vende|venta|se entrega) con muebles"],
        [r"(se (vende|entrega) |venta )sin (muebles|amoblar)"],
    ),
    (
        "accesible",
        "Apto movilidad reducida",
        "Propiedad",
        [r"movilidad reducida", r"accesib", r"rampa", r"silla de ruedas"],
        [
            r"movilidad reducida",
            r"(accesible|apt[oa]|acceso|rampa|accesibilidad)( \w+){0,3} discapa\w*",
            r"silla de ruedas",
        ],
        [],
    ),
    (
        "financiacion",
        "Ofrece financiación",
        "Propiedad",
        [r"financiacion"],
        [r"financiacion", r"\bfinanci(a|ar|ado|ada|amos|amiento)\b", r"cuotas"],
        [r"sin financiacion", r"no (se )?financia"],
    ),
    # Ambientes. (Un "balcón francés" es solo una baranda frente a una
    # ventana: no cuenta como balcón)
    (
        "balcon",
        "Balcón",
        "Ambientes",
        [r"balcon(?!(es)?:? frances)"],
        [r"\bbalcon(?!(es)? frances|e[ao])"],
        [r"sin balcon"],
    ),
    (
        "terraza",
        "Terraza",
        "Ambientes",
        [r"(?<!balcon: )terraza"],
        [],  # la descripción, en exterior.py: puede ser la del edificio
        [],
    ),
    (
        "patio",
        "Patio",
        "Ambientes",
        [r"\bpatio(?! de luz)"],
        [],
        [],
    ),
    (
        "jardin",
        "Jardín",
        "Ambientes",
        [r"(?<!^a )jardin"],  # "a jardín" es hacia dónde da, no un jardín
        [],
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
        [r"living ?([-–/,&]|y|e)? ?comedor"],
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
        [
            (
                r"\bcoc(ina)?\b[ :,.-]*(?:(?:es|esta|se encuentra|gran|amplia|grande|completa|"
                r"comoda|muy|bien|"
                r"luminosa|totalmente|cocina|comedor|diario|funcional|equipada|y|e)[ ,]+){0,4}"
                r"(separada|independiente|sep\b|indep\b|aparte)"
            ),
            r"cocina y lavadero (independientes?|separados)",
        ],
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
        [_HORNO],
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
            rf"\A(?![\s\S]*(?:{_HORNO}))[\s\S]*(?<!sin )\banafe",
            r"\bsin horno\b",
            r"\b(solo|solamente|unicamente) (con )?anafe",
        ],
        [],
    ),
    ("suite", "Dormitorio en suite", "Ambientes", [r"suite"], [r"en suite(?!: ?0)"], []),
    ("vestidor", "Vestidor", "Ambientes", [r"vestidor"], [r"\bvestidor"], []),
    (
        "toilette",
        "Toilette",
        "Ambientes",
        [r"toilette"],
        [r"\btoill?ett?e?\b", r"\b(2|dos)( \w+)? toilettes"],
        [],
    ),
    (
        "dependencia",
        "Dependencia de servicio",
        "Ambientes",
        [r"dependencia"],
        [
            r"\bdependencias?\b(?! (guberna|public|adminis|estatal|municip|judicial))",
            r"\bc/ ?dep\b",
        ],
        [],
    ),
    ("baulera", "Baulera", "Ambientes", [r"baulera"], [r"\bbaulera\b", r"\b(2|dos) bauleras"], []),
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
        [
            r"sin ascensor",
            r"no (tiene|posee) ascensor",
            (
                r"(?<!ascensor o )(?<!no es )(?<!subir un piso )(por|x|p/)( comoda)? "
                r"escalera(?!s? interna)"
            ),
        ],
    ),
    (
        "encargado",
        "Encargado",
        "Edificio",
        [r"encargad[oa](?! virtual)"],
        [
            r"\bencargad[oa]s?\b(?! (virtual|de (la |las )?(venta|comerc|obra)))",
            (
                r"(?<!del )(?<!lcd de )\bportero\b(?! ?-?(electr|visor|v/|c/|con (visor|camara|"
                r"video)|automat|digital|inteligent|virtual|domotic|llamad|comax|sistema|"
                r"o similar))"
            ),
            (
                r"(?<!auxiliar de )\bporteria\b"
                r"(?! (auxiliar|virtual|tradicional|inteligente|digital|remota))"
            ),
        ],
        [r"sin (encargad[oa]|portero|porteria)\b(?! (con|fijo|virtual))"],
    ),
    (
        "seguridad",
        "Seguridad o vigilancia",
        "Edificio",
        # ("Encargado / Vigilancia", de Zonaprop, es el encargado)
        [r"(?<!/ )vigilancia", r"seguridad"],
        [
            (
                r"\b(vigilancia|seguridad)( (y|e|fisica|privada|interna|vigilancia|seguridad|"
                r"personal|presencial|permanente|de|por|totem)){0,3} ?(las )?24"
            ),
            r"\b(vigilancia|seguridad) (permanente|privada|fisica|presencial)",
            r"\b(personal|servicio|guardia) de (seguridad|vigilancia)\b",
        ],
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
    ("parrilla", "Parrilla", "Edificio", [r"parrilla"], [r"\bparril(l?as?|leros?)\b"], []),
    (
        "sum",
        "SUM",
        "Edificio",
        [r"\bsum\b", r"salon de usos"],
        [r"\bs\.?u\.?m\.?\b", r"salon(es)? de usos multiples"],
        [],
    ),
    (
        "gimnasio",
        "Gimnasio",
        "Edificio",
        [r"gimnasio", r"\bgym\b"],
        [
            r"\bgimnasio\b",
            r"\bgym\b",
            r"\b(sala|area|sector|espacio)( de)? fitness",
            r"\bfitness (room|center|rooftop|zone)",
        ],
        [],
    ),
    ("solarium", "Solárium", "Edificio", [r"solarium"], [r"solarium"], []),
    (
        "laundry",
        "Laundry",
        "Edificio",
        [r"laundry", r"^lavanderia$"],
        [r"\b(la?undry|laudry)", r"\blavanderia\b(?!,? (y )?(tintor|supermer|cerraj|farmac))"],
        [],
    ),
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
        [r"sauna", r"(?<!pet )(?<!pet's )\bspa\b", r"hidromasaje", r"[jy]acuzzi"],
        [],
    ),
    ("cowork", "Cowork", "Edificio", [r"cowork"], [r"\bco[ -]{0,2}work"], []),
    (
        "bicicletero",
        "Bicicletero",
        "Edificio",
        [r"bicicletero"],
        [
            r"bicicletero",
            r"\bguarda ?-?bici",
            r"\bbike ?-?(room|parking|storage)",
            (
                r"\b(espacios?|sector(es)?|lugar(es)?|parking|estacionamiento|guardado|deposito|"
                r"sala|area)( (comun|exclusivo|cubierto|destinado|asignado|en planta baja|"
                r"al guardado|de guardado|guarda|para|de|colgar|guardar|estacionar|guardado|\d+|"
                r"motos?( ?[yoe/])?)){1,5} (las )?bici"
            ),
        ],
        [],
    ),
    # Servicios
    (
        "gas",
        "Gas natural",
        "Servicios",
        [r"gas natural"],
        [
            r"gas natural",
            (
                r"\b(cocinas?|hornos?|anafes?|estufas?|calefon|termotanques?|artefactos?|"
                r"calefaccion|hornallas|calefactor(es)?)( \w+){0,3} a gas\b(?! envasado)"
            ),
            r"\b(instalacion|conexion|servicio)(es)? de( luz y)? gas\b(?! envasado)",
            r"\bpicos? de gas\b",
            # En la lista de servicios, al lado del agua o la luz
            (
                r"\b(agua( corriente)?|cloacas?|electricidad|luz|pavimento)(,| y|/| -) ?gas\b"
                r"(?! envasado)"
            ),
            r"\bgas(,| y|/| -) ?(agua corriente|cloacas?|electricidad|luz|pavimento)\b",
            r"\bgas: ?si\b",
        ],
        [
            r"sin gas\b",
            r"no (tiene|hay) gas\b",
            r"(?<=[\n.,;|–-] )todo electrico\b|(?<=\n)todo electrico\b",
            (
                r"\b(edificio|departamento|depto|unidad|instalacion|es) (todo|totalmente|"
                r"completamente|integramente|100 ?%) electric"
            ),
        ],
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
        [
            r"calefaccion(?! del agua)",
            r"(?<!sol )\bradiante\b",
            r"radiadores",
            r"tiro balanceado",
            r"\bestufas?\b(?! electric)",
            r"\bcalefactor(es)?\b",
            r"\bcaldera (individual|propia|dual)",
        ],
        [r"sin calefaccion"],
    ),
    (
        "losa_radiante",
        "Losa radiante",
        "Servicios",
        [r"(losa|piso) radiante"],
        [
            r"(lo[sz]a|pisos?)( es| electrico| de)? radiante",
            r"radiante (electric|por agua|individual|central)",
            r"\blosa rte\b",
        ],
        [],
    ),
    (
        "aire",
        "Aire acondicionado",
        "Servicios",
        [r"aire acondicionado", r"\bsplit"],
        [
            r"\baires? (a?condic?io\w+|frio)",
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
        [
            r"agua caliente([ :,-]+(?!por\b|individual|calefon|termo|zona)\w+){0,3}[ :,-]+central",
            (
                r"agua caliente[ :,-]+(es )?((por|mediante|con) )?(un )?(sistema|servicio|serv|"
                r"calderas?|termotanques?)\.? (de )?central"
            ),
            r"(?:sistema|servicio) central(?:izado)? de agua caliente",
            r"expensas[^.\n$]{0,25} inclu\w+[^.\n]{0,50} agua caliente",
        ],
        [],
    ),
    (
        "termotanque",
        "Termotanque",
        "Servicios",
        [r"termotanque"],
        [r"termotanque\b(?!s? (de alta recup|central))"],
        [],
    ),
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
# Lo que también tienen el SUM y las otras unidades del edificio: se
# busca en el texto sin esas partes (ver menciones.del_departamento)
_DEL_DEPARTAMENTO = frozenset(
    {
        "horno",
        "solo_anafe",
        "suite",
        "toilette",
        "escritorio",
        "vestidor",
        "aire",
        "calefaccion",
        "losa_radiante",
        "termotanque",
        "calefon",
        "balcon",
        "lavarropas",
        "lavadero",
        "cocina_separada",
        "living_comedor",
        "luminoso",
        "dependencia",
    }
)
_EXTERIOR = ("terraza", "patio", "jardin")


def detect_features(texts, desc_f, title_f, ambientes=None):
    """Características que menciona el aviso."""
    feats = {}
    # un rótulo por línea; sin los que dicen que no hay ("Cocheras: 0")
    labels = "\n".join(
        t for t in (fold(x) for x in texts if x) if not re.search(r":\s*(0|no|ninguna?)$", t)
    )
    joined_desc = desc_f + " \n " + title_f
    propio = del_departamento(joined_desc, ambientes)
    for key, lpat, dpat, npat in _COMPILED:
        texto = propio if key in _DEL_DEPARTAMENTO else joined_desc
        if lpat and lpat.search(labels):
            feats[key] = 1
        elif npat and npat.search(texto):
            feats[key] = -1
        elif dpat and (v := dice(key, dpat, texto)):
            feats[key] = v
    if v := reciclado(joined_desc):
        feats["reciclado"] = v
    for key in _EXTERIOR:
        # el casillero del portal suele ser por la de todo el edificio
        v = de_quien(key, propio)
        if v == 0 or solo_en_lo_ajeno(key, joined_desc, propio):
            feats.pop(key, None)
        elif v:
            feats.setdefault(key, 2)
    _set_aire(feats, propio)
    return feats


def dice_equipo(text):
    """Si el texto (sin acentos) habla de un aire ya instalado."""
    return dice("aire", _TEXTO_AIRE, del_departamento(text)) == 2


def _set_aire(feats, text):
    """Separa el equipo instalado de la preinstalación (los caños).

    El casillero del portal no alcanza: si la descripción solo habla de
    la preinstalación, no hay equipo.
    """
    if PRE_AIRE.search(text):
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
_OPCIONALES = re.compile(r"\bopcional(?:es)?:\W*$")
# Del edificio, no de este departamento
_COCHERA_AJENA = re.compile(
    r"\bedificio (?:cuenta|posee|tiene|ofrece|dispone|con)|\b(?:para|porton|acceso a|en|a las?)$"
)


def dice_cochera(text):
    """Si el texto dice que la cochera viene con el departamento.

    1: sí; 0: se vende aparte ("cochera opcional"); -1: no tiene; None:
    no lo dice (o habla de las cocheras del edificio).
    """
    dice = set()
    for m in _COCHERA.finditer(text):
        antes = CORTE.split(text[max(0, m.start() - 70) : m.start()])[-1]
        despues = HASTA.split(text[m.end() : m.end() + 45])[0]
        sigue = text[m.end() : m.end() + 30]
        if tipo := _COCHERA_TIPO.match(sigue):  # "cochera fija: no"
            sigue = sigue[tipo.end() :]
        if COCHERA_APARTE.search(antes) or _OPCIONALES.search(text[: m.start()][-25:]):
            dice.add(0)
        elif NIEGA.search(antes.rsplit(",", 1)[-1]) or DESPUES_NO.match(sigue[:12]):
            dice.add(-1)
        elif _INCLUYE_COCHERA.search(antes) or re.match(
            r"(?!.{0,22}\bno\b)[\w ]{0,20} incluid[oa]", despues
        ):
            return 1
        elif COCHERA_PRECIO.search(despues):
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
    feats = detect_features(texts, desc_f, title_f, r.get("ambientes"))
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
