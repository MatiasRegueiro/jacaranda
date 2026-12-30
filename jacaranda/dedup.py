"""Agrupa los avisos que son el mismo departamento.

Para cada par de avisos cercanos (en el mapa o en la misma cuadra) hay
tres preguntas:

1. ¿Pueden ser el mismo? (contradict). El mismo aviso en dos portales
   (same_ad: el mismo texto, lugar, precio y superficie), sí, salvo que
   la dirección diga otra unidad. También el de una inmobiliaria que
   cargó mal un dato en uno de los dos (_un_dato_mal) o que no actualizó
   el precio (_otro_precio). Los demás, no, si:
   - el precio difiere más de 6 %;
   - no coinciden los ambientes, la superficie difiere más de 12 % (y
     de 3 m²), o la dirección dice otra unidad (otra UF, otro piso,
     otro depto);
   - no coinciden los dormitorios, salvo que con los mismos ambientes
     difieran en uno (4 ambientes con 2 o con 3 dormitorios: un error
     de carga común), que cuenta como un dato distinto más;
   - dos portales los ubican en barrios lejanos, cada uno en el que dice
     su aviso;
   - se contradicen en varios datos a la vez (calle, antigüedad, baños,
     frente o contrafrente, orientación, expensas). Cada aviso suele
     tener algún dato mal cargado, así que uno solo no alcanza; y si
     son de la misma calle y piden casi el mismo precio, lo que no
     coincide son errores de carga.
2. En portales distintos, ¿hay pruebas de que lo son? (match_score):
   la misma calle y cuadra (aunque esté mal escrita; compartir un
   nombre de pila no alcanza) o a menos de 150 m y, además, la misma
   inmobiliaria, el mismo texto o los mismos metros (con el mismo
   precio, si dicen calles distintas). En la misma cuadra también vale
   que coincida lo demás: precio, antigüedad, orientación, expensas. Si
   además se contradicen en algo (frente y contrafrente, las expensas),
   tienen que coincidir en más de lo que se contradicen.
3. En el mismo portal (same_listing): la misma cuadra (o el mismo
   punto), el mismo precio, ambientes y superficie, y nada que muestre
   que es otra unidad (frente y contrafrente, orientaciones opuestas,
   una con patio y otra con terraza). Si es la misma inmobiliaria, es
   el aviso vuelto a publicar o una unidad igual a otra del mismo
   edificio, que para elegir dan lo mismo; si es otra inmobiliaria, la
   misma unidad publicada por dos, y se junta solo si una inmobiliaria
   la une con otro portal. Cuando una inmobiliaria une dos grupos así,
   alcanza con que los dos avisos del mismo portal estén en el mismo
   lugar, sin contradecirse en nada y con precios a menos de 6 % (la
   misma unidad, publicada por otra inmobiliaria a otro precio).

Después se juntan de a pares, primero los del mismo aviso en un portal
y después del más parecido al menos, sin juntar nunca dos grupos si
algún aviso de uno contradice a alguno del otro.
"""

import math
import re
from collections import defaultdict
from functools import lru_cache

from .common import fold, miles
from .lugares import PALABRAS_DE_CALLE

# -- direcciones -------------------------------------------------------

# Nombres de pila: que dos calles los compartan no las hace la misma
# ("San Martín" y "Remedios de Escalada de San Martín", "San Juan" y
# "Juan Bautista Alberdi")
GIVEN = frozenset({
    "juan", "jose", "maria", "mario", "martin", "manuel", "carlos", "pedro", "luis",
    "francisco", "antonio", "bautista", "enrique", "jorge", "ramon", "miguel", "felix",
    "angel", "mariano", "domingo", "esteban", "tomas", "andres", "pablo", "rafael",
    "ignacio", "nicolas", "alberto", "eduardo", "fernando", "ricardo", "roberto",
})  # fmt: skip


def addr_key(addr):
    """Calle y cuadra de una dirección, para comparar."""
    if not addr:
        return None
    f = fold(addr)
    f = re.sub(r"\b(piso|depto|dto|uf|unidad)\b.*$", "", f)
    m = re.search(r"\b(\d{2,5})\b", f)
    if not m:
        return None
    n = int(m.group(1)) // 100
    found = [w for w in re.findall(r"[a-z]+", f[: m.start()]) if w not in PALABRAS_DE_CALLE]
    # las palabras cortas, solo si no hay otras: "Santa Fe", "Paz"
    words = [w for w in found if len(w) >= 4] or [w for w in found if len(w) >= 2]
    if not words:
        return None
    return frozenset(words), n


def _skeleton(w):
    """La palabra sin letras dobles ni sonidos repetidos (v y b...)."""
    w = w.replace("qu", "k").replace("ch", "k").replace("v", "b").replace("z", "s")
    return re.sub(r"(.)\1+", r"\1", w)


@lru_cache(maxsize=200_000)
def _typo(a, b):
    """Si dos palabras son la misma mal escrita ("Pelegrini", "Gardel").

    Una letra de diferencia (o dos cambiadas de lugar) después de
    sacar las letras dobles: "Lavalle" y "Lavalleja" o "Bolívar" y
    "Bolivia" siguen siendo distintas.
    """
    if a == b:
        return True
    a, b = _skeleton(a), _skeleton(b)
    if a == b:
        return True
    if min(len(a), len(b)) < 5 or abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        diff = [k for k in range(len(a)) if a[k] != b[k]]
        return len(diff) == 1 or (
            len(diff) == 2
            and diff[1] == diff[0] + 1
            and a[diff[0]] == b[diff[1]]
            and a[diff[1]] == b[diff[0]]
        )
    if len(a) > len(b):
        a, b = b, a
    return any(b[:k] + b[k + 1 :] == a for k in range(len(b)))


