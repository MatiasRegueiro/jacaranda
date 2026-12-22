"""Pruebas de cómo se interpreta lo que dice cada aviso.

Los textos son como los que escriben las inmobiliarias; cada caso cuida
una regla de jacaranda/normalize.py que ya se equivocó alguna vez o que
es fácil de romper.
"""

import unittest
from datetime import datetime
from unittest import mock

from jacaranda import common
from jacaranda import normalize as nz


def leer(source="zonaprop", det=None, **lst):
    """Un aviso normalizado, con lo que haga falta del listado."""
    base = {"title": "Departamento en venta", "price": 90000, "currency": "USD"}
    return nz.normalize(source, {**base, **lst}, det, 1500)


class NumerosTest(unittest.TestCase):
    """Números, medidas y fechas sueltas."""

    def test_numeros(self):
        """Puntos de miles, comas decimales y lo que no es número."""
        casos = {
            "41 m2": 41,
            "1.250": 1250,
            "12,5": 12.5,
            "1.234,5": 1234.5,
            "USD 98.000.": 98000,
            "-3": -3,
            "consultar": None,
            None: None,
            True: None,
            float("nan"): None,
        }
        for texto, n in casos.items():
            self.assertEqual(nz.num(texto), n, texto)
        self.assertEqual(nz.intval("2,6"), 3)
        self.assertIsNone(nz.intval("sin dato"))
        self.assertEqual((common.to_float("1,5"), common.to_float("x")), (1.5, None))
        self.assertEqual((common.miles(1234567), common.miles(None)), ("1.234.567", "0"))

    def test_orientacion_y_disposicion(self):
        """Las distintas formas de decir lo mismo."""
        for texto, o in {
            "Nor-Este": "NE",
            "sud oeste": "SO",
            "noreste": "NE",
            "SO": "SO",
            "S.E.": "SE",
            "Orientación oeste": "O",
            "interna": None,
            "": None,
        }.items():
            self.assertEqual(nz.norm_orientacion(texto), o, texto)
        for texto, d in {
            "Contrafrente": "Contrafrente",
            "Al frente": "Frente",
            "a la calle": "Frente",
            "Interno": "Interno",
            "lateral": "Lateral",
            "otra": None,
            None: None,
        }.items():
            self.assertEqual(nz.norm_disposicion(texto), d, texto)

    def test_antiguedad(self):
        """Años, el año de construcción, a estrenar y en obra."""
        with mock.patch.object(nz, "now_local", return_value=datetime(2026, 12, 1)):
            for texto, sale in {
                "30 años": (30, None),
                "1986": (40, None),
                "A estrenar": (0, None),
                "En pozo": (0, "En pozo"),
                "En construcción": (0, "En construcción"),
                "9999": (None, None),
                "sin dato": (None, None),
                None: (None, None),
            }.items():
                self.assertEqual(nz.parse_antiguedad(texto), sale, texto)


