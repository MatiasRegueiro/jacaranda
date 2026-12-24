"""Jacarandá desde la terminal (lo usa el flujo de GitHub Actions).

    python -m jacaranda buscar [--completa] [--borrar QUÉ]
    python -m jacaranda estado {traer,guardar,publicar} [--cada-dias N]
                               [--solo-meta]
    python -m jacaranda programa
    python -m jacaranda publicar CARPETA
    python -m jacaranda comparar AVISO [AVISO ...]
    python -m jacaranda zonaprop {entrar,guardar,leer,salir,clave}
                                 [--perfil PERFIL]
    python -m jacaranda diagnostico

«buscar» recorre los portales y deja todo listo; «estado» trae o guarda
la base en GitHub y publica los archivos de la página; «programa» lanza
la búsqueda automática si toca; «publicar» solo los arma en una
carpeta; «comparar» explica por qué unos avisos se juntan o no (para
depurar; AVISO es el uid, como zo:60147074, o el link del aviso);
«zonaprop» conecta la cuenta de Zonaprop de un perfil (con el email y
la contraseña que manda la página, o abriendo Chrome en la PC), lee los
favoritos o la desconecta (ver zonaprop.py); «diagnostico»
resume el estado de la base (para saber qué pasa si algo falla).

En el flujo, las opciones de «buscar» llegan también por variables de
entorno: JACARANDA_COMPLETA=true y JACARANDA_BORRAR=fichas|todo|precio.
"""

import argparse
import itertools
import os
import re
import sqlite3
import sys
import traceback

from . import (
    capas,
    diagnostico,
    estado,
    eventos,
    fotos,
    geo,
    gh,
    historia,
    indices,
    perfiles,
    programa,
    progreso,
    publicar,
    retirados,
    scrape,
    zonaprop,
)
from . import common as cm
from . import db as dbm
from .dedup import explain
from .dolar import update_dolar
from .rebuild import Memory, needs_rebuild, rebuild

# El registro en el que escribe cada comando (los demás, en el de la
# búsqueda)
LOG_NAME = {"programa": "programa", "zonaprop": "zonaprop", "diagnostico": "diagnostico"}
# Qué borrar antes de buscar (lo elige la página)
BORRAR = ("fichas", "todo", "precio")


def _after(log, mem):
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
            rebuild(con, log, mem)
    finally:
        con.close()


def _photos(log):
    """Las fotos de los favoritos nuevos, para el PDF."""
    con = dbm.connect()
    try:
        fotos.try_update(con, cm.load_config(), log)
    finally:
        con.close()


def cmd_buscar(args):
    """Busca en los portales y publica los datos para la página.

    El aviso de "terminado" sale recién cuando los datos nuevos ya están
    publicados: así todas las páginas abiertas (de cualquier persona) se
    actualizan apenas lo ven. En la búsqueda completa se publica dos
    veces: apenas está lo nuevo y al final, con las fichas renovadas.
    """
    log = cm.Log()
    client = gh.from_env()
    pub = progreso.Publisher(client, log) if client else None
    final = {}
    mem = Memory()  # lo que se compara una vez no se compara de nuevo
    full = False  # la completa: publicó lo nuevo y siguió renovando

    def on_news():
        nonlocal full
        full = True
        estado.publish(client, log)

    def hook(d):
        if d.get("state") == "terminado":  # cómo salió, para Estado
            keep = ("nuevos", "bajas_precio", "sumados", "desde_cero", "minutos", "error")
            eventos.note(
                d.get("status"),
                portales={
                    s: {k: x.get(k) for k in ("fase", "mensaje")}
                    for s, x in d.get("portals", {}).items()
                },
                completa=bool(args.completa or full),
                **{k: d[k] for k in keep if d.get(k)},
            )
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
        if args.borrar == "precio":
            cfg = cm.load_config()
            low, high = cfg["precio_min_usd"], cfg["precio_max_usd"]
            rng = (
                f"USD {cm.miles(low)} a {cm.miles(high)}" if low else f"hasta USD {cm.miles(high)}"
            )
            log(f"Borrando los avisos fuera del rango de precios ({rng})…")
            n = dbm.clear_by_price(con, low, high, cm.SOURCES)
            log(f"  {cm.miles(n)} {'aviso borrado' if n == 1 else 'avisos borrados'}")
        elif args.borrar:
            log(f"Borrando lo bajado ({'todo' if args.borrar == 'todo' else 'las fichas'})…")
            dbm.clear_downloads(con, everything=args.borrar == "todo")
        cm.tidy(everything=args.borrar == "todo", log=log)
        if perfiles.all_read():  # (si no, podría borrar un favorito)
            retirados.clean(con, log)
        if needs_rebuild(con) and con.execute("SELECT 1 FROM listings LIMIT 1").fetchone():
            geo.ensure(log)
            rebuild(con, log, mem)
    finally:
        con.close()
    status = "error"
    try:
        status = scrape.main(args, on_news if client else None, mem)
    finally:
        try:
            if status != "detenida":
                _after(log, mem)
                _photos(log)
            mem = None  # (ya no hace falta, y publicar también ocupa)
            diagnostico.save(log)
            eventos.note()  # (con lo que salió mal hasta acá)
            if client:
                # una vez por día, al final de la completa, se sube
                # todo; las demás veces, lo que cambió desde entonces
                estado.publish(client, log, whole=full)
        except Exception as e:
            log(f"No pude publicar los datos para la página: {e}")
            if final:
                final["error"] = (
                    "No se pudieron publicar los datos nuevos; van con la próxima búsqueda."
                )
                eventos.note(sin_publicar=True)
        finally:
            if pub:
                if final:
                    pub(final)
                pub.flush()
        if status != "detenida":  # (GitHub corta el proceso enseguida)
            _shrink(log)
    return 0 if status in ("ok", "parcial", "detenida") else 1


