"""Pruebas de la búsqueda sin navegador.

Lo que decide cada portal con lo que ya leyó: qué búsquedas hace por
barrio, cómo guarda los avisos de un listado y, sobre todo, cuándo da
de baja los que dejaron de aparecer (jacaranda/scrape.py, Portal). Y lo
que se baja de afuera para la página: el dólar MEP, la UVA y las series
de precio por barrio (con internet de mentira).
"""

import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from unittest import mock

from jacaranda import (
    common,
    control,
    dedup,
    dolar,
    geo,
    historia,
    indices,
    mercado,
    publicar,
    scrape,
)
from jacaranda import db as dbm


def base(test):
    """Una base vacía."""
    con = sqlite3.connect(":memory:")
    test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    return con


def portal(test, src="zonaprop", run_id=5, con=None, **cfg):
    """Un portal de la búsqueda, sin navegador."""
    con = con or base(test)
    logs = []
    p = scrape.Portal(src, None, con, cfg, logs.append, None, run_id, scrape.Shared())
    p.logs = logs
    return p


def aviso(i, price=100000, currency="USD", **extra):
    """Un aviso como lo trae un listado."""
    return {"source": "zonaprop", "id": str(i), "price": price, "currency": currency, **extra}


class BusquedasTest(unittest.TestCase):
    """Las búsquedas de cada barrio en cada portal."""

    def test_codigos_por_portal(self):
        """El barrio y sus zonas (las que el portal publica aparte)."""
        b = {
            "nombre": "Palermo Chico",
            "zonaprop": [["1", "Palermo"], ["2", "Palermo Soho"]],
            "cabaprop": [7, 8],
        }
        self.assertEqual(portal(self).codes(b), [("1", None), ("2", "Palermo Soho")])
        self.assertEqual(portal(self, "cabaprop").codes(b), [([7, 8], None)])
        # Mercado Libre: si no hay código, el nombre del barrio
        self.assertEqual(portal(self, "mercadolibre").codes(b), [("palermo-chico", None)])
        self.assertEqual(portal(self, "argenprop").codes({"nombre": "X"}), [])

    def test_opciones_de_cada_portal(self):
        """El rango de precios, como lo pide cada portal."""
        self.assertEqual(
            portal(self).seg_opts("1", 55000, 120000),
            {"cityIds": "1", "priceMin": 55000, "priceMax": 120000},
        )
        ap = portal(self, "argenprop")
        self.assertEqual(
            ap.seg_opts("palermo", 0, 120000)["basePath"],
            "/departamentos/venta/palermo/dolares-hasta-120000",
        )
        self.assertEqual(
            ap.seg_opts("palermo", 55000, 120000)["basePath"],
            "/departamentos/venta/palermo/dolares-55000-120000",
        )
        cp = portal(self, "cabaprop")
        self.assertEqual(cp.seg_opts(["9", "3"], 0, 1)["barrioIds"], [3, 9])
        # sin código, toda la Ciudad
        self.assertEqual(cp.seg_opts(None, 0, 9), {"priceMin": None, "priceMax": 9})
        self.assertEqual(portal(self).seg_opts(None, 0, 9)["province"], "6")
        self.assertEqual(
            ap.seg_opts(None, 0, 9)["basePath"],
            "/departamentos/venta/capital-federal/dolares-hasta-9",
        )

    def test_rapida_solo_si_hubo_una_completa_hoy(self):
        """La búsqueda rápida necesita una completa reciente."""
        con = base(self)
        self.assertFalse(portal(self, con=con).quick)
        dbm.meta_set(con, "completa_zonaprop", dbm.now_iso())
        self.assertTrue(portal(self, con=con).quick)
        self.assertFalse(portal(self, "cabaprop", con=con).quick)  # (cada portal, la suya)
        # las fichas viejas se renuevan una vez por día
        self.assertTrue(portal(self, "cabaprop", con=con).rest)
        dbm.meta_set(con, "repaso_cabaprop", dbm.now_iso())
        self.assertFalse(portal(self, "cabaprop", con=con).rest)

    def todos(self, src, **cfg):
        """Un portal con todos los barrios (config.json)."""
        todo = {**common.load_config(), "precio_min_usd": 55000, "precio_max_usd": 120000}
        return portal(self, src, **{**todo, **cfg})

    def test_cabaprop_por_tramos_de_precio(self):
        """Toda la Ciudad: entran los que no dicen el barrio."""
        tramos = self.todos("cabaprop").listings()
        self.assertEqual([(x.lo, x.hi) for x in tramos[:2]], [(55000, 59999), (60000, 64999)])
        self.assertEqual((tramos[-1].lo, tramos[-1].hi, len(tramos)), (115000, 120000, 13))
        self.assertTrue(all("barrioIds" not in x.opts for x in tramos))
        # otro rango de precios: los mismos tramos (salvo las puntas)
        otros = self.todos("cabaprop", precio_min_usd=57000, precio_max_usd=88000).listings()
        self.assertEqual(
            [(x.lo, x.hi) for x in (otros[0], otros[-1])], [(57000, 59999), (85000, 88000)]
        )
        self.assertEqual([x.key for x in otros], [x.key for x in tramos[:7]])
        # la primera vez nada es nuevo; al pasar de los barrios a los
        # tramos, sí (ya se recorría toda la Ciudad)
        base_ = [x.base for x in self.todos("cabaprop").listings({"Palermo", "Flores"})]
        self.assertFalse(any(base_))
        self.assertTrue(all(x.base for x in tramos))
        uno = self.todos("cabaprop").listings({tramos[0].key})
        self.assertEqual([x.base for x in uno[:2]], [False, True])

    def test_lo_ultimo_de_cada_portal(self):
        """Toda la Ciudad y los dos partidos, de una vez."""
        self.assertEqual(
            [x.opts for x in self.todos("zonaprop").newest()],
            [
                {"province": "6", "priceMin": 55000, "priceMax": 120000},
                {"cityIds": "1005064,1005056", "priceMin": 55000, "priceMax": 120000},
            ],
        )
        self.assertEqual(
            [x.opts["basePath"].split("/")[3] for x in self.todos("argenprop").newest()],
            ["capital-federal", "partido-de-vicente-lopez", "partido-de-san-isidro"],
        )
        self.assertEqual(len(self.todos("cabaprop").newest()), 1)
        ml = self.todos("mercadolibre").newest()
        self.assertEqual((ml[0].opts["slug"], ml[0].opts["today"]), ("", True))
        self.assertEqual(len(ml), 3)

    def test_todos_los_barrios_tienen_su_codigo(self):
        """Faltaba Villa Santa Rita en Argenprop: nunca se leyó."""
        for b in common.load_config()["barrios"]:
            for src in ("zonaprop", "argenprop", "cabaprop"):
                if src != "cabaprop" or not b.get("partido"):
                    self.assertTrue(b.get(src), f"{b['nombre']}: {src}")

    def test_publicados_hoy(self):
        """Si Mercado Libre no entiende el filtro, se lee todo."""
        p = self.todos("mercadolibre")
        ciudad, partido, _ = p.newest()
        url = "https://inmuebles.mercadolibre.com.ar/x/_PriceRange_1_PublishedToday_YES"
        self.assertFalse(p.trusted(ciudad, {"url": url, "total": 90}))  # (falta con qué comparar)
        p.con.execute(
            "INSERT INTO source_runs(source, run, complete, total) "
            "VALUES('mercadolibre', 1, 1, 9000)"
        )
        self.assertTrue(p.trusted(ciudad, {"url": url, "total": 90}))
        self.assertFalse(p.trusted(ciudad, {"url": url, "total": 9000}))
        self.assertFalse(p.trusted(ciudad, {"url": url, "total": 0}))
        self.assertFalse(
            p.trusted(ciudad, {"url": url.removesuffix("_PublishedToday_YES"), "total": 90})
        )
        self.assertTrue(p.trusted(partido, {"url": url, "total": 0}))  # (hoy puede no haber)


