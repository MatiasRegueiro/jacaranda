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
from datetime import datetime, timedelta

from . import db as dbm
from . import geo
from .common import fold, now, now_iso
from .dedup import RELIST_DAYS, UNIT_FEATURES, Grouper, attach, prepare, relisted
from .lugares import COMUNA_DE, is_partido
from .normalizar import normalize
from .normalizar.portales import sin_etapa
from .normalizar.precio import DOLAR_DEFAULT

NORM_VERSION = 36  # subir cuando cambia la normalización: se recalcula todo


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
    n["comuna"] = COMUNA_DE.get(n["barrio"]) if n["barrio"] else None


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
        is_partido(b) == is_partido(said)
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
        n["barrio"], n["comuna"], n["borde"] = said, COMUNA_DE.get(said), True
        return True
    hit = cache.get(geo.addr_query(n.get("address"), said))
    if not hit:
        if is_partido(b) != is_partido(said):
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
        if "_sk" not in n:
            n["_sk"] = geo.street_key(geo.street_and_number(n.get("address")))
        k = n["_sk"]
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


# De cada aviso normalizado, lo que hace falta para compararlo (ver
# dedup.py), además del lugar
COMPARED = (
    "uid",
    "source",
    "address",
    "publisher",
    "unidad",
    "price_usd",
    "moneda",
    "ambientes",
    "dormitorios",
    "banos",
    "sup_cubierta",
    "sup_total",
    "antiguedad",
    "disposicion",
    "orientacion",
    "entrega_futura",
    "expensas_ars",
    "zona",
)
# Lo que cambia al ubicarlo en el mapa
PLACE = (
    "lat",
    "lng",
    "coord_aprox",
    "coord_mala",
    "coord_orig",
    "coord_check",
    "cerca",
    "borde",
    "barrio",
    "comuna",
    "barrio_geo",
    "barrio_aviso",
)


class Memory:
    """Lo ya leído y comparado, para la próxima vez.

    En una búsqueda se reagrupa varias veces y entre una y otra cambian
    unos cientos de avisos: con esto se leen y se comparan solo esos (de
    unos 20 segundos a 2). Vale mientras corra el programa.
    """

    def __init__(self):
        """Vacía."""
        self.clear()

    def clear(self):
        """La vacía."""
        self.key = None  # con qué normalización y límites se armó
        self.rate = None  # con qué dólar
        self.recs = {}  # uid → aviso normalizado, solo lo que se compara
        self.pos = {}  # uid → orden (el de la base)
        self.skip = set()  # emprendimientos: no se agrupan
        self.releer = set()  # los que conviene bajar de nuevo: a su ficha le falta algo
        self.located = None  # cuántas direcciones había ubicadas
        self.grouper = None


def _light(n):
    """Lo que se compara de un aviso normalizado, ya preparado."""
    prepare([n])
    out = {k: n[k] for k in COMPARED if n.get(k) is not None}
    out.update((k, n[k]) for k in PLACE if k in n)
    feats = n.get("features") or {}
    out["features"] = {k: feats[k] for k in UNIT_FEATURES if feats.get(k)}
    # (del texto alcanza con saber si es igual a otro)
    out.update(_ak=n["_ak"], _uk=n["_uk"], _tk=n["_tk"] and (hash(n["_tk"]) or 1))
    if n.get("lat") is None:  # el texto puede hacer falta para ubicarlo
        out.update(title=n.get("title"), description=n.get("description"))
    return out


def _load(con, mem, uids):
    """Lee lo normalizado de esos avisos (o de todos, con None)."""
    sql = "SELECT rowid, uid, source, norm_json FROM listings WHERE norm_json IS NOT NULL"
    for part in [None] if uids is None else _parts(uids):
        where = f" AND uid IN ({','.join('?' * len(part))})" if part else ""
        for r in con.execute(sql + where, part or ()):  # nosec B608
            n = dbm.load(r["norm_json"])
            n["uid"], n["source"] = r["uid"], r["source"]
            mem.recs[r["uid"]], mem.pos[r["uid"]] = _light(n), r["rowid"]


