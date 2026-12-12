"""Pruebas del buscador (python -m unittest discover -s tests)."""

import json
import sqlite3
import tempfile
import typing
import unittest
from datetime import datetime
from pathlib import Path

from jacaranda import db as dbm
from jacaranda import dedup, perfiles, programa, publicar
from jacaranda.lista import short_address
from jacaranda.normalize import (
    detect_anticipo,
    detect_obra_desc,
    fold,
    official_barrio,
    partido_locality,
    plain_text,
)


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
        self.assertEqual(publicar.search_words("Balcón BALCON terraza"), "balcon terraza")


class MarcasTest(unittest.TestCase):
    """Marcas que guarda la página."""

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

    def test_exporta_desde_la_base(self):
        """Los perfiles de la versión de escritorio pasan a archivos."""
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "b.db"
            con = sqlite3.connect(db)
            con.executescript(
                "CREATE TABLE profiles(name TEXT, ord INTEGER, state TEXT, updated TEXT);"
                "CREATE TABLE marks(profile TEXT, uid TEXT, fav INTEGER, discard INTEGER,"
                " visited INTEGER, contacted INTEGER, note TEXT, updated TEXT);"
                "INSERT INTO profiles VALUES('Matías', 0, '{\"sort\": \"price\"}', '');"
                "INSERT INTO marks VALUES('Matías', 'zo:1', 1, 0, 0, 0, 'ver', '2026-01-01');"
            )
            con.commit()
            con.close()
            self.assertEqual(perfiles.export_from_db(tmp, db), 1)
            data = json.loads((Path(tmp) / "datos" / "perfiles" / "matias.json").read_text())
            self.assertEqual(data["nombre"], "Matías")
            self.assertEqual(data["estado"], {"sort": "price"})
            self.assertEqual(data["marcas"]["zo:1"]["note"], "ver")
            self.assertEqual(perfiles.marks_by_profile(tmp)["Matías"]["zo:1"]["fav"], 1)


class ProgramaTest(unittest.TestCase):
    """Búsqueda automática."""

    def test_hora_elegida(self):
        """La hora de los ajustes (las 9 si falta o está mal)."""
        self.assertEqual(programa.schedule({}), (True, 9, 0))
        ajustes = {"programa": {"activo": False, "hora": "21:30"}}
        self.assertEqual(programa.schedule(ajustes), (False, 21, 30))
        self.assertEqual(programa.schedule({"programa": {"hora": "25:00"}}), (True, 9, 0))

    def test_ultima_hora_programada(self):
        """Antes de la hora de hoy, la última fue la de ayer."""
        antes = datetime(2026, 12, 3, 8, 59)
        despues = datetime(2026, 12, 3, 9, 1)
        self.assertEqual(programa.last_slot(antes, 9, 0), datetime(2026, 12, 2, 9, 0))
        self.assertEqual(programa.last_slot(despues, 9, 0), datetime(2026, 12, 3, 9, 0))

    def test_lanza_solo_si_no_hubo_busqueda(self):
        """Si ya hubo una búsqueda desde esa hora, no lanza otra."""

        class Fake:
            def __init__(self, runs):
                self.runs, self.dispatched = runs, False

            def call(self, method, _path, _body=None):
                if method == "POST":
                    self.dispatched = True
                    return None
                return {"workflow_runs": self.runs}

        ahora = programa.now()
        reciente = (ahora.replace(microsecond=0) + programa.timedelta(hours=3)).isoformat() + "Z"
        hace_dias = "2020-01-01T12:00:00Z"
        ajustes = {"programa": {"activo": True, "hora": f"{ahora:%H}:00"}}
        f = Fake([{"created_at": reciente}])
        self.assertFalse(programa.run(f, ajustes, log=lambda *_: None))
        f = Fake([{"created_at": hace_dias}])
        self.assertTrue(programa.run(f, ajustes, log=lambda *_: None))
        self.assertTrue(f.dispatched)


