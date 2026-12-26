"""Lo básico para leer los textos de los avisos: números y HTML."""

import html
import math
import re

from ..common import MESES

MES_N = {m: i for i, m in enumerate(MESES, 1)} | {"setiembre": 9}
MES = "|".join(MES_N)


def num(v):
    """Número de un texto o valor (o None)."""
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return None if math.isnan(v) else float(v)
    m = re.search(r"-?\d[\d.,]*", str(v))  # el primer número ("41 m2" → 41, no 412)
    if not m:
        return None
    t = m.group(0).rstrip(".,")
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")
    try:
        return float(t)
    except ValueError:
        return None


def intval(v):
    """Número entero de un texto o valor (o None)."""
    n = num(v)
    return round(n) if n is not None else None


# Zonaprop esconde en la descripción teléfonos y algunos montos detrás
# de un botón "Ver datos"; Cabaprop la manda en HTML
_OCULTO = re.compile(
    r"<span class=['\"]descripcionDatosAnunciante['\"]>.*?</span>", re.DOTALL | re.IGNORECASE
)
_SALTO = re.compile(r"<br\s*/?>", re.IGNORECASE)
_BLOQUE = re.compile(r"(?:\s*</?(?:p|div|li|ul|ol|tr|h\d)\b[^<>]*>\s*)+", re.IGNORECASE)
_TAG = re.compile(r"</?[a-z][^<>]*>", re.IGNORECASE)


def plain_text(v):
    """Texto sin etiquetas HTML ni espacios de más."""
    if not isinstance(v, str):
        return v
    if "<" in v:
        v = _BLOQUE.sub("\n", _OCULTO.sub("[dato oculto] ", v))
        v = _TAG.sub("", _SALTO.sub("\n", v))
    if "&" in v:
        v = html.unescape(v)
    v = v.replace("Ver datos", "[dato oculto]")  # el botón, ya sin etiquetas
    v = re.sub(r"[ \t\u00a0]+", " ", v)
    v = re.sub(r" ?\n ?", "\n", v)
    return re.sub(r"\n{3,}", "\n\n", v).strip()


def clean_texts(r):
    """Título, descripción, dirección e inmobiliaria, sin HTML."""
    for k in ("title", "description", "address", "publisher"):  # "56 m&sup2;" → "56 m²"
        v = r.get(k)
        for _ in range(2):
            if isinstance(v, str) and "&" in v:
                v = html.unescape(v)
        if isinstance(v, str) and k != "description":
            v = " ".join(v.split()) or None
        r[k] = v
    r["description"] = plain_text(r.get("description"))