def _parts(uids, size=500):
    """Una lista larga en partes, para las consultas."""
    uids = list(uids)
    return [uids[i : i + size] for i in range(0, len(uids), size)]


def _normalize(con, mem, uids, rate, idx, log):
    """Normaliza esos avisos.

    Devuelve ({uid: ficha}, [(uid, dirty)] de los que leyó).
    """
    fresh, done = {}, []
    for part in _parts(uids):
        for r in con.execute(
            "SELECT rowid, uid, source, list_json, detail_json, norm_json, dirty, dev "
            f"FROM listings WHERE uid IN ({','.join('?' * len(part))})",  # nosec B608
            part,
        ):
            uid = r["uid"]
            done.append((uid, r["dirty"]))
            if r["dev"]:
                mem.skip.add(uid)
                continue
            if r["list_json"] is None and r["norm_json"]:
                # dado de baja hace días: queda lo mínimo para
                # reconocerlo (ver retirados.py)
                n = dbm.load(r["norm_json"])
                n["uid"], n["source"] = uid, r["source"]
                mem.recs[uid], mem.pos[uid] = _light(n), r["rowid"]
                continue
            try:
                lst, det = dbm.load(r["list_json"]) or {}, dbm.load(r["detail_json"])
                n = normalize(r["source"], lst, det, rate)
            except Exception as e:  # un aviso raro no debe frenar todo
                log(f"  ! no pude normalizar {uid}: {e}")
                if not r["norm_json"]:
                    continue
                n = dbm.load(r["norm_json"])
            if sin_etapa(r["source"], lst, det):
                mem.releer.add(uid)
            n["uid"], n["source"] = uid, r["source"]
            place_point(n, idx)
            fresh[uid] = n
            mem.recs[uid], mem.pos[uid] = _light(n), r["rowid"]
    return fresh, done


def _date(iso):
    try:
        return datetime.fromisoformat(str(iso)[:19])
    except ValueError:
        return None


def _relist(con, mem, rows):
    """Junta cada aviso vuelto a publicar con el que reemplaza.

    El nuevo hereda desde cuándo está y su historial de precios: no es
    un departamento nuevo, y si cuesta menos, bajó. En Cabaprop, que
    vuelve a cargar cientos de avisos por noche, también la ficha (es
    la misma, y bajarlas de nuevo lleva minutos). Devuelve los uids a
    los que se les copió.
    """
    since = (now() - timedelta(days=RELIST_DAYS)).isoformat()
    used = {r["prev"] for r in rows if r["prev"]}
    gone, texts = [], set()
    for r in rows:
        if r["active"] or (r["gone_at"] or "") < since or r["uid"] in used:
            continue
        n, first, last = mem.recs.get(r["uid"]), _date(r["first_seen"]), _date(r["gone_at"])
        if n and first and last and n["_tk"]:
            gone.append({**n, "_from": first, "_gone": last})
            texts.add((n["source"], n["_tk"]))
    fresh = []
    for r in rows:
        if not r["active"] or r["prev"] or (r["first_seen"] or "") < since:
            continue
        n, first = mem.recs.get(r["uid"]), _date(r["first_seen"])
        if n and first and (n["source"], n["_tk"]) in texts:
            fresh.append({**n, "_from": first})
    pairs = relisted(gone, fresh)
    copied = []
    for new, old in pairs.items():
        con.execute(
            "UPDATE listings SET prev=o.uid, first_seen=o.first_seen, first_run=o.first_run "
            "FROM (SELECT uid, first_seen, first_run FROM listings WHERE uid=?) o "
            "WHERE listings.uid=?",
            (old, new),
        )
        prices = con.execute(
            "SELECT day, price, currency FROM prices WHERE uid=? ORDER BY day", (old,)
        ).fetchall()
        first = con.execute(
            "SELECT day, price, currency FROM prices WHERE uid=? ORDER BY day LIMIT 1", (new,)
        ).fetchone()
        if first and prices and tuple(first)[1:] == tuple(prices[-1])[1:]:
            con.execute("DELETE FROM prices WHERE uid=? AND day=?", (new, first["day"]))
        con.executemany(
            "INSERT OR IGNORE INTO prices(uid, day, price, currency) VALUES(?,?,?,?)",
            [(new, *p) for p in prices],
        )
        if new.startswith("ca:"):
            copied += [new] * con.execute(
                "UPDATE listings SET detail_json=o.detail_json, detail_at=o.detail_at, "
                "det=o.det, dirty=dirty+1 "
                "FROM (SELECT detail_json, detail_at, det FROM listings WHERE uid=?) o "
                "WHERE listings.uid=? AND listings.detail_at IS NULL AND o.detail_at IS NOT NULL",
                (old, new),
            ).rowcount
    return copied, len(pairs)


