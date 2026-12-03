"""Perfiles de búsqueda, guardados en el repositorio de datos.

Cada perfil es un archivo datos/perfiles/<clave>.json que escribe la
página (filtros y marcas: favoritos, descartados, visitados,
contactados y notas):

    {"version": 1, "nombre": "Matías", "estado": {...},
     "marcas": {"zp:123": {"fav": 1, "note": "…", "updated": "…"}},
     "actualizado": "2026-12-03T10:00:00"}

La búsqueda solo lee las marcas, para no perder de vista los avisos
marcados aunque dejen de publicarse.
"""

import json
import re
import sqlite3
from pathlib import Path

from .common import DB_PATH, REPO_DATOS, now_iso, read_json, slugify, write_json

MARK_KEYS = ("fav", "discard", "visited", "contacted")
UID = re.compile(r"^[a-z]{2}:[A-Za-z0-9._-]{1,60}$")
MAX_NOTE = 2000


def folder(repo=None):
    """Carpeta de los perfiles dentro del repositorio de datos."""
    return Path(repo or REPO_DATOS) / "datos" / "perfiles"


def clean_marks(marks):
    """Marcas válidas (lo raro se descarta)."""
    out = {}
    for uid, m in (marks or {}).items() if isinstance(marks, dict) else ():
        if not isinstance(uid, str) or not UID.match(uid) or not isinstance(m, dict):
            continue
        mark = {k: 1 for k in MARK_KEYS if m.get(k)}
        note = m.get("note")
        if isinstance(note, str) and note.strip():
            mark["note"] = note.strip()[:MAX_NOTE]
        if mark:
            mark["updated"] = str(m.get("updated") or "")[:19]
            out[uid] = mark
    return out


def load_all(repo=None):
    """{nombre: datos del perfil} de todos los perfiles guardados."""
    res = {}
    for f in sorted(folder(repo).glob("*.json")):
        data = read_json(f, {})
        name = data.get("nombre") if isinstance(data, dict) else None
        if isinstance(name, str) and name.strip():
            res[name.strip()] = data
    return res


def marks_by_profile(repo=None):
    """{nombre: marcas} de todos los perfiles."""
    return {name: clean_marks(p.get("marcas")) for name, p in load_all(repo).items()}


def export_from_db(repo, db=DB_PATH):
    """Pasa los perfiles y las marcas de la base a archivos.

    Para la mudanza desde la versión de escritorio (que los guardaba en
    la base). Devuelve cuántos perfiles escribió.
    """
    con = sqlite3.connect(f"{Path(db).resolve().as_uri()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        has = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='profiles'"
        ).fetchone()
        rows = con.execute("SELECT * FROM profiles ORDER BY ord, name").fetchall() if has else []
        marks = {}
        for r in con.execute("SELECT * FROM marks"):
            marks.setdefault(r["profile"], {})[r["uid"]] = dict(r)
    finally:
        con.close()
    names = [r["name"] for r in rows] or sorted(marks)
    states = {r["name"]: r["state"] for r in rows}
    for i, name in enumerate(names):
        try:
            state = json.loads(states.get(name) or "{}")
        except ValueError:
            state = {}
        write_json(
            folder(repo) / f"{slugify(name) or f'perfil-{i + 1}'}.json",
            {
                "version": 1,
                "nombre": name,
                "orden": i,
                "estado": state if isinstance(state, dict) else {},
                "marcas": clean_marks(marks.get(name)),
                "actualizado": now_iso(),
            },
        )
    return len(names)