class TextosTest(unittest.TestCase):
    """Lo que se saca del título y la descripción."""

    def test_lo_que_niega_el_aviso(self):
        """La negación le gana a la mención; el portal, a todo."""
        n = leer(description="Luminoso 2 ambientes. No apto crédito. Sin balcón, sin cochera.")
        f = n["features"]
        self.assertEqual((f["apto_credito"], f["balcon"], f["cochera"]), (-1, -1, -1))
        self.assertEqual(f["luminoso"], 2)
        n = leer(description="No apto crédito.", features=["Características » Apto crédito"])
        self.assertEqual(n["features"]["apto_credito"], 1)

    def test_palabras_que_enganan(self):
        """Balcón francés, pileta de lavar y horno de barro."""
        n = leer(
            description="Balcón francés, pileta de lavar y horno de barro en el quincho.",
            features=["General » Cocheras: 0"],
        )
        for k in ("balcon", "pileta", "horno", "cochera"):
            self.assertNotIn(k, n["features"], k)
        self.assertEqual(n["features"]["quincho"], 2)

    def test_pileta(self):
        """La de la cocina y la de lavar no son la del edificio."""
        for texto in (
            "Las piletas serán de acero inoxidable, con grifería monocomando.",
            "Pileta en acero inoxidable marca Mi Pileta o similar.",
            "Lavadero con pileta y conexión para lavarropas.",
            "Patio con piletas de lavado y espacio para tender.",
            "Anafe, pileta Johnson y horno.",
        ):
            self.assertNotIn("pileta", leer(description=texto)["features"], texto)
        for texto in (
            "Amenities: pileta, lavadero y solárium.",
            "Terraza con pileta y espacio para asado.",
            "Pileta de 25 metros. Las piletas de la cocina son de acero inoxidable.",
        ):
            self.assertEqual(leer(description=texto)["features"].get("pileta"), 2, texto)

    def test_cochera(self):
        """La incluida cuenta; la que se vende aparte, no."""
        con = leer(description="2 ambientes con cochera fija en el edificio.")
        self.assertEqual((con["features"]["cochera"], con["cocheras"]), (2, None))
        aparte = leer(description="Impecable y cochera opcional por separado.")
        self.assertNotIn("cochera", aparte["features"])
        self.assertEqual(leer(cocheras=1)["features"]["cochera"], 1)

    def test_tipo(self):
        """Dúplex, loft, PH… del portal, el título o la descripción."""
        for datos, tipo in (
            ({"title": "Dúplex 3 ambientes"}, "Dúplex"),
            ({"title": "Loft en Palermo"}, "Loft"),
            ({"title": "Piso exclusivo"}, "Piso"),
            ({"title": "Depto en 5º piso"}, "Estándar"),
            ({"title": "Tipo casa PH"}, "PH"),
            ({"description": "Hermoso semi piso de categoría"}, "Semipiso"),
            ({"ambientes": 1}, "Monoambiente"),
        ):
            self.assertEqual(leer(**datos)["subtipo"], tipo, datos)
        self.assertEqual(nz.detect_subtipo("Penthouse", "", "", 3), "Penthouse")

    def test_ambientes_del_texto(self):
        """El título primero; no cuenta una lista de unidades."""
        self.assertEqual(leer(title="Venta 3 amb. Caballito")["ambientes"], 3)
        self.assertEqual(leer(title="Monoambiente divisible")["ambientes"], 1)
        self.assertEqual(leer(description="Hermoso 4 ambientes al frente.")["ambientes"], 4)
        varias = "Edificio con departamentos de 1, 2 o 3 ambientes."
        self.assertIsNone(leer(description=varias)["ambientes"])
        self.assertIsNone(leer(ambientes=40)["ambientes"])

    def test_disposicion_y_orientacion_del_texto(self):
        """Si el portal no las trae, salen de la descripción."""
        n = leer(description="Al contrafrente, orientación: noreste. Muy silencioso.")
        self.assertEqual((n["disposicion"], n["disposicion_desc"]), ("Contrafrente", True))
        self.assertEqual(n["orientacion"], "NE")
        self.assertEqual(leer(description="Frente a la calle.")["disposicion"], "Frente")
        self.assertEqual(leer(description="Departamento interno.")["disposicion"], "Interno")

    def test_antiguedad_del_texto(self):
        """Años de antigüedad o "a estrenar"."""
        n = leer(description="Edificio de 35 años de antigüedad.")
        self.assertEqual((n["antiguedad"], n["antiguedad_desc"]), (35, True))
        self.assertEqual(leer(description="Antigüedad: 12 años.")["antiguedad"], 12)
        self.assertEqual(leer(title="2 amb a estrenar")["antiguedad"], 0)
        # "cocina a estrenar" no es el departamento
        self.assertIsNone(leer(description="Reciclado, cocina a estrenar.")["antiguedad"])

    def test_obra_y_posesion(self):
        """En pozo o en construcción, y para cuándo."""
        n = leer(description="Emprendimiento en pozo. Entrega diciembre 2028.")
        self.assertEqual((n["estado_obra"], n["posesion"]), ("En pozo", "Diciembre 2028"))
        self.assertTrue(n["entrega_futura"])
        n = leer(title="Edificio en construcción", flags=["Posesión marzo de 2027"])
        self.assertEqual((n["estado_obra"], n["posesion"]), ("En construcción", "Marzo 2027"))
        # una aclaración que algunas ponen en todos sus avisos
        legal = "En el caso de tratarse de un inmueble en construcción, consultar."
        self.assertEqual(leer(description=legal)["estado_obra"], "Terminado")
        self.assertEqual(
            leer(description="En construcción finalizada en 2020.")["estado_obra"], "Terminado"
        )

    def test_un_anio_que_no_se_entrego(self):
        """Con «1 año» o sin dato, avisa si da una entrega futura."""
        anio = datetime.now().year + 2
        entrega = f"Monoambientes con balcón.\nENTREGA: JULIO {anio}\nCalidad premium"
        for edad in ({"antiguedad_raw": "1 año"}, {}):
            n = leer(description=entrega, **edad)
            self.assertEqual(n["obra_desc"], f"Entrega: julio {anio}")
            self.assertTrue(n["entrega_futura"])
        # sin una fecha no alcanza: puede ser cómo se financia un usado
        n = leer(description="Saldo en cuotas ajustadas por CAC", antiguedad_raw="1 año")
        self.assertEqual((n["obra_desc"], n["entrega_futura"]), (None, False))
        self.assertIsNone(leer(description=entrega, antiguedad_raw="10 años")["obra_desc"])

    def test_vendido_y_reservado(self):
        """No cuentan el Senado ni «80 % vendido»."""
        for datos, estado in (
            ({"title": "VENDIDO 2 ambientes"}, "Vendido"),
            ({"title": "Señado - 3 amb"}, "Reservado"),
            ({"description": "RESERVADO!! Lindo depto"}, "Reservado"),
            ({"reserved": True}, "Reservado"),
            ({"title": "A metros del Senado"}, None),
            ({"title": "Edificio 80 % vendido"}, None),
        ):
            self.assertEqual(leer(**datos)["estado_venta"], estado, datos)
        self.assertTrue(leer(title="Se alquila 2 ambientes")["alquiler"])