class GuardarTest(unittest.TestCase):
    """Los avisos de un listado."""

    def test_nuevos_y_los_que_entran_por_ampliar_el_rango(self):
        """Lo que entra por un tope más alto no es "nuevo"."""
        p = portal(self)
        p.prev_cap = 115000
        seen = set()
        fresh = p.store([aviso(1), aviso(2, 118000), aviso(3, 50000, "ARS")], seen)
        self.assertEqual((fresh, seen), (3, {"1", "2", "3"}))
        self.assertEqual(p.stats["nuevos"], 2)  # el de 118.000 ya estaba publicado
        first = dict(p.con.execute("SELECT uid, first_run FROM listings").fetchall())
        self.assertEqual(first, {"zo:1": 5, "zo:2": 0, "zo:3": 5})
        # la vez siguiente no hay nada nuevo (una baja de precio cuenta)
        q = portal(self, con=p.con, run_id=6)
        self.assertEqual(q.store([aviso(1, 95000), aviso(2, 118000)], set()), 0)
        self.assertEqual((q.stats["nuevos"], q.stats["bajas_precio"]), (0, 1))
        self.assertIn("1 bajó de precio", q.summary())


class BajasTest(unittest.TestCase):
    """Cuándo se dan de baja los avisos que dejaron de aparecer."""

    def setUp(self):
        """Diez avisos de Palermo vistos en la corrida 4."""
        self.con = base(self)
        p = portal(self, con=self.con, run_id=4)
        p.store([aviso(i) for i in range(10)], set(), seg="Palermo")

    def corrida(self, run_id, vistos, total, failed=False, complete=False):
        """Otra corrida que vio esos avisos de los diez."""
        p = portal(self, con=self.con, run_id=run_id)
        seen = set()
        p.store([aviso(i) for i in vistos], seen, seg="Palermo")
        segs = {"Palermo": {"seen": seen, "skip": 0, "total": total, "failed": failed}}
        return p, p.drop_gone(segs, complete)

    def activos(self):
        """Los avisos que siguen publicados."""
        return sorted(
            int(r[0][3:]) for r in self.con.execute("SELECT uid FROM listings WHERE active=1")
        )

    def test_leida_entera(self):
        """Lo que falta en una búsqueda leída entera ya no está."""
        _, bajas = self.corrida(5, range(8), total=8)
        self.assertEqual(bajas, 2)
        self.assertEqual(self.activos(), list(range(8)))

    def test_con_errores_o_a_medias_no_se_da_de_baja_nada(self):
        """Si falló, o se leyó menos del 90 %, nada."""
        self.assertEqual(self.corrida(5, range(8), total=8, failed=True)[1], 0)
        self.assertEqual(self.corrida(6, range(5), total=10)[1], 0)
        self.assertEqual(len(self.activos()), 10)

    def test_casi_entera_se_verifica_y_se_espera_otra_vez(self):
        """Casi entera: lo que falta se abre (y se baja después)."""
        p, bajas = self.corrida(5, range(9), total=10)
        self.assertEqual(bajas, 0)  # (no había una leída entera antes)
        self.assertEqual(p.to_verify, {"zo:9"})
        # la siguiente, también casi entera: se da de baja lo que faltó
        # desde la anterior
        _, bajas = self.corrida(6, range(9), total=10)
        self.assertEqual(bajas, 1)
        self.assertEqual(self.activos(), list(range(9)))

    def test_si_faltan_muchos_de_golpe_se_espera(self):
        """Más de la mitad que faltan de golpe: se confirma después."""
        p, bajas = self.corrida(5, range(3), total=3)
        self.assertEqual(bajas, 0)
        self.assertIn("lo confirmo en la próxima búsqueda", p.logs[-1])
        # la vez siguiente siguen faltando: ahora sí
        _, bajas = self.corrida(6, range(3), total=3)
        self.assertEqual(bajas, 7)

    def test_avisos_de_busquedas_que_ya_no_se_hacen(self):
        """Si se leyó todo entero, no están; si no, a la segunda."""
        self.con.execute("UPDATE listings SET seg='Barrio viejo' WHERE uid='zo:0'")
        self.con.execute("UPDATE listings SET seg=? WHERE uid='zo:1'", (dbm.FAV_SEG,))
        corrida = "INSERT INTO source_runs(source, run, complete) VALUES('zonaprop', ?, 1)"
        self.con.execute(corrida, (4,))
        # quedó alguno sin leer: se espera (en la corrida 4 se vieron)
        p = portal(self, con=self.con, run_id=5)
        segs = {"Palermo": {"seen": set(range(8)), "skip": 0, "total": 8, "failed": False}}
        segs["Flores"] = {"seen": set(range(19)), "skip": 0, "total": 20, "failed": False}
        p.store([aviso(i) for i in range(2, 10)], set(), seg="Palermo")
        self.assertEqual(p.drop_gone(segs, True), 0)
        self.con.execute(corrida, (5,))
        # todo entero: el del barrio que ya no se busca no está; los
        # favoritos de Zonaprop esperan a la segunda (aquí, la segunda)
        self.con.execute("UPDATE listings SET last_run=5 WHERE uid IN ('zo:0', 'zo:1')")
        _, bajas = self.corrida(6, range(2, 10), total=8, complete=True)
        self.assertEqual((bajas, self.activos()), (1, list(range(1, 10))))
        self.con.execute(corrida, (6,))
        _, bajas = self.corrida(7, range(2, 10), total=8, complete=True)
        self.assertEqual((bajas, self.activos()), (1, list(range(2, 10))))


