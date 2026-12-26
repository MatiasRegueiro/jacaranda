"""El precio del m² por barrio, según el monitor de Mudafy.

La página trae una copia de esos valores (docs/datos/precios-m2.json);
acá se leen una vez por día, para que el que entró los vea al día. Son
medianas de lo publicado en todo el mercado, la misma cuenta que los
informes mensuales de antes. Se pueden usar citando la fuente con un
link (licencia CC BY 4.0: lo dice la misma página).
"""

import re
from html import unescape

from . import db as dbm
from .common import MESES, now_iso, read_url
from .normalize import official_barrio

URL = "https://mudafy.com.ar/monitor-inmobiliario/caba"
MIN_BARRIOS = 40  # de 48: con menos, la página cambió
# USD por m² que tienen sentido para un barrio
RANGE = (300, 20000)


def _num(text):
    return int(text.replace(".", ""))


def _one(pattern, text):
    m = re.search(pattern, text)
    if not m:
        raise ValueError(f"no está «{pattern[:30]}»")
    return m


def parse(page):
    """Los valores de la página: {fecha, caba, por_ambientes, barrios}.

    Se lee el texto y no las etiquetas, que cambian más seguido. Si
    falta algo o un valor no tiene sentido, ValueError.
    """
    day = _one(r'"dateModified":\s*"(\d{4})-(\d\d)-(\d\d)', page)
    text = re.sub(r"<(script|style)\b.*?</\1>", "", page, flags=re.DOTALL)
    text = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", "|", text)))
    text = re.sub(r"\|[| ]*", "|", text)
    n = r"([\d.]+)"
    barrios = {}
    for name, m2, price, ads in re.findall(rf"\|([^|]+)\|USD {n}\|USD {n}\|{n}\|", text):
        barrio = official_barrio(name)
        if barrio and RANGE[0] <= _num(m2) <= RANGE[1]:
            barrios.setdefault(barrio, [_num(m2), _num(price), _num(ads)])
    if len(barrios) < MIN_BARRIOS:
        raise ValueError(f"solo {len(barrios)} barrios")
    half = _one(rf"La mitad se publica entre USD {n} y USD {n}", text)
    return {
        "fecha": f"{int(day[3])} de {MESES[int(day[2]) - 1]} de {day[1]}",
        "caba": {
            "m2": _num(_one(rf"\|Precio del m²\|USD {n}\|", text)[1]),
            "precio": _num(_one(rf"\|Precio típico\|USD {n}\|", text)[1]),
            "p25": _num(half[1]),
            "p75": _num(half[2]),
            "avisos": _num(_one(rf"\|Publicaciones analizadas\|{n}\|", text)[1]),
        },
        "por_ambientes": [
            {"amb": int(a), "precio": _num(p), "m2": _num(m2)}
            for a, p, m2 in re.findall(rf"\|(\d) ambientes?\|USD {n}\|USD {n}/m²", text)
        ],
        "barrios": barrios,
    }


def update(con, log=print):
    """Renueva los valores guardados si son de otro día."""
    old = dbm.meta_get(con, "m2_mercado") or {}
    if old.get("at") and dbm.days_since(old["at"], calendar=True) < 1:
        return old
    try:
        new = {**parse(read_url(URL, max_bytes=10_000_000).decode("utf-8")), "at": now_iso()}
    except Exception as e:
        log(f"  (no pude leer el precio del m² de Mudafy: {e}; queda el que había)")
        return old
    with dbm.tx(con):
        dbm.meta_set(con, "m2_mercado", new)
    return new
