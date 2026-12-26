"""Pruebas de la ubicación: barrios oficiales, puntos y direcciones.

Los límites son cuadrados inventados (no hace falta bajar los mapas):

    Palermo y Recoleta, pegados (el borde es la longitud -58.42);
    Flores, lejos; y el partido de Vicente López, del otro lado de la
    General Paz.
"""

import json
import os
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

from apoyo import base_vacia, indice

from jacaranda import geo, lugares
from jacaranda import rebuild as rb
from jacaranda.lugares import official_barrio, partido_locality


def aviso(barrio, lat=None, lng=None, address="Gorriti 4000", **mas):
    """Un aviso normalizado mínimo, ya pasado por place_point."""
    n = {"uid": mas.pop("uid", "zo:1"), "barrio": barrio, "lat": lat, "lng": lng}
    n.update(address=address, **mas)
    return n


class ConLimites(unittest.TestCase):
    """Pruebas con los límites inventados."""

    @classmethod
    def setUpClass(cls):
        """Arma el índice una vez por clase."""
        cls.idx = indice()


class IndiceTest(ConLimites):
    """Barrio de un punto y distancia a un barrio."""

    def test_ubica(self):
        """El barrio y la comuna oficiales del punto."""
        self.assertEqual(self.idx.locate(-34.58, -58.43), ("Palermo", 14))
        self.assertEqual(self.idx.locate(-34.58, -58.41), ("Recoleta", 2))
        self.assertEqual(self.idx.locate(-34.52, -58.48), ("Vicente López", None))
        self.assertEqual(self.idx.locate(-34.70, -58.30), (None, None))
        self.assertEqual(self.idx.signature(), "barrios+partidos")

    def test_distancia(self):
        """Metros hasta el borde; inf si está más lejos que limit."""
        d = self.idx.distance("Palermo", -34.58, -58.419)  # 0,001° al este
        self.assertAlmostEqual(d, 91.6, delta=1)
        # desde adentro, también hasta el borde (el más cercano: 0,01°)
        self.assertAlmostEqual(self.idx.distance("Palermo", -34.58, -58.43), 916.5, delta=1)
        self.assertEqual(self.idx.distance("Flores", -34.58, -58.43, limit=500), float("inf"))


class PuntoTest(ConLimites):
    """El punto del portal y el barrio que dice el aviso."""

    def test_otro_barrio_por_el_punto(self):
        """Manda el barrio del punto; queda anotado el del aviso."""
        n = aviso("Palermo", -34.58, -58.41)
        rb.place_point(n, self.idx)
        self.assertEqual(
            (n["barrio"], n["barrio_aviso"], n["barrio_geo"]), ("Recoleta", "Palermo", True)
        )

    def test_apenas_afuera(self):
        """A menos de 300 m del barrio del aviso, el punto sirve."""
        n = aviso("Palermo", -34.5685, -58.43)  # 167 m al norte, en ningún barrio
        rb.place_point(n, self.idx)
        self.assertTrue(n["borde"])
        self.assertEqual((n["barrio"], n["lat"]), ("Palermo", -34.5685))

    def test_en_el_rio(self):
        """Lejos de todo, el punto no sirve: vale el barrio dicho."""
        n = aviso("Palermo", -34.55, -58.35)
        rb.place_point(n, self.idx)
        self.assertEqual((n["lat"], n["barrio"], n["coord_mala"]), (None, "Palermo", "fuera"))

    def test_cerca_del_barrio_del_aviso(self):
        """En el barrio de al lado, cerca: se acepta y se anota."""
        n = aviso("Palermo", -34.58, -58.419)
        rb.place_point(n, self.idx)
        self.assertTrue(rb.check_point(n, self.idx, {}))
        self.assertTrue(n["cerca"])
        self.assertFalse(rb.check_point(n, self.idx, {}))  # ya medido

    def test_lejos_espera_la_direccion(self):
        """Lejos: se marca hasta ubicar la dirección, que decide."""
        n = aviso("Palermo", -34.63, -58.47)  # en Flores
        rb.place_point(n, self.idx)
        self.assertTrue(rb.check_point(n, self.idx, {}))
        self.assertTrue(n["coord_check"])
        self.assertFalse(rb.check_point(n, self.idx, {}))
        # la dirección cae en Palermo: el punto del portal estaba mal
        cache = {geo.addr_query(n["address"], "Palermo"): (-34.58, -58.43)}
        self.assertTrue(rb.check_point(n, self.idx, cache))
        self.assertEqual(
            (n["barrio"], n["coord_aprox"], n["coord_mala"]), ("Palermo", True, "otro_barrio")
        )
        self.assertNotIn("coord_check", n)

    def test_la_direccion_confirma_el_punto(self):
        """La dirección junto al punto: el barrio dicho estaba mal."""
        n = aviso("Palermo", -34.63, -58.47)
        rb.place_point(n, self.idx)
        cache = {geo.addr_query(n["address"], "Palermo"): (-34.6301, -58.4701)}
        self.assertTrue(rb.check_point(n, self.idx, cache))
        self.assertEqual((n["barrio"], n["lat"]), ("Flores", -34.63))

    def test_cruza_la_general_paz(self):
        """Del otro lado de la General Paz: no sin la dirección."""
        n = aviso("Palermo", -34.52, -58.48)  # en Vicente López
        rb.place_point(n, self.idx)
        self.assertTrue(rb.check_point(n, self.idx, {}))
        self.assertEqual((n["lat"], n["barrio"], n["coord_mala"]), (None, "Palermo", "fuera"))


