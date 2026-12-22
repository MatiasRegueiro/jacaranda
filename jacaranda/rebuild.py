"""Recalcula las fichas normalizadas y agrupa duplicados.

Ubica cada aviso en su barrio y comuna oficial (o en su partido, en
Vicente López y San Isidro).

Solo se vuelven a normalizar los avisos que cambiaron desde la última
vez (columna "dirty"); todo se recalcula si cambia la normalización
(NORM_VERSION) o aparecen los límites oficiales de los barrios o de los
partidos.
"""

import json
import math
import re
from collections import defaultdict

from . import db as dbm
from . import geo
from .common import now_iso
from .dedup import attach, cluster
from .normalize import DOLAR_DEFAULT, fold, normalize

NORM_VERSION = 28  # subir cuando cambia la normalización: se recalcula todo


def dolar(con):
    """Pesos por dólar MEP, según la última búsqueda."""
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
# metros: una dirección encontrada a esta distancia del barrio que dice
# el aviso es la suya: los avisos estiran el barrio (French 2800,
# "Palermo", está en Recoleta). Más lejos puede ser otra calle con el
# mismo nombre
ESTIRADO_M = 1500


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
        or n.get("cerca")
    ):
        return bool(n.pop("coord_check", None))
    # Cerca del barrio del aviso está bien, salvo que el punto cruce la
    # General Paz (el aviso dice Núñez y el punto cae en Vicente López,
    # o al revés). Lejos, no: Córdoba 3400, Palermo, puesto en Córdoba
    # 400, San Nicolás. Se anota, para no volver a medirlo.
    if (
        geo.is_partido(b) == geo.is_partido(said)
        and idx.distance(said, n["lat"], n["lng"], CERCA_M) <= CERCA_M
    ):
        n.pop("coord_check", None)
        n["cerca"] = True
        return True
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


def place_point(n, idx):
    """Barrio oficial según el punto del mapa (recién normalizado)."""
    # el que dice el portal (el oficial sale del punto en el mapa)
    n["barrio_aviso"] = said = n.get("barrio")
    if not idx or n.get("lat") is None:
        return
    b, c = idx.locate(n["lat"], n["lng"])
    if b:
        n["barrio"], n["comuna"], n["barrio_geo"] = b, c, True
    elif said and idx.distance(said, n["lat"], n["lng"]) <= BORDE_M:
        # apenas del otro lado del límite (Italia 300, Munro: en San
        # Martín, a dos cuadras): el punto sirve para el mapa y queda en
        # el barrio del aviso
        n["borde"] = True
    else:
        # en el río, en otra ciudad o en otra provincia: el portal lo
        # ubicó mal
        drop_coords(n, "fuera")


def drop_wildcards(recs):
    """Saca los puntos "comodín" de los portales. Devuelve los uids.

    Un mismo punto para avisos de 4 calles distintas o más es un punto
    comodín del portal (el centro del barrio o de la Ciudad), no la
    ubicación real. Cuentan también los que ya se sacaron por eso (si
    no, un aviso nuevo en ese punto quedaría solo y se aceptaría).
    """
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
    out = set()
    for n in recs:
        if (
            n.get("lat") is not None
            and not n.get("coord_aprox")
            and (round(n["lat"], 5), round(n["lng"], 5)) in fake
        ):
            drop_coords(n, "comodin")
            out.add(n["uid"])
    return out


def _names(n, barrio):
    """Dice si el título o la descripción nombran ese barrio.

    No cuenta como nombre de una calle ("a metros de Av. Belgrano").
    """
    text = fold(f"{n.get('title') or ''} {n.get('description') or ''}")
    street = r"(?:av|avda|avenida|calle|gral|general|manuel)\.? $"
    return any(
        not re.search(street, text[max(0, m.start() - 10) : m.start()])
        for m in re.finditer(rf"\b{re.escape(fold(barrio))}\b", text)
    )


