"""El estado de la base en pocas líneas: qué pasa cuando algo falla.

    python -m jacaranda diagnostico

Cuántos avisos hay por portal (activos, dados de baja, sin ficha, con
error y por qué), las últimas corridas, las marcas de cada perfil, los
favoritos de Zonaprop, las versiones (programa, normalización, datos),
el tamaño de la base y de los perfiles del navegador y el lugar en el
disco. Solo lee: no cambia nada. Corre al final de cada búsqueda y se
publica con los eventos, así está en lo que copia Ajustes → Si algo no
anda.
"""

import json
import math
import os
import platform
import shutil
from datetime import datetime
from importlib import metadata

from . import db as dbm
from . import eventos, zonaprop
from .common import (
    BROWSER_PROFILE,
    DATA,
    DB_PATH,
    LOGS,
    SOURCE_LABEL,
    SOURCES,
    dec,
    load_config,
    miles,
    now_iso,
)
from .rebuild import NORM_VERSION


def _mb(path):
    """MB de un archivo o una carpeta (0 si no está)."""
    if not path.exists():
        return 0.0
    files = [path] if path.is_file() else (f for f in path.rglob("*") if f.is_file())
    total = 0
    for f in files:
        try:
            total += f.stat().st_size
        except OSError:
            pass  # (un archivo que se borró mientras se contaba)
    return total / 1e6


def _duration(started, finished):
    try:
        secs = (datetime.fromisoformat(finished) - datetime.fromisoformat(started)).total_seconds()
    except TypeError, ValueError:
        return "—"
    return f"{secs / 60:.0f} min"


def _version(package):
    try:
        return metadata.version(package)
    except metadata.PackageNotFoundError:
        return "no está"


def _pending(con):
    """Las fichas que quedan por bajar en cada portal, y cuánto falta.

    Las que apuran (nuevas o para renovar) se bajan en la búsqueda
    siguiente; las que ya tienen una en otro portal, de a poco: los días
    salen de cuántas completó la última búsqueda completa.
    """
    out = []
    pace = dbm.meta_get(con, "completadas") or {}
    for s in SOURCES:
        new, just, renew, fill = dbm.details_plan(
            con, s, only_with_price=True, refresh_days=dbm.REFRESH_DAYS
        )
        line = (
            f"  {SOURCE_LABEL[s]}: {miles(len(new) + len(just))} nuevas · {miles(len(renew))} "
            f"para renovar · {miles(len(fill))} para completar"
        )
        if fill and pace.get(s):
            days = math.ceil(len(fill) / pace[s])
            line += ", unos " + miles(days) + " días" if days > 1 else ", un día"
        out.append(line)
    return out