class DireccionTest(ConLimites):
    """Avisos sin punto, ubicados por la dirección."""

    def test_en_el_barrio_del_aviso(self):
        """Se usa si cae en el barrio que dice el aviso."""
        n = aviso("Palermo")
        rb.place_point(n, self.idx)
        cache = {geo.addr_query(n["address"], "Palermo"): (-34.58, -58.43)}
        self.assertTrue(rb.locate_by_address(n, self.idx, cache))
        self.assertEqual((n["barrio"], n["coord_aprox"]), ("Palermo", True))

    def test_en_otro_barrio(self):
        """No se usa si cae lejos (es la misma calle en otro barrio)."""
        n = aviso("Palermo")
        rb.place_point(n, self.idx)
        cache = {geo.addr_query(n["address"], "Palermo"): (-34.63, -58.47)}
        self.assertFalse(rb.locate_by_address(n, self.idx, cache))
        self.assertIsNone(n["lat"])
        # nombrar una avenida que se llama como el barrio no alcanza
        n["description"] = "A metros de Av. Flores y del subte"
        self.assertFalse(rb.locate_by_address(n, self.idx, cache))

    def test_barrio_mal_cargado(self):
        """Lejos del barrio del aviso, pero el texto dice dónde está."""
        n = aviso("Palermo", description="Ubicado en el barrio residencial de Flores.")
        rb.place_point(n, self.idx)
        cache = {geo.addr_query(n["address"], "Palermo"): (-34.63, -58.47)}
        self.assertTrue(rb.locate_by_address(n, self.idx, cache))
        self.assertEqual((n["barrio"], n["barrio_aviso"]), ("Flores", "Palermo"))

    def test_barrio_estirado(self):
        """A menos de 1.500 m del barrio que dice, es esa dirección."""
        for lng, barrio in ((-58.41, "Recoleta"), (-58.402, None)):
            n = aviso("Palermo")
            rb.place_point(n, self.idx)
            cache = {geo.addr_query(n["address"], "Palermo"): (-34.58, lng)}
            self.assertEqual(rb.locate_by_address(n, self.idx, cache), bool(barrio), lng)
            self.assertEqual(n["barrio"], barrio or "Palermo")

    def test_zona_sin_barrio(self):
        """Sin barrio y con una zona desconocida: no se busca."""
        n = aviso(None, zona="Barrio San Pedro")
        rb.place_point(n, self.idx)
        cache = {geo.addr_query(n["address"]): (-34.58, -58.43)}
        self.assertFalse(rb.locate_by_address(n, self.idx, cache))

    def test_calle_y_altura(self):
        """Lo que se busca de una dirección."""
        casos = {
            "Av. Santa Fe al 3000, Piso 2, Palermo": "Santa Fe 3000",
            "Thames y Honduras": "Thames y Honduras",
            "Gorriti 4000 UF 12": "Gorriti 4000",
            "Cittadini 2398 3A": "Cittadini 2398",
            # el número que es parte del nombre no es la altura
            "11 de Septiembre de 1888 al 2800": "11 de Septiembre 2800",
            "15 De Noviembre De 1889 1600, Piso 2°": "15 De Noviembre 1600",
            "Humberto 1° 880": "Humberto 1º 880",
            "Humberto 1 al 2300": "Humberto 1º 2300",
            "3 de Febrero 2700": "3 de Febrero 2700",
            "Departamento en venta": None,
        }
        for addr, q in casos.items():
            self.assertEqual(geo.street_and_number(addr), q, addr)
        self.assertEqual(geo.addr_query("Maipú 200", "Vicente López"), "Maipú 200, Vicente López")
        self.assertEqual(geo.street_key("Av. Pres. Figueroa Alcorta 3000"), "figueroa")


