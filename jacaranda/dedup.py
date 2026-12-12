"""Agrupa los avisos que son el mismo departamento.

Para cada par de avisos cercanos (en el mapa o en la misma cuadra) hay
tres preguntas:

1. ¿Pueden ser el mismo? (contradict). No, si:
   - el precio difiere más de 6 %;
   - no coinciden los ambientes o los dormitorios, la superficie
     difiere más de 12 % (y de 3 m²), o la dirección dice otra unidad
     (otra UF, otro piso, otro depto);
   - dos portales los ubican en barrios lejanos, cada uno en el que dice
     su aviso;
   - se contradicen en varios datos a la vez (calle, antigüedad, baños,
     frente o contrafrente, orientación, expensas). Cada aviso suele
     tener algún dato mal cargado, así que uno solo no alcanza; y si
     son de la misma calle y piden casi el mismo precio, lo que no
     coincide son errores de carga.
2. En portales distintos, ¿hay pruebas de que lo son? (match_score):
   estar a menos de 150 m o en la misma calle y cuadra (aunque esté mal
   escrita; compartir un nombre de pila no alcanza) y, si son calles
   distintas, coincidir en algo más que el precio (ambientes, superficie
   o inmobiliaria).
3. En el mismo portal (same_listing): la misma cuadra (o el mismo
   punto), el mismo precio, ambientes y superficie, y nada que muestre
   que es otra unidad (frente y contrafrente, orientaciones opuestas,
   una con patio y otra con terraza). Si es la misma inmobiliaria, es
   el aviso vuelto a publicar o una unidad igual a otra del mismo
   edificio, que para elegir dan lo mismo; si es otra inmobiliaria, la
   misma unidad publicada por dos, y se junta solo si una inmobiliaria
   la une con otro portal.

Después se juntan de a pares, primero los del mismo aviso en un portal
y después del más parecido al menos, sin juntar nunca dos grupos si
algún aviso de uno contradice a alguno del otro.
"""

import math
import re
from collections import defaultdict

from .normalize import fold

# -- direcciones -------------------------------------------------------

STOP = frozenset({
    "avenida", "avda", "av", "bv", "boulevard", "pje", "pasaje", "calle", "teniente", "tte",
    "cnel", "coronel", "capitan", "pte", "presidente", "pres", "intendente", "mariscal",
    "almirante", "comodoro", "fray", "profesor", "doctor", "dr", "general", "gral",
    "ingeniero", "ing", "santa", "san", "del", "de", "la", "las", "los", "el", "y", "e", "al",
    "piso", "depto", "dto", "entre", "esquina", "casi", "altura", "nro", "numero",
})  # fmt: skip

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
    found = [w for w in re.findall(r"[a-z]+", f[: m.start()]) if w not in STOP]
    # las palabras cortas, solo si no hay otras: "Santa Fe", "Paz"
    words = [w for w in found if len(w) >= 4] or [w for w in found if len(w) >= 2]
    if not words:
        return None
    return frozenset(words), n


def _skeleton(w):
    """La palabra sin letras dobles ni sonidos repetidos (v y b...)."""
    w = w.replace("qu", "k").replace("ch", "k").replace("v", "b").replace("z", "s")
    return re.sub(r"(.)\1+", r"\1", w)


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


def _pub_words(n):
    return [
        w
        for w in re.sub(r"[^a-z0-9]+", " ", fold(n.get("publisher") or "")).split()
        if w not in _PUB_STOP
    ]


def _pub_compact(words):
    s = "".join(words)
    for w in sorted(_PUB_STOP, key=len, reverse=True):
        if len(w) > 3:
            s = s.replace(w, "")
    return s


def same_publisher(a, b):
    """Si los publica la misma inmobiliaria, escrita de cualquier forma.

    "RE/MAX Vita RE/MAX Vita" y "Remax Vita": las palabras de uno están
    en el otro. "LEBRIQUEPROPIEDADES" y "Le Brique Propiedades": todo
    junto, uno está dentro del otro.
    """
    wa, wb = _pub_words(a), _pub_words(b)
    if not wa or not wb:
        return False
    sa, sb = set(wa), set(wb)
    if sa <= sb or sb <= sa:
        return True
    ca, cb = _pub_compact(wa), _pub_compact(wb)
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


