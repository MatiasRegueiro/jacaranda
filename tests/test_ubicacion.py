"""Pruebas de la ubicación: barrios oficiales, puntos y direcciones.

Los límites son cuadrados inventados (no hace falta bajar los mapas):

    Palermo y Recoleta, pegados (el borde es la longitud -58.42);
    Flores, lejos; y el partido de Vicente López, del otro lado de la
    General Paz.
"""

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import geo
from jacaranda import rebuild as rb


def cuadrado(x0, y0, x1, y1):
    """Un polígono GeoJSON rectangular (lng, lat)."""
    ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
    return {"type": "Polygon", "coordinates": [ring]}


BARRIOS = {
    "PALERMO": cuadrado(-58.44, -34.59, -58.42, -34.57),
    "RECOLETA": cuadrado(-58.42, -34.59, -58.40, -34.57),
    "FLORES": cuadrado(-58.48, -34.64, -58.46, -34.62),
}
PARTIDOS = {"Vicente López": cuadrado(-58.50, -34.54, -58.46, -34.50)}


def indice():
    """Un geo.Index con los límites inventados."""
    carpeta = Path(tempfile.mkdtemp())
    barrios = [{"properties": {"nombre": k}, "geometry": g} for k, g in BARRIOS.items()]
    partidos = [{"properties": {"nam": k}, "geometry": g} for k, g in PARTIDOS.items()]
    for kind, feats in (("barrios", barrios), ("partidos", partidos)):
        (carpeta / f"{kind}.geojson").write_text(json.dumps({"features": feats}), encoding="utf-8")
    with mock.patch.object(geo, "GEO_DIR", carpeta):
        return geo.Index()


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


if __name__ == "__main__":
    unittest.main()