class ComodinTest(unittest.TestCase):
    """El mismo punto para muchas calles es el centro del barrio."""

    def test_cuatro_calles(self):
        """Con 4 calles distintas en un punto, se sacan todos."""
        calles = ("Gorriti 4000", "Honduras 4100", "Thames 1500", "Malabia 1600")
        recs = [aviso("Palermo", -34.58, -58.43, a, uid=f"zo:{i}") for i, a in enumerate(calles)]
        self.assertEqual(rb.drop_wildcards(recs), {"zo:0", "zo:1", "zo:2", "zo:3"})
        self.assertTrue(all(n["coord_mala"] == "comodin" for n in recs))
        # uno nuevo en el mismo punto también (aunque quede solo)
        nuevo = aviso("Palermo", -34.58, -58.43, "Uriarte 1700", uid="zo:9")
        self.assertEqual(rb.drop_wildcards([*recs, nuevo]), {"zo:9"})

    def test_tres_calles(self):
        """Con 3, puede ser una esquina: quedan."""
        calles = ("Gorriti 4000", "Honduras 4100", "Thames 1500", "Gorriti 4010")
        recs = [aviso("Palermo", -34.58, -58.43, a, uid=f"zo:{i}") for i, a in enumerate(calles)]
        self.assertEqual(rb.drop_wildcards(recs), set())


