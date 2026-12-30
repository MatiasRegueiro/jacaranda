"""El precio: pesos, anticipos, cuotas, reservas y expensas."""

import re
from datetime import timedelta

from ..common import miles
from ..common import now as now_local
from .texto import num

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


def detect_estado_venta(title_f, desc_f, reserved=False):
    """'Vendido' o 'Reservado', si lo dice el aviso.

    En el título o al empezar la descripción.
    """
    # no cuentan, por ejemplo, «80 % vendido» ni «frente al Senado»
    found = [
        m.group(1)
        for m in _ESTADO_VENTA.finditer(title_f)
        if not re.search(r"(%|\b(el|del|al|la)) ?$", title_f[max(0, m.start() - 5) : m.start()])
        and not title_f.startswith(" por ", m.end())  # "vendido por nosotros"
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


# La fecha puede ir antes: "Expensas (julio 2026): $ 100.000"
_FECHA_EXP = r"(?:\d{1,2}/)?\d{1,2}/(?:20)?\d\d\b|(?:20)?\d\d\b(?=[): ])"
_EXPENSAS = re.compile(
    r"\bexpensas?\b(?! (?:de (?:la )?)?(?:cochera|extra))[^\n.;$\d]{0,30}"
    rf"(?P<fecha>(?:{_FECHA_EXP})[^\n.;$\d]{{0,25}})?"
    r"\$ ?(?P<monto>\d{2,3}[.,]\d{3}|\d{5,6})\b(?![.,]\d|(?:,-?)? ?(?:/|x|por) ?m(?!es))"
    r"(?=(?P<cola>.{0,45}))"
)


def expensas_dichas(desc_f):
    """Las expensas que dice la descripción, en pesos (o None).

    No valen las viejas ("$ 100.000, marzo 2025").
    """
    desde = (now_local() - timedelta(days=150)).year
    vistas = {
        int(re.sub(r"\D", "", m["monto"]))
        for m in _EXPENSAS.finditer(desc_f)
        if not any(int(a) < desde for a in re.findall(r"\b20\d\d\b", f"{m['fecha']} {m['cola']}"))
    }
    return vistas.pop() if len(vistas) == 1 and min(vistas) >= 10_000 else None