@lru_cache(maxsize=200_000)
def same_street(ka, kb):
    """Si dos direcciones son de la misma calle (None: falta una)."""
    if not ka or not kb:
        return None
    if ka[0] == kb[0]:
        return True
    xa, xb = ka[0] - GIVEN, kb[0] - GIVEN
    if xa and xb:
        return any(_typo(x, y) for x in xa for y in xb)
    # calles con nombres de pila nada más: "San Martín" es "General José
    # de San Martín", pero no "Remedios de Escalada de San Martín"
    return bool(ka[0] & kb[0]) and not xa and not xb


def same_block(ka, kb):
    """Si dos direcciones son de la misma calle y cuadra."""
    return bool(ka and kb and ka[1] == kb[1] and same_street(ka, kb))


_UNIT = {
    "uf": re.compile(r"\b(?:uf|u\.f\.|unidad funcional|unidad)\s*(?:n[°º]?\s*)?(\d{1,4}[a-z]?)\b"),
    "piso": re.compile(r"\bpiso\s*(\d{1,2})\b|\b(\d{1,2})\s*[°º]\s*(?:piso\b)?"),
    "dto": re.compile(r"\b(?:depto|dpto|dto|departamento)\.?\s*([a-z]|\d{1,3}\s?[a-z]?)\b"),
}


def unit_key(addr):
    """La unidad que dice la dirección: {"uf": "705", "piso": "7"…}."""
    f = fold(addr or "")
    out = {}
    for k, rx in _UNIT.items():
        m = rx.search(f)
        if m:
            out[k] = re.sub(r"\s", "", next(g for g in m.groups() if g)).lstrip("0") or "0"
    return out


# -- inmobiliarias -----------------------------------------------------

# Palabras que no distinguen a una inmobiliaria ("Remax", "Propiedades")
_PUB_STOP = frozenset({
    "propiedades", "inmobiliaria", "inmobiliarios", "negocios", "bienes", "raices", "re",
    "max", "remax", "century", "c21", "21", "sa", "srl", "sas", "group", "grupo",
})  # fmt: skip


_PUB_LONG = sorted((w for w in _PUB_STOP if len(w) > 3), key=len, reverse=True)


@lru_cache(maxsize=50_000)
def _publisher(name):
    """Palabras de una inmobiliaria y todas juntas, sin las comunes."""
    words = [w for w in re.sub(r"[^a-z0-9]+", " ", fold(name)).split() if w not in _PUB_STOP]
    compact = "".join(words)
    for w in _PUB_LONG:
        compact = compact.replace(w, "")
    return frozenset(words), compact


def same_publisher(a, b):
    """Si los publica la misma inmobiliaria, escrita de cualquier forma.

    "RE/MAX Vita RE/MAX Vita" y "Remax Vita": las palabras de uno están
    en el otro. "LEBRIQUEPROPIEDADES" y "Le Brique Propiedades": todo
    junto, uno está dentro del otro.
    """
    sa, ca = _publisher(a.get("publisher") or "")
    sb, cb = _publisher(b.get("publisher") or "")
    if not sa or not sb:
        return False
    if sa <= sb or sb <= sa:
        return True
    return min(len(ca), len(cb)) >= 5 and (ca in cb or cb in ca)


# -- números -----------------------------------------------------------


def dist_m(a, b):
    """Distancia en metros entre dos avisos (o None)."""
    if a.get("lat") is None or b.get("lat") is None:
        return None
    lat1, lng1, lat2, lng2 = map(math.radians, (a["lat"], a["lng"], b["lat"], b["lng"]))
    x = (lng2 - lng1) * math.cos((lat1 + lat2) / 2)
    y = lat2 - lat1
    return math.hypot(x, y) * 6371000


def _close(x, y, rel, absol=0):
    if x is None or y is None:
        return None
    return abs(x - y) <= max(absol, rel * max(x, y))


def _sup_ok(a, b):
    """Si las superficies coinciden (None si falta alguna)."""
    key = "sup_cubierta" if a.get("sup_cubierta") and b.get("sup_cubierta") else "sup_total"
    return _close(a.get(key), b.get(key), 0.12, 3)


_COMPASS = ("N", "NE", "E", "SE", "S", "SO", "O", "NO")


def _orient_gap(x, y):
    """Pasos de la rosa de los vientos entre dos orientaciones."""
    if x not in _COMPASS or y not in _COMPASS:
        return 0 if x == y else 4
    d = abs(_COMPASS.index(x) - _COMPASS.index(y))
    return min(d, 8 - d)


# -- 1. ¿pueden ser el mismo? ------------------------------------------


# lo que se compara del texto de un aviso
TEXT_CHARS = 600


def text_key(description):
    """El principio de la descripción, sin signos ni espacios.

    Cada portal cambia los renglones y las tildes. None si es corta:
    "Muy luminoso" lo dice cualquiera.
    """
    text = fold((description or "")[:TEXT_CHARS]).replace("²", "2")
    key = re.sub(r"[^a-z0-9]+", "", text)[:300]
    return key if len(key) >= 80 else None


