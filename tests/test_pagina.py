"""Pruebas de lo que se publica para la página y de las herramientas.

Usan una base en memoria con los avisos de tests/datos/avisos.json:
Combate de los Pozos 700 en Zonaprop y Mercado Libre, y Entre Ríos 700
en Argenprop y Cabaprop.
"""

import gzip
import io
import json
import re
import sqlite3
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import timedelta
from pathlib import Path
from unittest import mock

from jacaranda import common, geo, lista, publicar, zonaprop
from jacaranda import db as dbm
from jacaranda.__main__ import main
from jacaranda.normalize import FEATURES, normalize
from jacaranda.rebuild import NORM_VERSION, rebuild

AVISOS = json.loads((Path(__file__).parent / "datos" / "avisos.json").read_text("utf-8"))
GRUPOS = {
    "zo:59428722": "me:MLA1847954027",
    "me:MLA1847954027": "me:MLA1847954027",
    "ar:20436126": "ar:20436126",
    "ca:6aa315a33e6a16a1804ba38d": "ar:20436126",
}


def base(con=None):
    """Una base con los cuatro avisos normalizados y agrupados."""
    con = con or sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    hace = (dbm.now() - timedelta(days=3)).isoformat(timespec="seconds")
    for uid, a in AVISOS.items():
        n = normalize(a["source"], a["list"], a["detail"], 1450)
        con.execute(
            "INSERT INTO listings(uid, source, source_id, url, list_json, detail_json, "
            "detail_at, norm_json, cluster, first_seen, first_run) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,1)",
            (
                uid,
                a["source"],
                uid.split(":", 1)[1],
                a["list"]["url"],
                json.dumps(a["list"]),
                a["detail"] and json.dumps(a["detail"]),
                a["detail"] and hace,
                json.dumps(n),
                GRUPOS[uid],
                hace,
            ),
        )
    con.execute("INSERT INTO prices VALUES('zo:59428722', '2026-11-01', 75000, 'USD')")
    con.execute("INSERT INTO prices VALUES('zo:59428722', '2026-12-01', 69900, 'USD')")
    con.commit()
    return con


class ReconstruirTest(unittest.TestCase):
    """De los avisos bajados a los departamentos agrupados."""

    def test_normaliza_y_agrupa(self):
        """Normaliza todo y junta los avisos de cada departamento."""
        con = base()
        self.addCleanup(con.close)
        con.execute("UPDATE listings SET norm_json=NULL, cluster=NULL, dirty=1")
        log = []
        with mock.patch.object(
            geo, "GEO_DIR", Path(self.enterContext(tempfile.TemporaryDirectory()))
        ):  # sin límites
            res = rebuild(con, log.append)
        self.assertEqual(res, {"fichas": 4, "normalizadas": 4, "activas": 4, "unicos": 2})
        grupos = dict(con.execute("SELECT uid, cluster FROM listings"))
        self.assertEqual(grupos, GRUPOS)
        self.assertEqual(dbm.meta_get(con, "norm_version"), NORM_VERSION)
        self.assertFalse(con.execute("SELECT 1 FROM listings WHERE dirty=1").fetchone())
        # otra vez: no hay nada que rehacer
        with mock.patch.object(
            geo, "GEO_DIR", Path(self.enterContext(tempfile.TemporaryDirectory()))
        ):
            self.assertEqual(rebuild(con, log.append)["normalizadas"], 0)


class ListaTest(unittest.TestCase):
    """La lista de departamentos de la página."""

    @classmethod
    def setUpClass(cls):
        """Arma la lista una vez."""
        con = base()
        items, cls.textos = lista.build(con)
        con.close()
        cls.items = {it["id"]: it for it in items}

    def test_un_departamento_por_grupo(self):
        """Dos departamentos, cada uno con sus dos portales."""
        self.assertEqual(set(self.items), {"me:MLA1847954027", "ar:20436126"})
        portales = {k: sorted(s[0] for s in it["s"]) for k, it in self.items.items()}
        self.assertEqual(portales["ar:20436126"], ["argenprop", "cabaprop"])

    def test_datos_del_mas_completo(self):
        """Cada dato del aviso más completo que lo tenga."""
        it = self.items["me:MLA1847954027"]
        self.assertEqual((it["am"], it["do"], it["ba"], it["sc"], it["st"]), (2, 1, 1, 39, 49))
        self.assertEqual(
            (it["p"], it["ex"], it["b"], it["a"]),
            (69900, 176000, "Balvanera", "Combate de Los Pozos 700"),
        )
        self.assertNotIn("ba", self.items["ar:20436126"])  # nadie dice los baños

    def test_punto_del_portal(self):
        """El punto de un portal, no uno ubicado por la dirección."""
        it = self.items["ar:20436126"]
        self.assertAlmostEqual(it["la"], -34.61746, places=4)
        self.assertNotIn("ca", it)

    def test_baja_de_precio(self):
        """La última baja de precio y el precio anterior."""
        it = self.items["me:MLA1847954027"]
        self.assertEqual((it["dr"], it["pp"]), (6.8, 75000))
        # si en otro portal siempre estuvo más barato, no bajó
        con = base()
        r = con.execute("SELECT uid, norm_json FROM listings WHERE uid LIKE 'zo:%'").fetchone()
        otro = {**json.loads(r[1]), "price_usd": 66000}
        con.execute(
            "UPDATE listings SET norm_json=? WHERE uid='me:MLA1847954027'", (json.dumps(otro),)
        )
        x = next(i for i in lista.build(con)[0] if i["id"] == it["id"])
        con.close()
        self.assertEqual((x["p"], x.get("dr")), (66000, None))

    def test_textos_para_buscar(self):
        """Para buscar: título, dirección, inmobiliaria, descripción."""
        texto = self.textos["ar:20436126"]
        self.assertIn("PROPIEDADES DEL SUR", texto)
        self.assertIn("LATERAL", texto)
        palabras = publicar.search_words("Balcón c/parrilla, SUM (45.000 m²). Balcón.")
        self.assertEqual(palabras, "45.000 balcon c m parrilla sum")

    def test_expensas_que_dicen_mas_portales(self):
        """Las expensas de la mayoría, no las de un aviso mal hecho."""
        recs = [
            ({"uid": u, "source": s, "url": "", "first_seen": "2026-12-01", "first_run": 1}, n)
            for u, s, n in (
                ("zo:1", "zonaprop", {"expensas_ars": 4000}),
                ("ar:1", "argenprop", {"expensas_ars": 95000}),
                ("me:1", "mercadolibre", {"expensas_ars": 95000}),
            )
        ]
        self.assertEqual(lista._item("zo:1", ["zo:1"], recs, {}, {}, None)["ex"], 95000)


