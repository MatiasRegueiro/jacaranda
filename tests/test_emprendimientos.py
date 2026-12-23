"""Pruebas de los emprendimientos de Zonaprop.

El aviso de un emprendimiento junta datos de todas sus unidades ("1, 2
y 3 ambientes", el precio de la más barata). Cada unidad es un
departamento: se guarda como un aviso aparte, con los datos que trae la
página del emprendimiento. tests/datos/unidades.json son las unidades
que saca jacaranda/extractors.js de tests/datos/emprendimiento.json
(ver tests/extractores.test.js).
"""

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import db as dbm
from jacaranda import geo, lista
from jacaranda.normalize import normalize
from jacaranda.rebuild import rebuild

UNIDADES = json.loads((Path(__file__).parent / "datos" / "unidades.json").read_text("utf-8"))
DEV = "zo:58427853"
# lo que dice el listado del emprendimiento: el precio de la más barata
# y los ambientes de la más grande
LISTADO = {
    "source": "zonaprop",
    "id": "58427853",
    "kind": "DEVELOPMENT",
    "url": "https://www.zonaprop.com.ar/propiedades/emprendimiento/x-58427853.html",
    "title": "V. palermo departamentos 1, 2 y 3 ambientes a estrenar",
    "price": 113000,
    "currency": "USD",
    "ambientes": 3,
    "address": "AV FRANCISCO ACUÑA DE FIGUEROA al 1212",
    "loc_chain": ["Palermo", "Capital Federal", "Argentina"],
}


def base(test):
    """Una base con el emprendimiento visto en la búsqueda 1."""
    con = sqlite3.connect(":memory:")
    test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    dbm.upsert_list_item(con, 1, LISTADO, seg="Palermo")
    return con


def unidad(i=0, **cambios):
    """Una unidad, con cambios."""
    return {**UNIDADES[i], **cambios}


def fila(con, uid):
    """La fila de un aviso."""
    return con.execute("SELECT * FROM listings WHERE uid=?", (uid,)).fetchone()


