"""Dólar MEP, para pasar a dólares los precios publicados en pesos."""

import json

from . import db as dbm
from .common import now_iso, read_url

# dólar MEP ("bolsa"), el que se usa en las operaciones inmobiliarias
DOLAR_URL = "https://dolarapi.com/v1/dolares/bolsa"


def dolar_due(con, max_age_h=12):
    """Dice si hace falta volver a consultar el dólar."""
    old = dbm.meta_get(con, "dolar") or {}
    return not old.get("at") or dbm.days_since(old["at"]) * 24 >= max_age_h


def fetch_dolar():
    """Cotización del dólar MEP.

    No toca la base, así que se puede llamar desde otro hilo.
    """
    d = json.loads(
        read_url(DOLAR_URL, headers={"Accept": "application/json"}, timeout=10, max_bytes=100_000)
    )
    venta = float(d["venta"])
    if not 100 <= venta <= 100000:
        raise ValueError(f"cotización rara: {venta}")
    return {
        "venta": venta,
        "compra": d.get("compra"),
        "fecha": d.get("fechaActualizacion"),
        "at": now_iso(),
    }


def save_dolar(con, new, log=print):
    """Guarda la cotización del dólar y avisa si cambió."""
    old = dbm.meta_get(con, "dolar") or {}
    dbm.meta_set(con, "dolar", new)
    con.commit()
    if round(new["venta"]) != round(old.get("venta") or 0):
        log(f"  Dólar MEP: $ {new['venta']:,.0f}".replace(",", "."))


def update_dolar(con, log=print, max_age_h=12):
    """Guarda la cotización del dólar MEP en la base (meta "dolar").

    Si no hay internet, queda la anterior.
    """
    if dolar_due(con, max_age_h):
        try:
            save_dolar(con, fetch_dolar(), log)
        except Exception as e:
            log(f"  (no pude consultar el dólar: {e.__class__.__name__}; uso el último conocido)")
    return dbm.meta_get(con, "dolar") or {}
