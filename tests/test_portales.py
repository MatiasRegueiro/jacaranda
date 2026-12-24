"""Pruebas de cómo se leen los avisos de cada portal.

tests/datos/avisos.json tiene un aviso real de cada portal (recortado y
con otro nombre de inmobiliaria): el mismo departamento de Congreso en
Zonaprop y Mercado Libre (Combate de los Pozos 700) y otro en Argenprop
y Cabaprop (Entre Ríos 700).
"""

import json
import unittest
from pathlib import Path

from jacaranda.normalize import normalize

AVISOS = json.loads((Path(__file__).parent / "datos" / "avisos.json").read_text("utf-8"))
DOLAR = 1450


def leer(uid, ficha=True, **cambios):
    """El aviso normalizado, con cambios en el listado."""
    a = AVISOS[uid]
    return normalize(a["source"], {**a["list"], **cambios}, ficha and a["detail"], DOLAR)


class PortalesTest(unittest.TestCase):
    """Cada portal da los mismos datos con sus propios nombres."""

    def test_zonaprop(self):
        """Ficha completa: ubicación exacta, orientación y expensas."""
        n = leer("zo:59428722")
        self.assertEqual(n["address"], "Combate de Los Pozos 700")
        self.assertEqual((n["barrio"], n["zona"]), ("Balvanera", "Congreso"))
        self.assertEqual((n["price_usd"], n["expensas_ars"]), (69900, 176000))
        self.assertEqual((n["ambientes"], n["dormitorios"], n["banos"]), (2, 1, 1))
        self.assertEqual((n["sup_cubierta"], n["sup_total"]), (39, 49))
        self.assertEqual((n["disposicion"], n["orientacion"]), ("Interno", "E"))
        self.assertIsNotNone(n["lat"])
        self.assertTrue(n["features"]["lavadero"])

    def test_argenprop(self):
        """La dirección con el piso, y el punto de la ficha."""
        n = leer("ar:20436126")
        self.assertEqual(n["address"], "Avenida Entre Ríos 700, Piso 3")
        self.assertEqual(
            (n["barrio"], n["price_usd"], n["expensas_ars"]), ("Balvanera", 68000, 65000)
        )
        self.assertEqual((n["ambientes"], n["dormitorios"], n["sup_cubierta"]), (2, 1, 37))
        self.assertIsNotNone(n["lat"])

    def test_cabaprop(self):
        """Solo listado (sin ficha): 0 baños es un dato sin cargar."""
        n = leer("ca:6aa315a33e6a16a1804ba38d")
        self.assertEqual((n["address"], n["barrio"]), ("ENTRE RIOS 700", "Balvanera"))
        self.assertEqual((n["price_usd"], n["ambientes"], n["dormitorios"]), (68000, 2, 1))
        self.assertIsNone(n["banos"])
        self.assertIsNone(n["lat"])

    def test_mercadolibre(self):
        """Solo listado: barrio y zona del portal."""
        n = leer("me:MLA1847954027")
        self.assertEqual((n["barrio"], n["zona"]), ("Balvanera", "Congreso"))
        self.assertEqual((n["price_usd"], n["ambientes"], n["sup_cubierta"]), (69900, 2, 39))

    def test_fotos(self):
        """Las de la ficha primero y las del listado después.

        En los cuatro portales, sin repetir: si falta alguna, la
        página muestra menos fotos y nada más lo dice.
        """
        for uid, cuantas in (
            ("zo:59428722", 2),
            ("ar:20436126", 5),
            ("ca:6aa315a33e6a16a1804ba38d", 2),
            ("me:MLA1847954027", 1),
        ):
            self.assertEqual(len(leer(uid)["photos"]), cuantas, uid)
        a = AVISOS["zo:59428722"]
        lista, ficha = {**a["list"], "photos": ["b", "a", None]}, {**a["detail"]}
        ficha["photos"] = ficha["gallery"] = ["c", "a"]
        self.assertEqual(normalize("zonaprop", lista, ficha, DOLAR)["photos"], ["c", "a", "b"])

    def test_precio_en_pesos(self):
        """Un precio en pesos se pasa a dólares con el dólar del día."""
        n = leer("ar:20436126", price=98_600_000, currency="ARS")
        self.assertEqual(n["price_usd"], 68000)

    def test_datos_sin_cargar(self):
        """Un 0 que es un dato sin cargar (baños, ambientes…)."""
        n = leer("ca:6aa315a33e6a16a1804ba38d", ambientes=2, dormitorios=0, banos=0)
        self.assertEqual((n["ambientes"], n["dormitorios"], n["banos"]), (2, None, None))
        mono = leer("me:MLA1847954027", ambientes=1, dormitorios=0, title="Monoambiente")
        self.assertEqual(mono["dormitorios"], 0)
        # título armado por el portal con los datos vacíos
        n = leer("zo:59428722", False, ambientes=0, title="Departamento 0 Ambientes 1 Dorm.")
        self.assertEqual(n["ambientes"], 2)  # sale de la descripción

    def test_reservado(self):
        """Lo que dice el título sobre la venta."""
        n = leer("me:MLA1847954027", title="RESERVADO - 2 ambientes en Congreso")
        self.assertEqual(n["estado_venta"], "Reservado")


if __name__ == "__main__":
    unittest.main()