class PreciosTest(unittest.TestCase):
    """Precios en pesos, dudosos, expensas y superficies."""

    def test_moneda(self):
        """Pesos de verdad, dólares mal cargados y sin precio."""
        pesos = leer(price=150_000_000, currency="ARS")
        self.assertEqual((pesos["price_usd"], pesos["moneda"]), (100000, "pesos"))
        dudoso = leer(price=95000, currency="$")
        self.assertEqual((dudoso["price_usd"], dudoso["moneda"]), (95000, "dudosa"))
        self.assertIsNone(leer(price=1)["price_usd"])  # "consultar precio"

    def test_expensas_y_superficies(self):
        """Los rellenos no valen; total y cubierta, en su orden."""
        self.assertIsNone(leer(expensas=1)["expensas_ars"])
        self.assertEqual(leer(expensas=85000, expensas_currency="$")["expensas_ars"], 85000)
        self.assertIsNone(leer(expensas=100, expensas_currency="USD")["expensas_ars"])
        n = leer(sup_total=40, sup_cubierta=50)
        self.assertEqual((n["sup_total"], n["sup_cubierta"], n["usd_m2"]), (50, 40, 2250))
        self.assertIsNone(leer(sup_total=3)["sup_total"])
        # 10 m² justos es un dato de relleno, no la superficie cubierta
        n = leer(sup_total=10, sup_cubierta=36)
        self.assertEqual((n["sup_total"], n["sup_cubierta"]), (None, 36))


