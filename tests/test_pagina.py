"""Pruebas de lo que se publica para la página y de las herramientas.

Usan una base en memoria con los avisos de tests/datos/avisos.json:
Combate de los Pozos 700 en Zonaprop y Mercado Libre, y Entre Ríos 700
en Argenprop y Cabaprop.
"""

import gzip
import io
import json
import re
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from apoyo import GRUPOS, base_con_avisos, base_vacia

from jacaranda import common, geo, lista, palabras, publicar, zonaprop
from jacaranda import db as dbm
from jacaranda.__main__ import main
from jacaranda.lista import clean_address, short_address
from jacaranda.lugares import COMUNA_DE
from jacaranda.normalizar.caracteristicas import FEATURES
from jacaranda.rebuild import NORM_VERSION, rebuild


class ReconstruirTest(unittest.TestCase):
    """De los avisos bajados a los departamentos agrupados."""

    def test_normaliza_y_agrupa(self):
        """Normaliza todo y junta los avisos de cada departamento."""
        con = base_con_avisos(self)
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

    def test_relee_las_que_no_dicen_cuando_se_entregan(self):
        """En Argenprop, las fichas en obra leídas sin la etapa."""
        con = base_vacia(self)
        self.enterContext(
            mock.patch.object(
                geo, "GEO_DIR", Path(self.enterContext(tempfile.TemporaryDirectory()))
            )
        )
        aviso = {"source": "argenprop", "price": 90000, "currency": "USD"}
        for i, dice in enumerate(("En pozo", "A Estrenar", "En construcción"), 1):
            item = {**aviso, "id": str(i), "url": f"https://portal.test/{i}"}
            dbm.upsert_list_item(con, 1, {**item, "card_features": [dice]})
            if i < 3:  # (la otra todavía no se leyó)
                dbm.save_detail(con, f"ar:{i}", {"ok": True, "fotos_v": 2})

        def releer():
            rebuild(con, lambda _: None)
            return [r[0] for r in con.execute("SELECT uid FROM listings WHERE stale=1")]

        self.assertEqual(releer(), ["ar:1"])
        dbm.save_detail(con, "ar:1", {"ok": True, "fotos_v": 2, "etapa": None})
        self.assertEqual(releer(), [])


