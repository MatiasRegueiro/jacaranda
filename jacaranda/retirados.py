"""Los avisos que ya no están en los portales.

Cada día se dan de baja más de mil. No se borran enseguida, porque
muchos vuelven: la inmobiliaria borra el aviso y lo carga otra vez, con
otro número (ver dedup.relisted), y así se sabe que no es nuevo y si
bajó de precio.

- A los TRIM_DAYS días queda lo mínimo para reconocerlo: dónde está, de
  qué tamaño es, quién lo publica, a qué precio y cómo empieza el texto.
  Si el portal lo vuelve a mostrar, se baja de nuevo su ficha.
- A los RELIST_DAYS (cuando ya no se lo busca más) se borra del todo,
  con sus precios.

Los que alguien marcó (favorito, nota, descartado, visitado…) no se
tocan nunca.
"""

from datetime import timedelta

from . import db as dbm
from .common import miles, now
from .dedup import RELIST_DAYS, TEXT_CHARS, UNIT_FEATURES
from .rebuild import COMPARED, PLACE

TRIM_DAYS = 7
# Dados de baja antes de una fecha y sin ninguna marca
_GONE = "active=0 AND COALESCE(gone_at, last_seen) < ? AND uid NOT IN (SELECT uid FROM marks)"


def _before(days):
    return (now() - timedelta(days=days)).isoformat(timespec="seconds")


def _least(n):
    """De un aviso normalizado, lo que hace falta para reconocerlo."""
    out = {k: n[k] for k in (*COMPARED, *PLACE) if n.get(k) is not None}
    feats = n.get("features") or {}
    out["features"] = {k: feats[k] for k in UNIT_FEATURES if feats.get(k)}
    out["description"] = (n.get("description") or "")[:TEXT_CHARS]
    return out


def trim(con):
    """Deja lo mínimo de los dados de baja hace días. Cuántos fueron."""
    before = _before(TRIM_DAYS)
    with dbm.tx(con):
        # la ficha de un emprendimiento (trae todas sus unidades)
        n = con.execute(
            "UPDATE listings SET detail_json=NULL, detail_at=NULL, det=0 "  # nosec B608
            f"WHERE dev=1 AND detail_json IS NOT NULL AND {_GONE}",
            (before,),
        ).rowcount
        rows = con.execute(
            "SELECT uid, norm_json FROM listings WHERE dev=0 AND dirty=0 "  # nosec B608
            f"AND list_json IS NOT NULL AND norm_json IS NOT NULL AND {_GONE}",
            (before,),
        ).fetchall()
        con.executemany(
            "UPDATE listings SET list_json=NULL, norm_json=? WHERE uid=?",
            ((dbm.pack("norm_json", u, _least(dbm.load(raw))), u) for u, raw in rows),
        )
        # la ficha de Cabaprop queda: la hereda el que lo reemplaza
        con.executemany(
            "UPDATE listings SET detail_json=NULL, detail_at=NULL, det=0 WHERE uid=?",
            [(u,) for u, _ in rows if not u.startswith("ca:")],
        )
    return n + len(rows)


def delete(con):
    """Borra los que ya no se buscan más. Cuántos fueron."""
    old = f"SELECT uid FROM listings WHERE {_GONE}"  # nosec B608
    before = (_before(RELIST_DAYS),)
    with dbm.tx(con):
        # A → B → C (cada uno reemplazó al anterior): si se borra B, C
        # pasa a ser el que reemplazó a A, que puede ser un favorito
        for _ in range(50):
            if not con.execute(
                "UPDATE listings SET prev=(SELECT o.prev FROM listings o "  # nosec B608
                f"WHERE o.uid=listings.prev) WHERE prev IN ({old})",
                before,
            ).rowcount:
                break
        con.execute(f"DELETE FROM prices WHERE uid IN ({old})", before)  # nosec B608
        return con.execute(f"DELETE FROM listings WHERE {_GONE}", before).rowcount  # nosec B608


def clean(con, log=print):
    """Lo que se hace antes de cada búsqueda."""
    deleted, trimmed = delete(con), trim(con)
    if deleted or trimmed:
        log(
            f"  Avisos que ya no están publicados: borrados, {miles(deleted)} (hace más de "
            f"{RELIST_DAYS} días); quedan con lo mínimo, {miles(trimmed)} (más de {TRIM_DAYS})"
        )
