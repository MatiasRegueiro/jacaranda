"""La lista de departamentos que muestra la página.

Un elemento por departamento: los avisos del mismo departamento en
distintos portales van juntos, con los datos de todos combinados. La
publica publicar.py.
"""

import re
from collections import Counter, defaultdict
from datetime import date
from statistics import median_high

from . import db as dbm
from .common import SOURCES, fold
from .lugares import COMUNA_DE, LOCALIDADES, PARTIDOS, SHARED_LOCALITIES
from .normalizar.caracteristicas import FEATURES, dice_equipo

SRC_ORDER = {"zonaprop": 0, "argenprop": 1, "cabaprop": 2, "mercadolibre": 3}
SCALARS = [
    "title",
    "address",
    "barrio",
    "zona",
    "comuna",
    "lat",
    "lng",
    "ambientes",
    "dormitorios",
    "banos",
    "toilettes",
    "cocheras",
    "sup_cubierta",
    "sup_total",
    "antiguedad",
    "disposicion",
    "orientacion",
    "subtipo",
    "estado_obra",
    "posesion",
    "expensas_ars",
    "publisher",
]
# en la lista van por número (pesa menos)
FEAT_IDX = {k: str(i) for i, (k, *_) in enumerate(FEATURES)}


def rnd(v, d=0):
    """Redondea los decimales que no hacen falta.

    85000.0 → 85000; las coordenadas, a 6 decimales (~10 cm).
    """
    if not isinstance(v, float):
        return v
    return round(v) if d == 0 else round(v, d)


def common_prefix(strs):
    """Parte inicial que comparten todos los textos.

    Alcanza con comparar el menor y el mayor alfabéticamente.
    """
    a, b = min(strs), max(strs)
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    return a[:i]


def pack_photos(photos):
    """Manda una sola vez el principio que comparten las fotos.

    Queda ["https://.../720x532/", "1.jpg", "2.jpg"]; la página lo
    reconoce porque el primero termina en "/".
    """
    photos = [p.replace("?isFirstImage=true", "") for p in photos]
    if len(photos) < 2:
        return photos or None
    common = common_prefix(photos)
    common = common[: common.rfind("/") + 1]
    return [common] + [p[len(common) :] for p in photos] if len(common) > 20 else photos


def safe_url(url):
    """Deja pasar solo direcciones web (nada de "javascript:")."""
    return url if isinstance(url, str) and url.startswith(("https://", "http://")) else None


def completeness(n):
    """Cuántos datos trae una ficha.

    Sirve para tomar primero los datos de la más completa.
    """
    filled = sum(1 for k in SCALARS if n.get(k) not in (None, ""))
    return filled + len(n.get("features") or {}) * 0.2 + (3 if n.get("lat") else 0)


def merge_features(recs):
    """Características del departamento según todos los portales.

    Alcanza con que un portal lo diga (cada portal carga cosas
    distintas). Si un portal dice que sí y otro que no, queda "dudoso"
    (3) y no cuenta como que lo tiene. Con el aire no alcanza con un
    casillero tildado si otro aviso aclara que es la preinstalación.
    """
    feats = {}
    for _, n in recs:
        for k, v in (n.get("features") or {}).items():
            cur = feats.get(k)
            if cur is None:
                feats[k] = v
            elif {cur, v} == {1, -1} or cur == 3:
                feats[k] = 3
            elif v == 1 or (v == -1 and cur == 2):
                feats[k] = v
    if feats.get("aire_pre") and not any(dice_equipo(fold(n.get("description"))) for _, n in recs):
        feats.pop("aire", None)
    return feats


def price_drop(hist):
    """Cuánto bajó el último precio en dólares.

    (porcentaje, día, precio anterior), o None si no bajó.
    """
    h = [(d, p) for d, p, c in hist if (c or "").upper() in ("USD", "U$S") and p and p >= 1000]
    if len(h) < 2 or h[-1][1] >= h[-2][1]:
        return None
    prev = max(p for _, p in h[:-1])
    pct = (prev - h[-1][1]) / prev
    return (pct, h[-1][0], prev) if pct > 0.004 else None


