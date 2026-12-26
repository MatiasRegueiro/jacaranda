"""Pruebas de la base: comprimir y los avisos que ya no están."""

import json
import random
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

from apoyo import base_vacia, indice

from jacaranda import common, geo, perfiles, retirados
from jacaranda import db as dbm
from jacaranda import rebuild as rebuild_mod
from jacaranda.rebuild import Memory, rebuild

PALABRAS = (
    "luminoso balcón cocina cochera baulera subte avenida frente ascensor "
    "expensas reciclado parrilla terraza dormitorio living comedor lavadero"
)


def aviso(i, src="argenprop", **mas):
    """Un aviso como lo trae un listado."""
    palabras = PALABRAS.split()
    random.Random(i).shuffle(palabras)  # noqa: S311
    return {
        "source": src,
        "id": str(i),
        "url": f"https://www.ejemplo.com.ar/propiedades/departamento-{i}",
        "price": 60000 + i * 10,
        "currency": "USD",
        "address": f"Calle {i} 1234",
        "description": " ".join(palabras),
        "publisher": f"Inmobiliaria {i}",
        **mas,
    }


class BaseTest(unittest.TestCase):
    """Una base en una carpeta aparte y sin límites de barrios."""

    def setUp(self):
        """La base, vacía."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for donde, que, valor in (
            (dbm, "DB_PATH", carpeta / "buscador.db"),
            (dbm, "_schema_ok", False),
            (dbm, "DICT_MIN", 200),
            (dbm, "DICT_SIZE", 4000),
            (geo, "GEO_DIR", carpeta),
        ):
            self.enterContext(mock.patch.object(donde, que, valor))
        self.con = dbm.connect()
        self.addCleanup(self.cerrar)

    def cerrar(self):
        """Cierra la base (una prueba la abre dos veces)."""
        self.con.close()

    def guardar(self, *avisos, ficha=True):
        """Los guarda como los guarda una búsqueda."""
        with dbm.tx(self.con):
            for a in avisos:
                dbm.upsert_list_item(self.con, 1, a)
                if ficha:
                    uid = f"{a['source'][:2]}:{a['id']}"
                    dbm.save_detail(self.con, uid, {**a, "ok": True, "fotos_v": 2})

    def baja(self, uid, dias):
        """Ese aviso no está hace tantos días."""
        hace = (dbm.now() - timedelta(days=dias)).isoformat(timespec="seconds")
        self.con.execute("UPDATE listings SET active=0, gone_at=? WHERE uid=?", (hace, uid))
        self.con.commit()

    def fila(self, uid):
        """El aviso, como está guardado."""
        return self.con.execute("SELECT * FROM listings WHERE uid=?", (uid,)).fetchone()


class ComprimirTest(BaseTest):
    """Los textos de los avisos van comprimidos."""

    def tipos(self):
        """Cómo está cada columna: {(columna, tipo): cuántas}."""
        return {
            (col, r[0]): r[1]
            for col in dbm.PACKED
            for r in self.con.execute(
                f"SELECT typeof({col}), COUNT(*) FROM listings GROUP BY 1"  # nosec B608
            )
        }

    def test_ida_y_vuelta(self):
        """Dice lo mismo, ocupa mucho menos y lo nuevo se comprime."""
        avisos = [aviso(i) for i in range(300)]
        self.guardar(*avisos)
        rebuild(self.con, lambda *_: None)
        antes = {u: self.fila(u) for u in ("ar:0", "ar:299")}
        self.assertTrue(dbm.compress(self.con, lambda *_: None))
        self.assertEqual(self.tipos(), {(c, "blob"): 300 for c in dbm.PACKED})
        for uid, a in antes.items():
            despues = self.fila(uid)
            for col in dbm.PACKED:
                self.assertEqual(dbm.unpack(despues[col]), a[col])
                self.assertLess(len(despues[col]), len(a[col]) / 2)
        self.assertFalse(dbm.compress(self.con))  # una sola vez
        self.guardar(aviso(300))
        self.assertEqual(self.tipos()["list_json", "blob"], 301)
        # otro proceso (sin los diccionarios en la memoria) lo lee
        dbm._dicts.clear()
        self.assertEqual(dbm.load(self.fila("ar:300")["list_json"]), aviso(300))

    def test_con_pocos_avisos_queda_como_texto(self):
        """Sin avisos para armar el diccionario no se comprime."""
        self.guardar(aviso(1), aviso(2, "zonaprop"))
        self.assertFalse(dbm.compress(self.con))
        self.assertEqual(self.tipos()["list_json", "text"], 2)
        self.assertIsNone(dbm.load(self.fila("ar:1")["norm_json"]))

    def test_lo_que_no_cambio_no_se_recalcula(self):
        """El mismo aviso y la misma ficha no se normalizan de nuevo."""
        self.guardar(*(aviso(i) for i in range(300)))
        rebuild(self.con, lambda *_: None)
        dbm.compress(self.con, lambda *_: None)
        self.guardar(aviso(1), aviso(2, price=50000))
        sucios = self.con.execute("SELECT uid FROM listings WHERE dirty>0").fetchall()
        self.assertEqual([r[0] for r in sucios], ["ar:2"])

    def test_base_de_una_version_anterior(self):
        """Se completa lo que ahora va en columnas aparte."""
        self.guardar(aviso(1, "zonaprop", kind="DEVELOPMENT"), aviso(2, "mercadolibre"))
        for col in ("dev", "det"):
            self.con.execute(f"ALTER TABLE listings DROP COLUMN {col}")
        self.con.commit()
        self.con.close()
        with mock.patch.object(dbm, "_schema_ok", False):
            self.con = dbm.connect()
        filas = self.con.execute("SELECT uid, dev, det FROM listings ORDER BY uid")
        self.assertEqual([tuple(r) for r in filas], [("me:2", 0, 2), ("zo:1", 1, 2)])

    def test_copia_para_github(self):
        """Sin comprimir y sin lo que se calcula de nuevo."""
        self.guardar(*(aviso(i) for i in range(300)))
        rebuild(self.con, lambda *_: None)
        self.baja("ar:7", 10)
        retirados.clean(self.con, lambda *_: None)
        dbm.compress(self.con, lambda *_: None)
        copia = dbm.DB_PATH.with_name("copia.db")
        dbm.copy_to(self.con, copia)
        esperado = [
            tuple(r)
            for r in self.con.execute("SELECT uid, dev, det, detail_at FROM listings ORDER BY uid")
        ]
        self.con.close()
        with (
            mock.patch.object(dbm, "DB_PATH", copia),
            mock.patch.object(dbm, "_schema_ok", False),
        ):
            self.con = dbm.connect()
            filas = self.con.execute("SELECT uid, dev, det, detail_at FROM listings ORDER BY uid")
            self.assertEqual([tuple(r) for r in filas], esperado)
            self.assertEqual(json.loads(self.fila("ar:5")["list_json"]), aviso(5))
            self.assertIsNone(self.fila("ar:5")["norm_json"])
            self.assertIn("price_usd", json.loads(self.fila("ar:7")["norm_json"]))
            res = rebuild(self.con, lambda *_: None)
            self.assertEqual(res["activas"], 299)
            self.assertTrue(dbm.compress(self.con, lambda *_: None))


class RetiradosTest(BaseTest):
    """Los avisos que ya no están en los portales."""

    def limpiar(self):
        """La limpieza de antes de cada búsqueda."""
        dichos = []
        retirados.clean(self.con, dichos.append)
        return dichos

    def test_queda_lo_minimo_y_despues_nada(self):
        """A la semana, lo mínimo; al mes y medio, se borra."""
        self.guardar(*(aviso(i) for i in range(1, 6)))
        self.guardar(aviso(6, "cabaprop"), aviso(7, "zonaprop", kind="DEVELOPMENT"))
        rebuild(self.con, lambda *_: None)
        for uid, dias in {"ar:1": 6, "ar:2": 8, "ar:3": 46, "ca:6": 8, "zo:7": 8}.items():
            self.baja(uid, dias)
        [dicho] = self.limpiar()
        self.assertIn("borrados, 1 (", dicho)
        self.assertIn("con lo mínimo, 3 (", dicho)
        self.assertIsNotNone(self.fila("ar:1")["list_json"])  # hace poco
        f = self.fila("ar:2")
        self.assertEqual((f["list_json"], f["detail_json"], f["detail_at"]), (None, None, None))
        self.assertIsNone(self.fila("ar:3"))
        precios = "SELECT COUNT(*) FROM prices WHERE uid=?"
        self.assertEqual(self.con.execute(precios, ("ar:3",)).fetchone()[0], 0)
        self.assertEqual(self.con.execute(precios, ("ar:2",)).fetchone()[0], 1)
        self.assertIsNotNone(self.fila("ca:6")["detail_json"])  # (la hereda el que lo reemplaza)
        self.assertEqual(self.fila("zo:7")["dev"], 1)
        self.assertIsNone(self.fila("zo:7")["detail_json"])
        self.assertEqual(self.limpiar(), [])  # ya está
        # y se reagrupa sin problemas, también con todo de nuevo
        for version in (None, 1):
            if version:
                dbm.meta_set(self.con, "norm_version", version)
            self.assertEqual(rebuild(self.con, self.fail_if_bad)["activas"], 2)

    def fail_if_bad(self, linea):
        """El registro no puede decir que algo no se normalizó."""
        self.assertNotIn("no pude", linea)

    def test_los_marcados_no_se_tocan(self):
        """Favoritos, notas, descartados: quedan enteros."""
        self.guardar(*(aviso(i) for i in range(1, 5)))
        rebuild(self.con, lambda *_: None)
        marcas = {"ar:1": {"fav": 1}, "ar:2": {"note": "llamar"}, "ar:3": {"discard": 1}}
        dbm.sync_marks(self.con, {"matias": marcas})
        antes = {u: tuple(self.fila(u)) for u in marcas}
        for i in range(1, 5):
            self.baja(f"ar:{i}", 200)
        self.limpiar()
        self.assertIsNone(self.fila("ar:4"))
        for uid in marcas:
            self.assertEqual(self.fila(uid)["list_json"], antes[uid][4])
            self.assertIsNotNone(self.fila(uid)["detail_json"])

    def test_vuelve_al_portal(self):
        """Uno que quedó con lo mínimo y vuelve: se baja de nuevo."""
        self.guardar(aviso(1), aviso(2))
        rebuild(self.con, lambda *_: None)
        self.baja("ar:1", 20)
        self.limpiar()
        self.guardar(aviso(1), ficha=False)
        nuevas, *_ = dbm.details_plan(self.con, "argenprop")
        self.assertEqual([u for u, _ in nuevas], ["ar:1"])
        rebuild(self.con, lambda *_: None)
        self.assertEqual(dbm.load(self.fila("ar:1")["norm_json"])["price"], 60010)

    def test_se_reconoce_al_que_lo_reemplaza(self):
        """Con lo mínimo alcanza para saber que es el mismo aviso."""
        self.guardar(aviso(1), aviso(2))
        rebuild(self.con, lambda *_: None)
        hace = (dbm.now() - timedelta(days=60)).isoformat(timespec="seconds")
        self.con.execute("UPDATE listings SET first_seen=? WHERE uid='ar:1'", (hace,))
        self.con.execute("UPDATE prices SET day=? WHERE uid='ar:1'", (hace,))
        self.baja("ar:1", 30)
        self.limpiar()
        self.guardar({**aviso(1), "id": "99", "price": 55000})
        rebuild(self.con, lambda *_: None, Memory())
        self.assertEqual(self.fila("ar:99")["prev"], "ar:1")
        precios = self.con.execute("SELECT price FROM prices WHERE uid='ar:99' ORDER BY day")
        self.assertEqual([r[0] for r in precios], [60010, 55000])

    def test_no_corta_la_cadena(self):
        """Favorito → uno que se borra → el que está publicado."""
        self.guardar(aviso(1), aviso(2), aviso(3))
        rebuild(self.con, lambda *_: None)
        self.con.execute("UPDATE listings SET prev='ar:1' WHERE uid='ar:2'")
        self.con.execute("UPDATE listings SET prev='ar:2' WHERE uid='ar:3'")
        dbm.sync_marks(self.con, {"matias": {"ar:1": {"fav": 1}}})
        self.baja("ar:1", 90)
        self.baja("ar:2", 60)
        self.limpiar()
        self.assertIsNone(self.fila("ar:2"))
        self.assertEqual(self.fila("ar:3")["prev"], "ar:1")
        rebuild(self.con, lambda *_: None)
        self.assertEqual(self.fila("ar:1")["cluster"], self.fila("ar:3")["cluster"])


def aviso_zp(i, address, barrio="Palermo", **mas):
    """Uno de Zonaprop, que dice el barrio."""
    lugar = [barrio, "Capital Federal", "Argentina"]
    return aviso(i, "zonaprop", address=address, loc_chain=lugar, **mas)


class UbicarTest(BaseTest):
    """Ordenar los avisos con los límites de los barrios."""

    def setUp(self):
        """Con Palermo, Recoleta y Flores (cuadrados inventados)."""
        super().setUp()
        self.enterContext(mock.patch.object(geo, "Index", return_value=indice()))

    def ordenar(self, mem=None):
        """Los ordena y devuelve cómo quedó cada uno."""
        self.registro = []
        rebuild(self.con, self.registro.append, mem)
        filas = self.con.execute("SELECT uid, norm_json FROM listings WHERE norm_json IS NOT NULL")
        return {r["uid"]: dbm.load(r["norm_json"]) for r in filas}

    def ubicada(self, direccion, barrio, lat, lng):
        """Una dirección que ya se buscó en el mapa."""
        self.con.execute(
            "INSERT INTO geocache(q, lat, lng) VALUES(?,?,?)",
            (geo.addr_query(direccion, barrio), lat, lng),
        )
        self.con.commit()

    def test_por_la_direccion(self):
        """Los que no traen el punto, cuando se ubica su dirección."""
        dice = "Hermoso departamento en Palermo, sobre la calle Gorriti."
        self.guardar(
            aviso_zp(1, "Gorriti 4000"),
            aviso_zp(2, "Thames 1500", "Flores", description=dice),
            aviso_zp(3, "Uriarte 1700", "Flores"),
        )
        mem = Memory()
        self.assertIsNone(self.ordenar(mem)["zo:1"]["lat"])
        # se ubican las tres, en Palermo
        for calle, barrio in (("Gorriti 4000", "Palermo"), ("Thames 1500", "Flores")):
            self.ubicada(calle, barrio, -34.58, -58.43)
        self.ubicada("Uriarte 1700", "Flores", -34.58, -58.43)
        # (con lo que quedó de la vez anterior: no se leen de nuevo)
        # (en esta misma búsqueda o en la próxima)
        self.assertEqual(self.ordenar(Memory())["zo:2"]["barrio"], "Palermo")
        self.con.execute("DELETE FROM geocache")
        n = self.ordenar(mem)
        self.assertIn("normalizadas: 0 de 3", self.registro[-1])
        lugar = lambda u: (n[u]["lat"], n[u]["barrio"], bool(n[u].get("coord_aprox")))  # noqa: E731
        self.assertEqual(lugar("zo:1"), (-34.58, "Palermo", True))
        # dice Flores, pero el texto nombra el barrio donde cae
        self.assertEqual(lugar("zo:2"), (-34.58, "Palermo", True))
        # el otro no nombra ninguno: la dirección es de otro lado
        self.assertEqual(lugar("zo:3"), (None, "Flores", False))

    def test_el_mismo_punto_para_muchas_calles(self):
        """Es el centro del barrio: no se usa."""
        calles = ("Gorriti 4000", "Honduras 4100", "Thames 1500", "Malabia 1600")
        lugar = {"lat": -34.58, "lng": -58.43}
        self.guardar(*(aviso_zp(i, c, **lugar) for i, c in enumerate(calles, 1)))
        self.guardar(aviso_zp(9, "Uriarte 1700", **{**lugar, "lat": -34.581}))
        n = self.ordenar()
        self.assertEqual({u: x["lat"] for u, x in n.items() if x["lat"]}, {"zo:9": -34.581})
        self.assertEqual(n["zo:1"]["coord_mala"], "comodin")

    def test_un_aviso_raro_no_frena_a_los_demas(self):
        """Queda como estaba (o afuera, si es nuevo) y se avisa."""
        self.guardar(
            aviso_zp(1, "Gorriti 4000", title="Uno"), aviso_zp(2, "Gorriti 4000", title="Dos")
        )
        self.ordenar()
        self.guardar(
            aviso_zp(1, "Gorriti 4000", title="Uno de nuevo"),
            aviso_zp(2, "Gorriti 4000", title="Roto"),
            aviso_zp(3, "Gorriti 4000", title="Roto"),
        )
        bien = rebuild_mod.normalize

        def normalizar(src, lst, *resto):
            if lst.get("title") == "Roto":
                raise KeyError("precio")
            return bien(src, lst, *resto)

        with mock.patch.object(rebuild_mod, "normalize", side_effect=normalizar):
            n = self.ordenar()
        self.assertEqual(
            {u: x["title"] for u, x in n.items()}, {"zo:1": "Uno de nuevo", "zo:2": "Dos"}
        )
        self.assertIn("  ! no pude normalizar zo:2: 'precio'", self.registro)
        self.assertTrue(common.ISSUE.search(self.registro[0]))  # (se ve en Estado)


class MarcasTest(BaseTest):
    """Las marcas de los perfiles, que protegen a sus avisos."""

    def test_se_copian_enteras(self):
        """Las de todos; las que se sacaron no quedan."""
        marcas = {
            "Ana": {"zo:1": {"fav": 1}, "zo:2": {"note": "llamar el lunes"}},
            "Leo": {"zo:1": {"discard": 1, "updated": "2026-12-20"}},
        }
        dbm.sync_marks(self.con, marcas)
        leer = "SELECT profile, uid, fav, discard, note FROM marks ORDER BY profile, uid"
        self.assertEqual(
            [tuple(r) for r in self.con.execute(leer)],
            [("Ana", "zo:1", 1, 0, None), ("Ana", "zo:2", 0, 0, "llamar el lunes"),
             ("Leo", "zo:1", 0, 1, None)],
        )  # fmt: skip
        dbm.sync_marks(self.con, {"Ana": {"zo:2": {"note": "llamar el lunes"}}})
        self.assertEqual([tuple(r)[:2] for r in self.con.execute(leer)], [("Ana", "zo:2")])

    def test_descarta_lo_raro(self):
        """Uids inválidos, marcas vacías y notas largas."""
        marcas = {
            "zo:123": {"fav": 1, "note": "  linda  ", "updated": "2026-12-03T10:00:00"},
            "zo:124": {"fav": 0},
            "../../x": {"fav": 1},
            "ar:1": {"discard": True, "note": "x" * 5000},
        }
        res = perfiles.clean_marks(marcas)
        self.assertEqual(set(res), {"zo:123", "ar:1"})
        self.assertEqual(res["zo:123"]["note"], "linda")
        self.assertEqual(len(res["ar:1"]["note"]), perfiles.MAX_NOTE)


class PerfilesLeidosTest(unittest.TestCase):
    """Sin todos los perfiles no se borra nada."""

    def test_si_falta_alguno(self):
        """Ninguno, todos o uno que no se puede leer."""
        repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        carpeta = perfiles.folder(repo)
        carpeta.mkdir(parents=True)
        self.assertFalse(perfiles.all_read(repo))
        (carpeta / "matias.json").write_text('{"nombre": "Matías"}', "utf-8")
        self.assertTrue(perfiles.all_read(repo))
        (carpeta / "camila.json").write_text("{", "utf-8")
        self.assertFalse(perfiles.all_read(repo))


class GuardadosTest(unittest.TestCase):
    """Lo que cambia de un aviso ya guardado."""

    def test_ficha_vieja_conserva_la_ubicacion(self):
        """De una ficha vieja olvidada queda dónde está."""
        con = base_vacia(self)
        det = {"ok": True, "lat": -34.6, "lng": -58.4, "photos": ["a.jpg"], "description": "x"}
        con.execute(
            "INSERT INTO listings(uid, source, source_id, detail_json) VALUES(?,?,?,?)",
            ("ar:1", "argenprop", "1", json.dumps(det)),
        )
        dbm.drop_stale_details(con, ["ar:1"])
        row = con.execute("SELECT detail_json FROM listings WHERE uid='ar:1'").fetchone()
        self.assertEqual(dbm.load(row[0]), {"lat": -34.6, "lng": -58.4})

    def test_finalizado_que_sigue_en_el_listado(self):
        """Ficha con 410: el listado no lo revive hasta revisarla."""
        con = base_vacia(self)
        hace = (dbm.now() - timedelta(days=2)).isoformat(timespec="seconds")
        con.execute(
            "INSERT INTO listings(uid, source, source_id, active, detail_error, gone_at) "
            "VALUES('zo:1', 'zonaprop', '1', 0, 'baja', ?)",
            (hace,),
        )
        item = {"source": "zonaprop", "id": "1", "price": 90000, "currency": "USD"}
        self.assertIsNone(dbm.upsert_list_item(con, 5, item))
        self.assertEqual(con.execute("SELECT active FROM listings").fetchone()[0], 0)
        viejo = (dbm.now() - timedelta(days=10)).isoformat(timespec="seconds")
        con.execute("UPDATE listings SET gone_at=?", (viejo,))
        self.assertEqual(dbm.upsert_list_item(con, 6, item), "revisar")
        self.assertEqual(con.execute("SELECT active FROM listings").fetchone()[0], 1)

    def test_dias_del_calendario(self):
        """Ayer a cualquier hora es un día."""
        ayer = (dbm.now() - timedelta(days=1)).replace(hour=23, minute=59)
        self.assertEqual(dbm.days_since(ayer.isoformat(), calendar=True), 1)
        self.assertEqual(dbm.days_since("no es fecha", calendar=True), 9999)


if __name__ == "__main__":
    unittest.main()
