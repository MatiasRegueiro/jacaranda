"""Lo que hizo la PC en cada corrida, para la página de Estado.

GitHub solo sabe si el programa terminó sin errores: una búsqueda en la
que Mercado Libre dejó de contestar por la mitad también le figura como
«terminó bien». Acá queda cómo salió de verdad cada búsqueda y cada
tarea de Zonaprop: el resultado, cómo quedó cada portal y lo que salió
mal, con el número de la corrida de GitHub para juntarlos en la página.

    with eventos.record("buscar"):
        eventos.note("parcial", portales={…})

Va a la base (tabla events), que se publica al final de cada búsqueda y
de cada tarea de Zonaprop. Anotar nunca frena a quien lo pide: si la
base está ocupada, se sigue sin anotar.
"""

import contextlib
import json
import os
import re
import sqlite3
from datetime import timedelta

from . import common
from . import db as dbm

KINDS = ("buscar", "zonaprop")
PUBLISH = 250  # los que se publican (los más nuevos)

_current = None  # el de esta corrida


def version():
    """La versión del programa: el commit que pide el flujo (o None).

    Llega en JACARANDA_VERSION: en la PC no hay git, así que GitHub baja
    el código sin la carpeta .git.
    """
    commit = os.environ.get("JACARANDA_VERSION") or ""
    return commit[:7] if re.fullmatch(r"[0-9a-f]{40}", commit) else None


class Event:
    """Una corrida: se va completando y se guarda cada vez."""

    def __init__(self, kind):
        """Empieza ahora."""
        self.kind, self.result, self.row = kind, None, None
        self.started, self.finished = common.now_iso(), None
        self.data = {"version": version(), "pc": os.environ.get("RUNNER_NAME")}

    def save(self):
        """Lo guarda en la base (si hay: acá no se crea)."""
        if not dbm.DB_PATH.exists():
            return  # (con una vacía no se traería la copia de GitHub)
        # de una búsqueda, lo que salió mal; las otras escriben poco
        said = {"avisos": list(common.Log.issues)}
        if self.kind != "buscar" or self.result == "error":
            said["registro"] = list(common.Log.recent)
        data = json.dumps(
            {k: v for k, v in {**self.data, **said}.items() if v not in (None, [], "")},
            ensure_ascii=False,
        )
        run = os.environ.get("GITHUB_RUN_ID")
        try:
            con = dbm.connect()
            try:
                with con:
                    if self.row is None:
                        old = common.now() - timedelta(days=common.LOG_DAYS)
                        con.execute("DELETE FROM events WHERE started<?", (old.isoformat(),))
                        self.row = con.execute(
                            "INSERT INTO events(run, kind, started) VALUES(?,?,?)",
                            (run, self.kind, self.started),
                        ).lastrowid
                    con.execute(
                        "UPDATE events SET finished=?, result=?, data=? WHERE id=?",
                        (self.finished, self.result, data, self.row),
                    )
            finally:
                con.close()
        except sqlite3.Error as e:
            print(f"(no pude anotar el evento: {e})", flush=True)


def note(result=None, **data):
    """Suma algo a la corrida de ahora (sin una, no hace nada)."""
    if _current:
        _current.result = result or _current.result
        _current.data.update(data)
        _current.save()


def add(key, item):
    """Suma algo a una lista de la corrida de ahora.

    En GitHub, publicar los favoritos es otro paso (otro proceso): va a
    lo que ya se anotó de esa misma corrida.
    """
    if _current:
        note(**{key: [*_current.data.get(key, []), item]})
        return
    run = os.environ.get("GITHUB_RUN_ID")
    if not run or not dbm.DB_PATH.exists():
        return
    try:
        con = dbm.connect()
        try:
            with con:
                row = con.execute(
                    "SELECT id, data FROM events WHERE run=? ORDER BY id DESC LIMIT 1", (run,)
                ).fetchone()
                if row:
                    data = json.loads(row["data"] or "{}")
                    data[key] = [*data.get(key, []), item]
                    con.execute(
                        "UPDATE events SET data=? WHERE id=?",
                        (json.dumps(data, ensure_ascii=False), row["id"]),
                    )
        finally:
            con.close()
    except sqlite3.Error as e:
        print(f"(no pude anotar el evento: {e})", flush=True)


@contextlib.contextmanager
def record(kind):
    """Anota una corrida, de principio a fin."""
    global _current
    common.Log.recent.clear()
    common.Log.issues.clear()
    _current = event = Event(kind)
    event.save()
    try:
        yield event
    except BaseException:
        event.result = "error"
        raise
    finally:
        event.finished = common.now_iso()
        event.save()
        _current = None


def for_page(con):
    """Los últimos, del más nuevo al más viejo.

    Las fechas van con la zona horaria: la página las compara con las de
    GitHub.
    """

    def when(iso):
        return iso and f"{iso}-03:00"

    return [
        {
            "corrida": r["run"],
            "tipo": r["kind"],
            "inicio": when(r["started"]),
            "fin": when(r["finished"]),
            "resultado": r["result"],
            **json.loads(r["data"] or "{}"),
        }
        for r in con.execute("SELECT * FROM events ORDER BY id DESC LIMIT ?", (PUBLISH,))
    ]