class ListaTest(unittest.TestCase):
    """La lista de departamentos de la página."""

    @classmethod
    def setUpClass(cls):
        """Arma la lista una vez."""
        con = base_con_avisos()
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

    def test_fotos_de_la_tarjeta(self):
        """Con el principio que comparten una sola vez."""
        for it in self.items.values():
            self.assertGreaterEqual(len(it["ph"]), 1, it["id"])
        carpeta = "https://fotos.ejemplo.com/avisos/720x532/"
        self.assertEqual(
            lista.pack_photos([carpeta + "1.jpg", carpeta + "2.jpg?isFirstImage=true"]),
            [carpeta, "1.jpg", "2.jpg"],
        )
        self.assertEqual(lista.pack_photos([carpeta + "1.jpg"]), [carpeta + "1.jpg"])
        self.assertIsNone(lista.pack_photos([]))

    def test_caracteristicas_de_todos_los_portales(self):
        """1: tiene; 2: lo menciona; -1: dice que no; 3: dudoso."""
        for dichas, queda in (
            ((1, 2), 1),
            ((2, 1), 1),
            ((2, -1), -1),
            ((-1, 2), -1),
            ((1, -1), 3),
            ((1, -1, 1), 3),
            ((2, 2), 2),
        ):
            recs = [(None, {"features": {"balcon": v}}) for v in dichas]
            self.assertEqual(lista.merge_features(recs), {"balcon": queda}, dichas)

    def test_aire_de_varios_avisos(self):
        """Un casillero tildado no le gana a otro aviso que aclara."""
        tildado = (None, {"features": {"aire": 1}, "description": "Muy luminoso."})
        aclara = (None, {"features": {"aire_pre": 2}, "description": "Preinstalación de split."})
        tiene = (None, {"features": {"aire": 2}, "description": "Aire acondicionado en living."})
        for recs, queda in (
            ([tildado, aclara], {"aire_pre": 2}),
            ([tildado, aclara, tiene], {"aire": 1, "aire_pre": 2}),
            ([tildado], {"aire": 1}),
        ):
            self.assertEqual(lista.merge_features(recs), queda)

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
        con = base_con_avisos(self)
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
        dice = palabras.words("Balcón c/parrilla, SUM (45.000 m²). Balcón.")
        self.assertEqual(dice, {"45.000", "balcon", "c", "m", "parrilla", "sum"})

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

    def test_fotos_de_mercado_libre_al_final(self):
        """En la tarjeta, las suyas solo si no alcanzan las demás."""
        recs = [
            (
                {"uid": u, "source": s, "url": "", "first_seen": "2026-12-01", "first_run": 1},
                {"photos": [f"https://{s}.test/{i}.jpg" for i in range(n)]},
            )
            for u, s, n in (("me:1", "mercadolibre", 9), ("zo:1", "zonaprop", 3))
        ]
        ph = lista._item("me:1", ["me:1"], recs, {}, {}, None)["ph"]
        self.assertEqual(ph[0], "https://zonaprop.test/0.jpg")
        self.assertEqual(ph[3], "https://mercadolibre.test/0.jpg")

    def test_entrega_con_el_mes(self):
        """Si un aviso dice el año y otro el mes, va el mes."""
        recs = [
            (
                {"uid": u, "source": s, "url": "", "first_seen": "2026-12-01", "first_run": 1},
                {"estado_obra": "En construcción", "posesion": p},
            )
            for u, s, p in (("zo:1", "zonaprop", "2027"), ("ar:1", "argenprop", "Marzo 2027"))
        ]
        x = lista._item("zo:1", ["zo:1"], recs, {}, {}, None)
        self.assertEqual((x["eo"], x["po"]), ("En construcción", "Marzo 2027"))

    def test_publicado_antes_de_lo_que_dice(self):
        """Si ya se lo conocía, la fecha del portal es otra."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        con.execute(
            "UPDATE listings SET first_seen='2026-10-05T10:00:00', "
            "norm_json=json_set(norm_json, '$.published_at', '2026-12-20')"
        )
        self.assertEqual({x["pu"] for x in lista.build(con)[0]}, {"2026-10-05"})


class FichaTest(unittest.TestCase):
    """El detalle de un departamento (se pide aparte)."""

    def test_avisos_con_historial(self):
        """Los avisos del grupo, cada uno con su historial."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        fichas = {}
        lista.build(con, ficha=fichas.__setitem__)
        res = {
            d["uid"]: d for d in (publicar.ad_details(*ad) for ad in fichas["me:MLA1847954027"])
        }
        self.assertEqual(set(res), {"zo:59428722", "me:MLA1847954027"})
        zo = res["zo:59428722"]
        self.assertEqual([h["price"] for h in zo["history"]], [75000, 69900])
        self.assertEqual((zo["label"], zo["publisher"]), ("Zonaprop", "Norte Inmobiliaria"))
        self.assertTrue(zo["description"].startswith("Oportunidad para inversores"))


