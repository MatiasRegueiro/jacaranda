"""Agrupa el mismo departamento publicado en distintos portales.

Dos avisos de portales DISTINTOS se consideran el mismo depto si:
  - están a menos de 150 m (o tienen la misma calle y altura), y
  - el precio difiere menos de 6 %, y
  - coinciden ambientes y dormitorios (cuando ambos lo informan), y
  - la superficie difiere menos de 12 % (o 3 m²) cuando ambos la
    informan, y
  - no se contradicen en varios datos a la vez (calle, antigüedad,
    baños, frente o contrafrente, orientación, expensas), salvo que
    sean de la misma calle y pidan casi el mismo precio (entonces lo
    que no coincide son errores de carga).
Dos avisos del mismo portal se juntan solo si son gemelos: la misma
inmobiliaria, la misma cuadra y exactamente el mismo precio, ambientes,
dormitorios, baños, superficies y lo propio de la unidad (balcón,
terraza, patio, cochera…) (el mismo aviso repetido, por ejemplo
con un título para cada barrio vecino, o unidades iguales del mismo
edificio, que para elegir dan lo mismo). Nunca se juntan dos grupos si
algún aviso de uno contradice a alguno del otro.
"""

import math
import re
from collections import defaultdict

from .normalize import fold

STOP = {
    "avenida",
    "av",
    "calle",
    "pasaje",
    "doctor",
    "dr",
    "general",
    "gral",
    "presidente",
    "pres",
    "coronel",
    "capitan",
    "teniente",
    "ingeniero",
    "ing",
    "santa",
    "san",
    "del",
    "de",
    "la",
    "las",
    "los",
    "el",
    "y",
    "e",
    "al",
    "piso",
    "depto",
    "dto",
    "entre",
    "esquina",
    "casi",
    "altura",
    "nro",
    "numero",
}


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
    words = [w for w in re.findall(r"[a-z]+", f[: m.start()]) if len(w) >= 4 and w not in STOP]
    if not words:
        return None
    return frozenset(words), n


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


def _differences(a, b):
    """Cuánto se contradicen dos avisos en datos secundarios.

    Cada uno suele tener algún dato mal cargado, así que uno solo no
    alcanza: calle, antigüedad, baños y frente/contrafrente valen 1;
    orientación y expensas, 0,5. Calles distintas a más de 100 m (con
    las dos ubicaciones exactas) suman 1 más: en una esquina, las dos
    direcciones quedan cerca; a esa distancia suelen ser calles
    paralelas. Expensas de más del doble, también 1.

    Devuelve (por el lugar, por los demás datos).
    """
    place = total = 0.0
    ka, kb = a.get("_ak"), b.get("_ak")
    if ka and kb and not ka[0] & kb[0]:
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
    if a.get("orientacion") and b.get("orientacion") and a["orientacion"] != b["orientacion"]:
        total += 0.5
    ea, eb = a.get("expensas_ars"), b.get("expensas_ars")
    if ea and eb and not _close(ea, eb, 0.2):
        total += 1 if max(ea, eb) > 2 * min(ea, eb) else 0.5
    return place, total


def _contradict(a, b):
    """Si dos avisos no pueden ser el mismo departamento."""
    pa, pb = a.get("price_usd"), b.get("price_usd")
    if not pa or not pb or not _close(pa, pb, 0.06):
        return True
    for k in ("ambientes", "dormitorios"):
        if a.get(k) is not None and b.get(k) is not None and a[k] != b[k]:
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


# Lo que distingue una unidad de otra igual en el mismo edificio
_UNIT_FEATURES = ("balcon", "terraza", "patio", "jardin", "cochera", "baulera", "amoblado")


def twins(a, b):
    """Si dos avisos del mismo portal son el mismo (ver arriba)."""
    if a["source"] != b["source"] or not a.get("price_usd"):
        return False
    pa, pb = a.get("publisher"), b.get("publisher")
    if not pa or not pb or fold(pa) != fold(pb) or not a.get("_ak") or a["_ak"] != b.get("_ak"):
        return False
    keys = ("price_usd", "ambientes", "dormitorios", "banos", "sup_cubierta", "sup_total")
    fa, fb = a.get("features") or {}, b.get("features") or {}
    return (
        all(a.get(k) == b.get(k) for k in keys)
        and all(fa.get(k) == fb.get(k) for k in _UNIT_FEATURES)
        and _differences(a, b) == (0, 0)
    )


def match_score(a, b):
    """Puntaje de parecido entre dos avisos.

    None si no son el mismo; si no, un puntaje (más alto = más
    parecido).
    """
    if a["source"] == b["source"] or _contradict(a, b):
        return None
    pa, pb = a["price_usd"], b["price_usd"]
    sup_ok = _sup_ok(a, b)
    d = dist_m(a, b)
    ka, kb = a.get("_ak"), b.get("_ak")
    same_addr = bool(ka and kb and ka[1] == kb[1] and (ka[0] & kb[0]))
    if not same_addr and (d is None or d > 150):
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


def cluster(records):
    """Agrupa los avisos que son el mismo departamento.

    records: lista de dicts con uid, source y campos normalizados.
    Devuelve {uid: cluster_id}.
    """
    for r in records:
        r["_ak"] = addr_key(r.get("address"))
    near = _Near(records)
    pairs, twin_pairs = [], []
    for i, a in enumerate(records):
        for j in near.candidates(a):
            if j <= i:
                continue
            if twins(a, records[j]):
                twin_pairs.append((i, j))
                continue
            s = match_score(a, records[j])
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

    # primero los gemelos del mismo portal, después los demás
    for i, j in twin_pairs:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri
            members[ri] += members[rj]
    for _, i, j in pairs:
        ri, rj = find(i), find(j)
        if ri == rj or (sources[ri] & sources[rj]):
            continue
        if any(_contradict(records[x], records[y]) for x in members[ri] for y in members[rj]):
            continue
        parent[rj] = ri
        sources[ri] |= sources[rj]
        members[ri] += members[rj]

    groups = defaultdict(list)
    for i in range(len(records)):
        groups[find(i)].append(records[i]["uid"])
    out = {}
    for members in groups.values():
        cid = min(members)
        for u in members:
            out[u] = cid
    for r in records:
        r.pop("_ak", None)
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
    for r in records + extra:
        r["_ak"] = addr_key(r.get("address"))
    near = _Near(records)
    out = {}
    for g in extra:
        scored = ((match_score(g, records[j]), j) for j in near.candidates(g))
        best = max(((s, j) for s, j in scored if s is not None), default=None)
        out[g["uid"]] = (
            clusters.get(records[best[1]]["uid"], records[best[1]]["uid"]) if best else g["uid"]
        )
    for r in records + extra:
        r.pop("_ak", None)
    return out