class MercadoLibreTest(unittest.TestCase):
    """La fecha de publicación, que es aproximada."""

    def test_no_rejuvenece(self):
        """Dice "hace 4 meses": de dos lecturas, la fecha más vieja."""
        con = base(self)
        dbm.upsert_list_item(con, 1, {"source": "mercadolibre", "id": "MLA1", "price": 90000})
        for leida, queda in (
            ("2026-08-10", "2026-08-10"),
            ("2026-08-30", "2026-08-10"),
            (None, None),
        ):
            dbm.save_detail(con, "me:MLA1", {"ok": True, "published_at": leida})
            det = json.loads(con.execute("SELECT detail_json FROM listings").fetchone()[0])
            self.assertEqual(det["published_at"], queda)


class ControlTest(unittest.TestCase):
    """El aviso de que un portal dejó de traer un dato."""

    def corrida(self, con, run_id, fotos, src="mercadolibre", n=40):
        """Una búsqueda que bajó n fichas con esas fotos."""
        cuando = f"2026-12-{run_id:02d}T10:00:00"
        con.execute("INSERT INTO runs(id, started) VALUES(?, ?)", (run_id, cuando))
        norm = json.dumps(
            {
                "photos": fotos,
                "price": 9,
                "lat": 1,
                "description": "x",
                "sup_total": 4,
                "ambientes": 1,
                "address": "a",
                "publisher": "b",
            }
        )
        con.executemany(
            "INSERT OR REPLACE INTO listings(uid, source, source_id, active, norm_json, "
            "detail_at) VALUES(?,?,?,1,?,?)",
            [(f"{src[:2]}:{i}", src, str(i), norm, cuando) for i in range(n)],
        )
        logs = []
        return control.check(con, run_id, logs.append), logs

    def test_avisa(self):
        """Si casi no llega, o llega mucho menos que antes."""
        con = base(self)
        self.assertEqual(self.corrida(con, 1, ["a", "b"]), ([], []))
        self.assertEqual(self.corrida(con, 2, ["a"], n=20)[0], [])  # (son pocas para saber)
        falta, logs = self.corrida(con, 3, ["a"])
        self.assertEqual(
            falta,
            [{"portal": "mercadolibre", "dato": "fotos", "antes": 100, "ahora": 0, "fichas": 40}],
        )
        self.assertIn("Mercado Libre: casi no llegan las fotos", logs[0])
        # las fotos faltan aunque nunca hayan llegado
        self.assertEqual(self.corrida(con, 4, [], "argenprop")[0][0]["antes"], None)