def _successor(uid, rows):
    """El aviso activo que reemplazó a uno dado de baja (o None)."""
    after = {r["prev"]: r for r in rows if r["prev"]}
    for _ in range(50):
        r = after.get(uid)
        if not r or r["active"]:
            return r and r["uid"]
        uid = r["uid"]
    return None


LIGHT = (
    "SELECT rowid, uid, source, active, dirty, cluster, first_seen, gone_at, prev FROM listings"
)


def rebuild(con, log=print, mem=None):
    """Normaliza lo que cambió, ubica y agrupa los avisos.

    mem: lo que quedó de la vez anterior en esta misma búsqueda (ver
    Memory); sin eso se compara todo.
    """
    mem = mem if mem is not None else Memory()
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
    rate, key = dolar(con), (NORM_VERSION, idx.signature())
    if full or mem.key != key:
        mem.clear()
        mem.key, mem.rate = key, rate
        # El aviso de un emprendimiento no es un departamento (junta
        # datos de todas sus unidades): no va a la lista ni se junta con
        # otros avisos. Sus unidades son avisos aparte.
        mem.skip = {r[0] for r in con.execute("SELECT uid FROM listings WHERE dev=1")}
        if not full:
            _load(con, mem, None)
    rows = con.execute(LIGHT).fetchall()
    # los precios en pesos dependen del dólar
    pesos = rate != mem.rate or mem.grouper is None
    mem.rate = rate
    redo = [
        r["uid"]
        for r in rows
        if full
        or r["dirty"]
        or (r["uid"] not in mem.recs and r["uid"] not in mem.skip)
        or (pesos and mem.recs.get(r["uid"], {}).get("moneda") == "pesos")
    ]
    fresh, done = _normalize(con, mem, redo, rate, idx, log)
    exists = {r["uid"] for r in rows}
    for uid in [u for u in mem.recs if u not in exists or u in mem.skip]:
        del mem.recs[uid], mem.pos[uid]
    with dbm.tx(con):
        copied, again = _relist(con, mem, rows)
    if again:
        log(f"  Vueltos a publicar con otro número: {again} (siguen siendo los mismos avisos)")
        rows = con.execute(LIGHT).fetchall()
        more, extra = _normalize(con, mem, copied, rate, idx, log)
        fresh.update(more)
        done = [d for d in done if d[0] not in more] + extra
    recs = list(mem.recs.values())
    touched = set(fresh)
    if idx:
        touched |= drop_wildcards(recs)
        # los que no cambiaron ya se revisaron, salvo que haya más
        # direcciones ubicadas
        same = mem.located == len(cache)
        mem.located = len(cache)
        for n in [mem.recs[u] for u in touched] if same else recs:
            if check_point(n, idx, cache):
                touched.add(n["uid"])
            if n.get("lat") is None and "description" not in n:
                n["title"], n["description"] = _texts(con, fresh, n["uid"])
            if locate_by_address(n, idx, cache):
                touched.add(n["uid"])
    updates = _changed(con, mem, fresh, touched)
    active = {r["uid"] for r in rows if r["active"]} - mem.skip
    live = {mem.pos[u]: mem.recs[u] for u in active if u in mem.recs}
    if mem.grouper is None:
        mem.grouper = Grouper(live.items())
    else:
        known = mem.grouper.recs
        mem.grouper.drop([i for i in known if i not in live])
        mem.grouper.update(
            (i, n) for i, n in live.items() if n["uid"] in touched or i not in known
        )
    clusters = mem.grouper.groups()
    # los dados de baja con una marca (favorito, nota…) van con el aviso
    # que los reemplazó, o con el mismo departamento si sigue en otro
    # portal
    marked = {r[0] for r in con.execute("SELECT DISTINCT uid FROM marks")} & set(mem.recs)
    lost = []
    for uid in sorted(marked - active):
        now_is = _successor(uid, rows)
        if now_is in clusters:
            clusters[uid] = clusters[now_is]
        else:
            lost.append(mem.recs[uid])
    clusters.update(attach(lost, mem.grouper, clusters))
    moves = [
        (clusters.get(r["uid"], r["uid"]), r["uid"])
        for r in rows
        if r["uid"] in mem.recs and r["cluster"] != clusters.get(r["uid"], r["uid"])
    ]
    hidden = [
        (u,) for u in mem.skip & {r["uid"] for r in rows if r["dirty"] or r["cluster"] or full}
    ]
    with dbm.tx(con):
        con.executemany(
            "UPDATE listings SET norm_json=NULL, cluster=NULL, dirty=0 WHERE uid=?", hidden
        )
        con.executemany("UPDATE listings SET norm_json=? WHERE uid=?", updates)
        con.executemany("UPDATE listings SET stale=1 WHERE uid=?", [(u,) for u in mem.releer])
        mem.releer.clear()
        # si el aviso volvió a cambiar mientras se normalizaba, queda
        # marcado para la próxima
        con.executemany("UPDATE listings SET dirty=0 WHERE uid=? AND dirty=?", done)
        con.executemany("UPDATE listings SET cluster=? WHERE uid=?", moves)
        if updates or moves or full or hidden:
            dbm.meta_set(con, "data_version", now_iso())
        dbm.meta_set(con, "norm_version", NORM_VERSION)
        dbm.meta_set(con, "geo_ok", idx.signature())
    n_groups = len({clusters.get(u, u) for u in active})
    log(
        f"Fichas normalizadas: {len(fresh)} de {len(recs)}{' (todas)' if full else ''} · "
        f"activas: {len(active)} · departamentos únicos: {n_groups}"
    )
    return {
        "fichas": len(recs),
        "normalizadas": len(fresh),
        "activas": len(active),
        "unicos": n_groups,
    }


