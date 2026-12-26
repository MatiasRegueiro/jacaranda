"""Pruebas de los precios de referencia, con internet de mentira.

El dólar MEP, la UVA, el precio del m² de cada barrio y las series del
instituto de estadística de la Ciudad.
"""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from apoyo import base_vacia

from jacaranda import db as dbm
from jacaranda import dolar, historia, indices, mercado, publicar
from jacaranda.lugares import COMUNA_DE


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
        con = base_vacia(self)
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
        con = base_vacia(self)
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
    barrios = [*COMUNA_DE]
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
        self.assertEqual(set(r["barrios"]), set(COMUNA_DE))
        i = [*COMUNA_DE].index("Núñez")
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
        con = base_vacia(self)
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