class FichaTest(unittest.TestCase):
    """El detalle de un departamento (se pide aparte)."""

    def test_avisos_con_historial(self):
        """Los avisos del grupo, cada uno con su historial."""
        con = base()
        self.addCleanup(con.close)
        res = {
            d["uid"]: d
            for d in publicar.listing_details(con, ["me:MLA1847954027"])["me:MLA1847954027"]
        }
        self.assertEqual(set(res), {"zo:59428722", "me:MLA1847954027"})
        zo = res["zo:59428722"]
        self.assertEqual([h["price"] for h in zo["history"]], [75000, 69900])
        self.assertEqual((zo["label"], zo["publisher"]), ("Zonaprop", "Norte Inmobiliaria"))
        self.assertTrue(zo["description"].startswith("Oportunidad para inversores"))


class FichasParaBajarTest(unittest.TestCase):
    """Qué fichas se bajan primero."""

    def test_orden(self):
        """Únicas primero; con ficha en otro portal, hasta fill_max."""
        con = base()
        self.addCleanup(con.close)
        # Cabaprop no tiene ficha, pero su departamento sí (Argenprop)
        plan, later = dbm.details_plan(con, "cabaprop")
        self.assertEqual((plan, later), ([], ["ca:6aa315a33e6a16a1804ba38d"]))
        plan, later = dbm.details_plan(con, "cabaprop", fill_max=1)
        self.assertEqual(([u for u, _ in plan], later), (["ca:6aa315a33e6a16a1804ba38d"], []))
        # sin el otro portal, es única: va primero
        con.execute("UPDATE listings SET cluster=uid")
        plan, _ = dbm.details_plan(con, "cabaprop")
        self.assertEqual(len(plan), 1)


class RangoDePreciosTest(unittest.TestCase):
    """El rango de precios de la búsqueda (Ajustes en la página)."""

    def config(self, ajustes):
        """config.json con estos ajustes encima."""
        with mock.patch.object(common, "settings", return_value=ajustes):
            return common.load_config()

    def test_rango(self):
        """Mínimo y máximo de los ajustes."""
        cfg = self.config({"precio_min_usd": 55000, "precio_max_usd": 115000})
        self.assertEqual((cfg["precio_min_usd"], cfg["precio_max_usd"]), (55000, 115000))

    def test_sin_minimo_o_raro(self):
        """Sin mínimo, o uno sin sentido: desde el más barato."""
        self.assertEqual(self.config({"precio_max_usd": 115000})["precio_min_usd"], 0)
        cfg = self.config({"precio_min_usd": 120000, "precio_max_usd": 115000})
        self.assertEqual((cfg["precio_min_usd"], cfg["precio_max_usd"]), (0, 115000))
        self.assertEqual(self.config({"precio_min_usd": "55000"})["precio_min_usd"], 0)


