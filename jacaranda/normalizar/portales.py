"""Lo que manda cada portal, a un mismo diccionario.

Cada función recibe el aviso del listado y su ficha, y devuelve el
diccionario base y la lista de «textos de características».
"""

import re

from ..common import fold
from ..lugares import SHARED_LOCALITIES, partido_locality
from .disposicion import norm_disposicion, norm_orientacion
from .texto import num

CABAPROP_BARRIOS = {
    1: "Abasto",
    2: "Agronomía",
    3: "Almagro",
    4: "Almagro Norte",
    5: "Almagro Sur",
    6: "Balvanera",
    7: "Balvanera Congreso",
    8: "Balvanera Once",
    9: "Barracas",
    10: "Barrio Norte",
    11: "Barrio Norte La Isla",
    12: "Barrio Norte Parque Las Heras",
    13: "Barrio Norte Recoleta",
    14: "Belgrano",
    15: "Belgrano Barrancas",
    16: "Belgrano C",
    17: "Belgrano La Imprenta",
    18: "Belgrano R",
    19: "Boedo",
    20: "Caballito",
    21: "Caballito Barrio Inglés",
    22: "Caballito Cid Campeador",
    23: "Caballito Norte",
    24: "Caballito Parque Rivadavia",
    25: "Caballito Primera Junta",
    26: "Caballito Sur",
    27: "Chacarita",
    28: "Coghlan",
    29: "Colegiales",
    30: "Constitución",
    31: "Flores",
    32: "Flores Norte",
    33: "Flores Sur",
    34: "Floresta",
    35: "Floresta Norte",
    36: "Floresta Sur",
    37: "La Boca",
    38: "La Paternal",
    39: "Liniers",
    40: "Mataderos",
    41: "Microcentro / Centro",
    42: "Monserrat",
    43: "Monte Castro",
    44: "Nuñez",
    45: "Nuñez Lomas",
    46: "Nuñez River",
    47: "Palermo",
    48: "Palermo Botánico",
    49: "Palermo Boulevard",
    50: "Palermo Chico",
    51: "Palermo Hollywood",
    52: "Palermo Las Cañitas",
    53: "Palermo Pacífico",
    54: "Palermo Plaza Italia",
    55: "Palermo Soho",
    56: "Palermo Viejo",
    57: "Parque Avellaneda",
    58: "Parque Centenario",
    59: "Parque Chacabuco",
    60: "Parque Chas",
    61: "Parque Patricios",
    62: "Pompeya",
    63: "Primera Junta",
    64: "Puerto Madero",
    65: "Retiro",
    66: "Retiro Catalinas",
    67: "Retiro Plaza San Martín",
    68: "Saavedra",
    69: "San Cristóbal",
    70: "San Nicolás",
    71: "San Nicolás Tribunales",
    72: "San Telmo",
    73: "Vélez Sarsfield",
    74: "Versalles",
    75: "Villa Crespo",
    76: "Villa del Parque",
    77: "Villa Devoto",
    78: "Villa General Mitre",
    79: "Villa Lugano",
    80: "Villa Luro",
    81: "Villa Ortúzar",
    82: "Villa Pueyrredón",
    83: "Villa Real",
    84: "Villa Riachuelo",
    85: "Villa Santa Rita",
    86: "Villa Soldati",
    87: "Villa Urquiza",
    88: "Recoleta",
}


def _photos(*lists):
    out = []
    for lst in lists:
        for p in lst or []:
            if p and p not in out:
                out.append(p)
    return out