class UnidadesTest(unittest.TestCase):
    """Las unidades se guardan como avisos propios."""

    def test_solo_las_del_rango(self):
        """La de 113.000 entra; las de 116.500 y 227.000, no."""
        con = base(self)
        r = dbm.save_units(con, 2, DEV, UNIDADES, 0, 115000)
        self.assertEqual(r, {"base": 1})  # el emprendimiento ya se conocía
        u = fila(con, "zo:58427857")
        self.assertEqual(
            (u["parent"], u["seg"], u["active"], u["first_run"]), (DEV, "Palermo", 1, 0)
        )
        self.assertIsNotNone(u["detail_at"])  # la página del emprendimiento ya es su ficha
        self.assertIsNone(fila(con, "zo:58427859"))
        # con un rango más amplio, entran las tres
        self.assertEqual(dbm.save_units(con, 3, DEV, UNIDADES, 0, 300000), {"nuevo": 2})

    def test_emprendimiento_nuevo(self):
        """Si el emprendimiento es nuevo, sus unidades también."""
        con = base(self)
        self.assertEqual(dbm.save_units(con, 1, DEV, UNIDADES, 0, 115000), {"nuevo": 1})

    def test_cambios(self):
        """Una que baja de precio, una que se vende y una nueva."""
        con = base(self)
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 200000)
        r = dbm.save_units(
            con,
            3,
            DEV,
            [unidad(0, price=110000), unidad(0, id="70000001", price=99000)],
            0,
            200000,
        )
        self.assertEqual(r, {"baja": 1, "nuevo": 1, "gone": 1})
        self.assertEqual(fila(con, "zo:58427862")["active"], 0)  # ya no está en el emprendimiento
        self.assertEqual(fila(con, "zo:70000001")["parent"], DEV)

    def test_en_pesos_y_sin_precio(self):
        """En pesos, al dólar; sin precio no se sabe: no entra."""
        con = base(self)
        units = [unidad(0, price=145_000_000, currency="$"), unidad(2, price=1)]
        self.assertEqual(dbm.save_units(con, 2, DEV, units, 0, 115000, dolar=1450), {"base": 1})
        self.assertEqual(dbm.save_units(con, 3, DEV, units[:1], 0, 115000), {"gone": 1})

    def test_siguen_mientras_aparezca_el_emprendimiento(self):
        """Las unidades no aparecen solas en el listado."""
        con = base(self)
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 115000)
        dbm.touch_units(con, 5, [DEV])
        self.assertEqual(fila(con, "zo:58427857")["last_run"], 5)

    def test_emprendimiento_finalizado(self):
        """Si se finaliza el emprendimiento, también sus unidades."""
        con = base(self)
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 115000)
        dbm.save_detail(con, DEV, {"error": "gone", "gone": True})
        self.assertEqual(fila(con, "zo:58427857")["active"], 0)

    def test_fichas_para_bajar(self):
        """Va el emprendimiento sin unidades leídas; ellas, nunca."""
        con = base(self)
        dbm.upsert_list_item(
            con, 1, {"source": "zonaprop", "id": "1", "price": 90000}, seg="Palermo"
        )
        dbm.save_detail(con, DEV, {"ok": True, "title": "ficha vieja, sin unidades"})
        nuevas, *_ = dbm.details_plan(con, "zonaprop")
        self.assertEqual({u for u, _ in nuevas}, {DEV, "zo:1"})
        dbm.save_detail(con, DEV, {"ok": True, "kind": "DEVELOPMENT"})
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 115000)
        nuevas, *_ = dbm.details_plan(con, "zonaprop")
        self.assertEqual([u for u, _ in nuevas], ["zo:1"])

    def test_borrar_fuera_del_rango(self):
        """El emprendimiento no se borra por su precio "desde"."""
        con = base(self)
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 300000)
        self.assertEqual(dbm.clear_by_price(con, 115000, 200000), 2)  # 113.000 y 227.000
        self.assertIsNotNone(fila(con, DEV))


class NormalizarTest(unittest.TestCase):
    """Una unidad tiene sus propios datos."""

    def test_unidad(self):
        """La unidad de 1 ambiente, no los 3 del emprendimiento."""
        u = unidad()
        n = normalize("zonaprop", u, {**u, "ok": True}, 1450)
        self.assertEqual((n["ambientes"], n["banos"], n["toilettes"]), (1, 1, 1))
        self.assertEqual((n["sup_cubierta"], n["sup_total"], n["price_usd"]), (30, 34, 113000))
        self.assertEqual((n["barrio"], n["expensas_ars"]), ("Palermo", 144800))
        self.assertEqual(n["published_at"], "2026-02-24")
        self.assertTrue(n["features"]["balcon"])

    def test_lista(self):
        """En la lista van las unidades, no el emprendimiento."""
        con = base(self)
        dbm.save_detail(con, DEV, {"ok": True, "kind": "DEVELOPMENT"})
        dbm.save_units(con, 2, DEV, UNIDADES, 0, 300000)
        con.execute("UPDATE listings SET norm_json='{}', cluster='x' WHERE uid=?", (DEV,))
        with mock.patch.object(
            geo, "GEO_DIR", Path(self.enterContext(tempfile.TemporaryDirectory()))
        ):  # sin límites
            rebuild(con, lambda *_: None)
        self.assertIsNone(fila(con, DEV)["norm_json"])
        items, _ = lista.build(con)
        got = sorted((it["id"], it["am"], it["sc"], it["p"]) for it in items)
        self.assertEqual(
            got,
            [
                ("zo:58427857", 1, 30, 113000),
                ("zo:58427859", 3, 52, 227000),
                ("zo:58427862", 1, 27, 116500),
            ],
        )


if __name__ == "__main__":
    unittest.main()
