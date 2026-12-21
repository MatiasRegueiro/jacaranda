"""Lo que cambió en la lista desde las últimas publicaciones.

La lista entera pesa unos 7 MB y cambia un poco en cada búsqueda (los
nuevos, los que bajaron de precio, los que se dieron de baja). La
página ya tiene guardada la que leyó la última vez: con
lista-cambios.json.gz baja solo lo distinto y arma la nueva.

Cada publicación tiene un número (ver). lista-huellas.json.gz (solo
para el motor) anota, de cada departamento, una huella de su renglón y
en qué publicación cambió por última vez; lista-cambios.json.gz trae
los renglones que cambiaron en las últimas CAMBIOS_VERSIONES
publicaciones, cada uno con su número, y los que se sacaron. La página
sabe qué número tiene la suya por el sha del archivo (bases) y aplica
solo lo posterior; si la suya es más vieja, baja la lista entera.

Las direcciones de los avisos y de las fotos repiten mucho el
principio ("https://www.zonaprop.com.ar/propiedades/clasificado/"): va
una sola vez en "prefijos" y en cada dirección queda "3/resto".
"""

import hashlib
import json
from collections import Counter

CAMBIOS_VERSIONES = 10  # publicaciones que cubre lista-cambios.json.gz
PREFIJO_MIN = 200  # veces que tiene que repetirse un principio para ir a la tabla
PREFIJOS_MAX = 60


def huella(item):
    """Huella corta de un renglón (cambia si cambia cualquier dato)."""
    texto = json.dumps(item, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.blake2b(texto.encode("utf-8"), digest_size=6).hexdigest()


def _carpetas(url):
    """Carpetas de una dirección, de la más larga a la del dominio."""
    i = url.find("//")
    dominio = url.find("/", i + 2) if i >= 0 else -1
    if dominio < 0:
        return []
    out, j = [], url.rfind("/")
    while j >= dominio:
        out.append(url[: j + 1])
        j = url.rfind("/", 0, j)
    return out


def _direcciones(items):
    """Las direcciones de los avisos y el principio de las fotos."""
    for x in items:
        for s in x.get("s") or ():
            if s[1]:
                yield s[1]
        ph = x.get("ph") or ()
        yield from (ph[:1] if len(ph) > 1 and ph[0].endswith("/") else ph)


def tabla_de_prefijos(items, minimo=PREFIJO_MIN, maximo=PREFIJOS_MAX):
    """Los principios de dirección que más se repiten.

    Para cada dirección, la carpeta más larga que comparten al menos
    `minimo` direcciones; quedan las que más bytes ahorran.
    """
    urls = list(_direcciones(items))
    veces = Counter(c for u in urls for c in _carpetas(u))
    ahorro = Counter()
    for u in urls:
        mejor = next((c for c in _carpetas(u) if veces[c] >= minimo), None)
        if mejor:
            ahorro[mejor] += len(mejor)
    return [c for c, _ in ahorro.most_common(maximo)]


def _compactar(url, indice):
    for c in _carpetas(url):
        if c in indice:
            return f"{indice[c]}/{url[len(c) :]}"
    return url


def compactar(item, indice):
    """El renglón con las direcciones acortadas (uno nuevo).

    En las fotos con parte común solo se acorta esa parte (el primero);
    la página lo deshace igual (ver datos.js).
    """
    x = dict(item)
    if x.get("s"):
        x["s"] = [[s[0], _compactar(s[1], indice) if s[1] else s[1], *s[2:]] for s in x["s"]]
    ph = x.get("ph")
    if ph:
        if len(ph) > 1 and ph[0].endswith("/"):
            x["ph"] = [_compactar(ph[0], indice), *ph[1:]]
        else:
            x["ph"] = [_compactar(p, indice) for p in ph]
    return x


def calcular(items, entorno, previo=None, lista_previa=None, versiones=CAMBIOS_VERSIONES):
    """Las huellas nuevas y lo que cambió.

    previo: las huellas de la publicación anterior (o None);
    lista_previa: el sha del lista.json.gz publicado con ellas.
    Devuelve (huellas, cambios); cambios es None si no hay una
    publicación anterior con la que comparar.
    """
    previo = previo if isinstance(previo, dict) and isinstance(previo.get("ver"), int) else None
    ver = previo["ver"] + 1 if previo else 1
    viejas = previo.get("h", {}) if previo else {}
    h = {}
    for x in items:
        hx = huella(x)
        antes = viejas.get(x["id"])
        h[x["id"]] = [hx, antes[1]] if antes and antes[0] == hx else [hx, ver]
    desde = ver - versiones - 1  # las bases van de ver - versiones a ver - 1
    quitados = {i: v for i, v in (previo.get("q", {}) if previo else {}).items() if v > desde}
    quitados.update({i: ver for i in viejas if i not in h})
    for i in h:
        quitados.pop(i, None)
    he = huella(entorno)
    ent_antes = previo.get("e") if previo else None
    e = [he, ent_antes[1] if ent_antes and ent_antes[0] == he else ver]
    bases = {}
    if previo:
        bases = {v: s for v, s in previo.get("bases", {}).items() if int(v) > desde}
        if lista_previa:
            bases[str(previo["ver"])] = lista_previa
    huellas = {"ver": ver, "bases": bases, "h": h, "q": quitados, "e": e}
    if not bases:
        return huellas, None
    # lo que es igual en todas las bases no hace falta mandarlo
    piso = min(int(v) for v in bases)
    cambios = {
        "ver": ver,
        "n": len(items),
        "bases": {s: int(v) for v, s in bases.items()},
        "quita": sorted([v, i] for i, v in quitados.items() if v > piso),
        "pone": [[h[x["id"]][1], x] for x in items if h[x["id"]][1] > piso],
    }
    if e[1] > piso:
        cambios["entorno"] = [e[1], entorno]
    return huellas, cambios