def build(con, env=None, ficha=None):
    """Arma la lista.

    Devuelve (elementos, textos para buscar por palabra: {id: texto sin
    normalizar}). ficha: qué hacer con los avisos de cada departamento,
    (id, [(fila, normalizado, historial de precios), ...]): leer y
    descomprimir la base lleva segundos, y así se hace una sola vez.
    """
    rows = con.execute(
        "SELECT uid, source, url, norm_json, first_seen, first_run, cluster, active, gone_at FROM "
        "listings "
        "WHERE (active=1 OR uid IN (SELECT uid FROM marks)) AND norm_json IS NOT NULL "
        "ORDER BY rowid"
    ).fetchall()
    favs = {r[0] for r in con.execute("SELECT uid FROM marks WHERE fav=1")}
    hist = defaultdict(list)
    for r in con.execute("SELECT uid, day, price, currency FROM prices ORDER BY day"):
        hist[r["uid"]].append((r["day"], r["price"], r["currency"]))
    base = {s: dbm.meta_get(con, f"baseline_{s}") for s in SOURCES}
    groups = defaultdict(list)
    for r in rows:
        groups[r["cluster"] or r["uid"]].append(r)

    out, texts = [], {}
    for cid, members in groups.items():
        live = [r for r in members if r["active"]]
        gone = None
        if not live:  # ya no está publicado en ningún portal: solo se muestra si es un favorito
            if not any(r["uid"] in favs for r in members):
                continue
            live = members
            gone = max(r["gone_at"] or "" for r in members)[:10] or "?"
        norm = {r["uid"]: dbm.load(r["norm_json"]) for r in members}
        if ficha:
            ficha(cid, [(r, norm[r["uid"]], hist.get(r["uid"], ())) for r in members])
        recs = [(r, norm[r["uid"]]) for r in live]
        recs.sort(key=lambda x: (-completeness(x[1]), SRC_ORDER.get(x[0]["source"], 9)))
        # todos los avisos del grupo, también los dados de baja: las
        # marcas (favorito, nota) están en cualquiera
        uids = [r["uid"] for r, _ in recs] + [r["uid"] for r in members if r not in live]
        item = _item(cid, uids, recs, hist, base, gone)
        if env and item["la"] is not None:
            # ruido, inundación, boliches, delitos y plazas son de la
            # Ciudad (en Vicente López y San Isidro no hay datos); el
            # tren y las escuelas, de los dos lados
            item.update(env.at(item["la"], item["lo"], caba=bool(item.get("cm"))))
        out.append(item)
        m = recs[0][1]
        texts[cid] = " ".join(
            filter(
                None,
                [
                    m.get("title"),
                    m.get("address"),
                    m.get("barrio"),
                    m.get("zona"),
                    m.get("publisher"),
                    *(n.get("description") or "" for _, n in recs),
                ],
            )
        )
    canonical_zones(out)
    # sin datos vacíos
    out = [{k: v for k, v in it.items() if v is not None and v is not False} for it in out]
    return out, texts


# Palabras que no cambian una zona y abreviaturas comunes
ZONE_STOP = frozenset({"de", "del", "la", "las", "los", "el", "y"})
ZONE_ABBR = {"gral": "general", "pque": "parque", "sta": "santa"}


def zone_words(name):
    """Palabras de una zona, sin acentos ni orden ni relleno.

    "Microcentro / Centro" y "Centro / Microcentro" dan lo mismo.
    """
    ws = {ZONE_ABBR.get(w, w) for w in re.findall(r"[a-z0-9]+", fold(name))}
    return tuple(sorted(ws - ZONE_STOP))


def canonical_zones(items):
    """Una sola forma de escribir cada zona.

    - Con y sin tilde, mayúsculas u otro orden es la misma zona
      ("Árboris La Horqueta" y "Arboris La Horqueta").
    - Un barrio oficial escrito de otra forma ("San Cristobal", "Boca",
      "Pompeya", "Villa Gral. Mitre") es ese barrio, no una zona.
    - "Barrio Naón" y "Naón" son la misma zona.
    - El barrio pegado a una zona que ya existe y queda en ese barrio
      ("Palermo Las Cañitas", "Balvanera Once") es esa zona.
    Entre las formas de una misma zona queda la que tiene tildes y, si
    empatan, la más usada.
    """
    official = {zone_words(b): b for b in (*COMUNA_DE, *PARTIDOS)}
    variants, where = defaultdict(Counter), defaultdict(Counter)
    for it in items:
        if it.get("zo"):
            k = zone_words(it["zo"])
            variants[k][it["zo"]] += 1
            where[k][it.get("b")] += 1
    # "Barrio Naón" con "Naón" (solo si existen las dos)
    alias = {}
    for k in variants:
        if k and k[0] == "barrio" and k[1:] in variants:
            alias[k[1:]] = k
    for short, long in alias.items():
        variants[long].update(variants[short])
        where[long].update(where[short])

    def accents(z):
        return sum(1 for ch in z if ord(ch) > 127)

    best = {
        k: max(c, key=lambda z: (accents(z), c[z], z != z.lower(), z)) for k, c in variants.items()
    }

    def resolve(k):
        k = alias.get(k, k)
        if not k:
            return None
        if k in official:
            return official[k]
        hits = [b for ok, b in official.items() if set(k) <= set(ok)]
        if len(hits) == 1:
            return hits[0]
        for ok, b in official.items():
            rest = tuple(sorted(set(k) - set(ok)))
            rest = alias.get(rest, rest)
            if (
                set(ok) < set(k)
                and rest in best
                and rest not in official
                and where[rest].most_common(1)[0][0] == b
            ):
                return best[rest]
        return best[k]

    name = {k: resolve(k) for k in variants}
    for it in items:
        if it.get("zo"):
            it["zo"] = name[zone_words(it["zo"])]