class LimitesTest(unittest.TestCase):
    """Los archivos de los límites oficiales."""

    def setUp(self):
        """Una carpeta vacía."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        p = mock.patch.object(geo, "GEO_DIR", Path(tmp) / "geo")
        self.enterContext(p)
        self.logs = []

    def test_se_bajan_una_vez(self):
        """Los que faltan o son viejos; si falla, sirve el que está."""
        with mock.patch.object(geo, "read_url", return_value=b'{"features": []}') as baja:
            self.assertTrue(geo.ensure(self.logs.append))
            self.assertEqual(baja.call_count, len(geo.URLS))
            self.assertTrue(geo.ensure(self.logs.append))
            self.assertEqual(baja.call_count, len(geo.URLS))  # (ya estaban)
        viejo = time.time() - 200 * 86400
        os.utime(geo.path("barrios"), (viejo, viejo))
        with mock.patch.object(geo, "read_url", side_effect=OSError("sin internet")):
            self.assertTrue(geo.ensure(self.logs.append))
            self.assertIn("No pude bajar los límites de barrios", self.logs[-1])
            geo.path("barrios").unlink()
            self.assertFalse(geo.ensure(self.logs.append))

    def test_para_dibujar(self):
        """Los nombres bien escritos y las coordenadas redondeadas."""
        self.assertIsNone(geo.simplified("barrios"))
        rasgo = {
            "properties": {"nombre": "VILLA DEL PARQUE", "comuna": 11},
            "geometry": {"type": "Polygon", "coordinates": [[[-58.4812345678, -34.6], [1, 2]]]},
        }
        geo.save("barrios", json.dumps({"features": [rasgo]}))
        (dibujo,) = geo.simplified("barrios")["features"]
        self.assertEqual(dibujo["properties"], {"nombre": "Villa del Parque", "comuna": 11})
        x = dibujo["geometry"]["coordinates"][0][0][0]
        self.assertAlmostEqual(x, -58.48123, places=5)
        self.assertLess(len(str(x)), 11)


class DireccionesTest(unittest.TestCase):
    """Ubicar por la dirección: la Ciudad (USIG) y Georef."""

    def setUp(self):
        """Tres avisos sin punto y uno que ya lo tiene."""
        self.con = base_vacia(self)
        avisos = (
            ("zo:1", {"address": "Gorriti 4000", "barrio_aviso": "Palermo"}),
            ("zo:2", {"address": "Maipú 200", "barrio_aviso": "Vicente López"}),
            ("zo:3", {"address": "Calle Que No Existe 100", "barrio_aviso": "Palermo"}),
            ("zo:4", {"address": "Thames 1500", "barrio_aviso": "Palermo", "lat": -34.58}),
            ("zo:5", {"address": "Departamento en venta"}),
        )
        for uid, n in avisos:
            self.con.execute(
                "INSERT INTO listings(uid, source, source_id, active, norm_json) "
                "VALUES(?, 'zonaprop', ?, 1, ?)",
                (uid, uid[3:], json.dumps(n)),
            )
        self.logs, self.pedidos = [], []
        self.ciudad_anda = True
        for p in (
            mock.patch.object(geo, "_USIG_DOWN", [0.0]),
            mock.patch.object(geo, "LAST_ERROR", {}),
            mock.patch.object(geo, "read_url", side_effect=self.servicio),
        ):
            self.enterContext(p)

    def servicio(self, url, body=None, *_a, **_k):
        """El que corresponda (a Georef se le manda un cuerpo)."""
        return self.georef(body) if body else self.ciudad(url)

    def ciudad(self, url):
        """El normalizador de la Ciudad."""
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["direccion"][0]
        self.pedidos.append(q)
        if not self.ciudad_anda:
            raise OSError("cortó")
        punto = {"x": "-58.43", "y": "-34.59"}
        hay = {"cod_partido": "caba", "direccion": f"{q}, CABA", "coordenadas": punto}
        otra = {**hay, "cod_partido": "vicente_lopez"}
        lista = [otra, hay] if "Existe" not in q else []
        return json.dumps({"direccionesNormalizadas": lista}).encode()

    def georef(self, body):
        """El servicio nacional: de a muchas."""
        pedido = json.loads(body)["direcciones"]
        self.pedidos.append(pedido)
        punto = {"ubicacion": {"lat": -34.52, "lon": -58.48}}
        return json.dumps(
            {"resultados": [{"direcciones": [punto] if "200" in p["direccion"] else []}
                            for p in pedido]}
        ).encode()  # fmt: skip

    def ubicadas(self):
        """Lo que quedó guardado."""
        return dict(self.con.execute("SELECT q, lat FROM geocache").fetchall())

    def test_cada_una_a_su_servicio(self):
        """La Ciudad con USIG, los partidos con Georef, y no de más."""
        avance = []
        n = geo.fill_geocache(self.con, self.logs.append, progress=lambda *a: avance.append(a))
        self.assertEqual(n, 2)
        self.assertEqual(
            self.ubicadas(),
            {
                "Gorriti 4000": -34.59,
                "Maipú 200, Vicente López": -34.52,
                "Calle Que No Existe 100": None,
            },
        )
        partido = self.pedidos[-1]
        self.assertEqual(
            [(p["direccion"], p["provincia"], p["departamento"]) for p in partido],
            [("Maipú 200", "06", lugares.PARTIDOS["Vicente López"])],
        )
        self.assertEqual(avance, [(3, 3)])
        self.assertIn("2 de 3 direcciones ubicadas", self.logs[-1])
        # otra vez: no se pregunta de nuevo (tampoco la que no está)
        self.pedidos.clear()
        self.assertEqual(geo.fill_geocache(self.con, self.logs.append), 0)
        self.assertEqual(self.pedidos, [])

    def test_si_la_ciudad_no_responde(self):
        """Va todo a Georef y por un rato no se insiste."""
        self.ciudad_anda = False
        self.assertEqual(geo.fill_geocache(self.con, self.logs.append), 1)
        self.assertFalse(geo.usig_ok())
        self.assertIn("se usó el servicio nacional Georef", self.logs[-1])
        self.assertIn("cortó", geo.LAST_ERROR["usig"])

    def test_si_no_responde_ninguno(self):
        """No se guarda nada: se reintenta la próxima."""
        self.ciudad_anda = False
        with mock.patch.object(geo, "read_url", side_effect=OSError("sin internet")):
            self.assertEqual(geo.fill_geocache(self.con, self.logs.append), 0)
        self.assertEqual(self.ubicadas(), {})
        self.assertIn("No respondió ningún servicio", self.logs[-1])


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