def same_ad(a, b):
    """Si es el mismo aviso, cargado en dos portales.

    El mismo texto, a menos de 150 m o en la misma cuadra, al mismo
    precio y con alguna superficie igual. Lo que no coincide es un dato
    mal cargado en uno: San Luis 3100, de 67 m², tiene 4 ambientes en
    dos portales y 1 en Argenprop (el que queda si no se cargan). Si a
    uno le falta el texto, vale la misma inmobiliaria y ese 1.
    """
    if a["source"] == b["source"] or not _close(a.get("price_usd"), b.get("price_usd"), 0.01):
        return False
    if a["_tk"] and b["_tk"]:
        if a["_tk"] != b["_tk"]:
            return False
    elif not same_publisher(a, b) or 1 not in (a.get("ambientes"), b.get("ambientes")):
        return False
    if not same_block(a["_ak"], b["_ak"]):
        d = dist_m(a, b)
        if d is None or d > 150:
            return False
    sizes = [(a.get(k), b.get(k)) for k in ("sup_cubierta", "sup_total")]
    return any(_close(x, y, 0.02, 1) for x, y in sizes)


def _iguales(a, b, *claves):
    """Si coinciden esos metros (None si no hay cuál comparar)."""
    dichos = [(a[k], b[k]) for k in claves if a.get(k) and b.get(k)]
    return all(_close(x, y, 0.02, 1) for x, y in dichos) if dichos else None


def _un_dato_mal(a, b):
    """El aviso de una inmobiliaria, con un dato mal cargado en uno.

    De la misma inmobiliaria, en la misma cuadra, al mismo precio y sin
    contradecirse en nada más. Lo que puede no coincidir:

    - los ambientes, si coinciden las dos superficies: Vidal 2882, de 33
      y 40 m², a USD 116.640, tiene 2 ambientes en Mercado Libre y 1 en
      Zonaprop;
    - la cubierta, si coincide la total y uno puso la misma en las dos:
      Cabildo 1478, de 40 y 46 m², es de 46 y 46 en Zonaprop.
    """
    if a["source"] == b["source"] or not _close(a["price_usd"], b["price_usd"], 0.01):
        return False
    if not same_block(a["_ak"], b["_ak"]) or not same_publisher(a, b):
        return False
    if _other_unit(a, b) or _other_floor(a, b) or _differences(a, b) != (0, 0):
        return False
    if not _iguales(a, b, "sup_total"):
        return False
    if _iguales(a, b, "sup_cubierta"):
        aa, ab = a.get("ambientes"), b.get("ambientes")
        return bool(aa and ab and abs(aa - ab) <= 2 and _dorm_gap(a, b) == 0)
    if a.get("ambientes") != b.get("ambientes"):
        return False
    return any(_close(n.get("sup_cubierta"), n["sup_total"], 0.03, 1) for n in (a, b))


def _otro_precio(a, b):
    """El mismo aviso, con el precio sin actualizar en un portal.

    El mismo texto, de la misma inmobiliaria, en el mismo lugar y con
    los mismos metros y ambientes: Laprida 2400 está a USD 69.000 en
    Zonaprop y a USD 76.000 en Argenprop. Solo si es usado: en un
    edificio nuevo, el mismo texto a otro precio es otra unidad.
    """
    if a["source"] == b["source"] or not a["_tk"] or a["_tk"] != b["_tk"]:
        return False
    if not _close(a["price_usd"], b["price_usd"], 0.15) or not same_publisher(a, b):
        return False
    anios = [n["antiguedad"] for n in (a, b) if n.get("antiguedad") is not None]
    if not anios or min(anios) <= 2 or a.get("entrega_futura") or b.get("entrega_futura"):
        return False
    if a.get("ambientes") != b.get("ambientes") or _dorm_gap(a, b):
        return False
    if _other_unit(a, b) or _other_floor(a, b) or not _iguales(a, b, "sup_cubierta", "sup_total"):
        return False
    d = dist_m(a, b)
    return same_block(a["_ak"], b["_ak"]) or (d is not None and d <= 150)


def _yes(value):
    return {True: "sí", False: "no"}.get(value, "sin datos")


def _difference_items(a, b):
    """Los datos secundarios en que se contradicen dos avisos.

    [(lugar o datos, peso, qué)]. Cada aviso suele tener algún dato mal
    cargado, así que uno solo no alcanza: calle, antigüedad, baños,
    frente/contrafrente y uno en obra con otro terminado valen 1;
    orientación (si no son vecinas, como norte y noreste) y expensas,
    0,5. Calles distintas a más de 100 m (con las dos ubicaciones
    exactas) suman 1 más: en una esquina, las dos direcciones quedan
    cerca; a esa distancia suelen ser calles paralelas. Expensas de más
    del doble, también 1.
    """
    out = []
    if same_street(a.get("_ak"), b.get("_ak")) is False:
        out.append(("lugar", 1, "otra calle"))
        exact = not a.get("coord_aprox") and not b.get("coord_aprox")
        if exact and (dist_m(a, b) or 0) > 100:
            out.append(("lugar", 1, "a más de 100 m"))
    aa, ab = a.get("antiguedad"), b.get("antiguedad")
    if aa and ab and abs(aa - ab) > max(10, 0.4 * max(aa, ab)):
        out.append(("datos", 1, f"antigüedad {aa} y {ab}"))
    if a.get("banos") and b.get("banos") and a["banos"] != b["banos"]:
        out.append(("datos", 1, f"baños {a['banos']} y {b['banos']}"))
    if _dorm_gap(a, b) == 1:  # con los mismos ambientes (si no, no llegan acá)
        out.append(("datos", 1, f"dormitorios {a['dormitorios']} y {b['dormitorios']}"))
    da, db = a.get("disposicion"), b.get("disposicion")
    if da and db and da != db and "Lateral" not in (da, db):
        out.append(("datos", 1, f"{da} y {db}"))
    oa, ob = a.get("orientacion"), b.get("orientacion")
    if oa and ob and _orient_gap(oa, ob) > 1:
        out.append(("datos", 0.5, f"orientación {oa} y {ob}"))
    if _obra_gap(a, b):
        out.append(("datos", 1, "uno en obra y otro terminado"))
    ea, eb = a.get("expensas_ars"), b.get("expensas_ars")
    if ea and eb and not _close(ea, eb, 0.2):
        peso = 1 if max(ea, eb) > 2 * min(ea, eb) else 0.5
        out.append(("datos", peso, f"expensas $ {miles(ea)} y $ {miles(eb)}"))
    return out


