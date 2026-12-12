"""Recalcula las fichas normalizadas y agrupa duplicados.

Ubica cada aviso en su barrio y comuna oficial (o en su partido, en
Vicente López y San Isidro).

Solo se vuelven a normalizar los avisos que cambiaron desde la última
vez (columna "dirty"); todo se recalcula si cambia la normalización
(NORM_VERSION) o aparecen los límites oficiales de los barrios o de los
partidos.

Uso: python -m app.rebuild            (solo lo que cambió)
     python -m app.rebuild --todo     (todo de nuevo)
"""

import json
import math
from collections import defaultdict

from . import db as dbm
from . import geo
from .common import now_iso
from .dedup import attach, cluster
from .normalize import DOLAR_DEFAULT, normalize

NORM_VERSION = 21  # subir cuando cambia la normalización: se recalcula todo


def dolar(con):
    """Cotización del dólar MEP guardada.

    Cotización (pesos por dólar MEP) guardada por la última búsqueda.
    """
    d = dbm.meta_get(con, "dolar") or {}
    return d.get("venta") or DOLAR_DEFAULT


def drop_coords(n, why):
    """Saca unas coordenadas que no sirven.

    Se guarda por qué; el aviso vuelve al barrio que dice el portal.
    """
    # el punto que traía, para reconocer el mismo comodín en avisos que
    # lleguen después
    if n.get("lat") is not None:
        n["coord_orig"] = [round(n["lat"], 5), round(n["lng"], 5)]
    n["coord_mala"] = why
    n["lat"] = n["lng"] = None
    n.pop("coord_aprox", None)
    n.pop("barrio_geo", None)
    n["barrio"] = n.get("barrio_aviso")
    n["comuna"] = geo.COMUNA_DE.get(n["barrio"]) if n["barrio"] else None


FAR_M = 400  # metros: más lejos que esto, el punto y la dirección no son el mismo lugar
BORDE_M = 300  # metros: un punto apenas afuera del barrio que dice el aviso se usa igual
# metros: un punto en otro barrio pero a esta distancia del que dice el
# aviso está bien (los portales usan límites distintos)
CERCA_M = 500


def far(a, b):
    """Dice si dos puntos (lat, lng) están a más de FAR_M metros."""
    dy = (a[0] - b[0]) * 111_320
    dx = (a[1] - b[1]) * 111_320 * math.cos(math.radians(a[0]))
    return dx * dx + dy * dy > FAR_M * FAR_M


def check_point(n, idx, cache):
    """Revisa un punto del portal que cae lejos del barrio del aviso.

    Si el portal pone el punto en un barrio que no es el que dice el
    mismo aviso ni queda cerca (Av. Jujuy 1000, San Cristóbal, puesto en
    Núñez), manda la dirección: si la dirección cae cerca del punto, el
    punto está bien (el que se equivocó es el barrio del aviso); si cae
    en otro lado, se usa la dirección. Mientras la dirección no esté
    ubicada, el punto queda marcado para revisarlo (coord_check); si
    cruza la General Paz, no se usa hasta entonces. Devuelve True si
    cambió algo.
    """
    said, b = n.get("barrio_aviso"), n.get("barrio")
    if (
        n.get("lat") is None
        or n.get("coord_aprox")
        or not n.get("barrio_geo")
        or not said
        or said == b
        or not idx.has(said)
        # cerca del barrio del aviso está bien, salvo que el punto cruce
        # la General Paz (el aviso dice Núñez y el punto cae en Vicente
        # López, o al revés). Lejos, no: Córdoba 3400, Palermo, puesto
        # en Córdoba 400, San Nicolás.
        or (
            geo.is_partido(b) == geo.is_partido(said)
            and idx.distance(said, n["lat"], n["lng"], CERCA_M) <= CERCA_M
        )
    ):
        changed = bool(n.pop("coord_check", None))
        return changed
    if idx.distance(said, n["lat"], n["lng"]) <= BORDE_M:
        # sobre el límite (en la General Paz): el punto sirve y el
        # barrio es el del aviso
        n.pop("coord_check", None)
        n.pop("barrio_geo", None)
        n["barrio"], n["comuna"], n["borde"] = said, geo.COMUNA_DE.get(said), True
        return True
    hit = cache.get(geo.addr_query(n.get("address"), said))
    if not hit:
        if geo.is_partido(b) != geo.is_partido(said):
            # cruza la General Paz (Ayacucho 1000, Recoleta, puesto en
            # la Ayacucho de Vicente López): hasta que lo confirme la
            # dirección, el punto no se usa
            n.pop("coord_check", None)
            drop_coords(n, "fuera")
            return True
        if n.get("coord_check"):
            return False
        n["coord_check"] = True  # la búsqueda ubica la dirección y se decide después
        return True
    n.pop("coord_check", None)
    if not far(hit, (n["lat"], n["lng"])):
        return True  # la dirección confirma el punto
    hb, hc = idx.locate(*hit)
    if not hb:
        return True
    drop_coords(n, "otro_barrio")
    n["lat"], n["lng"], n["coord_aprox"] = hit[0], hit[1], True
    n["barrio"], n["comuna"], n["barrio_geo"] = hb, hc, True
    return True