# Lo que la dirección agrega y ya figura en la tarjeta: la ciudad, el
# país, el código postal, la comuna y el barrio
_CIUDAD = re.compile(
    r"(capital federal|c\.?a\.?b\.?a\.?|(cdad\.?|ciudad) (autonoma )?de buenos aires"
    r"|((provincia|pcia\.?) de )?buenos aires|gba( norte)?|argentina( 0)?|bs\.? ?as\.?"
    r"|comuna \d{1,2})"
)
_POSTAL = re.compile(r"^[a-z]\d{4}[a-z]{0,3}\b\s*")
_LUGARES = {
    fold(n)
    for n in [*COMUNA_DE, *PARTIDOS, *SHARED_LOCALITIES]
    + [loc for locs in LOCALIDADES.values() for loc in locs]
}


def _es_lugar(texto, lugares):
    """True si el pedazo de dirección es solo la ciudad o un barrio."""
    t = _POSTAL.sub("", fold(texto).strip(" .-/|"))
    partes = [p.strip(" .") for p in re.split(r"\s*[-/|]\s*", t)]
    return all(not p or _CIUDAD.fullmatch(p) or p in lugares for p in partes)


def short_address(addr, barrio=None, zona=None):
    """La dirección para mostrar, sin la ciudad ni el barrio.

    "Luis Viale 717, C1416 Villa Crespo, Cdad. Autónoma de Buenos
    Aires" → "Luis Viale 717".
    """
    if not addr:
        return None
    propios = {fold(barrio), fold(zona)} - {""}
    lugares = _LUGARES | propios
    partes = [p.strip() for p in str(addr).split(",")]
    # (la primera puede ser una calle con nombre de barrio: "Saavedra")
    partes = [p for i, p in enumerate(partes) if p and not _es_lugar(p, lugares if i else propios)]
    if not partes:
        return None
    # "Hidalgo al 1700 Villa Crespo Caba" → "Hidalgo al 1700"
    words = partes[-1].split()
    cambio = True
    while cambio and len(words) > 1:
        cambio = False
        for k in range(min(4, len(words) - 1), 0, -1):
            head, tail = words[:-k], " ".join(words[-k:])
            sep = head[-1][-1] in "-/|," or tail[0] in "-/|"
            ciudad = _CIUDAD.fullmatch(_POSTAL.sub("", fold(tail).strip(" .-/|")))
            if _es_lugar(tail, lugares) and (ciudad or sep or head[-1][-1].isdigit()):
                words, cambio = head, True
                break
    partes[-1] = " ".join(words).rstrip(" -/|,")
    out = ", ".join(p for p in partes if p)
    return out if re.search(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]{2}", out) else None


# Lo que dice que es el título del aviso y no una dirección: hay
# inmobiliarias que lo cargan en el casillero de la dirección
_TITULO = re.compile(
    r"\b(en venta|venta|vendo|vende|monoamb\w*|mono ?ambientes?|ambientes?|amb|estrenar|duen[oa]"
    r"|dormitorios?|dorm|balcon|parrilla|cochera|oportunidad|excelente|excepc\w*|hermoso|amplio"
    r"|luminoso|amoblado|reciclado|apto|credito|financiacion|emprendimiento|inversor(?:es)?"
    r"|inversion|amenities|frente|contrafrente"
    r"|(?:departamento|depto|dpto)s?(?= (?:en|de|mono)\b))\b"
)
_SEPARA = re.compile(r"\s+[-–—|*]\s*|\s*[-–—|*]\s+|,\s+|(?<=\w{4})\.\s+|:\s+|\s*[()]\s*")
_CON_ALTURA = re.compile(
    r"^(?!(?:uf|unidad|piso|depto|dpto)\b)(?:[^\W\d]|\d{1,2} de )[^,]*?"
    r"\s(?:al\s+)?\d{2,5}\b(?! ?(?:m2|m²|mts))",
    re.IGNORECASE,
)
_TRATO = re.compile(r"(av|avda|avenida|pte|gral|dr|cnel|tte|ing|pje)\.?")
_ENTRE = re.compile(r"\s*[.,]?\s+(?:entre|e/)\s.*$", re.IGNORECASE)