def _differences(a, b):
    """Cuánto se contradicen: (por el lugar, por los demás datos)."""
    place = data = 0.0
    for kind, peso, _ in _difference_items(a, b):
        if kind == "lugar":
            place += peso
        else:
            data += peso
    return place, data


# metros entre dos puntos exactos de portales distintos (en la misma
# calle, un punto mal puesto suele caer en el barrio de al lado)
FAR_M, FAR_SAME_STREET_M = 1000, 5000


def _far_apart(a, b):
    """Si dos portales ubican el aviso en dos barrios lejanos.

    Los dos puntos son exactos, están lejos y cada uno cae en el barrio
    que dice su aviso: no es un punto mal puesto, son dos lugares
    (Anchorena 1300 en Recoleta y en Vicente López).
    """
    if a["source"] == b["source"] or a.get("coord_aprox") or b.get("coord_aprox"):
        return False
    d = dist_m(a, b)
    same = same_street(a.get("_ak"), b.get("_ak"))
    return bool(
        d
        and d > (FAR_SAME_STREET_M if same else FAR_M)
        and a.get("barrio") != b.get("barrio")
        and a.get("barrio") == a.get("barrio_aviso")
        and b.get("barrio") == b.get("barrio_aviso")
    )


def _obra_gap(a, b):
    """Si uno está en obra ("Entrega 2029") y el otro terminado.

    Terminado: dice su antigüedad (o "a estrenar") y nada de una entrega
    futura. Si uno no dice nada, no se sabe.
    """
    fa, fb = bool(a.get("entrega_futura")), bool(b.get("entrega_futura"))
    if fa == fb:
        return False
    done = b if fa else a
    return done.get("antiguedad") is not None


def _dorm_gap(a, b):
    """En cuántos dormitorios difieren (0 si alguno no lo dice).

    En un monoambiente, 0 o 1 dormitorio (dividido) es lo mismo.
    """
    da, db = a.get("dormitorios"), b.get("dormitorios")
    if da is None or db is None:
        return 0
    if (a.get("ambientes") or b.get("ambientes")) == 1 and {da, db} == {0, 1}:
        return 0
    return abs(da - db)


def _other_unit(a, b):
    """Si la dirección dice otra unidad (otra UF, piso o depto)."""
    ua, ub = a.get("_uk") or {}, b.get("_uk") or {}
    return any(ua[k] != ub[k] for k in ua.keys() & ub.keys())


def _other_floor(a, b):
    """Si los textos dicen otro piso, u otra letra del mismo.

    "Piso 3° B, frente" y "Piso 4° B, contrafrente", de una misma
    inmobiliaria y al mismo precio, son dos departamentos. La planta
    baja no cuenta: casi siempre se nombra por otra cosa ("en PB,
    laundry"). "3° B" y "3° 2" son dos formas de llamar a uno.
    """
    (fa, _, la), (fb, _, lb) = ((n.get("unidad") or "PB").partition(" ") for n in (a, b))
    if "PB" in (fa, fb):
        return False
    return fa != fb or bool(la and lb and la != lb and la.isdigit() == lb.isdigit())


def _same_unit(a, b):
    """Si los textos dicen el mismo piso y letra, en la misma cuadra.

    Con una superficie parecida, es prueba de sobra: Melián 3200 3° B la
    publican dos inmobiliarias, a USD 105.550 y USD 111.000, y Argenprop
    dice 1 ambiente donde los demás dicen 2.
    """
    u = a.get("unidad") or ""
    if " " not in u or u != b.get("unidad") or not same_block(a["_ak"], b["_ak"]):
        return False
    aa, ab = a.get("ambientes"), b.get("ambientes")
    if aa and ab and abs(aa - ab) > 1:
        return False
    sizes = [(a.get(k), b.get(k)) for k in ("sup_cubierta", "sup_total")]
    return any(_close(x, y, 0.05, 2) for x, y in sizes)


def contradiction(a, b):
    """Por qué dos avisos no pueden ser el mismo ("" si pueden)."""
    pa, pb = a.get("price_usd"), b.get("price_usd")
    if not pa or not pb:
        return "el precio difiere más de 6 %"
    if not _close(pa, pb, 0.06):
        return "" if _otro_precio(a, b) else "el precio difiere más de 6 %"
    if same_ad(a, b):
        otra = _other_unit(a, b) or _other_floor(a, b)
        return "otra unidad (UF, piso o depto)" if otra else ""
    if _same_unit(a, b) or _un_dato_mal(a, b):
        return ""
    aa, ab = a.get("ambientes"), b.get("ambientes")
    if aa is not None and ab is not None and aa != ab:
        return "otros ambientes"
    gap = _dorm_gap(a, b)
    if gap > 1 or (gap and (aa is None or ab is None)):
        return "otros dormitorios"
    if _sup_ok(a, b) is False:
        return "otra superficie"
    if _other_unit(a, b) or _other_floor(a, b):
        return "otra unidad (UF, piso o depto)"
    if _far_apart(a, b):
        return "en dos barrios lejanos"
    place, data = _differences(a, b)
    if place + data < 2:
        return ""
    # casi el mismo precio: si es la misma calle, lo que no coincide son
    # errores de carga; si no, una esquina (todo lo demás igual)
    if not _close(pa, pb, 0.01) or not (place == 0 or (data == 0 and _sup_ok(a, b))):
        return "demasiadas diferencias"
    return ""