class RepublicadosTest(unittest.TestCase):
    """Un aviso borrado y vuelto a cargar con otro número."""

    def aviso(self, uid, desde, hasta=None, **mas):
        """Un aviso preparado para comparar."""
        n = {
            "uid": uid,
            "source": "zonaprop",
            "address": "Cabrera 3200",
            "publisher": "Norte",
            "price_usd": 90000,
            "sup_cubierta": 40,
            "ambientes": 2,
            "description": "Departamento muy luminoso con balcón al frente y cocina. " * 3,
            "_from": datetime.fromisoformat(desde),
            **mas,
        }
        if hasta:
            n["_gone"] = datetime.fromisoformat(hasta)
        dedup.prepare([n])
        return n

    def test_el_mismo(self):
        """El mismo texto, lugar y tamaño; el precio puede cambiar."""
        viejo = self.aviso("zo:1", "2026-11-01", "2026-12-01")
        nuevo = self.aviso("zo:2", "2026-12-02", price_usd=80000)
        self.assertEqual(dedup.relisted([viejo], [nuevo]), {"zo:2": "zo:1"})
        for otro in (
            {"publisher": "Sur"},
            {"address": "Cabrera 5200"},
            {"sup_cubierta": 50},
            {"ambientes": 3},
            {"price_usd": 150000},
            {"source": "argenprop"},
            {"description": "Otro texto, de un departamento distinto. " * 3},
            {"address": "Cabrera 3200, piso 3", "unidad": "3°"},
        ):
            viejo2 = self.aviso("zo:1", "2026-11-01", "2026-12-01", unidad="5°")
            n = self.aviso("zo:2", "2026-12-02", **otro)
            self.assertEqual(dedup.relisted([viejo2], [n]), {}, otro)
        # el que se dio de baja hace mucho, o seguía publicado
        for baja in ("2026-09-01", "2026-12-20"):
            viejo2 = self.aviso("zo:1", "2026-08-01", baja)
            self.assertEqual(dedup.relisted([viejo2], [nuevo]), {}, baja)

    def test_cada_uno_reemplaza_a_uno(self):
        """Dos unidades con el mismo texto: por el precio."""
        viejos = [
            self.aviso("zo:1", "2026-11-01", "2026-12-01"),
            self.aviso("zo:2", "2026-11-01", "2026-12-01", price_usd=95000),
        ]
        nuevos = [
            self.aviso("zo:3", "2026-12-01", price_usd=95000),
            self.aviso("zo:4", "2026-12-01"),
            self.aviso("zo:5", "2026-12-01"),
        ]
        self.assertEqual(dedup.relisted(viejos, nuevos), {"zo:3": "zo:2", "zo:4": "zo:1"})


