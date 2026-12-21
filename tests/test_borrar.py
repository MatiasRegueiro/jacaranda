"""Pruebas de lo que se borra antes de una búsqueda.

Todo, las fichas, lo que quedó fuera del rango de precios y los
archivos que sobran en la carpeta de datos.
"""

import json
import os
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import common
from jacaranda import db as dbm
from jacaranda.__main__ import main

# Un aviso de cada caso: precio, moneda, si sigue publicado y su marca
AVISOS = {
    "zo:barato": (50000, "USD", 1, None),
    "zo:medio": (80000, "USD", 1, None),
    "zo:caro": (130000, "USD", 1, None),
    "ar:pesos": (90000000, "ARS", 1, None),
    "ar:consultar": (None, None, 1, None),
    "me:favorito": (40000, "USD", 1, "fav"),
    "ca:nota": (140000, "U$S", 0, "note"),
}


def base(test):
    """Una base con los avisos, sus precios y una búsqueda."""
    con = sqlite3.connect(":memory:")
    test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    for uid, (price, cur, active, mark) in AVISOS.items():
        src = next(s for s in common.SOURCES if s.startswith(uid[:2]))
        item = {"source": src, "id": uid[3:], "price": price, "currency": cur}
        con.execute(
            "INSERT INTO listings(uid, source, source_id, list_json, detail_json, detail_at, "
            "norm_json, active, first_run, last_run, seg) VALUES(?,?,?,?,?,?,?,?,1,1,'Palermo')",
            (uid, src, uid[3:], json.dumps(item), '{"ok": true}', "2026-12-01", "{}", active),
        )
        con.execute("INSERT INTO prices VALUES(?, '2026-12-01', ?, ?)", (uid, price, cur))
        if mark:
            con.execute(
                "INSERT INTO marks(profile, uid, fav, note) VALUES('matias', ?, ?, ?)",
                (uid, int(mark == "fav"), "llamar" if mark == "note" else None),
            )
    con.execute("INSERT INTO source_runs VALUES(1, 'zonaprop', 1, 10, 10, 0)")
    for k, v in {
        "tope_zonaprop": 120000,
        "piso_zonaprop": 0,
        "barrios_zonaprop": ["Palermo"],
        "baseline_zonaprop": 1,
        "segok_zonaprop": {"Palermo": 1},
        "completa_zonaprop": "2026-12-01T09:00:00",
        "dolar": {"venta": 1450},
        "ritmo_zonaprop": 2.5,
    }.items():
        dbm.meta_set(con, k, v)
    con.commit()
    return con


def uids(con, table="listings"):
    """Los avisos que quedan en una tabla."""
    return {r[0] for r in con.execute(f"SELECT DISTINCT uid FROM {table}")}  # nosec B608


class BorrarTodoTest(unittest.TestCase):
    """Borrar todo y bajarlo de nuevo."""

    def test_borra_todo_menos_favoritos_y_notas(self):
        """Quedan los marcados, con la ficha para volver a bajar."""
        con = base(self)
        dbm.clear_downloads(con, everything=True)
        self.assertEqual(uids(con), {"me:favorito", "ca:nota"})
        self.assertEqual(uids(con, "prices"), {"me:favorito", "ca:nota"})
        self.assertEqual(con.execute("SELECT COUNT(*) FROM source_runs").fetchone()[0], 0)
        rows = con.execute("SELECT detail_at, detail_tries, dirty FROM listings").fetchall()
        self.assertEqual({tuple(r) for r in rows}, {(None, 0, 1)})
        # se olvida lo que la búsqueda sabía de cada barrio; el dólar y
        # el ritmo de cada portal, no
        keys = {r[0] for r in con.execute("SELECT k FROM meta")}
        self.assertEqual(keys, {"dolar", "ritmo_zonaprop", "data_version"})
        self.assertEqual(uids(con, "marks"), {"me:favorito", "ca:nota"})

    def test_volver_a_bajar_las_fichas(self):
        """Todo queda; las fichas se vuelven a pedir."""
        con = base(self)
        dbm.clear_downloads(con)
        self.assertEqual(uids(con), set(AVISOS))
        self.assertEqual(con.execute("SELECT COUNT(detail_at) FROM listings").fetchone()[0], 0)
        self.assertEqual(con.execute("SELECT COUNT(detail_json) FROM listings").fetchone()[0], 7)
        self.assertEqual(dbm.meta_get(con, "tope_zonaprop"), 120000)

    def test_el_wal_no_queda_grande(self):
        """El -wal se vacía y no vuelve a crecer sin límite."""
        with (
            tempfile.TemporaryDirectory() as d,
            mock.patch.object(dbm, "DB_PATH", Path(d) / "b.db"),
        ):
            con = dbm.connect()
            self.assertEqual(con.execute("PRAGMA journal_size_limit").fetchone()[0], dbm.WAL_LIMIT)
            con.execute("CREATE TABLE t(x)")
            with dbm.tx(con):
                con.executemany("INSERT INTO t VALUES(?)", [("x" * 1000,)] * 3000)
            dbm.clear_downloads(con, everything=True)
            self.assertEqual((Path(d) / "b.db-wal").stat().st_size, 0)
            con.close()