class NormalizarTest(unittest.TestCase):
    """Pozos que dicen "a estrenar" y precios que son el anticipo."""

    def test_anticipo_con_valor_total(self):
        """Toma el total, no el "valor final" de otro renglón."""
        texto = fold(
            "Valor total con cochera descubierta es de U$S 163.000\n"
            "Gastos de escrituración 7 % del valor final\n"
            "FINANCIACION; ANTICIPO 55.000 U$S +CUOTAS AJUSTABLES AL CAC"
        )
        self.assertEqual(detect_anticipo(55000, texto), (163000, False))
        # el precio publicado es el total
        self.assertIsNone(detect_anticipo(163000, texto))
        ingreso = fold(
            "Ingreso con 15.000 dólares y el saldo en hasta 150 cuotas de 1.000 dólares"
        )
        self.assertEqual(detect_anticipo(15000, ingreso), (165000, True))
        valor = fold("Empezá a pagar en 2027. Valor de la unidad: USD 95.946. Reserva: USD 10.000")
        self.assertIsNone(detect_anticipo(95946, valor))
        # el precio publicado es el anticipo y no dice el total
        cuotas = fold("--VALOR DE ANTICIPO PUBLICADO + 84 CUOTAS FIJAS EN DOLARES--")
        self.assertEqual(detect_anticipo(95000, cuotas)[0], 0)

    def test_estrenar_que_es_pozo(self):
        """Pozo, obra o entrega futura; no lo ya entregado."""
        ahora = datetime(2026, 12, 8)

        def obra(texto):
            return detect_obra_desc(texto, fold(texto), "", now=ahora)

        self.assertTrue(obra("Fecha de inicio de la obra mayo del 2027"))
        self.assertTrue(obra("Venta - monoambiente con balcón - pozo - Palermo"))
        self.assertTrue(obra("Saldo en 30 cuotas en pesos ajustables por índice CAC"))
        self.assertTrue(obra("Próximo a entregarse, junio 2027"))
        self.assertIsNone(obra("Entrega inmediata. Saldo en 12 cuotas ajustadas por CAC"))
        self.assertIsNone(obra("Edificio en obra con entrega en enero 2026"))
        self.assertIsNone(obra("Living luminoso con pozo de aire y luz"))
        # la aclaración legal que algunas inmobiliarias ponen en todos
        self.assertIsNone(
            obra("En el caso de tratarse de un inmueble en construcción, la fecha de entrega")
        )

    def test_descripcion_en_html(self):
        """Sin etiquetas, con los saltos y sin el botón "Ver datos"."""
        html = (
            "<p>URBA <b>ZAPIOLA</b></p><div>Estado: EN POZO<div>Entrega: 2028</div>"
            "<div><br></div></div><p>Expensas&nbsp; $<span class='descripcionDatos"
            "Anunciante'><button href='#'>Ver datos</button></span>aprox.</p>"
        )
        self.assertEqual(
            plain_text(html),
            "URBA ZAPIOLA\nEstado: EN POZO\nEntrega: 2028\n\nExpensas $[dato oculto] aprox.",
        )
        self.assertEqual(plain_text("Sup. < 50 m² y > 30"), "Sup. < 50 m² y > 30")
        self.assertEqual(plain_text("Oficina: Ver datos"), "Oficina: [dato oculto]")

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