class DolarTest(unittest.TestCase):
    """El dólar MEP."""

    def test_cotizacion(self):
        """Se guarda la de venta (y una rara no)."""
        respuesta = {"venta": 1659.5, "compra": 1640, "fechaActualizacion": "2026-12-20T10:00"}
        with mock.patch.object(dolar, "read_url", return_value=json.dumps(respuesta).encode()):
            d = dolar.fetch_dolar()
        self.assertEqual((d["venta"], d["compra"]), (1659.5, 1640))
        with (
            mock.patch.object(dolar, "read_url", return_value=b'{"venta": 3}'),
            self.assertRaises(ValueError),
        ):
            dolar.fetch_dolar()

    def test_sin_internet_queda_la_anterior(self):
        """Y no se vuelve a pedir antes de 12 horas."""
        con = base(self)
        logs = []
        nueva = {"venta": 1700.0, "at": dbm.now_iso()}
        with mock.patch.object(dolar, "fetch_dolar", return_value=nueva) as pedir:
            self.assertEqual(dolar.update_dolar(con, logs.append)["venta"], 1700)
            dolar.update_dolar(con, logs.append)
            self.assertEqual(pedir.call_count, 1)
        self.assertEqual(logs, ["  Dólar MEP: $ 1.700"])
        dbm.meta_set(con, "dolar", {**nueva, "at": "2026-01-01T00:00:00-03:00"})
        with mock.patch.object(dolar, "fetch_dolar", side_effect=OSError("sin red")):
            self.assertEqual(dolar.update_dolar(con, logs.append)["venta"], 1700)
        self.assertIn("uso el último conocido", logs[-1])