def _shrink(log):
    """Achica la base, ya con todo publicado.

    Después de "borrar todo" lo que se bajó quedó sin comprimir: recién
    ahora hay avisos para armar los diccionarios (ver db.compress).
    """
    con = dbm.connect()
    try:
        dbm.compress(con, log)
        dbm.compact_if_loose(con)
    except sqlite3.Error as e:  # (otro programa la está usando)
        log(f"  No pude achicar la base; queda para la próxima: {e}")
    finally:
        con.close()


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
        estado.publish(client, log, only_meta=args.solo_meta)
    return 0


def cmd_programa(_args):
    """Lanza la búsqueda automática si toca (corre cada 15 minutos).

    Si no toca, pide leer los favoritos de Zonaprop si hace rato que
    no se leen.
    """
    log = cm.Log("programa")
    client = gh.from_env()
    if not client:
        log("Falta GITHUB_TOKEN y GITHUB_REPOSITORY (corre dentro de GitHub Actions).")
        return 2
    if programa.run(client, cm.settings(), log):
        eventos.note("busqueda")
        return 0
    try:
        eventos.note("zonaprop" if programa.zonaprop(client, log) else "nada")
    except Exception as e:  # (no frena la búsqueda automática)
        log(f"No pude pedir los favoritos de Zonaprop: {e}")
        eventos.note("error")
    return 0


def cmd_publicar(args):
    """Arma los archivos de la página en una carpeta."""
    publicar.publish(args.carpeta, cm.Log())
    return 0


def _uid(con, text):
    """El uid de un aviso a partir del uid o de su link."""
    text = text.strip()
    row = con.execute("SELECT uid FROM listings WHERE uid=? OR url=?", (text, text)).fetchone()
    if row:
        return row[0]
    # el número del link (en Mercado Libre, MLA-12 es el aviso MLA12)
    for w in sorted(re.findall(r"[0-9a-f]*\d[0-9a-f]*", text), key=len, reverse=True):
        row = con.execute(
            "SELECT uid FROM listings WHERE source_id IN (?, ?)", (w, "MLA" + w)
        ).fetchone()
        if row:
            return row[0]
    return None