class BaseTest(unittest.TestCase):
    """Operaciones sobre la base."""

    def test_ficha_vieja_conserva_la_ubicacion(self):
        """De una ficha vieja olvidada queda dónde está."""
        con = sqlite3.connect(":memory:")
        con.executescript(dbm.SCHEMA)
        det = {"ok": True, "lat": -34.6, "lng": -58.4, "photos": ["a.jpg"], "description": "x"}
        con.execute(
            "INSERT INTO listings(uid, source, source_id, detail_json) VALUES(?,?,?,?)",
            ("ar:1", "argenprop", "1", json.dumps(det)),
        )
        dbm.drop_stale_details(con, ["ar:1"])
        row = con.execute("SELECT detail_json FROM listings WHERE uid='ar:1'").fetchone()
        self.assertEqual(json.loads(row[0]), {"lat": -34.6, "lng": -58.4})

    def test_finalizado_que_sigue_en_el_listado(self):
        """Ficha con 410: el listado no lo revive hasta revisarla."""
        con = sqlite3.connect(":memory:")
        con.row_factory = sqlite3.Row
        con.executescript(dbm.SCHEMA)
        hace = (dbm.now() - programa.timedelta(days=2)).isoformat(timespec="seconds")
        con.execute(
            "INSERT INTO listings(uid, source, source_id, active, detail_error, gone_at) "
            "VALUES('zo:1', 'zonaprop', '1', 0, 'baja', ?)",
            (hace,),
        )
        item = {"source": "zonaprop", "id": "1", "price": 90000, "currency": "USD"}
        self.assertIsNone(dbm.upsert_list_item(con, 5, item))
        self.assertEqual(con.execute("SELECT active FROM listings").fetchone()[0], 0)
        viejo = (dbm.now() - programa.timedelta(days=10)).isoformat(timespec="seconds")
        con.execute("UPDATE listings SET gone_at=?", (viejo,))
        self.assertEqual(dbm.upsert_list_item(con, 6, item), "revisar")
        self.assertEqual(con.execute("SELECT active FROM listings").fetchone()[0], 1)

    def test_dias_del_calendario(self):
        """Ayer a cualquier hora es un día."""
        ayer = (dbm.now() - programa.timedelta(days=1)).replace(hour=23, minute=59)
        self.assertEqual(dbm.days_since(ayer.isoformat(), calendar=True), 1)
        self.assertEqual(dbm.days_since("no es fecha", calendar=True), 9999)