class FichasParaBajarTest(unittest.TestCase):
    """Qué fichas se bajan primero."""

    def plan(self, con, src, **kw):
        """Los uids de cada parte del plan."""
        return [[u for u, _ in part] for part in dbm.details_plan(con, src, **kw)]

    def test_orden(self):
        """Únicas primero; con ficha en otro portal, si hay tiempo."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        ca = "ca:6aa315a33e6a16a1804ba38d"
        # Cabaprop no tiene ficha, pero su departamento sí (Argenprop)
        self.assertEqual(self.plan(con, "cabaprop"), [[], [], [], [ca]])
        # recién apareció: no espera
        con.execute("UPDATE listings SET first_run=7 WHERE uid=?", (ca,))
        self.assertEqual(self.plan(con, "cabaprop", run_id=7), [[], [ca], [], []])
        # sin el otro portal, es única: va primero
        con.execute("UPDATE listings SET cluster=uid")
        self.assertEqual(self.plan(con, "cabaprop", run_id=7), [[ca], [], [], []])

    def test_las_que_tienen_pocas_fotos(self):
        """Se renuevan antes, si el departamento está solo ahí."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        ar = "ar:20436126"
        con.execute("UPDATE listings SET detail_at=?", (dbm.now_iso(),))  # (recién bajadas)
        nada = [[], [], [], []]
        self.assertEqual(self.plan(con, "argenprop"), nada)  # (también está en Cabaprop)
        con.execute("UPDATE listings SET cluster=uid")
        self.assertEqual(self.plan(con, "argenprop"), [[], [], [ar], []])
        dbm.save_detail(con, ar, {"ok": True, "gallery": [], "fotos_v": 2})
        self.assertEqual(self.plan(con, "argenprop"), nada)

    def test_cuales_se_renuevan(self):
        """Las marcadas, las que cambiaron y las viejas."""
        con = base_vacia(self)
        hoy = datetime(2026, 12, 26, 9)
        self.enterContext(mock.patch.object(dbm, "now", return_value=hoy))
        base_ = {"source": "zonaprop", "price": 90000, "currency": "USD", "photos": ["a.jpg?v=1"]}

        def alta(i, hace, **mas):
            item = {**base_, "id": str(i), "url": f"https://portal.test/{i}", **mas}
            dbm.upsert_list_item(con, 1, item)
            dbm.save_detail(con, f"zo:{i}", {"ok": True})
            con.execute(
                "UPDATE listings SET detail_at=?, cluster=uid WHERE uid=?",
                ((hoy - timedelta(days=hace)).isoformat(timespec="seconds"), f"zo:{i}"),
            )
            return item

        items = {i: alta(i, 5) for i in range(1, 9)}
        alta(9, 31)
        plan = lambda: self.plan(con, "zonaprop", refresh_days=30)[2]  # noqa: E731
        self.assertEqual(plan(), ["zo:9"])
        # el precio, cuándo vence una foto o un dato que antes no se
        # guardaba no hacen que haya que abrirla otra vez
        dbm.upsert_list_item(con, 2, {**items[1], "price": 80000})
        dbm.upsert_list_item(con, 2, {**items[2], "photos": ["a.jpg?v=2"], "nuevo": 1})
        self.assertEqual(plan(), ["zo:9"])
        dbm.upsert_list_item(con, 2, {**items[3], "photos": ["b.jpg", "a.jpg"]})
        dbm.sync_marks(con, {"Ana": {"zo:4": {"fav": True}, "zo:5": {"visited": True}}})
        self.assertEqual(plan(), ["zo:4", "zo:3", "zo:9"])
        # (los demás avisos del departamento del favorito, también)
        con.execute("UPDATE listings SET cluster='zo:4' WHERE uid='zo:6'")
        self.assertEqual(plan(), ["zo:4", "zo:6", "zo:3", "zo:9"])
        # al bajarla queda al día
        dbm.save_detail(con, "zo:3", {"ok": True})
        self.assertNotIn("zo:3", plan())

    def test_no_vencen_todas_el_mismo_dia(self):
        """Entre los 15 y los 30 días, siempre el mismo cada aviso."""
        dias = [dbm._due(f"zo:{i}", 30) for i in range(3000)]
        self.assertEqual(dias[:9], [dbm._due(f"zo:{i}", 30) for i in range(9)])
        self.assertTrue(all(15 <= d <= 30 for d in dias))
        por_dia = Counter(int(d) for d in dias)
        self.assertLess(max(por_dia.values()), 300)  # (parejo: unas 200)

    def test_a_quien_no_le_hacen_falta_todas_las_fotos(self):
        """Si otro portal ya las tiene, alcanza con las primeras."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        ar, ca = "ar:20436126", "ca:6aa315a33e6a16a1804ba38d"
        self.assertEqual(dbm.photos_elsewhere(con, [ar]), set())  # (Cabaprop, sin ficha)
        dbm.save_detail(con, ca, {"ok": True})
        self.assertEqual(dbm.photos_elsewhere(con, [ar]), {ar})
        # la de Mercado Libre puede haber venido con pocas
        con.execute("UPDATE listings SET source='mercadolibre' WHERE uid=?", (ca,))
        self.assertEqual(dbm.photos_elsewhere(con, [ar]), set())

    def test_se_vuelven_a_probar_las_que_fallaron(self):
        """Tres errores seguidos y no se pide más, hasta otra semana."""
        con = base_con_avisos(self)
        self.addCleanup(con.close)
        con.execute("UPDATE listings SET cluster=uid")
        for _ in range(dbm.MAX_TRIES):
            self.assertEqual(len(self.plan(con, "cabaprop")[0]), 1)
            dbm.save_detail(con, "ca:6aa315a33e6a16a1804ba38d", {"error": "http 500"})
        self.assertEqual(self.plan(con, "cabaprop")[0], [])
        self.assertEqual(dbm.retry_failed(con), 1)
        self.assertEqual(len(self.plan(con, "cabaprop")[0]), 1)
        self.assertEqual(dbm.retry_failed(con), 0)  # (una vez por semana)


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
        con = base_con_avisos(self, db)
        zonaprop.save(
            con, "Ana", {"status": "ok", "items": [{"id": "59428722", "kind": "PROPERTY"}]}
        )
        con.close()
        with (
            mock.patch.object(dbm, "DB_PATH", db),
            mock.patch.object(geo, "GEO_DIR", carpeta / "geo"),
            mock.patch.object(zonaprop, "connected", return_value=True),
        ):
            out = carpeta / "pub"
            self.assertEqual(publicar.publish(out, lambda *_: None), ())
            lista_ = json.loads(gzip.decompress((out / "lista.json.gz").read_bytes()))
            self.assertEqual(len(lista_["items"]), 2)
            fichas = {}
            for f in (out / "fichas").glob("*.json.gz"):
                fichas.update(json.loads(gzip.decompress(f.read_bytes())))
            self.assertEqual(set(fichas), {"me:MLA1847954027", "ar:20436126"})
            for cid in fichas:  # cada una en el archivo que calcula la página
                f = out / "fichas" / f"{publicar.ficha_bucket(cid)}.json.gz"
                self.assertIn(cid, json.loads(gzip.decompress(f.read_bytes())))
            indice = gzip.decompress((out / "buscar.bin.gz").read_bytes())
            self.assertIn(b" balvanera ", indice)
            meta = json.loads((out / "meta.json").read_text())
            self.assertEqual(meta["partidos"], ["Vicente López", "San Isidro"])
            # los 48 de la Ciudad, cada uno en una sola lista
            ciudad = meta["barrios"] + meta["barrios_resto"]
            self.assertEqual(len(ciudad), len(set(ciudad)))
            self.assertLessEqual(set(COMUNA_DE), set(ciudad))
            self.assertFalse(set(meta["partidos"]) & set(ciudad))
            cuenta = meta["zonaprop"]["cuentas"]["Ana"]
            self.assertEqual(cuenta["favoritos"][0]["uid"], "zo:59428722")
            # sin nada que cambie, los cambios van vacíos
            self.assertEqual(lista_["ver"], 1)
            sha = publicar.blob_sha((out / "lista.json.gz").read_bytes())
            hubo = self.leer(out / "lista-cambios.json.gz")
            self.assertEqual((hubo["ver"], hubo["n"], hubo["bases"]), (1, 2, {sha: 1}))
            self.assertEqual((hubo["pone"], hubo["quita"], hubo["fichas"]), ([], [], []))
            # solo meta.json: lo mismo, sin lo demás
            solo = publicar.publish_meta(carpeta / "meta")
            self.assertEqual(
                sorted(f.name for f in solo.iterdir()), ["eventos.json.gz", "meta.json"]
            )
            meta2 = json.loads((solo / "meta.json").read_text())
            self.assertEqual(meta2["zonaprop"], meta["zonaprop"])

    @staticmethod
    def leer(path):
        """Un .json.gz."""
        return json.loads(gzip.decompress(path.read_bytes()))

    def test_solo_lo_que_cambio(self):
        """Entre una publicación entera y otra, van los cambios."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        db = carpeta / "buscador.db"
        con = base_con_avisos(self, db)
        self.addCleanup(con.close)
        self.enterContext(mock.patch.object(dbm, "DB_PATH", db))
        self.enterContext(mock.patch.object(geo, "GEO_DIR", carpeta / "geo"))
        # (de dos departamentos, uno es la mitad)
        self.enterContext(mock.patch.object(publicar.cambios, "MUCHO", 0.6))
        self.enterContext(mock.patch.object(publicar.cambios, "FICHAS_MUCHO", 0.6))
        shas, archivos, logs = {}, {}, []

        def publica(nombre, whole=False):
            """Publica sobre lo anterior, como estado.py."""
            huellas = archivos.get("lista-huellas.json.gz")
            actual = {
                "huellas": publicar.cambios.leer_previo(huellas, shas.get("lista.json.gz")),
                "base": archivos.get("base-huellas.json.gz"),
                "shas": dict(shas),
            }
            out = carpeta / nombre
            quedan = publicar.publish(out, logs.append, actual, whole)
            for p in set(shas) - set(quedan):
                del shas[p], archivos[p]
            nuevos = {f.relative_to(out).as_posix(): f for f in out.rglob("*") if f.is_file()}
            for p, f in nuevos.items():
                shas[p] = publicar.blob_sha(f.read_bytes())
                archivos[p] = self.leer(f) if p.endswith(".json.gz") else None
            return nuevos

        publica("1")
        entera = shas["lista.json.gz"]
        self.assertIn("fichas/", "".join(shas))
        # nada nuevo: no se manda ninguna de las cosas pesadas
        nuevos = publica("2")
        self.assertFalse(set(nuevos) & {"lista.json.gz", "buscar.bin.gz"})
        self.assertFalse(any(p.startswith("fichas") for p in nuevos))
        self.assertIn("lista.json.gz", shas)  # (queda la que estaba)
        # bajó de precio y cambió la descripción de uno
        r = con.execute("SELECT norm_json FROM listings WHERE uid='ar:20436126'").fetchone()
        n = {**json.loads(r[0]), "price_usd": 60000, "description": "Con piscina"}
        con.execute("UPDATE listings SET norm_json=? WHERE uid='ar:20436126'", (json.dumps(n),))
        con.commit()
        publica("3")
        hubo = archivos["lista-cambios.json.gz"]
        self.assertEqual((hubo["ver"], hubo["bases"]), (3, {entera: 1}))
        self.assertEqual(
            [(v, x["id"], x["p"]) for v, x in hubo["pone"]], [(3, "ar:20436126", 60000)]
        )
        self.assertEqual(hubo["fichas"], ["ar:20436126"])
        grupo = publicar.ficha_bucket("ar:20436126")[-1]
        ficha = archivos[f"fichas-cambios/{grupo}.json.gz"]["ar:20436126"]
        self.assertIn("Con piscina", [a["description"] for a in ficha])
        dice = archivos["buscar-cambios.json.gz"]["palabras"]
        self.assertIn("piscina", dice["ar:20436126"])
        self.assertIn("1 de 2 departamentos", "".join(logs))
        # una vez por día, la lista y las palabras enteras (la de ayer
        # sirve, con los cambios); las fichas siguen siendo las mismas
        nuevos = publica("4", whole=True)
        self.assertLessEqual({"lista.json.gz", "buscar.bin.gz"}, set(nuevos))
        self.assertFalse(any(p.startswith("fichas/") for p in nuevos))
        self.assertTrue(any(p.startswith("fichas/") for p in shas))
        hubo = archivos["lista-cambios.json.gz"]
        self.assertEqual(hubo["bases"], {entera: 1, shas["lista.json.gz"]: 4})
        self.assertEqual((len(hubo["pone"]), hubo["fichas"]), (1, ["ar:20436126"]))
        self.assertIn(f"fichas-cambios/{grupo}.json.gz", shas)
        # sin nada nuevo, al rato, tampoco se pierden
        self.assertFalse({"lista.json.gz", "buscar.bin.gz"} & set(publica("5")))
        self.assertEqual(archivos["lista-cambios.json.gz"]["fichas"], ["ar:20436126"])
        # si cambiaron muchas, se suben todas
        with mock.patch.object(publicar.cambios, "FICHAS_MUCHO", 0.4):
            nuevos = publica("6", whole=True)
        self.assertTrue(any(p.startswith("fichas/") for p in nuevos))
        self.assertEqual(archivos["lista-cambios.json.gz"]["fichas"], [])
        self.assertFalse(any(p.startswith("fichas-cambios") for p in shas))
        # y si cambió casi todo, aunque no toque
        with mock.patch.object(publicar.cambios, "MUCHO", 0.4):
            con.execute("UPDATE listings SET norm_json=json_set(norm_json, '$.title', 'Otro')")
            con.commit()
            self.assertIn("lista.json.gz", publica("7"))


