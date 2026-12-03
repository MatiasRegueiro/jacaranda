"""Valor de la UVA e inflación, para el simulador de crédito UVA.

Fuente principal: la API de estadísticas del Banco Central (BCRA).
Si no responde, la UVA se toma de ArgentinaDatos, que republica la del
BCRA. Se guarda en la base (meta "uva") y se renueva una vez por día.
"""

import json
from datetime import date, timedelta

from . import db as dbm
from .common import now, now_iso, read_url

BCRA = "https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/{id}?desde={desde}&hasta={hasta}"
ARGENTINADATOS = "https://api.argentinadatos.com/v1/finanzas/indices/uva"
UVA_ID = 31  # Unidad de Valor Adquisitivo (base 31.3.2016 = 14,05)
INFLACION_ID = 28  # inflación interanual, en %


def _bcra(var_id, days_back):
    """Valores de una variable del BCRA, la fecha más nueva primero."""
    today = now().date()
    url = BCRA.format(id=var_id, desde=today - timedelta(days=days_back), hasta=today)
    data = json.loads(read_url(url, headers={"Accept": "application/json"}, max_bytes=2_000_000))
    rows = (data.get("results") or [{}])[0].get("detalle") or []
    return [(r["fecha"], float(r["valor"])) for r in rows if r.get("valor") is not None]


def fetch():
    """UVA de hoy (y de hace un año) e inflación interanual."""
    out = {"at": now_iso()}
    try:
        uva = _bcra(UVA_ID, 400)
        out["fuente"] = "BCRA"
    except Exception:
        hist = json.loads(read_url(ARGENTINADATOS, max_bytes=5_000_000))
        today = now().date().isoformat()
        rows = ((r["fecha"], float(r["valor"])) for r in hist if r["fecha"] <= today)
        uva = sorted(rows, reverse=True)[:400]
        out["fuente"] = "ArgentinaDatos (datos del BCRA)"
    if not uva:
        raise ValueError("sin datos de la UVA")
    out["fecha"], out["valor"] = uva[0]
    year_ago = (date.fromisoformat(uva[0][0]) - timedelta(days=365)).isoformat()
    old = next((v for f, v in uva if f <= year_ago), None)
    if old:
        out["anual"] = round((uva[0][1] / old - 1) * 100, 1)  # cuánto subió la UVA en un año
    try:
        inf = _bcra(INFLACION_ID, 120)
        if inf:
            out["inflacion_fecha"], out["inflacion"] = inf[0]
    except Exception:  # noqa: S110 (sin este dato se usa la suba de la UVA)
        pass
    return out


def update(con, log=print):
    """Renueva la UVA guardada si tiene más de un día; la devuelve."""
    old = dbm.meta_get(con, "uva") or {}
    if old.get("at") and dbm.days_since(old["at"]) < 1:
        return old
    try:
        new = fetch()
    except Exception as e:
        log(f"  (no pude consultar la UVA: {e.__class__.__name__}; uso la última conocida)")
        return old
    with dbm.tx(con):
        dbm.meta_set(con, "uva", new)
    return new
