"""Pruebas del aviso de los datos que se cargan a mano."""

import unittest
from datetime import date
from unittest import mock

from jacaranda import recordatorio


class FechaTest(unittest.TestCase):
    """Las fechas se leen como en la página (comun.js)."""

    def test_formatos(self):
        """Mes y año (el último día), día, mes y año, e ISO."""
        f = recordatorio.fecha_del_dato
        self.assertEqual(f("noviembre de 2026"), date(2026, 11, 30))
        self.assertEqual(f("diciembre de 2026"), date(2026, 12, 31))
        self.assertEqual(f("1 de noviembre de 2026"), date(2026, 11, 1))
        self.assertEqual(f("Setiembre de 2026"), date(2026, 9, 30))
        self.assertEqual(f("2026-12-20"), date(2026, 12, 20))
        self.assertIsNone(f("pronto"))
        self.assertIsNone(f(None))


class VencidosTest(unittest.TestCase):
    """Qué hay que revisar, según la fecha."""

    def con(self, creditos, precios, gastos, hoy):
        """Lo vencido con esas fechas."""
        datos = {
            "docs/datos/creditos-uva.json": {"fecha": creditos},
            "docs/datos/precios-m2.json": {"fecha": precios},
        }
        with (
            mock.patch.object(recordatorio, "_json", side_effect=datos.get),
            mock.patch.object(recordatorio, "_gastos_revisado", return_value=gastos),
        ):
            return [que for que, *_ in recordatorio.vencidos(hoy)]

    def test_al_dia(self):
        """Todo reciente: nada."""
        hoy = date(2026, 12, 21)
        self.assertEqual(
            self.con("diciembre de 2026", "1 de diciembre de 2026", "2026-12-20", hoy), []
        )
        self.assertEqual(recordatorio.texto([]), "")

    def test_viejos(self):
        """Más de 45 días (créditos y m²) o 120 (gastos)."""
        hoy = date(2026, 12, 21)
        vencidos = self.con("octubre de 2026", "1 de noviembre de 2026", "2026-08-01", hoy)
        self.assertEqual(len(vencidos), 3)
        self.assertIn("créditos", vencidos[0])

    def test_otro_anio(self):
        """En enero, los gastos se revisan aunque no pasen 120 días."""
        vencidos = self.con("enero de 2027", "1 de enero de 2027", "2026-12-20", date(2027, 1, 5))
        self.assertEqual(len(vencidos), 1)
        self.assertIn("otro año", vencidos[0])

    def test_texto(self):
        """El aviso dice qué, desde cuándo y dónde."""
        items = recordatorio.vencidos(date(2030, 1, 1))  # con los archivos de verdad
        cuerpo = recordatorio.texto(items)
        self.assertIn("`docs/datos/creditos-uva.json`", cuerpo)
        self.assertIn("`docs/js/calculadoras.js`", cuerpo)


if __name__ == "__main__":
    unittest.main()
