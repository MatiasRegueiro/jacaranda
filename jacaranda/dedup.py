"""Agrupa el mismo departamento publicado en distintos portales.

Dos avisos de portales DISTINTOS se consideran el mismo depto si:
  - están a menos de 150 m (o tienen la misma calle y altura), y
  - el precio difiere menos de 6 %, y
  - coinciden ambientes y dormitorios (cuando ambos lo informan), y
  - la superficie difiere menos de 12 % (o 3 m²) cuando ambos la
    informan.
Nunca se juntan dos avisos del mismo portal (podrían ser unidades
distintas del mismo edificio).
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


def match_score(a, b):
    """Puntaje de parecido entre dos avisos.

    None si no son el mismo; si no, un puntaje (más alto = más
    parecido).
    """
    if a["source"] == b["source"]:
        return None
    pa, pb = a.get("price_usd"), b.get("price_usd")
    if not pa or not pb:
        return None
    if not _close(pa, pb, 0.06):
        return None
    for k in ("ambientes", "dormitorios"):
        if a.get(k) is not None and b.get(k) is not None and a[k] != b[k]:
            return None
    sa = (
        a.get("sup_cubierta")
        if a.get("sup_cubierta") and b.get("sup_cubierta")
        else a.get("sup_total")
    )
    sb = (
        b.get("sup_cubierta")
        if a.get("sup_cubierta") and b.get("sup_cubierta")
        else b.get("sup_total")
    )
    sup_ok = _close(sa, sb, 0.12, 3)
    if sup_ok is False:
        return None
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
    pairs = []
    for i, a in enumerate(records):
        for j in near.candidates(a):
            if j <= i:
                continue
            s = match_score(a, records[j])
            if s is not None:
                pairs.append((s, i, j))
    pairs.sort(reverse=True)

    parent = list(range(len(records)))
    sources = [{r["source"]} for r in records]

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for _, i, j in pairs:
        ri, rj = find(i), find(j)
        if ri == rj or (sources[ri] & sources[rj]):
            continue
        parent[rj] = ri
        sources[ri] |= sources[rj]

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