def _differences(a, b):
    """Cuánto se contradicen dos avisos en datos secundarios.

    Calle, antigüedad, baños y frente/contrafrente valen 1; orientación
    (si no son vecinas, como norte y noreste) y expensas, 0,5. Calles
    distintas a más de 100 m (con las dos ubicaciones exactas) suman 1
    más: en una esquina, las dos direcciones quedan cerca; a esa
    distancia suelen ser calles paralelas. Expensas de más del doble,
    también 1. Devuelve (por el lugar, por los demás datos).
    """
    place = total = 0.0
    if same_street(a.get("_ak"), b.get("_ak")) is False:
        place += 1
        exact = not a.get("coord_aprox") and not b.get("coord_aprox")
        if exact and (dist_m(a, b) or 0) > 100:
            place += 1
    aa, ab = a.get("antiguedad"), b.get("antiguedad")
    if aa and ab and abs(aa - ab) > max(10, 0.4 * max(aa, ab)):
        total += 1
    if a.get("banos") and b.get("banos") and a["banos"] != b["banos"]:
        total += 1
    da, db = a.get("disposicion"), b.get("disposicion")
    if da and db and da != db and "Lateral" not in (da, db):
        total += 1
    oa, ob = a.get("orientacion"), b.get("orientacion")
    if oa and ob and _orient_gap(oa, ob) > 1:
        total += 0.5
    ea, eb = a.get("expensas_ars"), b.get("expensas_ars")
    if ea and eb and not _close(ea, eb, 0.2):
        total += 1 if max(ea, eb) > 2 * min(ea, eb) else 0.5
    return place, total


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


def _other_unit(a, b):
    """Si la dirección dice otra unidad (otra UF, piso o depto)."""
    ua, ub = a.get("_uk") or {}, b.get("_uk") or {}
    return any(ua[k] != ub[k] for k in ua.keys() & ub.keys())


def contradict(a, b):
    """Si dos avisos no pueden ser el mismo departamento."""
    pa, pb = a.get("price_usd"), b.get("price_usd")
    if not pa or not pb or not _close(pa, pb, 0.06) or _far_apart(a, b) or _other_unit(a, b):
        return True
    aa, ab = a.get("ambientes"), b.get("ambientes")
    if aa is not None and ab is not None and aa != ab:
        return True
    da, db = a.get("dormitorios"), b.get("dormitorios")
    # en un monoambiente, 0 o 1 dormitorio (dividido) es lo mismo
    mono = (aa or ab) == 1 and {da, db} == {0, 1}
    if da is not None and db is not None and da != db and not mono:
        return True
    if _sup_ok(a, b) is False:
        return True
    place, data = _differences(a, b)
    if place + data < 2:
        return False
    # casi el mismo precio: si es la misma calle, lo que no coincide son
    # errores de carga; si no, una esquina (todo lo demás igual)
    if not _close(pa, pb, 0.01):
        return True
    return not (place == 0 or (data == 0 and _sup_ok(a, b)))


# -- 2. entre portales: ¿hay pruebas? ----------------------------------


def match_score(a, b):
    """Puntaje de parecido entre dos avisos de portales distintos.

    None si no son el mismo; si no, un puntaje (más alto = más
    parecido).
    """
    if a["source"] == b["source"] or contradict(a, b):
        return None
    pa, pb = a["price_usd"], b["price_usd"]
    sup_ok = _sup_ok(a, b)
    d = dist_m(a, b)
    ka, kb = a.get("_ak"), b.get("_ak")
    same_addr = same_block(ka, kb)
    if not same_addr and (d is None or d > 150):
        return None
    # En otra calle (cerca), además del precio tiene que coincidir algo
    # más: los ambientes, la superficie o la inmobiliaria. Moldes 800 y
    # Amenábar 1001 son dos edificios a una cuadra, con precio parecido.
    if (
        same_street(ka, kb) is False
        and not (a.get("ambientes") and a["ambientes"] == b.get("ambientes"))
        and not sup_ok
        and not same_publisher(a, b)
    ):
        return None
    score = 0.0
    score += 3 if same_addr else 0
    score += 2 * (1 - min(d, 150) / 150) if d is not None else 0
    score += 2 * (1 - abs(pa - pb) / max(pa, pb) / 0.06)
    score += 1 if sup_ok else 0
    if (
        a.get("expensas_ars")
        and b.get("expensas_ars")
        and _close(a["expensas_ars"], b["expensas_ars"], 0.1)
    ):
        score += 1
    return score


# -- 3. en el mismo portal ---------------------------------------------

# Lo que distingue una unidad de otra igual en el mismo edificio
_UNIT_FEATURES = ("balcon", "terraza", "patio", "jardin", "cochera", "baulera", "amoblado")


def _unit_features(n):
    f = n.get("features") or {}
    return {k for k in _UNIT_FEATURES if (f.get(k) or 0) > 0}


def same_listing(a, b):
    """Si dos avisos del mismo portal son el mismo depto (ver arriba).

    Lo que falta en uno no cuenta (un aviso sin ficha trae pocos datos);
    lo que está en los dos tiene que coincidir.
    """
    if a["source"] != b["source"] or not a.get("price_usd"):
        return False
    ka, kb = a.get("_ak"), b.get("_ak")
    d = dist_m(a, b)
    if not same_block(ka, kb) and not (not ka and not kb and d is not None and d <= 30):
        return False
    if contradict(a, b) or not _close(a["price_usd"], b.get("price_usd"), 0.005):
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