def _from_zonaprop(lst, det):
    r = {}
    src = dict(lst)
    if det:  # la ficha manda sobre el listado, salvo el precio (el listado es más nuevo)
        src.update(
            {
                k: v
                for k, v in det.items()
                if v not in (None, "", [], {}) and k not in ("price", "currency", "ok")
            }
        )
    r.update(
        {k: src.get(k) for k in ("title", "address", "lat", "lng", "publisher", "published_at")}
    )
    r["description"] = src.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    exp, expc = lst.get("expensas"), lst.get("expensas_currency")
    r["expensas_ars"] = exp if exp and (expc in (None, "$", "ARS")) else None
    # De lo más chico a lo más grande: ["Palermo Soho", "Palermo",
    # "Capital Federal", "Argentina"] u ["Olivos", "Vicente López",
    # "GBA Norte", "Argentina"]
    chain = src.get("loc_chain") or []
    barrio_raw = sub_raw = gba = None
    top = next((x for x in chain if x == "Capital Federal" or x.startswith("GBA")), None)
    if top:
        gba = top != "Capital Federal"
        i = chain.index(top)
        if i >= 1:
            barrio_raw = chain[i - 1]
        if i >= 2:
            sub_raw = chain[i - 2]
    elif chain:
        barrio_raw = chain[0]
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = barrio_raw, sub_raw, gba
    for k in (
        "ambientes",
        "dormitorios",
        "banos",
        "toilettes",
        "cocheras",
        "sup_total",
        "sup_cubierta",
    ):
        r[k] = src.get(k)
    r["_antig_raw"] = src.get("antiguedad_raw")
    r["disposicion"] = norm_disposicion(src.get("disposicion"))
    r["orientacion"] = norm_orientacion(src.get("orientacion"))
    lum = fold(src.get("luminosidad"))
    r["_lum"] = None if not lum else "poco" not in lum
    r["photos"] = _photos(det.get("photos") if det else None, lst.get("photos"))
    r["reserved"] = bool(src.get("reserved"))
    flags = list(dict.fromkeys((lst.get("flags") or []) + ((det or {}).get("flags") or [])))
    texts = [t.split("»", 1)[-1].strip() for t in (src.get("features") or [])] + flags
    r["_flags"] = flags
    r["_kind"] = lst.get("kind")
    return r, texts


_AP_KEYS = {
    "cant. ambientes": "ambientes",
    "ambientes": "ambientes",
    "cant. dormitorios": "dormitorios",
    "dormitorios": "dormitorios",
    "cant. banos": "banos",
    "banos": "banos",
    "cant. toilettes": "toilettes",
    "toilettes": "toilettes",
    "toilette": "toilettes",
    "cant. cocheras": "cocheras",
    "cocheras": "cocheras",
    "cochera": "cocheras",
    "antiguedad": "_antig_raw",
    "disposicion": "disposicion",
    "orientacion": "orientacion",
    "expensas": "expensas",
    "sup. cubierta": "sup_cubierta",
    "sup. total": "sup_total",
    "tipo de unidad": "_tipo_unidad",
    "estado": "_estado",
}


_EN_OBRA = re.compile(r"^en (?:pozo|construcc)")


def _obra_argenprop(lst, det):
    """Si Argenprop lo da en obra: "En pozo", "En construcción" o None.

    Lo dicen la tarjeta del listado, que es lo más nuevo, y el
    encabezado de la ficha. Más abajo, la misma ficha suele decir
    "Antigüedad: A estrenar".
    """
    dichos = list(lst.get("card_features") or [])
    if not lst.get("antiguedad_raw"):
        dichos += [m.get("t") or "" for m in (det or {}).get("main") or []]
    return next((t for t in dichos if _EN_OBRA.search(fold(t))), None)


def sin_etapa(source, lst, det):
    """Una ficha leída antes de que se guardara cuándo se entrega."""
    return bool(source == "argenprop" and det and "etapa" not in det and _obra_argenprop(lst, det))