class DuplicadosTest(unittest.TestCase):
    """Cuándo dos avisos son el mismo departamento."""

    BASE: typing.ClassVar = {
        "price_usd": 68000,
        "ambientes": 1,
        "sup_cubierta": 35,
        "lat": -34.61904,
        "lng": -58.44167,
    }

    def test_vecinos_distintos(self):
        """A 30 m, mismo precio y tamaño, pero contradicen mucho."""
        ml = dict(self.BASE, uid="me:1", source="mercadolibre", address="Yerbal 600 - 900")
        ml.update(antiguedad=10, orientacion="N", expensas_ars=200000, dormitorios=1, banos=1)
        zp = dict(self.BASE, uid="zo:2", source="zonaprop", address="Rojas al 100", lng=-58.44200)
        zp.update(price_usd=69000, antiguedad=40, orientacion="O", expensas_ars=160000)
        self.assertEqual(len(set(dedup.cluster([ml, zp]).values())), 2)

    def test_repetido_en_el_mismo_portal(self):
        """El mismo aviso dos veces en un portal va junto."""
        base = dict(self.BASE, source="zonaprop", address="Quesada al 3200", publisher="Val-Jor")
        a, b = dict(base, uid="zo:1"), dict(base, uid="zo:2")
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 1)
        # otra unidad del edificio: una con patio, otra con terraza
        a["features"], b["features"] = {"patio": 1}, {"terraza": 1}
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 2)

    def test_aviso_vuelto_a_publicar(self):
        """El mismo aviso dos veces en un portal (uno, sin ficha)."""
        full = {"uid": "me:1", "source": "mercadolibre", "address": "Quito 4035"}
        full.update(price_usd=110000, ambientes=4, dormitorios=3, banos=2, sup_cubierta=65)
        full.update(sup_total=68, orientacion="N", disposicion="Contrafrente")
        full.update(lat=-34.61695, lng=-58.42621, publisher="LEBRIQUEPROPIEDADES")
        full["features"] = {"balcon": 2}
        poor = {"uid": "me:2", "source": "mercadolibre", "address": "Quito 4035"}
        poor.update(price_usd=110000, ambientes=4, banos=2, sup_cubierta=65, coord_aprox=True)
        poor.update(lat=-34.61683, lng=-58.42336, publisher="Le Brique Propiedades")
        poor["features"] = {"balcon": 1}
        zp = dict(poor, uid="zo:3", source="zonaprop", orientacion="NE", publisher="Le Brique")
        self.assertEqual(len(set(dedup.cluster([full, poor, zp]).values())), 1)
        # sin calle en la dirección: el mismo punto y la misma unidad
        a = {"uid": "me:4", "source": "mercadolibre", "address": "2 Ambientes - UF 705 - Frente"}
        a.update(price_usd=110000, ambientes=2, sup_cubierta=44, lat=-34.62, lng=-58.44)
        a["publisher"] = "NEMOVI"
        b = dict(a, uid="me:5")
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 1)
        b["address"] = "2 Ambientes - UF 706 - Frente"
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 2)

    def test_otro_piso(self):
        """La dirección dice otro piso: otra unidad."""
        base = dict(self.BASE, source="argenprop", publisher="R Crucitta")
        a = dict(base, uid="ar:1", address="Murguiondo 3800, Piso 2")
        b = dict(base, uid="ar:2", address="Murguiondo 3800, Piso 3")
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 2)

    def test_calles_paralelas(self):
        """Dos parejas en calles paralelas no se juntan entre sí."""
        zp = {"uid": "zo:1", "source": "zonaprop", "address": "Combate de Los Pozos 700"}
        zp.update(lat=-34.6171026, lng=-58.393056, price_usd=69900, ambientes=2, dormitorios=1)
        zp.update(
            banos=1, sup_cubierta=39, sup_total=49, disposicion="Interno", expensas_ars=176000
        )
        ml = {"uid": "me:2", "source": "mercadolibre", "address": "Combate De Los Pozos 700"}
        ml.update(lat=-34.616845, lng=-58.393142, coord_aprox=True, price_usd=69900, ambientes=2)
        ml.update(banos=1, sup_cubierta=39)
        ap = {"uid": "ar:3", "source": "argenprop", "address": "Avenida Entre Ríos 700, Piso 3"}
        ap.update(lat=-34.61746, lng=-58.39154, price_usd=68000, ambientes=2, dormitorios=1)
        ap.update(sup_cubierta=37, sup_total=37, disposicion="Lateral", expensas_ars=65000)
        cp = {"uid": "ca:4", "source": "cabaprop", "address": "ENTRE RIOS 700", "price_usd": 68000}
        cp.update(ambientes=2, dormitorios=1, sup_cubierta=37, sup_total=37, expensas_ars=65000)
        groups = dedup.cluster([zp, ml, ap, cp])
        self.assertEqual(groups["zo:1"], groups["me:2"])
        self.assertEqual(groups["ar:3"], groups["ca:4"])
        self.assertNotEqual(groups["zo:1"], groups["ar:3"])

    def test_mismo_con_datos_mal_cargados(self):
        """Misma calle y precio: lo demás son errores de carga."""
        a = dict(self.BASE, uid="me:1", source="mercadolibre", address="Pacheco 3000")
        a.update(antiguedad=30, orientacion="E", disposicion="Frente")
        b = dict(self.BASE, uid="zo:2", source="zonaprop", address="Pacheco 3038")
        b.update(antiguedad=15, orientacion="O", disposicion="Contrafrente")
        self.assertEqual(len(set(dedup.cluster([a, b]).values())), 1)

    def test_misma_calle(self):
        """Nombres de pila compartidos y errores de tipeo."""
        k = dedup.addr_key
        casos = [
            ("Remedios Escalada de San Martín al 900", "San Martin 900", False),
            ("General José De San Martin 2200", "Avenida San Martín 2087", True),
            ("Juan B. Justo 2300", "Juan Bautista Alberdi 2300", False),
            ("Carlos Pelegrini 900", "Carlos Pellegrini 900", True),
            ("Pasaje Carlos Cardel 3100", "Carlos Gardel al 3100", True),
            ("Lavalle 1500", "Lavalleja 1500", False),
            ("Avda. Santa Fe al 2500", "Santa Fe 2500", True),
        ]
        for a, b, same in casos:
            self.assertEqual(dedup.same_street(k(a), k(b)), same, (a, b))

    def test_edificios_vecinos(self):
        """Otra calle y solo el precio parecido: dos edificios."""
        cp = {"uid": "ca:1", "source": "cabaprop", "address": "Moldes 800", "price_usd": 102500}
        cp.update(lat=-34.5711, lng=-58.4480, sup_cubierta=30, sup_total=35)
        zp = {"uid": "zo:2", "source": "zonaprop", "address": "Amenábar 1001", "price_usd": 101900}
        zp.update(lat=-34.570768, lng=-58.448878, ambientes=3)
        self.assertEqual(len(set(dedup.cluster([cp, zp]).values())), 2)

    def test_misma_unidad_varias_inmobiliarias(self):
        """Tres inmobiliarias con la misma unidad en cuatro portales."""
        base = {"price_usd": 69000, "ambientes": 1, "banos": 1, "lat": -34.61491, "lng": -58.38289}
        avisos = [
            ("ca:1", "cabaprop", "SALTA al 500", "GOPOL PROPIEDADES", {"dormitorios": 0}),
            ("ar:2", "argenprop", "Salta 500", "Angelica Bravo", {"sup_cubierta": 36}),
            (
                "zo:3",
                "zonaprop",
                "SALTA 500. Entre Mexico",
                "Gopol Propiedades",
                {"sup_cubierta": 36},
            ),
            ("ar:4", "argenprop", "Salta 500", "Red Inmobiliaria", {"sup_cubierta": 36}),
            ("ca:5", "cabaprop", "Salta 500", "ANGELICA BRAVO", {"sup_cubierta": 36}),
            ("me:6", "mercadolibre", "Salta 500", "Red Inmobiliaria", {"sup_cubierta": 36}),
        ]
        recs = [
            dict(base, uid=u, source=s, address=a, publisher=p, **extra)
            for u, s, a, p, extra in avisos
        ]
        self.assertEqual(len(set(dedup.cluster(recs).values())), 1)
        # dos unidades de una inmobiliaria en un portal siguen aparte
        recs[3]["publisher"] = recs[1]["publisher"] = "Tovado"
        recs[3]["sup_cubierta"] = 33
        self.assertGreater(len(set(dedup.cluster(recs).values())), 1)

    def test_lejos_en_otro_barrio(self):
        """Dos portales con el punto en barrios lejanos: dos deptos."""
        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Anchorena 1300")
        zp.update(lat=-34.5957, lng=-58.4010, barrio="Recoleta", barrio_aviso="Recoleta")
        ap = dict(self.BASE, uid="ar:2", source="argenprop", address="Tomás Anchorena 1300")
        ap.update(lat=-34.5293, lng=-58.4891, barrio="Vicente López", barrio_aviso="Vicente López")
        self.assertEqual(len(set(dedup.cluster([zp, ap]).values())), 2)
        # un punto mal puesto (no cae en el barrio que dice el aviso)
        ap["barrio_aviso"] = "Recoleta"
        self.assertEqual(len(set(dedup.cluster([zp, ap]).values())), 1)


class BarriosTest(unittest.TestCase):
    """Los nombres de barrios y localidades de los portales."""

    def test_barrios(self):
        """Como los escribe cada portal."""
        casos = {
            "Pompeya": "Nueva Pompeya",
            "Paternal": "La Paternal",
            "Boca": "La Boca",
            "Villa Gral. Mitre": "Villa General Mitre",
            "Flores Norte": "Flores",
            "Floresta Sur": "Floresta",
            "Palermo-Hollywood": "Palermo",
            "Bocacalle": None,
        }
        for nombre, barrio in casos.items():
            self.assertEqual(official_barrio(nombre), barrio, nombre)

    def test_localidades(self):
        """Con guiones y barras ("Munro-Este")."""
        self.assertEqual(partido_locality("Munro-Este"), ("Vicente López", "Munro"))
        self.assertEqual(partido_locality("Beccar-Vías/Rolon"), ("San Isidro", "Béccar"))
        self.assertEqual(partido_locality("Villa Adelina"), (None, None))


if __name__ == "__main__":
    unittest.main()