def _texts(con, fresh, uid):
    """El título y la descripción de un aviso."""
    if uid in fresh:
        return fresh[uid].get("title"), fresh[uid].get("description")
    n = dbm.load(con.execute("SELECT norm_json FROM listings WHERE uid=?", (uid,)).fetchone()[0])
    return n.get("title"), n.get("description")


def _changed(con, mem, fresh, touched):
    """Las fichas que hay que guardar: [(norm_json, uid)]."""
    out = []
    for part in _parts(touched):
        for uid, raw in con.execute(
            f"SELECT uid, norm_json FROM listings WHERE uid IN ({','.join('?' * len(part))})",  # nosec B608
            part,
        ):
            before = dbm.unpack(raw)
            n = fresh.get(uid) or json.loads(before)
            place = mem.recs[uid]
            for k in PLACE:
                n.pop(k, None)
                if k in place:
                    n[k] = place[k]
            for k in ("_ak", "_uk", "_tk"):
                n.pop(k, None)
            after = json.dumps(n, ensure_ascii=False)
            if after != before:
                out.append((dbm.pack("norm_json", uid, after), uid))
    return out


def needs_rebuild(con):
    """Dice si la normalización guardada es de otra versión."""
    return dbm.meta_get(con, "norm_version") != NORM_VERSION