class UvaTest(unittest.TestCase):
    """La UVA y la inflación, para el simulador de crédito."""

    @staticmethod
    def bcra(valores):
        """Lo que responde la API del BCRA."""
        detalle = [{"fecha": f, "valor": v} for f, v in valores]
        return json.dumps({"results": [{"detalle": detalle}]}).encode()

    def test_del_bcra(self):
        """La de hoy, cuánto subió en un año y la inflación."""
        uva = [("2026-12-19", 2000.0), ("2026-06-01", 1800.0), ("2025-12-18", 1600.0)]
        inflacion = [("2026-11-30", 31.4)]
        with mock.patch.object(
            indices, "read_url", side_effect=[self.bcra(uva), self.bcra(inflacion)]
        ):
            out = indices.fetch()
        self.assertEqual(
            (out["valor"], out["fecha"], out["fuente"]), (2000.0, "2026-12-19", "BCRA")
        )
        self.assertEqual(out["anual"], 25.0)
        self.assertEqual((out["inflacion"], out["inflacion_fecha"]), (31.4, "2026-11-30"))

    def test_si_el_bcra_no_responde(self):
        """La toma de ArgentinaDatos (sin la inflación)."""
        hist = [{"fecha": "2026-12-19", "valor": 2000}, {"fecha": "2099-01-01", "valor": 9}]
        with mock.patch.object(
            indices,
            "read_url",
            side_effect=[OSError("caído"), json.dumps(hist).encode(), OSError()],
        ):
            out = indices.fetch()
        self.assertEqual(
            (out["valor"], out["fuente"]), (2000.0, "ArgentinaDatos (datos del BCRA)")
        )
        self.assertNotIn("inflacion", out)

    def test_una_vez_por_dia(self):
        """Si falla, queda la última."""
        con = base(self)
        with mock.patch.object(indices, "fetch", return_value={"valor": 1, "at": dbm.now_iso()}):
            self.assertEqual(indices.update(con)["valor"], 1)
        with mock.patch.object(indices, "fetch", side_effect=AssertionError("no se pide")):
            self.assertEqual(indices.update(con)["valor"], 1)
        dbm.meta_set(con, "uva", {"valor": 1, "at": "2026-01-01T00:00:00-03:00"})
        logs = []
        with mock.patch.object(indices, "fetch", side_effect=OSError("sin red")):
            self.assertEqual(indices.update(con, logs.append)["valor"], 1)
        self.assertIn("uso la última conocida", logs[0])