def rebuild(con, log=print, full=False):
    """Normaliza lo que cambió, ubica y agrupa los avisos."""
    idx = geo.Index()
    if not idx:
        log("  (sin límites oficiales de barrios: se usa el barrio que informa cada portal)")
    full = (
        full
        or dbm.meta_get(con, "norm_version") != NORM_VERSION
        or idx.signature() != dbm.meta_get(con, "geo_ok")
    )
    rate = dolar(con)
    cache = {
        r[0]: (r[1], r[2])
        for r in con.execute("SELECT q, lat, lng FROM geocache WHERE lat IS NOT NULL")
    }
    # Lo que hay que normalizar: lo que cambió, los precios en pesos
    # (depende del dólar) y lo que nunca se normalizó
    rows = con.execute(
        "SELECT uid, source, list_json, detail_json, norm_json, dirty, active, cluster FROM "
        "listings"
    ).fetchall()
    # touched: avisos a guardar de nuevo
    recs, updates, done, orig, touched = (
        [],
        [],
        [],
        {},
        set(),
    )
    n_norm = 0
    for r in rows:
        n = None
        stored = json.loads(r["norm_json"]) if r["norm_json"] else None
        redo = full or stored is None or r["dirty"] or stored.get("moneda") == "pesos"
        if redo:
            try:
                lst = json.loads(r["list_json"]) if r["list_json"] else {}
                det = json.loads(r["detail_json"]) if r["detail_json"] else None
                n = normalize(r["source"], lst, det, rate)
                n_norm += 1
            except Exception as e:  # un aviso raro no debe frenar todo
                log(f"  ! no pude normalizar {r['uid']}: {e}")
                n = stored
                if n is None:
                    continue
        else:
            n = stored
        if redo:
            # el que dice el portal (el oficial sale después del punto
            # en el mapa)
            n["barrio_aviso"] = n.get("barrio")
            if idx and n.get("lat") is not None:  # barrio oficial según el punto del mapa
                b, c = idx.locate(n["lat"], n["lng"])
                said = n["barrio_aviso"]
                if b:
                    n["barrio"], n["comuna"], n["barrio_geo"] = b, c, True
                elif said and idx.distance(said, n["lat"], n["lng"]) <= BORDE_M:
                    # apenas del otro lado del límite (Italia 300,
                    # Munro: en San Martín, a dos cuadras): el punto
                    # sirve para el mapa y queda en el barrio del aviso
                    n["borde"] = True
                else:
                    # en el río, en otra ciudad o en otra provincia: el
                    # portal lo ubicó mal
                    drop_coords(n, "fuera")
        n["uid"], n["source"] = r["uid"], r["source"]
        recs.append(n)
        orig[r["uid"]] = r["norm_json"]
        if redo:
            touched.add(r["uid"])
        if redo and r["dirty"]:
            done.append((r["uid"], r["dirty"]))
    # Un mismo punto para avisos de 4 calles distintas o más: es un
    # punto "comodín" del portal (el centro del barrio o de la Ciudad),
    # no la ubicación real. Cuentan también los que ya se sacaron por
    # eso (si no, un aviso nuevo en ese punto quedaría solo y se
    # aceptaría).
    if idx:
        spots = defaultdict(set)
        for n in recs:
            if n.get("coord_mala") == "comodin" and n.get("coord_orig"):
                pt = tuple(n["coord_orig"])
            elif n.get("lat") is not None and not n.get("coord_aprox"):
                pt = (round(n["lat"], 5), round(n["lng"], 5))
            else:
                continue
            k = geo.street_key(geo.street_and_number(n.get("address")))
            if k:
                spots[pt].add(k)
        fake = {k for k, v in spots.items() if len(v) >= 4}
        for n in recs:
            if (
                n.get("lat") is not None
                and not n.get("coord_aprox")
                and (round(n["lat"], 5), round(n["lng"], 5)) in fake
            ):
                drop_coords(n, "comodin")
                touched.add(n["uid"])
    for n in recs:
        uid = n["uid"]
        if idx and check_point(n, idx, cache):
            touched.add(uid)
        # sin coordenadas: por la dirección, si cae en ese barrio o en
        # uno vecino. Sin barrio pero con una zona que no se reconoce
        # ("Barrio San Pedro"), tampoco: podría ser de otro partido y la
        # dirección se buscaría en la Ciudad.
        if idx and n.get("lat") is None and (n.get("barrio_aviso") or not n.get("zona")):
            said = n.get("barrio_aviso")
            hit = cache.get(geo.addr_query(n.get("address"), said))
            if hit:
                b, c = idx.locate(*hit)
                if b and (
                    not said
                    or b == said
                    or not idx.has(said)
                    or idx.distance(said, *hit, CERCA_M) <= CERCA_M
                ):
                    n["lat"], n["lng"], n["coord_aprox"] = hit[0], hit[1], True
                    n["barrio"], n["comuna"], n["barrio_geo"] = b, c, True
                    touched.add(uid)
        if uid in touched:
            js = json.dumps(n, ensure_ascii=False)
            if js != orig[uid]:
                updates.append((js, uid))
    active = {r["uid"] for r in rows if r["active"]}
    live = [x for x in recs if x["uid"] in active]
    clusters = cluster(live)
    # los dados de baja con una marca (favorito, nota…) van con el mismo
    # departamento si sigue en otro portal
    marked = {r[0] for r in con.execute("SELECT DISTINCT uid FROM marks")}
    clusters.update(
        attach([x for x in recs if x["uid"] in marked and x["uid"] not in active], live, clusters)
    )
    old = {r["uid"]: r["cluster"] for r in rows}
    moves = [(clusters.get(u, u), u) for u in old if old[u] != clusters.get(u, u)]
    with dbm.tx(con):
        con.executemany("UPDATE listings SET norm_json=? WHERE uid=?", updates)
        # si el aviso volvió a cambiar mientras se normalizaba, queda
        # marcado para la próxima
        con.executemany("UPDATE listings SET dirty=0 WHERE uid=? AND dirty=?", done)
        con.executemany("UPDATE listings SET cluster=? WHERE uid=?", moves)
        if updates or moves or full:
            dbm.meta_set(con, "data_version", now_iso())
        dbm.meta_set(con, "norm_version", NORM_VERSION)
        dbm.meta_set(con, "geo_ok", idx.signature())
    n_groups = len({clusters.get(u, u) for u in active})
    log(
        f"Fichas normalizadas: {n_norm} de {len(recs)}{' (todas)' if full else ''} · activas: "
        f"{len(active)} · "
        f"departamentos únicos: {n_groups}"
    )
    return {
        "fichas": len(recs),
        "normalizadas": n_norm,
        "activas": len(active),
        "unicos": n_groups,
    }


def needs_rebuild(con):
    """Dice si la normalización guardada es de otra versión."""
    return dbm.meta_get(con, "norm_version") != NORM_VERSION