def clean_address(addr):
    """Solo la dirección, si trae también otra cosa.

    "Monoambiente en Venta, Juncal 2100" → "Juncal 2100"; "PEREZ, ROQUE
    3100. Entre Ibera y Tamborini" → "ROQUE PEREZ 3100". None si es el
    título del aviso, sin ninguna calle.
    """
    addr = re.sub(r"\s+", " ", str(addr or "")).strip()
    # el nombre después del apellido, como en las guías de calles
    m = re.match(r"([^,\d]+), ([^,\d]+?)((?: al)? \d+)\b", addr)
    if m and not re.search(r"[a-z]", m[1] + m[2]) and not _TITULO.search(fold(m[1] + " " + m[2])):
        nombre = "AV." if fold(m[2]).strip(" .") in ("av", "avda", "avenida") else m[2]
        orden = (m[1], nombre) if _TRATO.fullmatch(fold(m[1])) else (nombre, m[1])
        addr = f"{' '.join(orden)}{m[3]}{addr[m.end() :]}"
    # las calles de los costados sobran si dice la altura
    corta = _ENTRE.sub("", addr)
    if re.search(r"\d{2}", corta):
        addr = corta
    if not _TITULO.search(fold(addr)):
        return addr or None
    partes = [p.strip(" .") for p in _SEPARA.split(addr)]
    for p in partes:
        # "Departamento en Libertad al 1100" → "Libertad al 1100"
        calle = re.split(r"\b(?:en|calle)\s+", p, flags=re.IGNORECASE)[-1]
        if _CON_ALTURA.match(calle) and not (
            _TITULO.search(fold(calle)) or _CIUDAD.search(fold(calle))
        ):
            return calle
    partes = [p for p in partes if p and not _TITULO.search(fold(p))]
    # "Guatemala 4500 Piso 8 con Balcon" → "Guatemala 4500 Piso 8"
    m = re.match(_CON_ALTURA.pattern + r"(?:,? piso \d+)?", addr, re.IGNORECASE)
    if m and not _TITULO.search(fold(m[0])):
        return m[0]
    # una esquina: "Coronel Diaz y Av. Santa Fe - 2 amb"
    return next((p for p in partes if re.search(r"\w{3} (?:y|esq\.?|esquina) \w{3}", p)), None)


# La dirección ya dice el piso ("Defensa 300, Piso 2", "Salta 910 3A")
_CON_PISO = re.compile(r"\b(?:piso|pb|planta baja|uf|dto|depto|dpto)\b|[°º]|\d\s+\d{1,2} ?[a-z]?$")


def _unidad(recs, address):
    """El piso (y departamento), si los avisos coinciden: "3° B".

    None si la dirección ya lo dice. Uno puede decir solo el piso y otro
    también la letra: vale el más completo.
    """
    if address and _CON_PISO.search(fold(address)):
        return None
    dichas = sorted({n["unidad"] for _, n in recs if n.get("unidad")}, key=len)
    if not dichas or any(d.split()[0] != dichas[-1].split()[0] for d in dichas):
        return None
    if len({d for d in dichas if " " in d}) > 1:
        return dichas[-1].split()[0]
    return dichas[-1]


def _metros(recs, sc, st):
    """Los metros cubiertos y totales que van juntos.

    Cada uno sale del primer aviso que lo dice: en uno pueden ser 65
    cubiertos y en el de otro portal 63 en total. Si la diferencia es
    por el redondeo, valen los cubiertos; si no, los dos de un mismo
    aviso; y si ninguno dice los dos, no se sabe el total.
    """
    if not sc or not st or sc <= st:
        return sc, st
    if sc <= st * 1.05:
        return sc, sc
    pairs = [(n.get("sup_cubierta"), n.get("sup_total")) for _, n in recs]
    return next(((c, t) for c, t in pairs if c and t and c <= t), (sc, None))


