"""Convierte los datos crudos de cada portal en una ficha unificada.

Cada característica queda marcada según de dónde salió:

- 1: el portal la informa como dato.
- 2: se detectó en la descripción del aviso.
- -1: la descripción la niega ("no apto crédito").

Cada parte está en su archivo: portales (leer lo que manda cada uno),
caracteristicas, obra (antigüedad y entrega), precio, medidas,
disposicion (frente, piso y unidad) y texto (números y HTML).
"""

import re

from ..common import fold
from ..lugares import COMUNA_DE, official_barrio, partido_locality, zona_label
from .caracteristicas import set_features
from .disposicion import detect_unidad, set_layout
from .medidas import set_sizes
from .obra import set_age
from .portales import PORTALES
from .precio import detect_estado_venta, expensas_dichas, set_price
from .texto import clean_texts, num

_OTRA_COSA = re.compile(
    r"^\W*(?:oportunidad\W+)?(?:venta |vendo |en venta )?(?:de )?(oficina|local|consultorio)s?\b"
)
_ES_VIVIENDA = re.compile(r"\b(?:departamento|depto|dpto|\w*amb\w*|loft|vivienda|airbnb)\b")


def detect_otra_cosa(title_f):
    """Si el título dice que es una oficina, un local o un consultorio.

    Los portales los listan igual entre los departamentos en venta.
    """
    m = _OTRA_COSA.match(title_f)
    return m[1] if m and not _ES_VIVIENDA.search(title_f) else None


def _set_place(r):
    """Barrio, zona y comuna que dice el portal.

    El barrio oficial se recalcula por coordenadas al reconstruir.
    """
    barrio_raw, sub_raw = r.pop("_barrio_raw", None), r.pop("_sub_raw", None)
    gba = r.pop("_gba", None)  # el portal dice Gran Buenos Aires (None: no se sabe)
    if sub_raw and barrio_raw and fold(sub_raw) == fold(barrio_raw):
        sub_raw = None
    pb, lb = partido_locality(barrio_raw) if gba is not False else (None, None)
    ps, ls = partido_locality(sub_raw) if gba is not False else (None, None)
    if pb or ps:
        # Vicente López y San Isidro: el barrio es el partido y la zona,
        # la localidad (Olivos, Martínez…)
        r["barrio"] = pb or ps
        if sub_raw and ps == r["barrio"]:
            r["zona"] = ls
        elif sub_raw and not ps:
            r["zona"] = zona_label(sub_raw)
        else:
            r["zona"] = lb or ls
    else:
        r["zona"] = zona_label(sub_raw or barrio_raw)
        r["barrio"] = None if gba else official_barrio(sub_raw) or official_barrio(barrio_raw)
    r["comuna"] = COMUNA_DE.get(r["barrio"])


def normalize(source, lst, det, dolar=None):
    """Ficha normalizada de un aviso, juntando listado y ficha."""
    r, texts = PORTALES[source](lst or {}, det or {})
    clean_texts(r)
    desc_f = fold(r.get("description"))
    title_f = fold(r.get("title"))

    set_price(r, title_f, desc_f, dolar)
    r["estado_venta"] = detect_estado_venta(title_f, desc_f, r.pop("reserved", False))
    r["alquiler"] = bool(
        re.search(r"\b(en alquiler|se alquila|alquilo|para alquilar ya)\b", title_f)
    )
    r["otra_cosa"] = detect_otra_cosa(title_f)
    r["expensas_ars"] = num(r.get("expensas_ars"))
    # (menos de $ 1.000 no son expensas: "$ 1" es un dato de relleno)
    if r.get("expensas_ars") is not None and r["expensas_ars"] < 1000:
        r["expensas_ars"] = None
    # si el portal no las trae (o trae "$ 4.000"), las de la descripción
    if (r["expensas_ars"] or 0) < 10_000:
        r["expensas_ars"] = expensas_dichas(desc_f) or r["expensas_ars"]

    _set_place(r)
    set_sizes(r, title_f, desc_f)
    set_age(r, title_f, desc_f)
    set_layout(r, title_f, desc_f)
    r["unidad"] = detect_unidad(title_f, desc_f, r.get("address"))
    set_features(r, texts, title_f, desc_f)
    return r