class BorrarPorPrecioTest(unittest.TestCase):
    """Borrar los que quedaron fuera del rango de precios."""

    def test_rango(self):
        """Se van los de menos del mínimo y los de más del máximo."""
        con = base(self)
        n = dbm.clear_by_price(con, 55000, 115000, ("zonaprop", "argenprop"))
        self.assertEqual(n, 2)
        # en pesos o sin precio no se sabe: quedan; con favorito o nota
        # también, aunque estén afuera
        self.assertEqual(uids(con), set(AVISOS) - {"zo:barato", "zo:caro"})
        self.assertEqual(uids(con, "prices"), uids(con))
        # si después se amplía el rango, lo que entra no es "nuevo"
        self.assertEqual(dbm.meta_get(con, "tope_zonaprop"), 115000)
        self.assertEqual(dbm.meta_get(con, "piso_zonaprop"), 55000)
        self.assertIsNone(dbm.meta_get(con, "tope_argenprop"))

    def test_solo_maximo(self):
        """Sin mínimo, solo se van los caros."""
        con = base(self)
        self.assertEqual(dbm.clear_by_price(con, 0, 100000), 1)
        self.assertNotIn("zo:caro", uids(con))
        self.assertEqual(dbm.meta_get(con, "piso_zonaprop"), 0)

    def test_nada_afuera(self):
        """Si no hay nada afuera, no cambia nada."""
        con = base(self)
        version = dbm.meta_get(con, "data_version")
        self.assertEqual(dbm.clear_by_price(con, 0, 200000), 0)
        self.assertEqual(dbm.meta_get(con, "data_version"), version)

    def test_precio_del_listado(self):
        """El precio que usa el portal para buscar: el del listado."""
        self.assertEqual(dbm.list_price_usd('{"price": 69900, "currency": "USD"}'), 69900)
        self.assertEqual(dbm.list_price_usd('{"price": "69900", "currency": "u$s"}'), 69900)
        self.assertIsNone(dbm.list_price_usd('{"price": 1, "currency": "USD"}'))  # "consultar"
        self.assertIsNone(dbm.list_price_usd('{"price": 90000000, "currency": "ARS"}'))
        self.assertIsNone(dbm.list_price_usd("no es json"))
        self.assertIsNone(dbm.list_price_usd(None))