def contradict(a, b):
    """Si dos avisos no pueden ser el mismo departamento."""
    return bool(contradiction(a, b))


# -- 2. entre portales: ¿hay pruebas? ----------------------------------


def _mismas_medidas(a, b):
    """Si dicen los mismos metros.

    None si no se sabe: no hay cuál comparar o coincide solo una de las
    dos (la total cambia si se cuenta entero el balcón).
    """
    igual = {
        bool(_close(a[k], b[k], 0.03, 1.5))
        for k in ("sup_cubierta", "sup_total")
        if a.get(k) and b.get(k)
    }
    return igual.pop() if len(igual) == 1 else None


def _probado(a, b):
    """Si hay pruebas de que son el mismo.

    Estar cerca y pedir parecido no alcanza: a 150 m hay muchos (Güemes
    3900 y Aráoz 2300, dos monoambientes de 26 y 28 m²). Tiene que ser
    la misma inmobiliaria, el mismo texto, los mismos metros o el mismo
    precio; si dicen calles distintas, los dos. En la misma cuadra
    también valen otros datos que coincidan (_se_parecen). Y si se
    contradicen en algo, tienen que coincidir en más (_puntos).
    """
    ka, kb = a.get("_ak"), b.get("_ak")
    if same_publisher(a, b) or (a.get("_tk") and a["_tk"] == b.get("_tk")) or _same_unit(a, b):
        return True
    metros, precio = _mismas_medidas(a, b), _close(a["price_usd"], b["price_usd"], 0.005)
    if sum(_differences(a, b)) >= 1 and _puntos(a, b) < 2.5:
        # en un edificio usado, el mismo precio y los mismos metros en
        # la misma cuadra son uno, con datos mal cargados (Ramón Falcón
        # 1500 a USD 93.900, por cuatro inmobiliarias); en uno nuevo,
        # frente y contrafrente al mismo precio son dos
        usado = max(a.get("antiguedad") or 0, b.get("antiguedad") or 0) > 5
        return bool(usado and metros and precio and same_block(ka, kb))
    if same_street(ka, kb) is False:
        return bool(metros and precio and a.get("ambientes") == b.get("ambientes"))
    if same_block(ka, kb):
        return bool(metros or _se_parecen(a, b))
    return bool(metros or (precio and _sup_ok(a, b)))


def _puntos(a, b):
    """Cuánto coinciden dos avisos, menos cuánto se contradicen.

    Para cuando se contradicen en algo y nada más los une: Hipólito
    Yrigoyen 2400, 6° piso, de 66 m², y el 2313, un dúplex en planta
    baja de 70 m², los dos a USD 99.000, son dos.
    """
    puntos = 2.0 * bool(_close(a["price_usd"], b["price_usd"], 0.01))
    puntos += 2 * bool(_mismas_medidas(a, b))
    aa, ab = a.get("antiguedad"), b.get("antiguedad")
    puntos += bool(aa and ab and abs(aa - ab) <= 3)
    puntos += bool(a.get("orientacion") and a["orientacion"] == b.get("orientacion"))
    puntos += bool(_close(a.get("expensas_ars"), b.get("expensas_ars"), 0.1))
    puntos += 0.5 * bool(a.get("disposicion") and a["disposicion"] == b.get("disposicion"))
    return puntos - sum(_differences(a, b))


def _se_parecen(a, b):
    """Si, en la misma cuadra, coinciden más de lo que se contradicen.

    En una cuadra hay varios edificios y en cada uno, muchas unidades:
    Gallo 1200, contrafrente al norte y frente al este, a USD 112.300 y
    USD 114.900, son dos.
    """
    puntos = 2.0 if _close(a["price_usd"], b["price_usd"], 0.01) else 0.0
    aa, ab = a.get("antiguedad"), b.get("antiguedad")
    puntos += bool(aa and ab and abs(aa - ab) <= 3)  # (dos "a estrenar" no dice nada)
    puntos += bool(a.get("orientacion") and a["orientacion"] == b.get("orientacion"))
    puntos += bool(_close(a.get("expensas_ars"), b.get("expensas_ars"), 0.1))
    puntos += 0.5 * bool(a.get("disposicion") and a["disposicion"] == b.get("disposicion"))
    if _mismas_medidas(a, b) is False:
        # en un edificio usado, el mismo precio pesa más que los metros
        # (cada uno los mide a su manera); en uno nuevo hay varias
        # unidades al mismo precio, con metros distintos
        usado = max(aa or 0, ab or 0) > 5
        puntos -= not (usado and _close(a["price_usd"], b["price_usd"], 0.005))
    return puntos - sum(_differences(a, b)) >= 2


