"""Pruebas del buscador (python -m unittest discover -s tests)."""

import json
import sqlite3
import typing
import unittest
from datetime import datetime
from pathlib import Path

from jacaranda import db as dbm
from jacaranda import dedup, lista, palabras, perfiles, programa, publicar
from jacaranda.lista import clean_address, short_address
from jacaranda.normalize import (
    anticipo_plan,
    detect_anticipo,
    detect_obra_desc,
    fold,
    normalize,
    official_barrio,
    partido_locality,
    plain_text,
)


def juntar(avisos):
    """Agrupa unos avisos: {uid: grupo}."""
    recs = [dict(a) for a in avisos]
    dedup.prepare(recs)
    return dedup.Grouper(enumerate(recs)).groups()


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

            def call(self, method, _path, _body=None, **_kw):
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

    def test_que_monto_es_el_anticipo(self):
        """El que está pegado a la palabra (y no el saldo)."""
        casos = [
            ("Anticipo de USD 30.000 y saldo en cuotas", 30000, (0, False)),
            ("Anticipo 30%: USD 30.000 a la firma", 30000, (100000, True)),
            ("Se toma USD 30.000 de anticipo", 30000, (0, False)),
            ("USD 30.000 como adelanto, resto a convenir", 30000, (0, False)),
            # el precio publicado es el saldo o el total, no el anticipo
            ("Anticipo a convenir y saldo de USD 30.000", 30000, None),
            ("Anticipo USD 10.000. Total USD 30.000", 30000, None),
            ("Anticipo USD 10.000", 30000, None),
        ]
        for texto, precio, espera in casos:
            self.assertEqual(detect_anticipo(precio, fold(texto)), espera, texto)

    def test_entrega_futura(self):
        """Todavía no está terminado: lo dice la descripción."""
        aviso = {"source": "argenprop", "id": "1", "price": 74900, "currency": "USD"}
        aviso.update(title="Monoambiente en Palermo financiado", ambientes=1)
        aviso["description"] = "Nuevo desarrollo en Palermo. Entrega 2029. Smile Córdoba"
        self.assertTrue(normalize("argenprop", aviso, {})["entrega_futura"])
        aviso["description"] = "Monoambiente a estrenar con renta opcional. Muy luminoso."
        self.assertFalse(normalize("argenprop", aviso, {})["entrega_futura"])

    def test_anticipo_mas_cuotas(self):
        """El precio + N cuotas: es el anticipo, aunque no lo diga."""
        # Ceretti 3153 (Argenprop y Mercado Libre; Zonaprop lista además
        # otras dos unidades más grandes)
        texto = fold(
            "CERETTI 3153 UF 7 - A ESTRENAR\n"
            "* 1° UF 7 - u$s 220.000 - 4 amb - 74 m² con 2 baños, balcón aterrazado\n"
            "* 2° UF 9 - u$s 260.000 - 3 amb - 147 m² con terraza propia\n"
            "FINANCIACION:\n"
            "Opc. 1 u$s 110.000 + 24 cuotas de u$s 5.400 o 36 cuotas de u$s 3.800\n"
            "Opc. 2 u$s 140.000 + 24 cuotas de u$s 4.100 o 36 cuotas de u$s 3.300"
        )
        # el precio de la unidad, en el renglón con su superficie
        self.assertEqual(detect_anticipo(110000, texto, (74, 68)), (220000, False))
        # sin la superficie, la opción más barata de las cuotas de ese
        # renglón (no las de la opción 2)
        self.assertEqual(detect_anticipo(110000, texto), (239600, True))
        self.assertEqual(anticipo_plan(110000, texto), "24 cuotas de USD 5.400")
        precio = fold("Precio: USD 110.000 + 24 cuotas de USD 5.400")
        self.assertEqual(detect_anticipo(110000, precio), (239600, True))
        # el precio publicado es el de contado
        contado = fold("Contado USD 110.000 o financiado USD 60.000 + 24 cuotas de USD 2.500")
        self.assertIsNone(detect_anticipo(110000, contado))
        self.assertIsNone(detect_anticipo(110000, fold("Precio USD 110.000 + expensas")))

    def test_anticipo_cuotas_que_suman_mucho(self):
        """Las cuotas suman más del doble: lo publicado es anticipo."""
        # Libertad 3300, Florida: publica USD 70.000
        texto = fold(
            "FECHA DE ENTREGA Y PÓSESION MARZO DEL 2026\n"
            "FORMA DE PAGO: 160 CUOTAS DE 1650 DOLAES( LAS QUE SEAN ANTES DE LA POSESION "
            "SERAN CUOTAS PURAS DE 1350 DOLARES)\n"
            "GASTOS DE ESCRITURA ; 16.000 DOLARES QUE SE PAGAN LA MITAD A LA POSESION"
        )
        self.assertEqual(detect_anticipo(70000, texto), (334000, True))
        self.assertEqual(anticipo_plan(70000, texto), "160 cuotas de USD 1.650")
        # financiado al lado del contado (no llega al doble): precio
        alt = fold("Contado USD 70.000. También en 60 cuotas de USD 1.500")
        self.assertIsNone(detect_anticipo(70000, alt))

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


