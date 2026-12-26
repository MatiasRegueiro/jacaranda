"""Lo que cambió desde la última vez que se publicó todo.

Lo publicado pesa unos 55 MB (la lista, 7; las palabras para buscar, 4;
las fichas, 40) y en cada búsqueda cambia un poco: los nuevos, los que
bajaron de precio, los que se dieron de baja. Una vez por día se
publican la lista y las palabras enteras (la base); las demás, solo lo
que cambió desde la base, en archivos aparte: así se publica en segundos
y la página, que ya tiene guardada la lista de la última vez, baja solo
lo distinto. Las fichas enteras, que son 64 archivos, se suben recién
cuando cambiaron unas cuantas (FICHAS_MUCHO).

- lista-cambios.json.gz: los renglones que cambiaron o se sacaron desde
  la base (y desde las anteriores, para el que no entró ayer), y de qué
  departamentos cambió la ficha desde que se subieron enteras.
- fichas-cambios/X.json.gz y buscar-cambios.json.gz: esas fichas y las
  palabras.
- lista-huellas.json.gz y base-huellas.json.gz (solo para el motor):
  una huella de cada renglón, ficha y texto, para saber qué cambió.

Cada publicación tiene un número (ver), y cada renglón, el de la última
en que cambió. La lista entera dice de cuál es: la página aplica solo
los cambios posteriores; si la suya es más vieja que los cambios que
hay, la baja entera.

Las direcciones de los avisos y de las fotos repiten mucho el
principio ("https://www.zonaprop.com.ar/propiedades/clasificado/"): va
una sola vez en "prefijos" y en cada dirección queda "3/resto".
"""

import hashlib
import json
from collections import Counter

BASES = 3  # listas enteras que cubre lista-cambios.json.gz (la de hoy, la de ayer…)
MUCHO = 0.35  # si cambió más que esta parte, conviene publicar todo
# …y las fichas enteras, si desde que se subieron cambió más que esta
FICHAS_MUCHO = 0.2
PREFIJO_MIN = 200  # veces que tiene que repetirse un principio para ir a la tabla
PREFIJOS_MAX = 60


def huella(item):
    """Huella corta de un renglón (cambia si cambia cualquier dato)."""
    if not isinstance(item, str):
        item = json.dumps(item, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.blake2b(item.encode("utf-8"), digest_size=6).hexdigest()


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


def leer_previo(previo, lista_publicada):
    """Las huellas de la publicación anterior, con sus bases.

    lista_publicada: el sha de la lista.json.gz publicada. Las versiones
    viejas la publicaban siempre entera y no la anotaban.
    """
    if not isinstance(previo, dict) or not isinstance(previo.get("ver"), int):
        return None
    bases = dict(previo.get("bases") or {})
    if lista_publicada and lista_publicada not in bases.values():
        bases[str(previo["ver"])] = lista_publicada
    return {**previo, "bases": bases}


def calcular(items, entorno, previo=None):
    """Las huellas de esta publicación (ver leer_previo)."""
    ver = previo["ver"] + 1 if previo else 1
    viejas = previo.get("h", {}) if previo else {}
    h = {}
    for x in items:
        hx = huella(x)
        antes = viejas.get(x["id"])
        h[x["id"]] = [hx, antes[1]] if antes and antes[0] == hx else [hx, ver]
    quitados = {i: v for i, v in (previo or {}).get("q", {}).items() if i not in h}
    quitados.update({i: ver for i in viejas if i not in h})
    he = huella(entorno)
    antes = (previo or {}).get("e")
    e = [he, antes[1] if antes and antes[0] == he else ver]
    bases = dict((previo or {}).get("bases") or {})
    return {"ver": ver, "bases": bases, "h": h, "q": quitados, "e": e}


def cambiados(huellas, desde):
    """Cuántos renglones cambiaron después de esa publicación."""
    return sum(1 for _, v in huellas["h"].values() if v > desde)


def elegir_bases(huellas, sha):
    """Deja las listas enteras desde las que conviene mandar cambios.

    sha: el de la lista entera que queda publicada. Las otras, si no son
    demasiadas ni están muy lejos (después de una versión del programa
    que cambia casi todos los renglones, bajar la lista entera es lo
    mismo).
    """
    todas = sorted(huellas["bases"].items(), key=lambda x: -int(x[0]))
    ver = next(int(v) for v, s in todas if s == sha)
    tope = max(MUCHO * len(huellas["h"]), cambiados(huellas, ver))
    quedan = {str(ver): sha}
    quedan.update((v, s) for v, s in todas[:BASES] if cambiados(huellas, int(v)) <= tope)
    piso = min(int(v) for v in quedan)
    huellas["bases"] = quedan
    huellas["q"] = {i: v for i, v in huellas["q"].items() if v > piso}
    return piso


def armar(items, entorno, huellas, piso):
    """Lo que cambió después de la publicación `piso`."""
    h, e = huellas["h"], huellas["e"]
    cambios = {
        "ver": huellas["ver"],
        "n": len(items),
        "bases": {s: int(v) for v, s in huellas["bases"].items()},
        "quita": sorted([v, i] for i, v in huellas["q"].items()),
        "pone": [[h[x["id"]][1], x] for x in items if h[x["id"]][1] > piso],
    }
    if e[1] > piso:
        cambios["entorno"] = [e[1], entorno]
    return cambios