def match_score(a, b):
    """Puntaje de parecido entre dos avisos de portales distintos.

    None si no son el mismo; si no, un puntaje (más alto = más
    parecido).
    """
    if a["source"] == b["source"]:
        return None
    d = dist_m(a, b)
    ka, kb = a.get("_ak"), b.get("_ak")
    same_addr = same_block(ka, kb)
    if (not same_addr and (d is None or d > 150)) or contradict(a, b):
        return None
    pa, pb = a["price_usd"], b["price_usd"]
    if not _probado(a, b):
        return None
    sup_ok = _sup_ok(a, b)
    score = 0.0
    score += 3 if same_addr else 0
    score += 3 if _same_unit(a, b) else 0
    score += 2 * (1 - min(d, 150) / 150) if d is not None else 0
    score += 2 * (1 - abs(pa - pb) / max(pa, pb) / 0.06)
    score += 1 if sup_ok else 0
    if (
        a.get("expensas_ars")
        and b.get("expensas_ars")
        and _close(a["expensas_ars"], b["expensas_ars"], 0.1)
    ):
        score += 1
    if a.get("ambientes") and b.get("ambientes") and a["ambientes"] != b["ambientes"]:
        score -= 3  # el mismo aviso (same_ad), pero antes va uno que coincida en todo
    return score


# -- 3. en el mismo portal ---------------------------------------------

# Lo que distingue una unidad de otra igual en el mismo edificio
UNIT_FEATURES = ("balcon", "terraza", "patio", "jardin", "cochera", "baulera", "amoblado")


def _unit_features(n):
    f = n.get("features") or {}
    return {k for k in UNIT_FEATURES if (f.get(k) or 0) > 0}


def same_listing(a, b, loose=False):
    """Si dos avisos del mismo portal son el mismo depto (ver arriba).

    Lo que falta en uno no cuenta (un aviso sin ficha trae pocos datos);
    lo que está en los dos tiene que coincidir. loose: cuando una
    inmobiliaria une los dos grupos, alcanza con el mismo lugar (la
    misma cuadra o el mismo punto, aunque uno no diga la altura) y un
    precio a menos de 6 %.
    """
    if a["source"] != b["source"] or not a.get("price_usd"):
        return False
    if _same_unit(a, b):
        return not contradict(a, b)
    ka, kb = a.get("_ak"), b.get("_ak")
    d = dist_m(a, b)
    near = d is not None and d <= 30 and (loose or (not ka and not kb))
    if not same_block(ka, kb) and not near:
        return False
    tol = 0.06 if loose else 0.005
    if contradict(a, b) or not _close(a["price_usd"], b.get("price_usd"), tol):
        return False
    if not a.get("ambientes") or a["ambientes"] != b.get("ambientes"):
        return False
    for k in ("sup_cubierta", "sup_total", "banos"):
        if a.get(k) and b.get(k) and abs(a[k] - b[k]) > 1:
            return False
    da, db = a.get("disposicion"), b.get("disposicion")
    if da and db and da != db:
        return False
    oa, ob = a.get("orientacion"), b.get("orientacion")
    if oa and ob and _orient_gap(oa, ob) > 1:
        return False
    # una con patio y otra con terraza: dos unidades (una con más datos
    # que la otra, no)
    fa, fb = _unit_features(a), _unit_features(b)
    if fa and fb and not (fa <= fb or fb <= fa):
        return False
    return _differences(a, b) == (0, 0)


# -- agrupar -----------------------------------------------------------


# Escalones de precio de 7 %: dos avisos con precios a menos de 6 %
# caen en el mismo escalón o en uno vecino
_PRICE_STEP = math.log(1.07)


def _price_step(r):
    p = r.get("price_usd")
    return int(math.log(p) / _PRICE_STEP) if p and p > 0 else None


def prepare(records):
    """Suma a cada aviso lo que se compara: su dirección y su texto."""
    for r in records:
        if "_ak" not in r:
            r["_ak"] = addr_key(r.get("address"))
            r["_uk"] = unit_key(r.get("address"))
            r["_tk"] = text_key(r.get("description"))


