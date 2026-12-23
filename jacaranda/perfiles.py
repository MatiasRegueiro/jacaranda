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

import re
from pathlib import Path

from .common import REPO_DATOS, read_json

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


def all_read(repo=None):
    """Si hay perfiles y se pudieron leer todos.

    Si falta alguno, no se sabe qué avisos marcó esa persona.
    """
    files = list(folder(repo).glob("*.json"))
    return bool(files) and len(load_all(repo)) == len(files)


def marks_by_profile(repo=None):
    """{nombre: marcas} de todos los perfiles."""
    return {name: clean_marks(p.get("marcas")) for name, p in load_all(repo).items()}