def locate_by_address(n, idx, cache):
    """Ubica por la dirección un aviso sin punto. True si lo ubicó.

    Solo si cae en el barrio del aviso o cerca, o si el texto nombra el
    barrio donde cae: Cittadini 2398, cargado en "Abasto", dice en la
    descripción que está en Villa del Parque. Sin barrio pero con una
    zona que no se reconoce ("Barrio San Pedro"), no: podría ser de otro
    partido y la dirección se buscaría en la Ciudad.
    """
    said = n.get("barrio_aviso")
    if n.get("lat") is not None or (not said and n.get("zona")):
        return False
    hit = cache.get(geo.addr_query(n.get("address"), said))
    if not hit:
        return False
    b, c = idx.locate(*hit)
    if not b or not (
        not said
        or b == said
        or not idx.has(said)
        or idx.distance(said, *hit, ESTIRADO_M) <= ESTIRADO_M
        or _names(n, b)
    ):
        return False
    n["lat"], n["lng"], n["coord_aprox"] = hit[0], hit[1], True
    n["barrio"], n["comuna"], n["barrio_geo"] = b, c, True
    return True


def _normalize_changed(rows, full, rate, idx, log):
    """Normaliza lo que hace falta.

    Es decir, lo que cambió, los precios en pesos (dependen del dólar) y
    lo que nunca se normalizó. Devuelve (fichas, uids rehechos,
    [(uid, dirty)] de los que cambiaron, cuántas se normalizaron).
    """
    recs, redone, done, n_norm = [], set(), [], 0
    for r in rows:
        stored = json.loads(r["norm_json"]) if r["norm_json"] else None
        n = stored
        redo = full or stored is None or r["dirty"] or stored.get("moneda") == "pesos"
        if redo:
            try:
                lst = json.loads(r["list_json"]) if r["list_json"] else {}
                det = json.loads(r["detail_json"]) if r["detail_json"] else None
                n = normalize(r["source"], lst, det, rate)
                n_norm += 1
            except Exception as e:  # un aviso raro no debe frenar todo
                log(f"  ! no pude normalizar {r['uid']}: {e}")
                if n is None:
                    continue
            place_point(n, idx)
            redone.add(r["uid"])
            if r["dirty"]:
                done.append((r["uid"], r["dirty"]))
        n["uid"], n["source"] = r["uid"], r["source"]
        recs.append(n)
    return recs, redone, done, n_norm


def rebuild(con, log=print):
    """Normaliza lo que cambió, ubica y agrupa los avisos."""
    idx = geo.Index()
    if not idx:
        log("  (sin límites oficiales de barrios: se usa el barrio que informa cada portal)")
    full = dbm.meta_get(con, "norm_version") != NORM_VERSION or idx.signature() != dbm.meta_get(
        con, "geo_ok"
    )
    cache = {
        r[0]: (r[1], r[2])
        for r in con.execute("SELECT q, lat, lng FROM geocache WHERE lat IS NOT NULL")
    }
    # El aviso de un emprendimiento no es un departamento (junta datos
    # de todas sus unidades): no va a la lista ni se junta con otros
    # avisos. Sus unidades son avisos aparte.
    with dbm.tx(con):
        if con.execute(
            "UPDATE listings SET norm_json=NULL, cluster=NULL, dirty=0 "
            "WHERE json_extract(list_json, '$.kind') = 'DEVELOPMENT' "
            "AND (norm_json IS NOT NULL OR cluster IS NOT NULL OR dirty)"
        ).rowcount:
            dbm.meta_set(con, "data_version", now_iso())
    rows = [
        dict(r)
        for r in con.execute(
            "SELECT uid, source, list_json, detail_json, norm_json, dirty, active, cluster "
            "FROM listings WHERE COALESCE(json_extract(list_json, '$.kind'), '') <> 'DEVELOPMENT'"
        )
    ]
    recs, touched, done, n_norm = _normalize_changed(rows, full, dolar(con), idx, log)
    orig = {r["uid"]: r["norm_json"] for r in rows}
    updates = []
    if idx:
        touched |= drop_wildcards(recs)
    for n in recs:
        uid = n["uid"]
        if idx and check_point(n, idx, cache):
            touched.add(uid)
        if idx and locate_by_address(n, idx, cache):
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
    moves = [
        (clusters.get(r["uid"], r["uid"]), r["uid"])
        for r in rows
        if r["cluster"] != clusters.get(r["uid"], r["uid"])
    ]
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
        f"Fichas normalizadas: {n_norm} de {len(recs)}{' (todas)' if full else ''} · "
        f"activas: {len(active)} · departamentos únicos: {n_groups}"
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