class Grouper:
    """Los avisos y qué pares se parecen, para agruparlos.

    Comparar todos entre sí lleva unos 10 segundos con 68.000 avisos (y
    eso que cada uno se compara solo con los que están cerca en el mapa,
    a unos 150 m, o en la misma cuadra, y piden un precio parecido).
    Pero de una vez a la otra, en la misma búsqueda, cambian unos
    cientos: con update() se comparan solo esos, y el resultado es el
    mismo que empezando de cero.

    Cada aviso va con un número de orden, siempre el mismo: con él se
    desempata.
    """

    def __init__(self, records=()):
        """records: [(orden, aviso)], ya preparados (prepare)."""
        self.recs = {}
        self.near = defaultdict(set)  # lugar y precio → avisos
        self.places = {}  # dónde está anotado cada uno
        self.pairs = {}  # entre portales: (i, j) → puntaje
        # en el mismo portal, de la misma inmobiliaria o de otra
        self.same_pub, self.other_pub = set(), set()
        self.partners = defaultdict(set)  # con quiénes hay un par
        # lo que ya se preguntó al juntar grupos: (i, j) → si se
        # contradicen; se olvida si cambia alguno de los dos
        self.asked, self.asked_with = {}, defaultdict(set)
        self.update(records)

    @staticmethod
    def _places(r):
        """Dónde se anota un aviso, y con qué avisos se lo compara."""
        p = _price_step(r)
        if p is None:
            return [], []  # sin precio no se compara con nada
        steps, own, look = (p - 1, p, p + 1), [], []
        if r.get("lat") is not None:
            gx, gy = round(r["lat"] / 0.0015), round(r["lng"] / 0.0015)
            own.append((gx, gy, p))
            around = (-1, 0, 1)
            look += [(gx + dx, gy + dy, s) for dx in around for dy in around for s in steps]
        if r["_ak"]:
            words, block = r["_ak"]
            own += [(w, block, p) for w in words]
            look += [(w, block, s) for w in words for s in steps]
        if r["_tk"]:  # (el mismo aviso puede estar a otro precio)
            own.append(r["_tk"])
            look.append(r["_tk"])
        return own, look

    def candidates(self, r):
        """Los avisos cercanos y de precio parecido."""
        out = set()
        for k in self._places(r)[1]:
            out |= self.near.get(k, frozenset())
        return out

    def drop(self, positions):
        """Saca avisos (dados de baja, o que van a cambiar)."""
        for i in positions:
            if self.recs.pop(i, None) is None:
                continue
            for k in self.places.pop(i):
                self.near[k].discard(i)
            for j in self.asked_with.pop(i, ()):
                self.asked.pop((i, j) if i < j else (j, i), None)
            for j in self.partners.pop(i, ()):
                pair = (i, j) if i < j else (j, i)
                self.pairs.pop(pair, None)
                self.same_pub.discard(pair)
                self.other_pub.discard(pair)
                self.partners[j].discard(i)

    def update(self, records):
        """Suma o cambia avisos ([(orden, aviso)]) y los compara."""
        records = list(records)
        self.drop(i for i, _ in records)
        for i, r in records:
            self.recs[i], self.places[i] = r, self._places(r)[0]
            for k in self.places[i]:
                self.near[k].add(i)
        changed = {i for i, _ in records}
        recs = self.recs
        for i, r in records:
            p = r.get("price_usd")
            if not p:
                continue
            for j in self.candidates(r):
                if j == i or (j < i and j in changed):
                    continue
                # el precio primero: descarta casi todos sin más
                q = recs[j]["price_usd"]
                if abs(p - q) <= 0.06 * max(p, q) or _otro_precio(r, recs[j]):
                    self._compare(min(i, j), max(i, j))

    def _compare(self, i, j):
        a, b = self.recs[i], self.recs[j]
        if a["source"] == b["source"]:
            if not same_listing(a, b):
                return
            if same_publisher(a, b) or _same_unit(a, b):
                self.same_pub.add((i, j))
            else:
                self.other_pub.add((i, j))
        else:
            score = match_score(a, b)
            if score is None:
                return
            self.pairs[i, j] = score
        self.partners[i].add(j)
        self.partners[j].add(i)

    def _contradict(self, i, j):
        pair = (i, j) if i < j else (j, i)
        if pair not in self.asked:
            self.asked[pair] = contradict(self.recs[i], self.recs[j])
            self.asked_with[i].add(j)
            self.asked_with[j].add(i)
        return self.asked[pair]

    def groups(self):
        """Junta los avisos: {uid: el menor uid de su grupo}."""
        recs = self.recs
        parent, sources, members = {}, {}, {}

        def find(x):
            while (up := parent.get(x, x)) != x:
                parent[x] = parent.get(up, up)
                x = up
            return x

        def join(i, j, shared_ok, loose=False):
            ri, rj = find(i), find(j)
            if ri == rj:
                return
            mi, mj = members.get(ri) or [ri], members.get(rj) or [rj]
            si = sources.get(ri) or {recs[ri]["source"]}
            sj = sources.get(rj) or {recs[rj]["source"]}
            if si & sj and not (
                shared_ok
                and all(
                    (min(x, y), max(x, y)) in self.other_pub
                    or same_listing(recs[x], recs[y], loose)
                    for x in mi
                    for y in mj
                    if recs[x]["source"] == recs[y]["source"]
                )
            ):
                return
            if any(self._contradict(x, y) for x in mi for y in mj):
                return
            parent[rj] = ri
            sources[ri], members[ri] = si | sj, mi + mj

        # 1. el mismo aviso (o una unidad igual) de una inmobiliaria en
        # un portal, o el mismo piso y letra de dos
        for i, j in sorted(self.same_pub):
            join(i, j, True)
        # 2. entre portales, del más parecido al menos
        best = sorted(((s, i, j) for (i, j), s in self.pairs.items()), reverse=True)
        for _, i, j in best:
            join(i, j, False)
        # 3. al final (así no cambian los demás grupos), dos grupos con
        # avisos del mismo portal: si la misma inmobiliaria los une y
        # esos avisos son la misma unidad publicada por dos
        # inmobiliarias (Salta 500: Gopol, Angélica Bravo y Red
        # Inmobiliaria en cuatro portales; Combate de los Pozos 731:
        # Century 21 a USD 75.000 y Sigma a USD 79.000, los dos en
        # Argenprop)
        for _, i, j in best:
            if same_publisher(recs[i], recs[j]):
                join(i, j, True, loose=True)

        out = {r["uid"]: r["uid"] for r in recs.values()}
        for root, group in members.items():
            if find(root) == root:
                uids = [recs[k]["uid"] for k in group]
                out.update(dict.fromkeys(uids, min(uids)))
        return out


