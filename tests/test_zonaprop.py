"""Pruebas de los favoritos de la cuenta de Zonaprop.

La PC lee los favoritos con la sesión de la cuenta (ver
jacaranda/zonaprop.py); tests/datos/favoritos-leidos.json es lo que
saca jacaranda/extractors.js de tests/datos/favoritos.json (ver
tests/extractores.test.js). Lo que se guarda para la página, los que se
suman a la base y los que siguen aunque queden fuera del rango.
"""

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import db as dbm
from jacaranda import zonaprop

FAVORITOS = json.loads(
    (Path(__file__).parent / "datos" / "favoritos-leidos.json").read_text("utf-8")
)
LEIDOS = {"status": "ok", "total": len(FAVORITOS), "items": FAVORITOS}


def base(test):
    """Una base vacía."""
    con = sqlite3.connect(":memory:")
    test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    return con


def aviso(con, uid):
    """El aviso guardado en la base."""
    return con.execute("SELECT * FROM listings WHERE uid=?", (uid,)).fetchone()


class GuardarTest(unittest.TestCase):
    """Lo que se guarda de cada lectura para la página."""

    def test_lo_que_ve_la_pagina(self):
        """Cada favorito, con lo que la página muestra de él."""
        con = base(self)
        data = zonaprop.save(con, LEIDOS)
        self.assertEqual(data["estado"], "ok")
        self.assertEqual(data["leidos"], data["fecha"])
        self.assertEqual(
            [f["uid"] for f in data["favoritos"]], ["zo:60000001", "zo:55000002", "zo:51000003"]
        )
        f = data["favoritos"][0]
        self.assertEqual(
            (f["tipo"], f["precio"], f["moneda"], f["zona"], f["direccion"], f["agregado"]),
            ("PROPERTY", 100000, "USD", "Coghlan", "Estomba 2900", "2026-12-19"),
        )
        self.assertTrue(f["online"])
        self.assertEqual(dbm.meta_get(con, "zonaprop"), data)

    def test_si_no_se_pudo_leer_queda_la_ultima_lista(self):
        """Sin sesión o con un error no cambia nada en la página.

        No está "ok": si no, sacaría de Jacarandá todos los favoritos.
        """
        con = base(self)
        ok = zonaprop.save(con, LEIDOS)
        vencida = zonaprop.save(con, {"status": "sin-sesion"})
        self.assertEqual(vencida["estado"], "sin-sesion")
        self.assertEqual(vencida["leidos"], ok["leidos"])
        self.assertEqual(vencida["favoritos"], ok["favoritos"])
        error = zonaprop.save(con, {"status": "error", "error": "challenge"})
        self.assertEqual((error["estado"], error["error"]), ("error", "challenge"))
        self.assertEqual(len(error["favoritos"]), 3)
        # cerró la ventana antes de entrar: tampoco hay sesión
        self.assertEqual(zonaprop.save(con, {"status": "cerrada"})["estado"], "sin-sesion")

    def test_para_la_pagina_con_el_perfil_elegido(self):
        """La página sabe a qué perfil van y si sigue conectada."""
        con = base(self)
        self.assertIsNone(zonaprop.for_page(con))
        zonaprop.save(con, LEIDOS)
        with tempfile.TemporaryDirectory() as tmp:
            cuenta = Path(tmp) / "cuenta"
            ajustes = {"zonaprop": {"perfil": "Matías"}, "precio_max_usd": 115000}
            with (
                mock.patch.object(zonaprop, "ACCOUNT", cuenta),
                mock.patch.object(zonaprop, "settings", return_value=ajustes),
            ):
                # sin la sesión en la PC (se borró la carpeta)
                self.assertEqual(zonaprop.for_page(con)["estado"], "desconectada")
                (cuenta / "chrome").mkdir(parents=True)
                data = zonaprop.for_page(con)
                self.assertEqual((data["estado"], data["perfil"]), ("ok", "Matías"))
                # desconectar borra la sesión
                zonaprop.forget(con)
                self.assertFalse(cuenta.exists())
                data = zonaprop.for_page(con)
                self.assertEqual((data["estado"], data["favoritos"]), ("desconectada", []))