class OrdenarCarpetaTest(unittest.TestCase):
    """Lo que sobra en la carpeta de datos."""

    def setUp(self):
        """Una carpeta de datos con de todo."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        for name in ("DATA", "LOGS", "BROWSER_PROFILE"):
            sub = {"DATA": "", "LOGS": "logs", "BROWSER_PROFILE": "perfil-navegador"}[name]
            p = mock.patch.object(common, name, self.data / sub)
            p.start()
            self.addCleanup(p.stop)
        files = {
            "progreso.json.tmp": "a medio escribir",
            "progreso.json": "{}",
            "buscador.db": "base",
            "geo/_descarga.tmp": "x" * 2000,
            "geo/capas.json": "{}",
            "logs/2026-08-01-actualizacion.log": "viejo",
            "logs/2026-12-13-actualizacion.log": "de hoy",
            "perfil-navegador/chrome/Default/Cache/Cache_Data/f_000001": "x" * 3000,
            "perfil-navegador/chrome/Default/Code Cache/js/abc": "x",
            "perfil-navegador/chrome/Default/Network/Cookies": "cookies",
            "perfil-navegador/chrome/Default/Local Storage/leveldb/000003.log": "ls",
            "perfil-navegador/chrome/GrShaderCache/data_0": "x",
            "perfil-navegador/chrome/Local State": "{}",
        }
        for name, text in files.items():
            p = self.data / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text)
        viejo = time.time() - (common.LOG_DAYS + 5) * 86400
        os.utime(self.data / "logs/2026-08-01-actualizacion.log", (viejo, viejo))

    def files(self):
        """Los archivos que quedan."""
        return {p.relative_to(self.data).as_posix() for p in self.data.rglob("*") if p.is_file()}

    def test_cada_busqueda(self):
        """Lo a medio escribir y los registros viejos."""
        common.tidy(log=lambda *_: None)
        left = self.files()
        self.assertNotIn("progreso.json.tmp", left)
        self.assertNotIn("geo/_descarga.tmp", left)
        self.assertNotIn("logs/2026-08-01-actualizacion.log", left)
        self.assertLessEqual(
            {
                "progreso.json",
                "buscador.db",
                "geo/capas.json",
                "logs/2026-12-13-actualizacion.log",
            },
            left,
        )
        self.assertIn("perfil-navegador/chrome/Default/Cache/Cache_Data/f_000001", left)

    def test_registros_del_runner(self):
        """Los del runner (_diag): los de más de DIAG_DAYS días."""
        runner = Path(tempfile.mkdtemp())
        (runner / "_work" / "_temp").mkdir(parents=True)
        (runner / "_diag" / "pages").mkdir(parents=True)
        for nombre in ("Runner_1.log", "Worker_1.log", "Worker_2.log", "pages/x.log"):
            (runner / "_diag" / nombre).write_text("x")
        viejo = time.time() - (common.DIAG_DAYS + 1) * 86400
        for nombre in ("Runner_1.log", "Worker_1.log", "pages/x.log"):
            os.utime(runner / "_diag" / nombre, (viejo, viejo))
        with mock.patch.dict(os.environ, {"RUNNER_TEMP": str(runner / "_work" / "_temp")}):
            common.tidy(log=lambda *_: None)
        quedan = {
            p.relative_to(runner / "_diag").as_posix() for p in (runner / "_diag").rglob("*.log")
        }
        self.assertEqual(quedan, {"Worker_2.log", "pages/x.log"})
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(common.runner_diag())

    def test_borrar_todo(self):
        """Borrar todo: también lo que guardó el navegador."""
        common.tidy(everything=True, log=lambda *_: None)
        left = {p for p in self.files() if p.startswith("perfil-navegador/")}
        self.assertEqual(
            left,
            {
                "perfil-navegador/chrome/Default/Network/Cookies",
                "perfil-navegador/chrome/Default/Local Storage/leveldb/000003.log",
                "perfil-navegador/chrome/Local State",
            },
        )
        self.assertFalse((self.data / "perfil-navegador/chrome/Default/Cache").exists())


class OpcionesTest(unittest.TestCase):
    """Qué acepta "python -m jacaranda buscar --borrar"."""

    def test_borrar_precio(self):
        """La página puede pedir "precio" (variable del flujo)."""
        with (
            mock.patch.dict(os.environ, {"JACARANDA_BORRAR": "precio"}),
            mock.patch("jacaranda.__main__.cmd_buscar", return_value=0) as run,
        ):
            main(["buscar"])
        self.assertEqual(run.call_args[0][0].borrar, "precio")
        with (
            mock.patch.dict(os.environ, {"JACARANDA_BORRAR": "nada"}),
            mock.patch("jacaranda.__main__.cmd_buscar", return_value=0) as run,
        ):
            main(["buscar"])
        self.assertIsNone(run.call_args[0][0].borrar)


if __name__ == "__main__":
    unittest.main()