class _Near:
    """Índice de avisos cercanos, para compararlos.

    Índice para comparar cada aviso solo con los que están cerca (en el
    mapa o en la misma cuadra).
    """

    def __init__(self, records):
        self.grid = defaultdict(list)
        self.by_addr = defaultdict(list)
        for i, r in enumerate(records):
            if r.get("lat") is not None:
                self.grid[(round(r["lat"] / 0.0015), round(r["lng"] / 0.0015))].append(i)
            if r["_ak"]:
                for w in r["_ak"][0]:
                    self.by_addr[(w, r["_ak"][1])].append(i)

    def candidates(self, a):
        cands = set()
        if a.get("lat") is not None:
            gx, gy = round(a["lat"] / 0.0015), round(a["lng"] / 0.0015)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    cands.update(self.grid.get((gx + dx, gy + dy), ()))
        if a["_ak"]:
            for w in a["_ak"][0]:
                cands.update(self.by_addr.get((w, a["_ak"][1]), ()))
        return cands


def _prepare(records):
    for r in records:
        r["_ak"] = addr_key(r.get("address"))
        r["_uk"] = unit_key(r.get("address"))


def _cleanup(records):
    for r in records:
        r.pop("_ak", None)
        r.pop("_uk", None)


def cluster(records):
    """Agrupa los avisos que son el mismo departamento.

    records: lista de dicts con uid, source y campos normalizados.
    Devuelve {uid: cluster_id}.
    """
    _prepare(records)
    near = _Near(records)
    pairs, same_pub, other_pub = [], [], set()
    for i, a in enumerate(records):
        for j in near.candidates(a):
            if j <= i:
                continue
            b = records[j]
            if a["source"] == b["source"]:
                if same_listing(a, b):
                    if same_publisher(a, b):
                        same_pub.append((i, j))
                    else:
                        other_pub.add((i, j))
                continue
            s = match_score(a, b)
            if s is not None:
                pairs.append((s, i, j))
    pairs.sort(reverse=True)

    parent = list(range(len(records)))
    sources = [{r["source"]} for r in records]
    members = [[i] for i in range(len(records))]

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(i, j, shared_ok):
        ri, rj = find(i), find(j)
        if ri == rj:
            return
        if sources[ri] & sources[rj] and not (
            shared_ok
            and all(
                (min(x, y), max(x, y)) in other_pub or same_listing(records[x], records[y])
                for x in members[ri]
                for y in members[rj]
                if records[x]["source"] == records[y]["source"]
            )
        ):
            return
        if any(contradict(records[x], records[y]) for x in members[ri] for y in members[rj]):
            return
        parent[rj] = ri
        sources[ri] |= sources[rj]
        members[ri] += members[rj]

    # 1. el mismo aviso (o una unidad igual) de una inmobiliaria en un
    # portal
    for i, j in same_pub:
        join(i, j, True)
    # 2. entre portales, del más parecido al menos
    for _, i, j in pairs:
        join(i, j, False)
    # 3. al final (así no cambian los demás grupos), dos grupos con
    # avisos del mismo portal: si la misma inmobiliaria los une y esos
    # avisos son la misma unidad publicada por dos inmobiliarias (Salta
    # 500: Gopol, Angélica Bravo y Red Inmobiliaria en cuatro portales)
    for _, i, j in pairs:
        if same_publisher(records[i], records[j]):
            join(i, j, True)

    groups = defaultdict(list)
    for i in range(len(records)):
        groups[find(i)].append(records[i]["uid"])
    out = {}
    for uids in groups.values():
        cid = min(uids)
        for u in uids:
            out[u] = cid
    _cleanup(records)
    return out


def attach(extra, records, clusters):
    """Suma avisos dados de baja con marca a su grupo.

    Suma a los grupos ya armados avisos que no se agrupan por sí solos
    (los dados de baja que tienen una marca del usuario): cada uno va
    con el departamento activo más parecido, así la marca no se pierde
    si sigue publicado en otro portal; si no se parece a ninguno, queda
    solo. Devuelve {uid: cluster_id}.
    """
    if not extra:
        return {}
    _prepare(records + extra)
    near = _Near(records)
    out = {}
    for g in extra:
        scored = ((match_score(g, records[j]), j) for j in near.candidates(g))
        best = max(((s, j) for s, j in scored if s is not None), default=None)
        out[g["uid"]] = (
            clusters.get(records[best[1]]["uid"], records[best[1]]["uid"]) if best else g["uid"]
        )
    _cleanup(records + extra)
    return out