class SumarTest(unittest.TestCase):
    """Los favoritos que la búsqueda no trae se suman a la base."""

    def test_suma_los_que_la_busqueda_no_trae(self):
        """Los de otro barrio o fuera del rango, con su ficha."""
        con = base(self)
        # el primero ya lo trajo la búsqueda en su barrio
        dbm.upsert_list_item(con, 1, {**FAVORITOS[0], "lat": -34.56}, seg="Coghlan")
        con.commit()
        self.assertEqual(zonaprop.add_missing(con, 2, FAVORITOS), 1)
        # el de la búsqueda no se toca
        a = aviso(con, "zo:60000001")
        self.assertEqual((a["seg"], a["last_run"]), ("Coghlan", 1))
        self.assertEqual(json.loads(a["list_json"])["lat"], -34.56)
        # la unidad se suma (sin marcarse como nueva), con su link
        u = aviso(con, "zo:55000002")
        self.assertEqual(
            (u["seg"], u["active"], u["first_run"], u["last_run"]), (dbm.FAV_SEG, 1, 0, 2)
        )
        self.assertEqual(u["url"], "https://www.zonaprop.com.ar/propiedades/-55000002.html")
        self.assertNotIn("online", json.loads(u["list_json"]))
        self.assertEqual(
            [r[0] for r in con.execute("SELECT uid FROM prices")], ["zo:55000002", "zo:60000001"]
        )
        # el emprendimiento entero no (en Jacarandá están sus unidades)
        self.assertIsNone(aviso(con, "zo:51000003"))
        # se baja su ficha, como la de cualquier aviso nuevo
        plan, _ = dbm.details_plan(con, "zonaprop")
        self.assertIn(("zo:55000002", u["url"]), plan)
        # en la búsqueda siguiente sigue (no está en ningún barrio,
        # pero no se da de baja)
        self.assertEqual(zonaprop.add_missing(con, 3, FAVORITOS), 0)
        self.assertEqual(aviso(con, "zo:55000002")["last_run"], 3)

    def test_vuelve_uno_que_habia_salido_y_no_los_que_ya_no_estan(self):
        """Vuelve uno que salió de la búsqueda; uno finalizado, no."""
        con = base(self)
        # salió de la búsqueda (subió de precio) pero sigue publicado
        dbm.upsert_list_item(con, 1, FAVORITOS[0], seg="Coghlan")
        con.execute("UPDATE listings SET active=0, gone_at='2026-12-10' WHERE uid='zo:60000001'")
        finalizado = {**FAVORITOS[1], "online": False}
        self.assertEqual(zonaprop.add_missing(con, 2, [FAVORITOS[0], finalizado]), 1)
        a = aviso(con, "zo:60000001")
        self.assertEqual((a["active"], a["seg"], a["gone_at"]), (1, dbm.FAV_SEG, None))
        self.assertIsNone(aviso(con, "zo:55000002"))

    def test_una_unidad_fuera_del_rango_que_es_favorito_sigue(self):
        """Una unidad favorita fuera del rango no se da de baja."""
        con = base(self)
        dev = {"source": "zonaprop", "id": "9", "kind": "DEVELOPMENT", "price": 100000}
        dbm.upsert_list_item(con, 1, dev, seg="Saavedra")
        unidad = {**FAVORITOS[1], "price": 150000}
        otras = [{**unidad, "id": f"5500009{i}"} for i in range(3)]
        dbm.save_units(con, 1, "zo:9", [unidad, *otras], 0, 200000)
        # la unidad está en favoritos (se pasó de Zonaprop); otra
        # tiene una nota
        con.execute("INSERT INTO marks(profile, uid, fav) VALUES('Matías', 'zo:55000002', 1)")
        con.execute("INSERT INTO marks(profile, uid, note) VALUES('Camila', 'zo:55000090', 'ver')")
        # el rango baja a 115.000: todas quedan fuera; la última ya
        # no está publicada
        stats = dbm.save_units(con, 2, "zo:9", [unidad, *otras[:2]], 0, 115000)
        self.assertEqual(stats.get("gone"), 2)
        activas = [r[0] for r in con.execute("SELECT uid FROM listings WHERE active=1")]
        self.assertEqual(sorted(activas), ["zo:55000002", "zo:55000090", "zo:9"])
        # la que se sumó desde los favoritos de Zonaprop (todavía sin
        # marca) también sigue
        con.execute("DELETE FROM marks")
        con.execute("UPDATE listings SET active=0 WHERE uid='zo:55000002'")
        zonaprop.add_missing(con, 3, [unidad])
        # (la de la nota ya no tiene nota: se da de baja)
        stats = dbm.save_units(con, 3, "zo:9", [unidad, *otras[:2]], 0, 115000)
        self.assertEqual(stats, {"gone": 1})
        self.assertEqual(aviso(con, "zo:55000090")["active"], 0)
        self.assertEqual(aviso(con, "zo:55000002")["active"], 1)
        self.assertEqual(aviso(con, "zo:55000002")["parent"], "zo:9")


if __name__ == "__main__":
    unittest.main()