class PublicarTest(unittest.TestCase):
    """Los archivos que lee la página, de punta a punta."""

    def test_publica_todo_y_solo_meta(self):
        """La lista, las fichas, las palabras y meta.json."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        db = carpeta / "buscador.db"
        con = base(sqlite3.connect(db))
        zonaprop.save(
            con, "Ana", {"status": "ok", "items": [{"id": "59428722", "kind": "PROPERTY"}]}
        )
        con.close()
        with (
            mock.patch.object(dbm, "DB_PATH", db),
            mock.patch.object(geo, "GEO_DIR", carpeta / "geo"),
            mock.patch.object(zonaprop, "connected", return_value=True),
        ):
            out = publicar.publish(carpeta / "pub", lambda *_: None)
            lista_ = json.loads(gzip.decompress((out / "lista.json.gz").read_bytes()))
            self.assertEqual(len(lista_["items"]), 2)
            fichas = {}
            for f in (out / "fichas").glob("*.json.gz"):
                fichas.update(json.loads(gzip.decompress(f.read_bytes())))
            self.assertEqual(set(fichas), {"me:MLA1847954027", "ar:20436126"})
            for cid in fichas:  # cada una en el archivo que calcula la página
                f = out / "fichas" / f"{publicar.ficha_bucket(cid)}.json.gz"
                self.assertIn(cid, json.loads(gzip.decompress(f.read_bytes())))
            palabras = json.loads(gzip.decompress((out / "buscar.json.gz").read_bytes()))
            self.assertIn("balvanera", palabras["palabras"]["me:MLA1847954027"])
            meta = json.loads((out / "meta.json").read_text())
            cuenta = meta["zonaprop"]["cuentas"]["Ana"]
            self.assertEqual(cuenta["favoritos"][0]["uid"], "zo:59428722")
            # la primera vez no hay cambios; después, contra la anterior
            self.assertFalse((out / "lista-cambios.json.gz").exists())
            huellas = json.loads(gzip.decompress((out / "lista-huellas.json.gz").read_bytes()))
            self.assertEqual(huellas["ver"], 1)
            otra = publicar.publish(carpeta / "pub2", lambda *_: None, huellas, "a" * 40)
            hubo = json.loads(gzip.decompress((otra / "lista-cambios.json.gz").read_bytes()))
            self.assertEqual((hubo["ver"], hubo["n"], hubo["bases"]), (2, 2, {"a" * 40: 1}))
            self.assertEqual((hubo["pone"], hubo["quita"]), ([], []))  # no cambió nada
            # solo meta.json: lo mismo, sin lo demás
            solo = publicar.publish_meta(carpeta / "meta")
            self.assertEqual([f.name for f in solo.iterdir()], ["meta.json"])
            meta2 = json.loads((solo / "meta.json").read_text())
            self.assertEqual(meta2["zonaprop"], meta["zonaprop"])


class IconosTest(unittest.TestCase):
    """Los íconos de las características (docs/js/app/iconos.js)."""

    def test_uno_para_cada_una(self):
        """Cada característica tiene el suyo, y ninguno sobra."""
        js = (Path(__file__).parent.parent / "docs/js/app/iconos.js").read_text("utf-8")
        dibujos = dict(re.findall(r"^  (\w+): '(M[^']+)',", js, flags=re.MULTILINE))
        datos = {"ambientes", "dormitorios", "banos", "cubierta", "total", "antiguedad"}
        datos |= {"obra", "disposicion", "orientacion", "tipo"}
        self.assertEqual(set(dibujos), datos | {k for k, *_ in FEATURES})
        self.assertEqual(len(set(dibujos.values())), len(dibujos))


class GuiasTest(unittest.TestCase):
    """Lo que las guías repiten del buscador."""

    def test_comunas(self):
        """Las comunas de la ayuda son las del buscador."""
        guias = (Path(__file__).parent.parent / "docs" / "js" / "guias.js").read_text("utf-8")
        cuerpo = guias.split("const COMUNAS = [", 1)[1].split("];", 1)[0]
        filas = re.findall(r"'([^']+)'", cuerpo)
        de_la_ayuda = {b: n for n, fila in enumerate(filas, 1) for b in fila.split(", ")}
        self.assertEqual(de_la_ayuda, geo.COMUNA_DE)


class CompararTest(unittest.TestCase):
    """python -m jacaranda comparar (para depurar duplicados)."""

    def correr(self, *avisos):
        """Corre el comando y devuelve (código, salida)."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        base(sqlite3.connect(carpeta / "buscador.db")).close()
        out = io.StringIO()
        with mock.patch.object(dbm, "DB_PATH", carpeta / "buscador.db"), redirect_stdout(out):
            code = main(["comparar", *avisos])
        return code, out.getvalue()

    def test_por_uid_y_por_link(self):
        """Acepta el uid o el link, y explica la decisión."""
        code, out = self.correr(
            "zo:59428722",
            "https://departamento.mercadolibre.com.ar/MLA-1847954027-departamento-_JM",
        )
        self.assertEqual(code, 0)
        self.assertIn("junto con: me:MLA1847954027", out)
        self.assertIn("=> portales distintos: pueden ser el mismo", out)

    def test_por_que_no(self):
        """Calles paralelas a 144 m: dice qué se contradice."""
        _, out = self.correr("zo:59428722", "ar:20436126")
        self.assertIn("diferencias: otra calle (1), a más de 100 m (1), expensas", out)
        self.assertIn("=> NO pueden ser el mismo: demasiadas diferencias", out)

    def test_no_esta(self):
        """Un aviso que no está en la base."""
        code, out = self.correr("zo:1")
        self.assertEqual(code, 1)
        self.assertIn("no está en la base", out)


if __name__ == "__main__":
    unittest.main()