def cmd_comparar(args):
    """Muestra los datos de cada aviso y por qué se juntan o no."""
    con = dbm.connect()
    try:
        recs = []
        for text in args.avisos:
            uid = _uid(con, text)
            row = (
                uid
                and con.execute(
                    "SELECT uid, source, active, cluster, norm_json FROM listings WHERE uid=?",
                    (uid,),
                ).fetchone()
            )
            if not row or not row["norm_json"]:
                print(f"{text}: no está en la base (o falta normalizarlo).")
                return 1
            n = dbm.load(row["norm_json"])
            n["uid"], n["source"] = row["uid"], row["source"]
            grupo = [
                r[0]
                for r in con.execute(
                    "SELECT uid FROM listings WHERE cluster=? AND uid<>? AND active=1",
                    (row["cluster"], uid),
                )
            ]
            print(f"{uid} ({'activo' if row['active'] else 'dado de baja'})")
            for k in ("address", "barrio", "price", "currency", "ambientes", "sup_cubierta"):
                print(f"  {k}: {n.get(k)}")
            print(f"  junto con: {', '.join(grupo) or 'ninguno'}")
            recs.append(n)
        for a, b in itertools.combinations(recs, 2):
            print(f"\n{a['uid']} y {b['uid']}:")
            for line in explain(a, b):
                print("  " + line)
        return 0
    finally:
        con.close()


def cmd_diagnostico(_args):
    """Resume el estado de la base."""
    return diagnostico.run(cm.Log("diagnostico"))


def cmd_zonaprop(args):
    """Conecta una cuenta de Zonaprop, lee o la desconecta."""
    return zonaprop.run(args.accion, args.perfil)


def _run(args):
    """Corre un comando; si se cae, lo anota (y devuelve 1).

    El error va también al archivo del registro: lo de la pantalla solo
    queda en GitHub.
    """
    try:
        return args.fn(args)
    except Exception as e:
        cm.Log(LOG_NAME.get(args.cmd, "actualizacion"))(f"ERROR\n{traceback.format_exc()}")
        eventos.note("error", error=f"{e.__class__.__name__}: {e}"[:300])
        return 1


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
        choices=BORRAR,
        default=os.environ.get("JACARANDA_BORRAR")
        if os.environ.get("JACARANDA_BORRAR") in BORRAR
        else None,
        help="antes de buscar: volver a bajar las fichas, todo, o borrar lo que "
        "quedó fuera del rango de precios",
    )
    b.add_argument("--solo-listados", action="store_true", help=argparse.SUPPRESS)
    b.add_argument("--portal", choices=cm.SOURCES, help=argparse.SUPPRESS)
    b.add_argument("--max-fichas", type=int, default=0, help=argparse.SUPPRESS)
    b.set_defaults(fn=cmd_buscar)
    e = sub.add_parser("estado", help="la base y lo publicado, en GitHub")
    e.add_argument("accion", choices=("traer", "guardar", "publicar"))
    e.add_argument("--cada-dias", type=float, default=0, help="guardar solo si pasaron N días")
    e.add_argument(
        "--solo-meta",
        action="store_true",
        help="publicar solo los favoritos de Zonaprop y sus fotos",
    )
    e.set_defaults(fn=cmd_estado)
    sub.add_parser("programa", help="lanzar la búsqueda automática si toca").set_defaults(
        fn=cmd_programa
    )
    p = sub.add_parser("publicar", help="armar los archivos de la página")
    p.add_argument("carpeta")
    p.set_defaults(fn=cmd_publicar)
    c = sub.add_parser("comparar", help="explicar por qué unos avisos se juntan o no")
    c.add_argument("avisos", nargs="+", metavar="AVISO", help="uid o link del aviso")
    c.set_defaults(fn=cmd_comparar)
    z = sub.add_parser("zonaprop", help="las cuentas de Zonaprop: conectar, leer, desconectar")
    z.add_argument("accion", choices=("entrar", "guardar", "leer", "salir", "clave"))
    # (o JACARANDA_PERFIL; lo cifrado llega solo por JACARANDA_CUENTA)
    z.add_argument("--perfil", help="el perfil de Jacarandá de la cuenta")
    z.set_defaults(fn=cmd_zonaprop)
    sub.add_parser("diagnostico", help="resumen del estado de la base").set_defaults(
        fn=cmd_diagnostico
    )
    args = ap.parse_args(argv)
    if args.cmd not in eventos.KINDS:
        return _run(args)
    with eventos.record(args.cmd) as event:
        code = _run(args)
        event.result = event.result or ("error" if code else "ok")
    return code


if __name__ == "__main__":
    sys.exit(main())