def attach(extra, grouper, clusters):
    """Suma a su grupo los avisos dados de baja que tienen una marca.

    No se agrupan por sí solos, así que se suman después: cada uno va
    con el departamento activo más parecido, así la marca no se pierde
    si sigue publicado en otro portal; si no se parece a ninguno, queda
    solo. Devuelve {uid: cluster_id}.
    """
    out = {}
    for g in extra:
        near = [grouper.recs[j] for j in sorted(grouper.candidates(g))]
        scored = [(match_score(g, r), k) for k, r in enumerate(near)]
        best = max(((s, k) for s, k in scored if s is not None), default=None)
        uid = near[best[1]]["uid"] if best else g["uid"]
        out[g["uid"]] = clusters.get(uid, uid)
    return out


# -- vueltos a publicar ------------------------------------------------

# Días entre que se dio de baja un aviso y apareció el que lo reemplaza
RELIST_DAYS = 45


def same_relisted(old, new):
    """Si un aviso nuevo es uno dado de baja, publicado otra vez.

    Las inmobiliarias borran y vuelven a cargar sus avisos (o lo hace
    su sistema, todas las noches): es el mismo, con otro número. Del
    mismo portal y la misma inmobiliaria, con el mismo texto, en el
    mismo lugar y del mismo tamaño. El precio puede ser otro: es lo que
    interesa saber.
    """
    pa, pb = old.get("price_usd"), new.get("price_usd")
    if old["source"] != new["source"] or not pa or not pb or not _close(pa, pb, 0.35):
        return False
    if not old["_tk"] or old["_tk"] != new["_tk"] or not same_publisher(old, new):
        return False
    if _other_unit(old, new) or _other_floor(old, new):
        return False
    for k in ("ambientes", "dormitorios"):
        if old.get(k) and new.get(k) and old[k] != new[k]:
            return False
    for k in ("sup_cubierta", "sup_total"):
        if _close(old.get(k), new.get(k), 0.02, 1) is False:
            return False
    if same_block(old["_ak"], new["_ak"]):
        return True
    d = dist_m(old, new)
    return d <= 150 if d is not None else not old["_ak"] or not new["_ak"]


def relisted(gone, fresh):
    """Qué avisos nuevos son uno dado de baja: {uid nuevo: uid viejo}.

    gone y fresh: avisos preparados, con "_from" (cuándo apareció) y,
    los dados de baja, "_gone" (cuándo dejó de estar). Cada uno
    reemplaza a uno solo: en un edificio puede haber varias unidades con
    el mismo texto; primero se juntan las del mismo precio.
    """
    by_text = defaultdict(list)
    for r in gone:
        if r["_tk"]:
            by_text[r["source"], r["_tk"]].append(r)
    options = []
    for new in fresh:
        for old in by_text.get((new["source"], new["_tk"]), ()):
            # (puede aparecer antes de que se note la baja del otro)
            days = (new["_from"] - old["_gone"]).total_seconds() / 86400
            recent = old["_from"] < new["_from"] and -3 <= days <= RELIST_DAYS
            if recent and same_relisted(old, new):
                gap = abs(old["price_usd"] - new["price_usd"])
                options.append((gap, abs(days), new["uid"], old["uid"]))
    out, used = {}, set()
    for _, _, new, old in sorted(options):
        if new not in out and old not in used:
            out[new] = old
            used.add(old)
    return out


def explain(a, b):
    """Por qué dos avisos se juntan o no, en palabras (para depurar)."""
    prepare([a, b])
    pa, pb = a.get("price_usd"), b.get("price_usd")
    d = dist_m(a, b)
    gap = f" ({abs(pa - pb) / max(pa, pb):.0%} de diferencia)" if pa and pb else ""
    dist = f"{miles(d)} m" if d is not None else "sin punto"
    if a.get("coord_aprox") or b.get("coord_aprox"):
        dist += " (alguno ubicado por la dirección)"
    diffs = ", ".join(f"{t} ({p:g})" for _, p, t in _difference_items(a, b))
    lines = [
        f"precio: USD {miles(pa)} y USD {miles(pb)}{gap}",
        f"dirección: {a.get('address')!r} y {b.get('address')!r}",
        f"misma calle: {_yes(same_street(a['_ak'], b['_ak']))}",
        f"misma cuadra: {_yes(same_block(a['_ak'], b['_ak']))}",
        f"unidad: {a['_uk'] or '-'} y {b['_uk'] or '-'}",
        f"piso: {a.get('unidad') or '-'} y {b.get('unidad') or '-'}",
        f"distancia: {dist}",
        f"inmobiliaria: {a.get('publisher')!r} y {b.get('publisher')!r}",
        f"la misma inmobiliaria: {_yes(same_publisher(a, b))}",
        *(
            f"{k}: {a.get(k)} y {b.get(k)}"
            for k in ("ambientes", "dormitorios", "sup_cubierta", "sup_total")
        ),
        f"el mismo texto: {_yes(bool(a['_tk']) and a['_tk'] == b['_tk'])}",
        f"diferencias: {diffs or 'ninguna'}",
    ]
    if why := contradiction(a, b):
        verdict = f"NO pueden ser el mismo: {why}"
    elif a["source"] == b["source"]:
        if not same_listing(a, b):
            verdict = "mismo portal: dos unidades distintas"
        elif same_publisher(a, b):
            verdict = "mismo portal: el mismo aviso o una unidad igual"
        else:
            verdict = (
                "mismo portal, dos inmobiliarias: se juntan solo si una de ellas los une "
                "con otro portal"
            )
    else:
        s = match_score(a, b)
        verdict = (
            f"portales distintos: pueden ser el mismo (puntaje {s:.1f})"
            if s is not None
            else "portales distintos: no hay pruebas (lejos, o en otra calle sin nada más "
            "que coincida)"
        )
    lines.append("=> " + verdict)
    return lines