def planilla(filas):
    """Un .xlsx mínimo con esas filas (texto compartido y en línea)."""
    shared, xml_rows = [], []
    for r, cells in filas.items():
        xs = []
        for c, v in cells.items():
            ref = f"{chr(64 + c)}{r}"
            if isinstance(v, (int, float)):
                xs.append(f'<c r="{ref}"><v>{v}</v></c>')
            elif c == 1:
                shared.append(v)
                xs.append(f'<c r="{ref}" t="s"><v>{len(shared) - 1}</v></c>')
            else:
                xs.append(f'<c r="{ref}" t="inlineStr"><is><t>{v}</t></is></c>')
        xml_rows.append(f'<row r="{r}">{"".join(xs)}</row>')
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr(
            "xl/sharedStrings.xml",
            f"<sst {ns}>" + "".join(f"<si><t>{s}</t></si>" for s in shared) + "</sst>",
        )
        z.writestr(
            "xl/worksheets/sheet1.xml",
            f"<worksheet {ns}><sheetData>{''.join(xml_rows)}</sheetData></worksheet>",
        )
    return out.getvalue()


def pagina_del_monitor(cambio=None):
    """Lo que hace falta del monitor de Mudafy, con sus etiquetas."""
    barrios = [*geo.COMUNA_DE]
    barrios[barrios.index("Núñez")] = "Nuñez"  # (lo escriben así)
    filas = "".join(
        f'<tr id="caba-{i}"><th scope="row" class="px-3">{b}</th>'
        f'<td class="px-3">USD {1 + i // 10}.{100 + i}</td><td>USD 1{i:02d}.500</td>'
        f"<td>1.{i:03d}</td>"
        '<td><a href="/venta">Ver propiedades</a></td></tr>'
        for i, b in enumerate(barrios)
    )
    html = (
        '<script type="application/ld+json">{"@type":"Dataset","dateModified":"2026-12-26"}'
        "</script><dl><dt>Precio del m&sup2;</dt><dd>USD 2.682</dd><dd>+1,8% en el último mes"
        "</dd><dt>Precio típico</dt><dd>USD 155.000</dd><dd>La mitad se publica entre USD 105.000 "
        "y USD 258.000</dd><dt>Publicaciones analizadas</dt><dd>70.140</dd></dl>"
        "<dl><dt>1 ambiente</dt><dd><span>USD 98.000</span><span>USD 2.857/m²</span></dd>"
        "<dt>2 ambientes</dt><dd><span>USD 127.000</span><span>USD 2.764/m²</span></dd></dl>"
        f"<table><tbody>{filas}</tbody></table>"
    )
    return html.replace(*cambio) if cambio else html


