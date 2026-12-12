"""Jacarandá desde la terminal (lo usa el flujo de GitHub Actions).

    python -m jacaranda buscar [--completa] [--borrar {fichas,todo}]
    python -m jacaranda estado {traer,guardar,publicar} [--cada-dias N]
    python -m jacaranda programa
    python -m jacaranda publicar CARPETA
    python -m jacaranda importar CARPETA_DEL_REPO_DE_DATOS

«buscar» recorre los portales y deja todo listo; «estado» trae o guarda
la base en GitHub y publica los archivos de la página; «programa» lanza
la búsqueda automática si toca; «publicar» solo
los arma en una carpeta; «importar» pasa los perfiles y las marcas de
la versión de escritorio a archivos del repositorio de datos.

En el flujo, las opciones de «buscar» llegan también por variables de
entorno: JACARANDA_COMPLETA=true y JACARANDA_BORRAR=fichas|todo.
"""

import argparse
import os
import sys

from . import (
    capas,
    estado,
    geo,
    gh,
    historia,
    indices,
    perfiles,
    programa,
    progreso,
    publicar,
    scrape,
)
from . import common as cm
from . import db as dbm
from .dolar import update_dolar
from .rebuild import needs_rebuild, rebuild


def _after(log):
    """Completa los datos después de recorrer los portales.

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
            changed |= bool(geo.Index() and geo.fill_geocache(con, log, limit=1500, budget=120))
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
    """Busca en los portales y publica los datos para la página.

    El aviso de "terminado" sale recién cuando los datos nuevos ya están
    publicados: así todas las páginas abiertas (de cualquier persona) se
    actualizan apenas lo ven.
    """
    log = cm.Log()
    client = gh.from_env()
    pub = progreso.Publisher(client, log) if client else None
    final = {}

    def hook(d):
        # al detenerla se avisa enseguida (quizá no llega a publicar)
        if d.get("state") == "terminado" and d.get("status") != "detenida":
            final.clear()
            final.update(d)
            d = {**d, "state": "corriendo", "mensaje": "Preparando los datos para la página…"}
        if pub:
            pub(d)

    cm.progress_hook = hook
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
            if status != "detenida":
                _after(log)
            if client:
                estado.publish(client, log)
        except Exception as e:
            log(f"No pude publicar los datos para la página: {e}")
            if final:
                final["error"] = (
                    "No se pudieron publicar los datos nuevos; van con la próxima búsqueda."
                )
        finally:
            if pub:
                if final:
                    pub(final)
                pub.flush()
    return 0 if status in ("ok", "parcial", "detenida") else 1


def cmd_estado(args):
    """Trae o guarda la base en GitHub, o publica para la página."""
    log = cm.Log()
    client = gh.from_env()
    if not client:
        log("Falta GITHUB_TOKEN y GITHUB_REPOSITORY (corre dentro de GitHub Actions).")
        return 2
    if args.accion == "traer":
        estado.traer(client, log)
    elif args.accion == "guardar":
        estado.guardar(client, log, every_days=args.cada_dias)
    else:
        estado.publish(client, log)
    return 0


def cmd_programa(_args):
    """Lanza la búsqueda automática si toca (corre cada 15 minutos)."""
    log = cm.Log("programa")
    client = gh.from_env()
    if not client:
        log("Falta GITHUB_TOKEN y GITHUB_REPOSITORY (corre dentro de GitHub Actions).")
        return 2
    programa.run(client, cm.settings(), log)
    return 0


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
    b.add_argument(
        "--completa",
        action="store_true",
        default=os.environ.get("JACARANDA_COMPLETA") == "true",
        help="recorrer todo, no solo lo nuevo",
    )
    b.add_argument(
        "--borrar",
        choices=("fichas", "todo"),
        default=os.environ.get("JACARANDA_BORRAR")
        if os.environ.get("JACARANDA_BORRAR") in ("fichas", "todo")
        else None,
        help="volver a bajar antes de buscar",
    )
    b.add_argument("--solo-listados", action="store_true", help=argparse.SUPPRESS)
    b.add_argument("--portal", choices=cm.SOURCES, help=argparse.SUPPRESS)
    b.add_argument("--max-fichas", type=int, default=0, help=argparse.SUPPRESS)
    b.set_defaults(fn=cmd_buscar)
    e = sub.add_parser("estado", help="la base y lo publicado, en GitHub")
    e.add_argument("accion", choices=("traer", "guardar", "publicar"))
    e.add_argument("--cada-dias", type=float, default=0, help="guardar solo si pasaron N días")
    e.set_defaults(fn=cmd_estado)
    sub.add_parser("programa", help="lanzar la búsqueda automática si toca").set_defaults(
        fn=cmd_programa
    )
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