class PortalesTest(unittest.TestCase):
    """Lo propio de cada portal."""

    def test_argenprop(self):
        """Los datos de la ficha, con sus nombres, y el partido."""
        det = {
            "sections": {
                "Características": ["Orientación: Norte", "Cant. Baños: 2", "Expensas: $90.000"],
                "Servicios": ["Gas natural"],
                "Superficie": ["Sup. cubierta: 55 m²", "Tipo de unidad: Dúplex"],
            },
            "main": [
                {"t": "20 años", "title": "Antigüedad"},
                {"t": "Frente", "title": "Disposición"},
                {"t": "1", "title": "Cocheras"},
                {"t": "", "title": "Balcón"},
            ],
            "crumbs": ["Inicio", "Buenos Aires", "Partido de San Isidro", "Martínez", "Título"],
            "lat": -34.49,
            "lng": -58.5,
        }
        n = leer("argenprop", det, address="Alvear 200, Martínez, San Isidro")
        self.assertEqual((n["barrio"], n["zona"]), ("San Isidro", "Martínez"))
        self.assertEqual((n["orientacion"], n["disposicion"]), ("N", "Frente"))
        self.assertEqual((n["banos"], n["cocheras"], n["antiguedad"]), (2, 1, 20))
        self.assertEqual((n["expensas_ars"], n["sup_cubierta"]), (90000, 55))
        self.assertEqual((n["subtipo"], n["address"]), ("Dúplex", "Alvear 200"))
        self.assertEqual((n["features"]["balcon"], n["features"]["gas"]), (1, 1))

    def test_cabaprop(self):
        """La ficha completa; un 0 en antigüedad es sin cargar."""
        det = {
            "antiquity": 0,
            "toilettes": 1,
            "surfaces": {"total": 60, "covered": 52},
            "extras": ["Parrilla"],
            "extraGroups": [{"title": "Vista", "items": ["Contrafrente"]}],
            "aptCredito": True,
            "aptProfesional": True,
            "aptMascota": True,
            "accessible": True,
        }
        n = leer("cabaprop", det, cp_barrio_id=47)
        self.assertEqual((n["barrio"], n["disposicion"]), ("Palermo", "Contrafrente"))
        self.assertEqual((n["sup_total"], n["sup_cubierta"]), (60, 52))
        self.assertIsNone(n["antiguedad"])
        for k in ("apto_credito", "apto_profesional", "mascotas", "accesible", "parrilla"):
            self.assertEqual(n["features"][k], 1, k)
        nuevo = leer("cabaprop", {"antiquity": 0}, title="2 ambientes a estrenar")
        self.assertEqual(nuevo["antiguedad"], 0)

    def test_mercadolibre(self):
        """La Ciudad y el Gran Buenos Aires, con los de la ficha."""
        det = {
            "features": ["Pileta"],
            "specs": {
                "Expensas": "120000 ARS",
                "Antigüedad": "15 años",
                "Disposición": "Contrafrente",
                "Cocheras": "0",
                "Superficie total": "50 m²",
            },
            "address": "Maipú 200, Florida, Vicente López",
        }
        zona = ["Maipú 200", "Florida", "Vicente López", "Bs.As. G.B.A. Norte"]
        n = leer("mercadolibre", det, ml_loc=zona, ambientes=2, dormitorios=0)
        self.assertEqual((n["barrio"], n["zona"]), ("Vicente López", "Florida"))
        self.assertEqual((n["address"], n["cocheras"]), ("Maipú 200", None))
        self.assertEqual((n["expensas_ars"], n["antiguedad"]), (120000, 15))
        self.assertEqual((n["sup_total"], n["dormitorios"]), (50, None))
        self.assertEqual(n["features"]["pileta"], 1)
        # en el lugar de la localidad, cualquier otra cosa
        zona[1] = "Entre Yrigoyen e Italia"
        n = leer("mercadolibre", det, ml_loc=zona)
        self.assertEqual((n["barrio"], n["zona"]), ("Vicente López", "Vicente López"))
        # la Ciudad
        n = leer(
            "mercadolibre",
            {"address": "Gorriti  4000, Capital Federal"},
            ml_loc=["Gorriti 4000", "Palermo", "Capital Federal"],
            ml_barrio="Palermo",
        )
        self.assertEqual((n["barrio"], n["address"]), ("Palermo", "Gorriti 4000"))


if __name__ == "__main__":
    unittest.main()
