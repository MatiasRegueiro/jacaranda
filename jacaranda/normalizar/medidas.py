"""Los ambientes y las superficies, los del portal y los del texto."""

import re

from .texto import intval, num

_CUANTOS = {"dos": 2, "tres": 3, "cuatro": 4, "cinco": 5}
_AMBIENTES = re.compile(
    r"(?P<lista>\b(?:[1-9]|uno?|dos|tres) ?(?:,|y|e|o|u|/|a|-|al|&)? ?)?"
    r"\b(?P<n>[1-9]|dos|tres|cuatro|cinco) ?-?amb(?:s|ientes?)?\b"
)
_MONOAMB = re.compile(r"\bmono ?-?amb\w*|\bun ambiente\b")
# "1 ambiente y medio", "convertible a 3 ambientes": no se sabe
_CASI_AMB = re.compile(
    r"\b(?:y (?:medio|1/2)|1/2|convertible|transformable|posib\w+|hasta|divisible (?:a|en)|"
    r"dividido en)\b|½"
)


def ambientes_dichos(text):
    """Cuántos ambientes dice un texto, si dice una sola cantidad.

    None si es una lista de las unidades del edificio ("1, 2 y 3
    ambientes") o no se sabe ("1 ambiente y medio").
    """
    dichos = {1} if _MONOAMB.search(text) else set()
    for m in _AMBIENTES.finditer(text):
        if m["lista"] or _CASI_AMB.search(text[max(0, m.start() - 22) : m.end() + 10]):
            return None
        dichos.add(_CUANTOS.get(m["n"]) or int(m["n"]))
    return dichos.pop() if len(dichos) == 1 else None


def _set_rooms(r, title_f, desc_f):
    """Ambientes: los del portal, salvo que el aviso diga otra cosa.

    Muchos cargan 1 en "Departamento 2 ambientes" (es lo que viene
    puesto en Argenprop) o 2 en "Monoambiente divisible". Vale el
    título, si la descripción no le da la razón al portal.
    """
    campo, sup = r.get("ambientes"), r.get("sup_cubierta") or r.get("sup_total")
    if campo is not None and (not 1 <= campo <= 15 or (campo > 6 and sup and sup / campo < 9)):
        campo = None  # "13 ambientes" en 43 m²
    titulo, texto = ambientes_dichos(title_f), ambientes_dichos(desc_f[:400])
    if titulo and campo and titulo != campo:
        dorm = r.get("dormitorios")
        if texto != campo and (texto == titulo or campo == 1 or dorm in (None, 0, titulo - 1)):
            campo = titulo
    elif campo == 1 and not titulo and (texto or 0) > 1 and not _MONOAMB.search(title_f + desc_f):
        campo = texto
    r["ambientes"] = campo or titulo or texto


_M2 = r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts2?|mts\.?|metros(?: cuadrados)?|m)(?![\w/])\.? ?"
_DE_CUBIERTA = re.compile(
    rf"(?<![\d.,]){_M2}(?:de )?(?:sup\w*\.? )?cub\w*\b(?! y|[ .:=-]*\d)|"
    r"\b(?:sup\w*\.? |metros )?cub(?:iert[oa]s?)?\b[ .:=-]*(?:de |aprox\w*\.? |es de )?"
    r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts|metros|m\b)"
)
_DE_TOTAL = re.compile(
    rf"(?<![\d.,]){_M2}(?:de )?(?:sup\w*\.? )?tot(?:al(?:es)?)?\b(?! cub|[ .:=-]*\d)|"
    r"\b(?:sup\w*\.? |metros )?total(?:es)?\b[ .:=-]*(?:de |aprox\w*\.? |es de )?"
    r"(\d{2,3}(?:[.,]\d{1,2})?) ?(?:m2|m²|mts|metros|m\b)(?! (?:cub|semi|desc))"
)


def _medida(rx, text):
    """La única medida de ese tipo que dice el texto (o None)."""
    vistas = {float((m[1] or m[2]).replace(",", ".")) for m in rx.finditer(text) if (m[1] or m[2])}
    vistas = {v for v in vistas if 12 <= v <= 500}
    return vistas.pop() if len(vistas) == 1 else None


def _sizes_from_text(r, text):
    """Completa o corrige las superficies con las que dice el texto.

    La que falta (Argenprop suele traer solo la cubierta). Y, si una
    coincide con la del portal, vale también la otra: "35 m² totales, 30
    cubiertos" donde el portal cargó 35 y 35.
    """
    cub, tot = _medida(_DE_CUBIERTA, text), _medida(_DE_TOTAL, text)
    sc, st = r.get("sup_cubierta"), r.get("sup_total")
    if cub and tot and cub > tot:
        return

    def igual(x, y):
        return bool(x and y and abs(x - y) <= 1.5)

    if tot and (not st or (igual(cub, sc) and not igual(tot, st))) and tot >= (sc or 0) - 1:
        r["sup_total"] = max(tot, sc or 0)
    if cub and (not sc or (igual(tot, st) and not igual(cub, sc))) and cub <= (st or cub) + 1:
        r["sup_cubierta"] = cub


def set_sizes(r, title_f, desc_f):
    """Ambientes, dormitorios, baños y superficies."""
    for k in ("ambientes", "dormitorios", "banos", "toilettes", "cocheras"):
        r[k] = intval(r.get(k))
    for k in ("sup_total", "sup_cubierta"):
        v = num(r.get(k))
        # (10 m² justos es relleno: Century 21 lo manda como total a
        # Mercado Libre, con la superficie cubierta bien)
        r[k] = v if v and 8 <= v <= 2000 and v != 10 else None
    if r.get("sup_total") and r.get("sup_cubierta") and r["sup_cubierta"] > r["sup_total"] * 1.02:
        r["sup_total"], r["sup_cubierta"] = r["sup_cubierta"], r["sup_total"]
    _sizes_from_text(r, title_f + " \n " + desc_f[:1500])
    _set_rooms(r, title_f, desc_f)
    # 0 es un dato sin cargar: todo departamento tiene baño y, con dos
    # ambientes o más, algún dormitorio
    if r.get("banos") == 0 or (r.get("banos") or 0) > max(3, (r.get("ambientes") or 9)):
        r["banos"] = None  # (o "9 baños" en un monoambiente)
    if r.get("dormitorios") == 0 and (r.get("ambientes") or 0) >= 2:
        r["dormitorios"] = None