class IconosTest(unittest.TestCase):
    """Los íconos de las características (docs/js/app/iconos.js)."""

    def test_uno_para_cada_una(self):
        """Cada característica tiene el suyo, y ninguno sobra."""
        js = (Path(__file__).parent.parent / "docs/js/app/iconos.js").read_text("utf-8")
        dibujos = dict(re.findall(r"^  (\w+): '(M[^']+)',", js, flags=re.MULTILINE))
        datos = {"ambientes", "dormitorios", "banos", "cubierta", "total", "antiguedad"}
        datos |= {"obra", "disposicion", "orientacion", "tipo"}
        exportar = (Path(__file__).parent.parent / "docs/js/exportar.js").read_text("utf-8")
        pdf = set(re.findall(r"ico: '(\w+)'", exportar))  # (los que no son del mapa)
        self.assertLessEqual({"precio", "expensas"}, pdf)
        datos |= pdf & set(dibujos)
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
        self.assertEqual(de_la_ayuda, COMUNA_DE)


class CompararTest(unittest.TestCase):
    """python -m jacaranda comparar (para depurar duplicados)."""

    def correr(self, *avisos):
        """Corre el comando y devuelve (código, salida)."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        base_con_avisos(self, carpeta / "buscador.db").close()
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


class FichaBucketTest(unittest.TestCase):
    """El archivo de fichas coincide con el de la página."""

    def test_valores_conocidos(self):
        """Los mismos valores que grupoDeFicha (datos.test.js)."""
        casos = {"a": "2c", "b": "25", "zo:1": "3f", "ar:123": "10", "me:MLA1": "0c"}
        for cid, esperado in casos.items():
            self.assertEqual(publicar.ficha_bucket(cid), esperado)


class PalabrasTest(unittest.TestCase):
    """Índice para buscar por palabra."""

    def test_sin_tildes_ni_repetidas(self):
        """Cada palabra una vez, en minúsculas y sin tildes."""
        self.assertEqual(palabras.words("Balcón BALCON terraza"), {"balcon", "terraza"})

    def test_el_que_lee_la_pagina(self):
        """tests/datos/buscar.bin: lo prueba también datos.test.js."""
        textos = {f"zo:{n}": f"Aviso numero{n}" for n in range(1, 301)}
        textos["zo:1"] += " Balcón c/consumo $ 45.000"
        textos["zo:300"] += " SUM, balcones"
        archivo = Path(__file__).parent / "datos" / "buscar.bin"
        self.assertEqual(palabras.index(textos), archivo.read_bytes())


class MetrosTest(unittest.TestCase):
    """Los cubiertos no pueden ser más que los totales."""

    def metros(self, *avisos):
        """Lo que se muestra, con (cubiertos, totales) de cada aviso."""
        recs = [(None, {"sup_cubierta": c, "sup_total": t}) for c, t in avisos]
        cubiertos, totales = (
            next((n[k] for _, n in recs if n[k]), None) for k in ("sup_cubierta", "sup_total")
        )
        return lista._metros(recs, cubiertos, totales)

    def test_los_que_cierran_quedan(self):
        """Aunque falte uno de los dos."""
        self.assertEqual(self.metros((40, 45)), (40, 45))
        self.assertEqual(self.metros((40, None), (38, 50)), (40, 50))
        self.assertEqual(self.metros((None, 45)), (None, 45))
        self.assertEqual(self.metros((40, None)), (40, None))

    def test_cada_uno_de_un_portal(self):
        """Por el redondeo, los dos iguales; si no, los del mismo."""
        self.assertEqual(self.metros((40.4, None), (None, 40)), (40.4, 40.4))
        self.assertEqual(self.metros((60, None), (None, 45), (42, 45)), (42, 45))
        self.assertEqual(self.metros((60, None), (None, 45)), (60, None))


class DireccionTest(unittest.TestCase):
    """Cómo queda la dirección en la tarjeta."""

    def test_direccion_corta(self):
        """Sin la ciudad, el país, el código postal ni el barrio."""
        casos = [
            (
                "Luis Viale 717, C1416 Villa Crespo, Cdad. Autónoma de Buenos Aires",
                "Luis Viale 717",
            ),
            ("Hidalgo al 1700 Villa Crespo Caba", "Hidalgo al 1700"),
            ("Cabrera al 3300, Palermo - Caba", "Cabrera al 3300"),
            ("11 De Septiembre De 1888 3300", "11 De Septiembre De 1888 3300"),
            ("Muñiz 559 Depto 7 B", "Muñiz 559 Depto 7 B"),
            ("Saavedra", "Saavedra"),  # una calle, en otro barrio
            ("Capital Federal", None),
            ("0", None),
        ]
        for addr, esperada in casos:
            self.assertEqual(short_address(addr, "Villa Crespo"), esperada, addr)

    def test_titulo_en_la_direccion(self):
        """La calle, sin el título del aviso ni las de los costados."""
        casos = [
            ("Venta Departamento Monoambientes Balcon Parrilla Nuñez, Vilela 2400", "Vilela 2400"),
            ("Departamento en Venta en Libertad al 1100 - 3er Piso", "Libertad al 1100"),
            ("Av. Cramer 3087 - 2°B Monoambiente Contrafrente", "Av. Cramer 3087"),
            ("Guatemala 4500 Piso 8 Frente con Balcon", "Guatemala 4500 Piso 8"),
            ("Lavalle y Uruguay - 1 amb - Apto profesional - Venta", "Lavalle y Uruguay"),
            ("Venta SAN Cristobal Monoambiente A Estrenar al 500", None),
            ("Departamento en venta en Balvanera capital federal 2100", None),
            ("2 Ambientes - UF 105 - Frente", None),
            ("PEREZ, ROQUE 3100. Entre Ibera y Tamborini, Jose P.", "ROQUE PEREZ 3100"),
            ("CABILDO, AVDA. 522. Entre Maure y Gorostiaga", "AV. CABILDO 522"),
            ("PTE, LUIS S. PEÑA 300", "PTE LUIS S. PEÑA 300"),
            ("LE BRETON, TOMAS 5000, Piso 5", "TOMAS LE BRETON 5000, Piso 5"),
            # sin altura, las calles de los costados son lo que hay
            ("Humboldt entre Costa Rica y El Salvador", "Humboldt entre Costa Rica y El Salvador"),
            # estas ya están bien
            ("3 de Febrero 1200", "3 de Febrero 1200"),
            ("Dorrego 2080 Piso 10 Departamento D", "Dorrego 2080 Piso 10 Departamento D"),
            ("Luis Viale 717, C1416 Villa Crespo", "Luis Viale 717, C1416 Villa Crespo"),
            ("", None),
        ]
        for addr, esperada in casos:
            self.assertEqual(clean_address(addr), esperada, addr)


if __name__ == "__main__":
    unittest.main()
