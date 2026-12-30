"""La antigüedad, el estado de la obra y cuándo se entrega."""

import re

from ..common import MESES, fold
from ..common import now as now_local
from .texto import MES, MES_N, num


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
_MES_CORTO = {m[:3]: n for m, n in MES_N.items()} | {"sept": 9}
_MESES = rf"(?:{MES}|(?:{'|'.join(sorted(_MES_CORTO, key=len, reverse=True))})\b\.?)"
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
        mes = MES_N.get(dice) or _MES_CORTO[dice]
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


_ANIOS = re.compile(
    r"\b(?:edificio|inmueble|propiedad|departamento|unidad|depto)\b[^.\n]{0,40}? (\d{1,3}) anos\b"
    r"(?! (?:de )?(?:garant|experien|plazo|financ|de contrato|en el))|\b(\d{1,3}) anos de antig|"
    r"\bantiguedad(?: aprox\w*\.?| estimada| del edificio)?:? ?(?:de )?(?:unos |aprox\w*\.? )?"
    r"(\d{1,3}) anos\b|\bconstruid[oa] en (?:el ano )?((?:19|20)\d\d)\b"
)
# Los años del edificio, si el portal no los trae
_ANTIGUEDAD = re.compile(
    r"\b(\d{1,3}) ?anos de antig|"
    r"\bantig(?:uedad)?\b(?: aprox\w*\.?| original| estimada| del edificio)?[.: ]+"
    r"(?:de )?(?:unos |aprox\w*\.? )?(\d{1,3})(?: ?anos\b|(?= ?(?:[\n.;,|]|$)))|"
    r"\b(?:construid[oa]|construccion) (?:en|del?) (?:el )?(?:ano )?((?:19|20)\d\d)\b"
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


def set_age(r, title_f, desc_f):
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
            m = _ANTIGUEDAD.search(desc_f)
            n = int(next((g for g in m.groups() if g), 0)) if m else None
            if n and n > 1850:  # "construido en 1989"
                n = max(0, now_local().year - n)
            if n is not None and n <= 150:
                antig = n
                r["antiguedad_desc"] = True
    if antig == 0:
        antig, r["antiguedad_desc"] = _no_es_nuevo(title_f + " \n " + desc_f, r)
    r["antiguedad"] = antig
    flags = r.pop("_flags", [])
    dicho = r.pop("_estado", None)
    r["estado_obra"] = estado_ant or detect_estado_obra(flags, dicho, desc_f, title_f)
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
