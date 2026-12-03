"""Jacarandá desde la terminal (lo usa GitHub Actions).

    python -m jacaranda buscar [--completa] [--borrar {fichas,todo}]
    python -m jacaranda publicar CARPETA
    python -m jacaranda importar CARPETA_DEL_REPO_DE_DATOS

«buscar» recorre los portales y deja todo listo; «publicar» arma los
archivos de la página; «importar» pasa los perfiles y las marcas de la
versión de escritorio a archivos del repositorio de datos (una vez).
"""

import argparse
import sys

from . import capas, geo, historia, indices, perfiles, progreso, publicar, scrape
from . import common as cm
from . import db as dbm
from .dolar import update_dolar
from .rebuild import needs_rebuild, rebuild


def _after(log):
    """Lo que antes hacía la página al abrirse.

    Ubica más direcciones, renueva el dólar, la UVA, el m² oficial y las
    capas del entorno. Cada cosa por separado: si una falla, sigue.
    """
    con = dbm.connect()
    try:
        changed = False
        try:
            before = (dbm.meta_get(con, "dolar") or {}).get("venta")
            changed |= update_dolar(con, log).get("venta") != before
        except Exception as e:
            log(f"  (no pude actualizar el dólar: {e})")
        try:
            changed |= bool(geo.Index() and geo.fill_geocache(con, log, limit=1500, budget=240))
        except Exception as e:
            log(f"  (no pude ubicar más direcciones: {e})")
        for task in (lambda: indices.update(con, log), lambda: historia.ensure(log)):
            try:
                task()
            except Exception as e:
                log(f"  (no pude actualizar los índices: {e})")
        try:
            changed |= bool(capas.ensure(con, log))
        except Exception as e:
            log(f"  (no pude actualizar las capas del entorno: {e})")
        if changed:
            rebuild(con, log)
    finally:
        con.close()


def cmd_buscar(args):
    """Busca en los portales y deja la base lista para publicar."""
    log = cm.Log()
    pub = progreso.from_env(log)
    cm.progress_hook = pub
    con = dbm.connect()
    try:
        dbm.sync_marks(con, perfiles.marks_by_profile())
        if args.borrar:
            log(f"Borrando lo bajado ({'todo' if args.borrar == 'todo' else 'las fichas'})…")
            dbm.clear_downloads(con, everything=args.borrar == "todo")
        if needs_rebuild(con) and con.execute("SELECT 1 FROM listings LIMIT 1").fetchone():
            geo.ensure(log)
            rebuild(con, log)
    finally:
        con.close()
    status = "error"
    try:
        status = scrape.main(args)
    finally:
        try:
            _after(log)
        finally:
            if pub:
                pub.flush()
    return 0 if status in ("ok", "parcial", "detenida") else 1


def cmd_publicar(args):
    """Arma los archivos de la página en una carpeta."""
    publicar.publish(args.carpeta, cm.Log())
    return 0


def cmd_importar(args):
    """Pasa perfiles y marcas de la base al repositorio de datos."""
    n = perfiles.export_from_db(args.repo)
    print(f"Perfiles pasados: {n}")
    return 0


def main(argv=None):
    """Punto de entrada."""
    ap = argparse.ArgumentParser(prog="python -m jacaranda")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("buscar", help="buscar avisos nuevos en los portales")
    b.add_argument("--completa", action="store_true", help="recorrer todo, no solo lo nuevo")
    b.add_argument("--borrar", choices=("fichas", "todo"), help="volver a bajar antes de buscar")
    b.add_argument("--solo-listados", action="store_true", help=argparse.SUPPRESS)
    b.add_argument("--portal", choices=cm.SOURCES, help=argparse.SUPPRESS)
    b.add_argument("--max-fichas", type=int, default=0, help=argparse.SUPPRESS)
    b.set_defaults(fn=cmd_buscar)
    p = sub.add_parser("publicar", help="armar los archivos de la página")
    p.add_argument("carpeta")
    p.set_defaults(fn=cmd_publicar)
    i = sub.add_parser("importar", help="pasar perfiles y marcas de la base al repo de datos")
    i.add_argument("repo")
    i.set_defaults(fn=cmd_importar)
    args = ap.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