def _from_argenprop(lst, det):
    r = {k: lst.get(k) for k in ("title", "address", "publisher")}
    det = det or {}
    r["description"] = det.get("description") or lst.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = lst.get("expensas") if lst.get("expensas_currency") != "USD" else None
    for k in (
        "ambientes",
        "dormitorios",
        "banos",
        "toilettes",
        "cocheras",
        "sup_total",
        "sup_cubierta",
    ):
        r[k] = lst.get(k)
    r["_antig_raw"] = lst.get("antiguedad_raw")
    for t in lst.get("card_features") or []:
        if not r.get("disposicion") and norm_disposicion(t):
            r["disposicion"] = t
    texts = []
    for items in (det.get("sections") or {}).values():
        for it in items or []:
            if ":" in it:
                key, val = it.split(":", 1)
                kk = _AP_KEYS.get(fold(key).strip())
                if kk:
                    val = val.strip()
                    if kk in (
                        "disposicion",
                        "orientacion",
                        "_tipo_unidad",
                        "_estado",
                        "_antig_raw",
                    ):
                        r[kk] = val
                    elif kk == "expensas":
                        if "usd" not in fold(val):
                            r["expensas_ars"] = num(val)
                    else:
                        r[kk] = num(val)
                    if kk == "_estado":
                        texts.append(val)
                    continue
            texts.append(it)
    for m in det.get("main") or []:
        t, title = m.get("t") or "", fold(m.get("title") or "")
        if title.startswith("antig") and not r.get("_antig_raw"):
            r["_antig_raw"] = t
        elif title.startswith("orient") and not r.get("orientacion"):
            r["orientacion"] = t
        elif title.startswith("dispos") and not r.get("disposicion"):
            r["disposicion"] = t
        elif title.startswith("cochera"):
            r["cocheras"] = r.get("cocheras") or num(t) or 1
        elif title:
            texts.append(m.get("title"))
    if obra := _obra_argenprop(lst, det):
        r["_antig_raw"] = obra
        # la etapa del emprendimiento: "En pozo | Enero 2029"
        r["_flags"] = [(det.get("etapa") or "").split("|")[-1]]
    r["disposicion"] = norm_disposicion(r.get("disposicion"))
    r["orientacion"] = norm_orientacion(r.get("orientacion"))
    if det.get("address"):
        r["address"] = det["address"]
    elif r.get("address") and "," in r["address"]:
        r["address"] = r["address"].split(",")[0].strip()
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    # Migas de la ficha: [..., "CABA", "Palermo", título] o [...,
    # "Buenos Aires", "Partido de San Isidro", "Martínez", título]
    crumbs = det.get("crumbs") or []
    barrio_raw = sub_raw = gba = None
    region = det.get("ld_region")
    gba_at = next((i for i, c in enumerate(crumbs) if fold(c).startswith("partido de ")), None)
    if "CABA" in crumbs:
        gba = False
        rest = list(crumbs[len(crumbs) - 1 - crumbs[::-1].index("CABA") + 1 :])
        rest = list(dict.fromkeys(rest))
        if rest:
            barrio_raw = rest[0]
        if region and barrio_raw and fold(region) != fold(barrio_raw):
            sub_raw = region
    elif gba_at is not None:
        gba = True
        barrio_raw = crumbs[gba_at]
        rest = crumbs[gba_at + 1 : -1]  # sin el título del aviso
        sub_raw = rest[0] if rest else region
    if not barrio_raw:
        addr = lst.get("address") or ""
        barrio_raw = addr.split(",")[-1].strip() if "," in addr else region
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = barrio_raw, sub_raw, gba
    own = [p for p in (lst.get("photos") or []) if not re.search(r"static-content/[^/]+_a/", p)]
    # "gallery": fotos de la ficha, versión corregida del extractor
    r["photos"] = _photos(det.get("gallery"), own)
    texts += lst.get("card_features") or []
    return r, texts


def _from_cabaprop(lst, det):
    det = det or {}
    r = {k: lst.get(k) for k in ("title", "address", "publisher", "published_at", "description")}
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = (
        lst.get("expensas") if lst.get("expensas_currency") in (None, "ARS") else None
    )
    for k in ("ambientes", "dormitorios", "banos", "cocheras", "sup_total", "sup_cubierta"):
        r[k] = lst.get(k)
    if r.get("cocheras") == 0:
        r["cocheras"] = None  # Cabaprop pone 0 por defecto: no es un dato confiable
    r["toilettes"] = det.get("toilettes")
    ant = num(det.get("antiquity"))
    if ant == 0 and not re.search(
        r"estrenar|pozo|construcc|entrega|primer uso|nuevo",
        fold((lst.get("title") or "") + " " + (lst.get("description") or "")),
    ):
        ant = None  # Cabaprop pone 0 cuando no se cargó la antigüedad
    r["_antig_raw"] = str(int(ant)) if ant is not None else None
    sf = det.get("surfaces") or {}
    r["sup_total"] = r.get("sup_total") or sf.get("total")
    r["sup_cubierta"] = r.get("sup_cubierta") or sf.get("covered")
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    name = CABAPROP_BARRIOS.get(lst.get("cp_barrio_id"))
    r["_barrio_raw"], r["_sub_raw"], r["_gba"] = name, None, False
    texts = list(det.get("extras") or [])
    disp = None
    for g in det.get("extraGroups") or []:
        title = fold(g.get("title"))
        for it in g.get("items") or []:
            if title.startswith(("vista", "disposic")):
                disp = disp or norm_disposicion(it)
            texts.append(it)
    if det.get("aptCredito") is True:
        texts.append("Apto crédito")
    if det.get("aptProfesional") is True:
        texts.append("Apto profesional")
    if det.get("aptMascota") is True:
        texts.append("Permite mascotas")
    if det.get("accessible") is True:
        texts.append("Acceso para personas con movilidad reducida")
    r["disposicion"] = disp
    r["orientacion"] = None
    r["photos"] = lst.get("photos") or []
    return r, texts