def report(con):
    """Las líneas del resumen."""
    out = []
    add = out.append
    add(
        f"Programa {eventos.version() or 'sin versión'} · Python {platform.python_version()} · "
        f"patchright {_version('patchright')} · {os.environ.get('RUNNER_NAME') or 'sin runner'}"
    )
    add(f"Lugar en el disco: {miles(shutil.disk_usage(DATA).free / 1e9)} GB libres")
    wal = DB_PATH.with_name(DB_PATH.name + "-wal")
    sana = con.execute("PRAGMA quick_check(1)").fetchone()[0]
    add(
        f"Base: {DB_PATH} ({_mb(DB_PATH):.0f} MB, WAL {_mb(wal):.0f} MB) · "
        + ("sana" if sana == "ok" else f"¡Ojo! está dañada: {sana}")
    )
    cfg = load_config()
    low, high = cfg.get("precio_min_usd"), cfg.get("precio_max_usd")
    add(
        f"Rango de precios: USD {miles(low)} a {miles(high)}"
        if low
        else f"Tope: USD {miles(high)}"
    )

    add("Avisos por portal (activos · de baja · sin ficha · con error de ficha):")
    for r in con.execute(
        "SELECT source, SUM(active), SUM(1 - active), "
        "SUM(active AND detail_json IS NULL AND parent IS NULL), "
        "SUM(active AND detail_error IS NOT NULL AND detail_error <> 'baja') "
        "FROM listings GROUP BY source ORDER BY source"
    ):
        label = SOURCE_LABEL.get(r[0], r[0])
        add(f"  {label}: {miles(r[1])} · {miles(r[2])} · {miles(r[3])} · {miles(r[4])}")
    errors = con.execute(
        "SELECT source, detail_error, COUNT(*) FROM listings WHERE active=1 "
        "AND detail_error IS NOT NULL AND detail_error <> 'baja' "
        "GROUP BY source, detail_error ORDER BY 3 DESC LIMIT 8"
    ).fetchall()
    for source, error, n in errors:
        add(f"  Error de ficha en {SOURCE_LABEL.get(source, source)}: {error} ({miles(n)})")
    rates = [(s, dbm.meta_get(con, f"ritmo_{s}")) for s in SOURCES]
    add(
        "Pedidos por segundo que aguanta: "
        + ", ".join(f"{SOURCE_LABEL[s]} {dec(v) if v else '—'}" for s, v in rates)
    )
    add("Fichas por bajar:")
    out.extend(_pending(con))
    units = con.execute("SELECT COUNT(*), SUM(active) FROM listings WHERE parent IS NOT NULL")
    n_units, live_units = units.fetchone()
    favs = con.execute(
        "SELECT COUNT(*) FROM listings WHERE seg=? AND active=1", (dbm.FAV_SEG,)
    ).fetchone()[0]
    add(f"Unidades de emprendimientos: {miles(live_units)} activas de {miles(n_units)}")
    clusters = con.execute(
        "SELECT COUNT(DISTINCT COALESCE(cluster, uid)) FROM listings WHERE active=1 AND dev=0"
    ).fetchone()[0]
    devs = con.execute("SELECT COUNT(*) FROM listings WHERE active=1 AND dev=1").fetchone()[0]
    # (cada cambio suma uno: el que cambió dos veces está en 2)
    dirty = con.execute("SELECT COUNT(*) FROM listings WHERE dirty>0").fetchone()[0]
    add(
        f"Departamentos (grupos de avisos activos): {miles(clusters)} · "
        f"avisos generales de emprendimientos, aparte: {miles(devs)} · "
        f"por normalizar: {miles(dirty)}"
    )

    norm = dbm.meta_get(con, "norm_version")
    add(
        f"Versiones: normalización {norm} (el programa usa {NORM_VERSION})"
        f" · datos {dbm.meta_get(con, 'data_version')}"
    )
    fulls = {s: dbm.meta_get(con, f"completa_{s}") for s in SOURCES}
    add("Última búsqueda completa: " + ", ".join(f"{s} {v or 'nunca'}" for s, v in fulls.items()))

    add("Últimas búsquedas:")
    for r in con.execute(
        "SELECT id, started, finished, status, stats FROM runs ORDER BY id DESC LIMIT 5"
    ):
        try:
            stats = json.loads(r["stats"] or "{}")
        except ValueError:
            stats = {}
        new = stats.get("departamentos_nuevos")
        extra = f" · {miles(new)} nuevos" if isinstance(new, int) else ""
        took = (
            f"{stats['minutos']} min"
            if stats.get("minutos")
            else _duration(r["started"], r["finished"])
        )
        add(
            f"  #{r['id']} {r['started'] or '?'} · {r['status'] or 'sin terminar'} · {took}{extra}"
        )

    add("Marcas por perfil (favoritos · notas · descartados):")
    for r in con.execute(
        "SELECT profile, SUM(fav), SUM(COALESCE(note, '') <> ''), SUM(discard) "
        "FROM marks GROUP BY profile ORDER BY profile"
    ):
        add(f"  {r[0]}: {miles(r[1])} · {miles(r[2])} · {miles(r[3])}")

    cuentas = (zonaprop.for_page(con) or {}).get("cuentas") or {}
    if not cuentas:
        add("Zonaprop: ninguna cuenta conectada")
    for perfil, z in cuentas.items():
        auto = z.get("auto") or {}
        add(
            f"Zonaprop ({perfil}): {z.get('estado')}"
            + (f" · {z['email']}" if z.get("email") else "")
            + (" · contraseña guardada" if z.get("guardada") else "")
            + f" · {len(z.get('favoritos') or [])} favoritos"
            + f" · última lectura {z.get('leidos') or 'nunca'}"
            + (f" · volvió a entrar sola: {auto['resultado']} ({auto['fecha']})" if auto else "")
            + (f" · error: {z['error']}" if z.get("error") else "")
        )
    add(
        f"Zonaprop: {favs} sumados a la búsqueda · clave de la PC: "
        + ("sí" if zonaprop.has_key(con) else "no")
    )
    logs = sorted(LOGS.glob("*.log"))
    add(
        f"Perfiles de Chrome: búsqueda {_mb(BROWSER_PROFILE):.0f} MB, "
        f"cuentas de Zonaprop {_mb(zonaprop.ACCOUNTS):.0f} MB · "
        f"registros: {len(logs)}" + (f" (el último, {logs[-1].name})" if logs else "")
    )
    return out


def save(log=print):
    """Lo guarda en la base, para publicarlo con los eventos."""
    con = dbm.connect()
    try:
        dbm.meta_set(con, "diagnostico", {"fecha": now_iso(), "lineas": report(con)})
        con.commit()
    except Exception as e:  # (sin él, la búsqueda sigue igual)
        log(f"  (no pude armar el diagnóstico: {e})")
    finally:
        con.close()


def run(log=print):
    """Imprime el resumen."""
    if not DB_PATH.exists():
        log(f"No hay base en {DB_PATH}.")
        return 1
    con = dbm.connect()
    try:
        for line in report(con):
            log(line)
    finally:
        con.close()
    return 0