def _item(cid, uids, recs, hist, base, gone):
    """Un departamento para la página, con claves cortas.

    La página completa las claves al recibirlas.
    """

    def pick(k, among):
        return next((n[k] for n in among if n.get(k) not in (None, "")), None)

    m = {k: pick(k, [n for _, n in recs]) for k in SCALARS}
    # si no coinciden en los ambientes, los que dicen más portales (o el
    # mayor: Argenprop pone 1 cuando no se cargaron)
    votes = Counter(n["ambientes"] for _, n in recs if n.get("ambientes"))
    if len(votes) > 1:
        m["ambientes"] = max(votes, key=lambda k: (votes[k], k))
        agree = [n for _, n in recs if n.get("ambientes") == m["ambientes"]]
        m["dormitorios"], m["subtipo"] = pick("dormitorios", agree), pick("subtipo", agree)
    # la fecha de entrega, de un aviso que diga el mes
    entregas = [n["posesion"] for _, n in recs if n.get("posesion")]
    m["posesion"] = next((e for e in entregas if " " in e), m["posesion"])
    # Un edificio en obra no tiene años: si un aviso dice que está en
    # construcción, o la descripción da una entrega, manda eso sobre el
    # "1 año" de otro portal
    if (m.get("antiguedad") or 0) <= 1:
        obra = next(
            (
                n["estado_obra"]
                for _, n in recs
                if n.get("estado_obra") in ("En pozo", "En construcción")
            ),
            None,
        )
        if obra:
            m["estado_obra"], m["antiguedad"] = obra, 0
        elif m.get("estado_obra") == "Terminado" and any(n.get("obra_desc") for _, n in recs):
            m["antiguedad"] = 0
    feats = merge_features(recs)
    srcs, prices, drops = [], [], []
    for r, n in recs:
        pu = n.get("price_usd")
        cur = "USD" if pu else (n.get("currency") or "")
        srcs.append([r["source"], safe_url(r["url"]), rnd(pu or n.get("price")), cur])
        if pu:
            only_anticipo = n.get("anticipo_usd") and pu == n["anticipo_usd"]
            # gana un precio publicado completo; después un total
            # estimado; último, uno que es solo el anticipo
            prices.append((2 if only_anticipo else 1 if n.get("total_estimado") else 0, pu, n))
        if d := price_drop(hist.get(r["uid"], [])):
            drops.append((pu, d))
    best = min(prices, key=lambda x: (x[0], x[1])) if prices else None
    price, pn = (best[1], best[2]) if best else (None, {})
    # la baja, si es del precio que se muestra: uno que bajó de 90.000 a
    # 87.000 cuando en otro portal siempre estuvo a 82.000 no bajó
    drop = max((d for pu, d in drops if pu == price), default=None)
    sin_total = bool(best and best[0] == 2)
    aq = None
    if pn.get("anticipo_usd"):  # el aviso publica solo el anticipo de un pozo
        aq = [pn["anticipo_usd"], "" if sin_total else ("e" if pn.get("total_estimado") else "t")]
        if pn.get("anticipo_plan"):  # "+ 24 cuotas de USD 5.400"
            aq.append(pn["anticipo_plan"])
    ventas = {n.get("estado_venta") for _, n in recs}
    m["sup_cubierta"], m["sup_total"] = _metros(recs, m.get("sup_cubierta"), m.get("sup_total"))
    sup = m.get("sup_cubierta") or m.get("sup_total")
    # las primeras fotos para la tarjeta; el detalle pide todas aparte.
    # Las de Mercado Libre, solo si no hay otras: a veces las rechaza
    photos = []
    for _, n in sorted(recs, key=lambda rn: rn[0]["source"] == "mercadolibre"):
        for p in n.get("photos") or []:
            if safe_url(p) and p not in photos and len(photos) < 4:
                photos.append(p)
    pub = min((n.get("published_at") for _, n in recs if n.get("published_at")), default=None)
    first = min(r["first_seen"] for r, _ in recs)
    # si ya se lo conocía, se publicó antes de lo que dice el portal
    # (volvieron a cargar el aviso, o la fecha es aproximada)
    if pub and pub[:10] > first[:10]:
        pub = first
    is_new = is_new_dept(recs, base, pub, first)
    a_estrenar = m.get("estado_obra") == "Terminado" and m.get("antiguedad") == 0
    # El punto del mapa, en este orden: el que da un portal; uno ubicado
    # por la dirección; uno del portal que cae lejos del barrio de su
    # aviso y falta confirmar con la dirección. Uno ubicado por la
    # dirección de un aviso que no dice el barrio no vale si otro lo
    # dice (se buscó en la Ciudad y podía ser de un partido). El barrio,
    # el de ese mismo punto.
    said = any(n.get("barrio_aviso") for _, n in recs)
    spots = [
        n
        for _, n in recs
        if n.get("lat") is not None
        and (not n.get("coord_aprox") or n.get("barrio_aviso") or not said)
    ]
    located = min(
        spots,
        key=lambda n: 2 if n.get("coord_check") else 1 if n.get("coord_aprox") else 0,
        default={},
    )
    # las expensas que dicen más portales (Salta 500: $ 4.000 en uno y
    # $ 95.000 en otros dos)
    exps = [n["expensas_ars"] for _, n in recs if n.get("expensas_ars")]
    if located.get("barrio_geo"):
        m["barrio"], m["comuna"] = located.get("barrio"), located.get("comuna")
    # la del aviso más completo que traiga una (y no solo el título)
    address = next(filter(None, (clean_address(n.get("address")) for _, n in recs)), None)
    address = short_address(address, m.get("barrio"), m.get("zona"))
    return {
        "id": cid,
        "u": uids if uids != [cid] else None,
        "s": srcs,
        "t": m.get("title") or "",
        "p": rnd(price),
        "pc": None if price else (srcs[0][2], srcs[0][3]),
        "ex": median_high(exps) if exps else None,
        "b": m.get("barrio"),
        "zo": m.get("zona"),
        "cm": m.get("comuna"),
        "a": address,
        "un": _unidad(recs, address),
        "la": rnd(located.get("lat"), 6),
        "lo": rnd(located.get("lng"), 6),
        "am": m.get("ambientes"),
        "do": m.get("dormitorios"),
        "ba": m.get("banos"),
        "to": m.get("toilettes"),
        "co": m.get("cocheras"),
        "sc": m.get("sup_cubierta"),
        "st": m.get("sup_total"),
        "an": m.get("antiguedad"),
        "di": m.get("disposicion"),
        "or": m.get("orientacion"),
        "su": m.get("subtipo"),
        "eo": m.get("estado_obra"),
        "po": m.get("posesion"),
        # dice "a estrenar" pero la descripción habla de pozo o de una
        # entrega futura
        "ob": next((n["obra_desc"] for _, n in recs if n.get("obra_desc")), None)
        if a_estrenar
        else None,
        "f": {FEAT_IDX[k]: v for k, v in feats.items() if k in FEAT_IDX} or None,
        "ph": pack_photos(photos),
        "pu": pub[:10] if pub else None,
        "ft": first,
        "nw": is_new,
        "m2": round(price / sup) if price and sup and not sin_total else None,
        "aq": aq,
        "mo": pn.get("moneda"),
        "ars": pn.get("price_ars"),
        "ev": "Vendido"
        if "Vendido" in ventas
        else ("Reservado" if "Reservado" in ventas else None),
        "alq": any(n.get("alquiler") for _, n in recs) or None,
        "ot": next((n["otra_cosa"] for _, n in recs if n.get("otra_cosa")), None),
        "dr": round(drop[0] * 100, 1) if drop else None,
        "pp": rnd(drop[2]) if drop else None,
        "ca": bool(located.get("coord_aprox")),  # ubicado por la dirección
        "gn": gone,  # ya no está publicado (fecha en que se dio de baja)
    }


NEW_MAX_AGE = 7  # días entre que se publicó y que Jacarandá lo encontró


def is_new_dept(recs, base, pub, first):
    """Dice si un departamento es nuevo de verdad.

    Lo es si ningún portal lo tenía antes de la primera búsqueda
    completa (que un portal más lo publique no lo hace nuevo) y, cuando
    un portal informa la fecha de publicación, si se publicó hace poco:
    uno publicado hace un mes que Jacarandá recién encuentra no es una
    novedad.
    """
    if not all(
        base.get(r["source"]) is not None and (r["first_run"] or 0) > base[r["source"]]
        for r, _ in recs
    ):
        return False
    if pub:
        try:
            age = date.fromisoformat(first[:10]) - date.fromisoformat(pub[:10])
        except ValueError:
            return True
        return age.days <= NEW_MAX_AGE
    return True