class MercadoTest(unittest.TestCase):
    """El precio del m² por barrio, del monitor de Mudafy."""

    def test_lee_la_pagina(self):
        """La fecha, la Ciudad, por ambientes y los 48 barrios."""
        r = mercado.parse(pagina_del_monitor())
        self.assertEqual(r["fecha"], "26 de diciembre de 2026")
        caba = {"m2": 2682, "precio": 155000, "p25": 105000, "p75": 258000, "avisos": 70140}
        self.assertEqual(r["caba"], caba)
        self.assertEqual(
            r["por_ambientes"],
            [{"amb": 1, "precio": 98000, "m2": 2857}, {"amb": 2, "precio": 127000, "m2": 2764}],
        )
        self.assertEqual(set(r["barrios"]), set(geo.COMUNA_DE))
        i = [*geo.COMUNA_DE].index("Núñez")
        self.assertEqual(
            r["barrios"]["Núñez"], [1000 * (1 + i // 10) + 100 + i, 100500 + i * 1000, 1000 + i]
        )

    def test_si_la_pagina_cambia_no_se_toca_nada(self):
        """Faltan datos, o los números son de otra cosa."""
        for cambio in (
            ("dateModified", "fecha"),
            ("Precio típico", "Mediana"),
            ('<th scope="row" class="px-3">', "<th>Barrio de "),
            ("USD 1.1", "USD 45.1"),
        ):
            with self.assertRaises(ValueError, msg=cambio):
                mercado.parse(pagina_del_monitor(cambio))

    def test_una_vez_por_dia(self):
        """Si falla, quedan los de antes."""
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.row_factory = sqlite3.Row
        con.executescript(dbm.SCHEMA)
        logs = []
        with mock.patch.object(mercado, "read_url", side_effect=OSError("sin red")):
            self.assertEqual(mercado.update(con, logs.append), {})
        self.assertIn("sin red", logs[0])
        page = pagina_del_monitor().encode()
        with mock.patch.object(mercado, "read_url", return_value=page) as pide:
            hoy = mercado.update(con, logs.append)
            self.assertEqual(hoy, mercado.update(con, logs.append))
            self.assertEqual(pide.call_count, 1)
        self.assertEqual(publicar.meta(con, {})["m2_mercado"], hoy)
        dbm.meta_set(con, "m2_mercado", {**hoy, "at": "2026-12-01T09:00:00"})
        with mock.patch.object(mercado, "read_url", return_value=b"<p>En obras</p>"):
            self.assertEqual(mercado.update(con, logs.append)["barrios"], hoy["barrios"])


class SeriesTest(unittest.TestCase):
    """Las series del precio del m² por barrio (de la Ciudad)."""

    def test_lee_la_planilla(self):
        """Trimestres, provisorios, la Ciudad y cada barrio."""
        raw = planilla(
            {
                1: {1: "Precio promedio del m²"},
                3: {2: 2025, 4: "2026*"},
                4: {1: "Barrio", 2: "3er trim.", 3: "4to trim.", 4: "1er trim.*"},
                5: {1: "Total", 2: 2400.4, 3: 2450.6, 4: 2500},
                6: {1: "PALERMO", 2: 3100, 3: "///", 4: 3200},
                7: {1: "Villa Gral. Mitre", 2: 1900, 3: 1950, 4: 2000},
                8: {1: "Barrio inventado", 2: 1, 3: 2, 4: 3},
                9: {1: "Fuente: IVC"},
            }
        )
        out = historia.parse_series(raw)
        self.assertEqual(out["trimestres"], ["2025-3", "2025-4", "2026-1"])
        self.assertEqual(out["provisorios"], ["2026-1"])
        self.assertEqual(out["barrios"]["Ciudad"], [2400, 2451, 2500])
        self.assertEqual(out["barrios"]["Palermo"], [3100, None, 3200])  # "///": sin dato
        self.assertIn("Villa General Mitre", out["barrios"])
        self.assertEqual(out["sin_reconocer"], ["Barrio inventado"])

    def test_se_bajan_cada_tanto(self):
        """Si falla una, queda la que había y se reintenta."""
        serie = {"barrios": {"Ciudad": [2000]}}
        with tempfile.TemporaryDirectory() as tmp:
            archivo = Path(tmp) / "m2.json"
            fallan = set()

            def baja(key):
                if key in fallan:
                    raise OSError("sin internet")
                return serie

            logs = []
            with (
                mock.patch.object(historia, "FILE", archivo),
                mock.patch.object(historia, "_download", side_effect=baja) as pide,
            ):
                self.assertEqual(historia.load(), {})
                fallan.update(historia.SERIES)
                self.assertFalse(historia.ensure(logs.append))
                self.assertFalse(archivo.exists())
                self.assertIn("no pude bajar el precio del m² oficial", logs[-1])
                una = next(iter(historia.SERIES))
                fallan.clear()
                fallan.add(una)
                self.assertTrue(historia.ensure(logs.append))
                self.assertNotIn(una, historia.load()["series"])
                fallan.clear()
                self.assertTrue(historia.ensure(logs.append))  # la que faltaba
                pide.reset_mock()
                self.assertFalse(historia.ensure(logs.append))  # está todo, al día
                pide.assert_not_called()

    def test_otra_planilla(self):
        """Sin años ni trimestres, no se inventa nada."""
        with self.assertRaises(StopIteration):
            historia.parse_series(planilla({1: {1: "Otra cosa", 2: "x"}}))


if __name__ == "__main__":
    unittest.main()