_ML_KEYS = {
    "ambientes": "ambientes",
    "dormitorios": "dormitorios",
    "banos": "banos",
    "toilettes": "toilettes",
    "cocheras": "cocheras",
    "superficie total": "sup_total",
    "superficie cubierta": "sup_cubierta",
    "antiguedad": "_antig_raw",
    "disposicion": "disposicion",
    "orientacion": "orientacion",
    "tipo de departamento": "_tipo_unidad",
    "expensas": "expensas",
}


def _from_mercadolibre(lst, det):
    det = det or {}
    r = {k: lst.get(k) for k in ("title", "publisher")}
    # aproximada ("Publicado hace 4 meses"); el listado no la trae
    r["published_at"] = det.get("published_at")
    r["description"] = det.get("description")
    r["price"], r["currency"] = lst.get("price"), lst.get("currency")
    r["expensas_ars"] = None
    for k in ("ambientes", "dormitorios", "banos", "sup_total", "sup_cubierta"):
        r[k] = lst.get(k)
    texts = list(det.get("features") or [])
    for key, val in (det.get("specs") or {}).items():
        kk = _ML_KEYS.get(fold(key).strip())
        if not kk:
            continue
        if kk == "expensas":
            if "usd" not in fold(val):
                r["expensas_ars"] = num(val)
        elif kk in ("disposicion", "orientacion", "_tipo_unidad", "_antig_raw"):
            r[kk] = val
        else:
            r[kk] = num(val)
    if r.get("cocheras") == 0:
        r["cocheras"] = None  # Mercado Libre pone 0 cuando no se cargó
    if r.get("dormitorios") == 0 and (r.get("ambientes") or 0) > 1:
        r["dormitorios"] = None
    r["disposicion"] = norm_disposicion(r.get("disposicion"))
    r["orientacion"] = norm_orientacion(r.get("orientacion"))
    # Ubicación del listado: "Calle 123, Palermo, Capital Federal" o
    # "Calle 123, Martínez, San Isidro, Bs.As. G.B.A. Norte" (a veces
    # sin la calle o sin la localidad)
    parts = lst.get("ml_loc") or []
    gba = bool(parts) and bool(re.search(r"g\.?\s?b\.?\s?a", fold(parts[-1])))
    addr = det.get("address") or lst.get("address") or ""
    if gba:
        # "Maipú 200, Florida": la localidad ya va en la zona
        street = re.compile(r"\d|\sy\s", re.IGNORECASE)  # calle y altura, o una esquina
        addr = addr.split(",")[0] if street.search(addr.split(",")[0]) else ""
        if not addr and len(parts) >= 3 and street.search(parts[0]):
            addr = parts[0]
    r["address"] = (
        re.sub(
            r",\s*(capital federal|caba|ciudad autonoma.*)$", "", addr, flags=re.IGNORECASE
        ).strip()
        or None
    )
    if r["address"]:
        r["address"] = re.sub(r"\s{2,}", " ", r["address"])
    r["lat"], r["lng"] = det.get("lat"), det.get("lng")
    if gba:
        sub = parts[-3] if len(parts) >= 4 else None
        if sub is None and len(parts) == 3 and not street.search(parts[0]):
            sub = parts[0]
        # a veces la inmobiliaria mete otra cosa en ese lugar ("Entre
        # Yrigoyen e Italia", "Argentina"): solo vale una localidad
        if sub and not partido_locality(sub)[0] and fold(sub) not in map(fold, SHARED_LOCALITIES):
            sub = None
        r["_barrio_raw"], r["_sub_raw"], r["_gba"] = parts[-2], sub, True
    else:
        r["_barrio_raw"], r["_sub_raw"] = lst.get("ml_barrio"), None
        r["_gba"] = False if parts else None
    r["photos"] = _photos(det.get("gallery"), lst.get("photos"))
    return r, texts


PORTALES = {
    "zonaprop": _from_zonaprop,
    "argenprop": _from_argenprop,
    "cabaprop": _from_cabaprop,
    "mercadolibre": _from_mercadolibre,
}