class BaseTest(unittest.TestCase):
    """Operaciones sobre la base."""

    def test_ficha_vieja_conserva_la_ubicacion(self):
        """De una ficha vieja olvidada queda dónde está."""
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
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
        self.addCleanup(con.close)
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
        self.assertEqual(len(set(juntar([ml, zp]).values())), 2)

    def test_repetido_en_el_mismo_portal(self):
        """El mismo aviso dos veces en un portal va junto."""
        base = dict(self.BASE, source="zonaprop", address="Quesada al 3200", publisher="Val-Jor")
        a, b = dict(base, uid="zo:1"), dict(base, uid="zo:2")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        # otra unidad del edificio: una con patio, otra con terraza
        a["features"], b["features"] = {"patio": 1}, {"terraza": 1}
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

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
        self.assertEqual(len(set(juntar([full, poor, zp]).values())), 1)
        # sin calle en la dirección: el mismo punto y la misma unidad
        a = {"uid": "me:4", "source": "mercadolibre", "address": "2 Ambientes - UF 705 - Frente"}
        a.update(price_usd=110000, ambientes=2, sup_cubierta=44, lat=-34.62, lng=-58.44)
        a["publisher"] = "NEMOVI"
        b = dict(a, uid="me:5")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        b["address"] = "2 Ambientes - UF 706 - Frente"
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

    def test_otro_piso(self):
        """La dirección dice otro piso: otra unidad."""
        base = dict(self.BASE, source="argenprop", publisher="R Crucitta")
        a = dict(base, uid="ar:1", address="Murguiondo 3800, Piso 2")
        b = dict(base, uid="ar:2", address="Murguiondo 3800, Piso 3")
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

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
        groups = juntar([zp, ml, ap, cp])
        self.assertEqual(groups["zo:1"], groups["me:2"])
        self.assertEqual(groups["ar:3"], groups["ca:4"])
        self.assertNotEqual(groups["zo:1"], groups["ar:3"])

    def test_hacen_falta_pruebas(self):
        """Cerca y a un precio parecido hay muchos: no alcanza."""

        def grupos(a, b):
            return len(set(juntar([dict(a), dict(b)]).values()))

        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Güemes al 3900")
        zp.update(price_usd=66000, sup_cubierta=26, publisher="Four")
        ar = dict(zp, uid="ar:2", source="argenprop", address="Aráoz 2300", publisher="Ariel")
        ar.update(price_usd=69900, sup_cubierta=28)
        self.assertEqual(grupos(zp, ar), 2)
        # en otra calle, el mismo precio y los mismos metros: la esquina
        self.assertEqual(grupos(zp, dict(ar, price_usd=66000)), 2)
        self.assertEqual(grupos(zp, dict(ar, price_usd=66000, sup_cubierta=26)), 1)
        # o la misma inmobiliaria
        self.assertEqual(grupos(zp, dict(ar, publisher="Four Propiedades")), 1)
        # en la misma cuadra: otra unidad, o la misma según lo demás
        a = dict(zp, address="Gallo 1200", price_usd=112300, sup_cubierta=47)
        b = dict(ar, address="Gallo 1200", price_usd=114900, sup_cubierta=45)
        self.assertEqual(grupos(a, b), 2)
        igual = {"antiguedad": 30, "orientacion": "N", "expensas_ars": 120000}
        self.assertEqual(grupos(dict(a, **igual), dict(b, **igual, price_usd=112300)), 1)
        # el mismo precio, con metros distintos: en uno nuevo son dos
        b["price_usd"] = 112300
        self.assertEqual(grupos(dict(a, antiguedad=0), dict(b, antiguedad=0)), 2)
        self.assertEqual(grupos(dict(a, antiguedad=40), dict(b, antiguedad=50)), 1)

    def test_un_dormitorio_de_diferencia(self):
        """4 ambientes con 2 o con 3 dormitorios: un error de carga."""
        a = {"uid": "ar:1", "source": "argenprop", "address": "Ceretti 3100", "dormitorios": 2}
        a.update(price_usd=220000, ambientes=4, banos=2, sup_cubierta=68, sup_total=74)
        a.update(lat=-34.57185, lng=-58.4979, publisher="LEONIDES inmuebles")
        b = dict(a, uid="zo:2", source="zonaprop", address="Ceretti 3153", dormitorios=3)
        b.update(disposicion="Frente", orientacion="N", publisher="Leonidesinmuebles")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        # dos de diferencia, u otros ambientes: no
        self.assertEqual(len(set(juntar([a, dict(b, dormitorios=4)]).values())), 2)
        self.assertEqual(len(set(juntar([a, dict(b, ambientes=5)]).values())), 2)
        # y si además se contradice en otro dato y el precio no es casi
        # el mismo, tampoco
        otro = dict(b, banos=1, price_usd=226000)
        self.assertEqual(len(set(juntar([a, otro]).values())), 2)
        # en el mismo portal hace falta que coincida todo
        self.assertEqual(len(set(juntar([a, dict(b, source="argenprop")]).values())), 2)

    def test_misma_unidad_por_dos_inmobiliarias(self):
        """Mismo portal, otro precio: los une una inmobiliaria."""
        base = {"address": "COMBATE DE LOS POZOS 731 2", "lat": -34.617, "lng": -58.393}
        base.update(ambientes=3, dormitorios=2, sup_cubierta=54, sup_total=54)
        base.update(disposicion="Contrafrente", features={"balcon": 1})
        sigma = dict(base, uid="ar:1", source="argenprop", price_usd=79000)
        sigma.update(publisher="SIGMA PROPIEDADES", banos=1)
        zp = dict(base, uid="zo:2", source="zonaprop", price_usd=75000, publisher="C21 Alvarez 2")
        ml = dict(base, uid="me:3", source="mercadolibre", price_usd=75000)
        ml["publisher"] = "CENTURY21ALVAREZ"
        # Century 21 en Argenprop, sin la altura
        c21 = dict(base, uid="ar:4", source="argenprop", price_usd=75000, publisher="C21 Alvarez")
        c21["address"] = "COMBATE DE LOS POZOS"
        groups = juntar([sigma, zp, ml, c21])
        self.assertEqual(len(set(groups.values())), 1)
        # si no son el mismo lugar, no
        lejos = dict(c21, lat=-34.62, lng=-58.40)
        self.assertEqual(len(set(juntar([sigma, zp, ml, lejos]).values())), 2)

    def test_en_obra_y_terminado(self):
        """Un monoambiente a estrenar y otro que se entrega en 2029."""
        zp = {"uid": "zo:1", "source": "zonaprop", "address": "José A. Cabrera 4056"}
        zp.update(lat=-34.5964695, lng=-58.4238259, price_usd=79000, ambientes=1, banos=1)
        zp.update(sup_cubierta=26, sup_total=26, disposicion="Contrafrente", orientacion="SO")
        zp.update(antiguedad=0, entrega_futura=False, publisher="Cerullo Propiedades")
        # Argenprop sin ficha: la dirección redondeada, ubicada por la
        # calle, y "Entrega 2029" en la descripción
        ap = {"uid": "ar:2", "source": "argenprop", "address": "Avenida Córdoba 4000"}
        ap.update(lat=-34.5972, lng=-58.4232, coord_aprox=True, price_usd=74900, ambientes=1)
        ap.update(sup_cubierta=25, disposicion="Contrafrente", entrega_futura=True)
        ap["publisher"] = "Gustavo de Simone"
        ml = {"uid": "me:3", "source": "mercadolibre", "lat": -34.5966, "lng": -58.4236}
        ml.update(coord_aprox=True, price_usd=74900, ambientes=1, sup_cubierta=25)
        ml["publisher"] = "GDS_SOLUCIONES_INMOBILIARIAS"
        groups = juntar([zp, ap, ml])
        self.assertEqual(groups["ar:2"], groups["me:3"])
        self.assertNotEqual(groups["zo:1"], groups["ar:2"])
        # sin lo de la obra, los juntaba
        groups = juntar([zp, dict(ap, entrega_futura=False), ml])
        self.assertEqual(len(set(groups.values())), 1)

    def test_mismo_con_datos_mal_cargados(self):
        """Misma calle y precio: lo demás son errores de carga."""
        a = dict(self.BASE, uid="me:1", source="mercadolibre", address="Pacheco 3000")
        a.update(antiguedad=30, orientacion="E", disposicion="Frente")
        b = dict(self.BASE, uid="zo:2", source="zonaprop", address="Pacheco 3038")
        b.update(antiguedad=15, orientacion="O", disposicion="Contrafrente")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)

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
            ("Honduras 900", "Hnoduras 900", True),  # (dos letras cambiadas de lugar)
            ("Honduras 900", "Hibduras 900", False),
            ("San Martín 900", "Pellegrini 900", False),
        ]
        for a, b, same in casos:
            self.assertEqual(dedup.same_street(k(a), k(b)), same, (a, b))

    def test_en_que_direccion_mira(self):
        """Pasos en la rosa de los vientos (dan la vuelta)."""
        for a, b, pasos in (("N", "NO", 1), ("N", "S", 4), ("NE", "O", 3), ("Interno", "N", 4)):
            self.assertEqual(dedup._orient_gap(a, b), pasos, (a, b))
            self.assertEqual(dedup._orient_gap(b, a), pasos, (b, a))
        self.assertEqual(dedup._orient_gap("Interno", "Interno"), 0)

    def test_dos_barrios_lejanos(self):
        """La misma dirección en dos lugares (Anchorena 1300)."""
        a = dict(self.BASE, uid="zo:1", source="zonaprop", address="Anchorena 1300")
        a.update(barrio="Recoleta", barrio_aviso="Recoleta")
        b = dict(a, uid="ar:2", source="argenprop", lat=-34.5000, lng=-58.4800)
        b.update(barrio="Vicente López", barrio_aviso="Vicente López")
        self.assertEqual(len(set(juntar([a, b]).values())), 2)
        # un punto mal puesto (no cae en el barrio que dice) no alcanza
        corrido = {**b, "barrio_aviso": "Recoleta"}
        dedup.prepare([a, b, corrido])
        self.assertEqual(dedup.contradiction(a, b), "en dos barrios lejanos")
        self.assertNotEqual(dedup.contradiction(a, corrido), "en dos barrios lejanos")
        # sin el punto no se sabe
        self.assertIsNone(dedup.dist_m(a, {**b, "lat": None}))
        self.assertAlmostEqual(dedup.dist_m(a, {**a, "lat": a["lat"] + 0.001}), 111, delta=1)

    def test_edificios_vecinos(self):
        """Otra calle y solo el precio parecido: dos edificios."""
        cp = {"uid": "ca:1", "source": "cabaprop", "address": "Moldes 800", "price_usd": 102500}
        cp.update(lat=-34.5711, lng=-58.4480, sup_cubierta=30, sup_total=35)
        zp = {"uid": "zo:2", "source": "zonaprop", "address": "Amenábar 1001", "price_usd": 101900}
        zp.update(lat=-34.570768, lng=-58.448878, ambientes=3)
        self.assertEqual(len(set(juntar([cp, zp]).values())), 2)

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
        self.assertEqual(len(set(juntar(recs).values())), 1)
        # dos unidades de una inmobiliaria en un portal siguen aparte
        recs[3]["publisher"] = recs[1]["publisher"] = "Tovado"
        recs[3]["sup_cubierta"] = 33
        self.assertGreater(len(set(juntar(recs).values())), 1)

    def test_el_mismo_texto(self):
        """El mismo aviso con un dato mal cargado en un portal."""
        texto = "Departamento de cuatro ambientes al frente, reciclado, a dos cuadras del subte. "
        base = {"price_usd": 98000, "address": "San Luis 3100", "description": texto * 2}
        base.update(sup_cubierta=67, sup_total=67)
        ar = dict(base, uid="ar:1", source="argenprop", ambientes=1)
        zo = dict(base, uid="zo:2", source="zonaprop", ambientes=4)
        me = dict(base, uid="me:3", source="mercadolibre", ambientes=4)
        self.assertEqual(len(set(juntar([ar, zo, me]).values())), 1)
        # sin texto en uno, alcanza con la misma inmobiliaria
        me["description"], me["publisher"], ar["publisher"] = "", "KINASH PROPIEDADES", "Kinash"
        self.assertEqual(len(set(juntar([ar, me]).values())), 1)
        me["publisher"] = "Otra Inmobiliaria del Barrio"
        self.assertEqual(len(set(juntar([ar, me]).values())), 2)
        # otro texto, otra superficie u otro piso: son dos
        for cambio in (
            {"description": "Monoambiente a estrenar en el corazón de Balvanera. " * 3},
            {"sup_cubierta": 40, "sup_total": 44},
            {"address": "San Luis 3100 piso 2"},
        ):
            a, b = dict(ar, address="San Luis 3100 piso 5"), dict(zo, **cambio)
            self.assertEqual(len(set(juntar([a, b]).values())), 2, cambio)

    def test_piso_y_letra(self):
        """Melián 3200: 3° B, 4° B y el 3° B de otra inmobiliaria."""
        base = {"price_usd": 105550, "address": "Melián al 3200", "publisher": "Zipcode"}
        base.update(ambientes=2, sup_cubierta=37, sup_total=42, disposicion="Contrafrente")
        zo = dict(base, uid="zo:1", source="zonaprop", unidad="3° B")
        me = dict(base, uid="me:2", source="mercadolibre", unidad="4° B", price_usd=109500)

        def grupos(*recs):
            return len(set(juntar([dict(r) for r in recs]).values()))

        self.assertEqual(grupos(zo, me), 2)
        # el mismo, aunque Argenprop diga 1 ambiente y otra pida más
        ar = dict(base, uid="ar:3", source="argenprop", unidad="3° B", ambientes=1)
        otra = dict(zo, uid="zo:4", publisher="Rymberg", price_usd=111000, disposicion="Frente")
        self.assertEqual(grupos(zo, ar, otra), 1)
        # la planta baja no alcanza para separarlos, ni otra forma de
        # nombrar la unidad; otra letra, sí
        for unidad, n in (("PB", 1), ("3°", 1), ("3° 2", 1), ("3° C", 2)):
            self.assertEqual(grupos(zo, dict(ar, unidad=unidad, ambientes=2)), n, unidad)

    def test_piso_en_la_tarjeta(self):
        """El más completo, si coinciden y la dirección no lo dice."""

        def unidad(address, *dichas):
            return lista._unidad([(None, {"unidad": u}) for u in dichas], address)

        self.assertEqual(unidad("Melian al 3200", "3°", None, "3° B"), "3° B")
        self.assertEqual(unidad("Melian al 3200", "3° B", "3° 2"), "3°")
        self.assertIsNone(unidad("Melian al 3200", "3°", "4°"))
        self.assertIsNone(unidad("Defensa 300, Piso 2", "2°"))
        self.assertIsNone(unidad("Cittadini 2398 3A", "3° A"))
        self.assertIsNone(unidad("Melian al 3200", None))

    def test_ambientes_de_la_mayoria(self):
        """Si no coinciden, manda lo que dicen más portales."""
        fila = {"url": "https://x.com/a", "first_seen": "2026-12-01T10:00:00", "first_run": 1}

        def ambientes(*datos):
            recs = [
                (dict(fila, uid=f"{s}:1", source=s), {"ambientes": a, "dormitorios": d})
                for s, a, d in datos
            ]
            it = lista._item("x", ["x"], recs, {}, {}, set())
            return it.get("am"), it.get("do")

        ar, zo = ("argenprop", 1, 0), ("zonaprop", 4, 3)
        self.assertEqual(ambientes(ar, zo), (4, 3))
        self.assertEqual(ambientes(zo, ar, ("cabaprop", 1, None)), (1, 0))

    def test_lejos_en_otro_barrio(self):
        """Dos portales con el punto en barrios lejanos: dos deptos."""
        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Anchorena 1300")
        zp.update(lat=-34.5957, lng=-58.4010, barrio="Recoleta", barrio_aviso="Recoleta")
        ap = dict(self.BASE, uid="ar:2", source="argenprop", address="Tomás Anchorena 1300")
        ap.update(lat=-34.5293, lng=-58.4891, barrio="Vicente López", barrio_aviso="Vicente López")
        self.assertEqual(len(set(juntar([zp, ap]).values())), 2)
        # un punto mal puesto (no cae en el barrio que dice el aviso)
        ap["barrio_aviso"] = "Recoleta"
        self.assertEqual(len(set(juntar([zp, ap]).values())), 1)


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
