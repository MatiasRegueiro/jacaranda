"""Pasa los perfiles de Jacarandá (filtros, favoritos y notas).

Uso: py -3 -I pasar_a_la_web.py BASE CARPETA
Lee la base de la versión de escritorio (sin cambiarla) y escribe un
archivo por perfil en CARPETA, con el formato de la versión web.
"""

import json
import re
import sqlite3
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

MARCAS = ("fav", "discard", "visited", "contacted")
UID = re.compile(r"^[a-z]{2}:[A-Za-z0-9._-]{1,60}$")


def clave(nombre):
    """'Matías' -> 'matias' (igual que en la versión web)."""
    s = unicodedata.normalize("NFD", nombre).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def main(base, carpeta):
    """Escribe los perfiles y devuelve cuántos."""
    con = sqlite3.connect(f"{Path(base).resolve().as_uri()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    perfiles = con.execute("SELECT * FROM profiles ORDER BY ord, name").fetchall()
    marcas = {}
    for r in con.execute("SELECT * FROM marks"):
        m = {k: 1 for k in MARCAS if r[k]}
        if r["note"] and r["note"].strip():
            m["note"] = r["note"].strip()[:2000]
        if m and UID.match(r["uid"]):
            m["updated"] = str(r["updated"] or "")[:19]
            marcas.setdefault(r["profile"], {})[r["uid"]] = m
    con.close()
    ahora = datetime.now(timezone(timedelta(hours=-3))).replace(microsecond=0, tzinfo=None)
    out = Path(carpeta)
    out.mkdir(parents=True, exist_ok=True)
    for i, p in enumerate(perfiles):
        try:
            estado = json.loads(p["state"] or "{}")
        except ValueError:
            estado = {}
        datos = {
            "version": 1,
            "nombre": p["name"],
            "orden": i,
            "estado": estado if isinstance(estado, dict) else {},
            "marcas": marcas.get(p["name"], {}),
            "actualizado": ahora.isoformat(),
        }
        f = out / f"{clave(p['name']) or f'perfil-{i + 1}'}.json"
        f.write_text(json.dumps(datos, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"  Perfil {p['name']}: {len(datos['marcas'])} marcas")
    return len(perfiles)


if __name__ == "__main__":
    sys.exit(0 if main(sys.argv[1], sys.argv[2]) else 1)
