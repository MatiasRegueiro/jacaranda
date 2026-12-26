"""Pruebas del entorno: lo que hay cerca y el mapa del delito.

tests/datos/entorno tiene unas filas reales de cada archivo, con el
mismo formato que bajan capas.py y cerca.py: estaciones de subte,
premetro, Metrobús y tren, espacios verdes, los padrones de escuelas
de la Ciudad y de la Provincia, el mapa del delito y el arbolado (las
paradas de colectivo y las alturas, inventadas con el formato que
informa el catálogo) y las obras iniciadas.
"""

import gzip
import io
import itertools
import json
import math
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from typing import ClassVar
from unittest import mock
from urllib.error import HTTPError

from jacaranda import alturas, capas, cerca, common, geo, obras
from jacaranda import db as dbm
from jacaranda.geom import KX, KY, Cells, Shape, gkba_to_lnglat, in_polys, meters, simplify

D = Path(__file__).parent / "datos" / "entorno"


def todos_los_tramos(x, y, polys):
    """Metros al borde, midiendo todos los tramos (lento)."""
    if in_polys(x, y, polys):
        return 0.0
    px, py = x * KX, y * KY
    best = math.inf
    for p in polys:
        for ring in p:
            pts = [(a * KX, b * KY) for a, b in ring]
            for (ax, ay), (bx, by) in itertools.pairwise(pts):
                dx, dy = bx - ax, by - ay
                len2 = dx * dx + dy * dy
                t = ((px - ax) * dx + (py - ay) * dy) / len2 if len2 else 0.0
                t = min(max(t, 0.0), 1.0)
                best = min(best, (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2)
    return math.sqrt(best)


def leer(nombre):
    """Un archivo de prueba, como texto."""
    return (D / nombre).read_text("utf-8")


def tablas():
    """Lo que guarda capas.json de lo que hay cerca."""
    return {
        "estaciones": cerca.build_estaciones(
            leer("subte.csv"),
            leer("premetro.geojson"),
            cerca.fix_mojibake(leer("metrobus.csv")),
            leer("trenes.csv"),
        ),
        "verdes": cerca.build_verdes(leer("verdes.csv")),
        "escuelas": cerca.build_escuelas(leer("padron.csv"), leer("escuelas_pba.csv")),
        "jacarandas": cerca.build_jacarandas(leer("arbolado.csv"), leer("arbolado_ev.csv")),
    }


class ArchivosTest(unittest.TestCase):
    """Cómo se leen los archivos de la Ciudad y de la Provincia."""

    @classmethod
    def setUpClass(cls):
        """Lee todo una vez."""
        cls.t = tablas()

    def test_estaciones(self):
        """Línea y nombre de cada modo; sin las de fuera de la zona."""
        por = {(e["m"], e["l"], e["n"]) for e in self.t["estaciones"]}
        self.assertIn(("s", "D", "Plaza Italia"), por)
        self.assertIn(("s", "A", "Plaza de Miserere"), por)
        self.assertIn(("p", "", "Int. Saguier"), por)
        self.assertIn(("t", "Mitre", "Vicente López"), por)
        self.assertIn(("t", "San Martín", "Palermo"), por)
        self.assertIn(("t", "Tren de la Costa", "Av. Maipú"), por)
        self.assertNotIn("Abbott", {e["n"] for e in self.t["estaciones"]})  # a 80 km

    def test_metrobus(self):
        """Una parada por corredor (las dos manos juntas)."""
        mb = [(e["l"], e["n"]) for e in self.t["estaciones"] if e["m"] == "m"]
        self.assertEqual(mb.count(("Cabildo", "Juramento")), 1)
        self.assertIn(("9 de Julio", "Chile"), mb)
        self.assertIn(("Juan B. Justo", "Aguirre"), mb)
        self.assertIn(("Fernández de la Cruz", "Lafuente"), mb)

    def test_texto_mal_leido(self):
        """El CSV del Metrobús viene con el UTF-8 leído dos veces."""
        self.assertEqual(cerca.fix_mojibake("NUÃ‘EZ"), "NUÑEZ")
        self.assertEqual(cerca.fix_mojibake("Núñez"), "Núñez")

    def test_verdes(self):
        """Solo plazas y parques de más de 1.000 m², sin canteros."""
        self.assertEqual([(v["n"], v["k"]) for v in self.t["verdes"]], [("Guemes", "Plaza")])
        ring = self.t["verdes"][0]["p"][0][0]
        self.assertEqual(len(ring), 5)  # el vértice repetido a 1 m, afuera

    def test_escuelas(self):
        """Niveles comunes, gestión y coordenadas de los padrones."""
        es = {e["n"]: e for e in self.t["escuelas"]}
        self.assertEqual(es["Instituto San Cayetano"]["v"], "ip")  # dos filas, un edificio
        self.assertEqual(es["Carlos R. Vignale"]["g"], "E")
        self.assertEqual(es["Escuela Evangelica William C. Morris"]["g"], "P")
        self.assertAlmostEqual(es["Carlos R. Vignale"]["la"], -34.632, places=2)  # Gauss-Krüger
        self.assertEqual(es["Colegio San Juan"]["v"], "s")  # técnica: secundaria común
        self.assertNotIn("Centro de Adultos 9", es)
        self.assertNotIn("Centro de Educación de Adultos Nº 704/02", es)
        self.assertNotIn("Escuela de Danzas Clasicas Nº3", es)  # La Plata

    def test_jacarandas(self):
        """Los jacarandás de las veredas y de las plazas."""
        self.assertEqual(len(self.t["jacarandas"]), 4)

    def test_colectivos(self):
        """Las líneas de cada parada, sin repetir ni las de afuera."""
        with mock.patch.object(cerca, "MIN_PARADAS", 2):
            paradas = cerca.build_colectivos(leer("paradas.geojson"))
        self.assertEqual(paradas, [[-34.588, -58.4105, [39, 152]], [-34.5895, -58.43, [34, 55]]])
        with self.assertRaises(ValueError):
            cerca.build_colectivos(leer("paradas.geojson"))  # muy pocas

    def test_nombres(self):
        """Los nombres en mayúsculas quedan bien escritos."""
        self.assertEqual(cerca.nice("PLAZA DE MISERERE"), "Plaza de Miserere")
        self.assertEqual(cerca.nice("ESCUELA Nº 5 DE LA UBA"), "Escuela Nº 5 de la Uba")
        self.assertEqual(
            cerca.nice('JARDÍN Nº902 "MARINA RAVIOLI"'), 'Jardín Nº902 "Marina Ravioli"'
        )
        self.assertEqual(cerca.nice("ESCUELA 5 D.E. 4"), "Escuela 5 D.E. 4")

    def test_poligono_enorme(self):
        """Un parque con muchísimos vértices (pasa el tope del csv)."""
        ring = ", ".join(f"{-58.42 + i * 1e-6:.6f} -34.58" for i in range(20000))
        ring += ", -58.40 -34.57, -58.42 -34.57, -58.42 -34.58"
        fila = f'1,Tres de Febrero,,Palermo,14,,PARQUE,,,,,,,,,900000,1,,"POLYGON (({ring}))"'
        head = leer("verdes.csv").splitlines()[0]
        self.assertEqual(len(cerca.build_verdes(f"{head}\n{fila}")), 1)


class ObrasTest(unittest.TestCase):
    """Los edificios en construcción."""

    def leer(self, hoy="2026-12-26", minimo=1):
        """Las obras del archivo de prueba: {dirección: [los demás]}."""
        with mock.patch.object(obras, "MIN_OBRAS", minimo):
            return {o[6]: o[:6] + o[7:] for o in obras.build(leer("obras.csv"), hoy)}

    def test_por_donde_va_cada_una(self):
        """Según la última inspección; una por terreno."""
        hay = self.leer()
        self.assertEqual(
            {d: (o[2], o[3], o[6]) for d, o in hay.items()},
            {
                "Paraguay 4021": (obras.FINAL, 1899, 0),  # (y no la demolición de antes)
                "Acevedo 479": (obras.EMPIEZA, 2672, 0),
                "Agente Ceferino Garcia 2185": (obras.PISOS, 246, 0),
                "Nahuel Huapi 5212": (obras.PAREDES, 4386, 0),
                "Holmberg 1764": (obras.EMPIEZA, 3050, 1),  # parada por la justicia
                "Virrey Loreto 2899": (obras.LOTE, None, 0),
                "Manuel Ugarte 3612": (obras.DEMOLICION, None, 0),
            },
        )
        lat, lng, _, _, empezo, ultima, _ = hay["Paraguay 4021"]
        self.assertEqual((empezo, ultima), ("2023-05", "2026-07"))
        self.assertLess(meters(lng, lat, -58.4196, -34.5879), 300)

    def test_las_que_quedaron_viejas(self):
        """Sin novedades hace mucho, seguro ya terminaron."""
        hay = self.leer("2027-08-01")
        self.assertNotIn("Paraguay 4021", hay)  # (13 meses, y ya estaba terminando)
        self.assertIn("Nahuel Huapi 5212", hay)
        self.assertNotIn("Nahuel Huapi 5212", self.leer("2028-10-01"))

    def test_si_cambia_el_archivo(self):
        """Con muy pocas, o sin una columna, queda lo de antes."""
        with self.assertRaisesRegex(ValueError, "solo 7"):
            self.leer(minimo=1000)
        with self.assertRaises(KeyError):
            obras.build("calle,callenro\nX,1\n")

    def test_nombres_de_calles(self):
        """Como se dicen, y no como están en la guía."""
        for escrita, dicha in (
            ("SANTA FE AV.", "Av. Santa Fe"),
            ("ALCORTA, AMANCIO AV.", "Av. Amancio Alcorta"),
            ("BONORINO, ESTEBAN, CNEL. AV.", "Av. Cnel. Esteban Bonorino"),
            ("PINO, Virrey del", "Virrey del Pino"),
            ("GAINZA, MARTIN DE, GRAL.", "Gral. Martin de Gainza"),
            ("24 DE NOVIEMBRE", "24 de Noviembre"),
            ("O'HIGGINS", "O'Higgins"),
            ("LA PAMPA", "La Pampa"),
        ):
            self.assertEqual(obras.calle(escrita), dicha)


class CercaTest(unittest.TestCase):
    """Qué hay cerca de un punto."""

    @classmethod
    def setUpClass(cls):
        """Arma el índice una vez."""
        cls.near = cerca.Near(tablas())

    def test_transporte(self):
        """La más cercana de cada línea, en orden de distancia."""
        tp = self.near.transporte(-34.5810, -58.4205)  # Plaza Italia
        est = self.near.estaciones
        names = [(est[i]["m"], est[i]["l"], est[i]["n"]) for i, _ in tp]
        self.assertEqual(names[0], ("s", "D", "Plaza Italia"))
        self.assertLess(tp[0][1], 100)
        self.assertEqual(sum(1 for m, line, _ in names if (m, line) == ("s", "D")), 1)
        self.assertIn(("t", "San Martín", "Palermo"), names)
        self.assertEqual([d for _, d in tp], sorted(d for _, d in tp))

    def test_transporte_de_cada_tipo(self):
        """Tres líneas y la del tipo que falte, aunque quede lejos."""
        near = cerca.Near(dict(tablas()))
        near.estaciones = [
            {"m": "m", "l": str(k), "n": "", "la": -34.6 - k * 1e-3, "lo": -58.4} for k in range(4)
        ] + [{"m": "s", "l": "B", "n": "", "la": -34.605, "lo": -58.4}]
        near._est = mock.Mock(near=lambda *_: range(5))
        self.assertEqual([i for i, _ in near.transporte(-34.6, -58.4)], [0, 1, 2, 4])

    def test_plaza(self):
        """Adentro de la plaza, 0 m; cerca, la distancia al borde."""
        self.assertEqual(self.near.verde(-34.5891, -58.4145)[1], 0)
        d = self.near.verde(-34.5891, -58.4160)[1]  # 0,001° al oeste del borde
        self.assertAlmostEqual(d, 90, delta=10)
        self.assertIsNone(self.near.verde(-34.62, -58.40))

    def test_escuelas(self):
        """La más cercana de cada nivel."""
        es = self.near.escuela(-34.5673, -58.4575)  # San Cayetano
        self.assertEqual(set(es), {"i", "p"})
        self.assertEqual(self.near.escuelas[es["p"][0]]["n"], "Instituto San Cayetano")

    def test_jacarandas(self):
        """Los de la cuadra (a menos de 60 m)."""
        self.assertEqual(self.near.jacarandas(-34.59156, -58.3809), 3)
        self.assertEqual(self.near.jacarandas(-34.60, -58.40), 0)

    def test_fuera_de_la_ciudad(self):
        """En Vicente López: tren y escuelas."""
        out = self.near.at(-34.5248, -58.4728, caba=False)
        self.assertEqual(set(out), {"tp", "es"})
        e = self.near.estaciones[out["tp"][0][0]]
        self.assertEqual((e["l"], e["n"]), ("Mitre", "Vicente López"))

    def test_tablas(self):
        """Lo que va a la página, en el orden de los índices."""
        t = self.near.tables()
        self.assertEqual(len(t["estaciones"]), len(self.near.estaciones))
        self.assertEqual(t["verdes"], [["Guemes", "Plaza"]])


class GeometriaTest(unittest.TestCase):
    """Distancias y simplificación."""

    def test_distancia_a_un_poligono(self):
        """Al borde más cercano; 0 adentro."""
        sq = [[[[-58.41, -34.59], [-58.40, -34.59], [-58.40, -34.58], [-58.41, -34.58]]]]
        sq[0][0].append(sq[0][0][0])
        self.assertEqual(Shape(sq).dist(-58.405, -34.585), 0)
        self.assertAlmostEqual(Shape(sq).dist(-58.399, -34.585), 91.6, delta=0.5)

    def test_shape_mide_lo_mismo_que_todos_los_tramos(self):
        """Shape mide lo mismo que todos los tramos, con huecos."""
        # un parque con muchos vértices y un hueco, y una plaza aparte
        ring = []
        for i in range(400):
            a = i * 2 * math.pi / 400
            r = 0.01 * (1 + 0.2 * math.sin(5 * a))
            ring.append([-58.42 + r * math.cos(a), -34.58 + 0.01 * math.sin(a)])
        ring.append(ring[0])
        hole = [[-58.421, -34.581], [-58.419, -34.581], [-58.419, -34.579], [-58.421, -34.579]]
        hole.append(hole[0])
        plaza = [[-58.40, -34.57], [-58.399, -34.57], [-58.399, -34.569], [-58.40, -34.57]]
        polys = [[ring, hole], [plaza]]
        shape = Shape(polys)
        for i in range(25):
            for j in range(20):
                x, y = -58.43 + i * 0.0016, -34.59 + j * 0.0015
                self.assertAlmostEqual(shape.dist(x, y), todos_los_tramos(x, y, polys), places=6)
        self.assertGreater(shape.dist(-58.42, -34.58), 0)  # en el hueco: afuera
        self.assertEqual(shape.dist(-58.425, -34.58), 0)

    def test_celdas_sin_repetir(self):
        """Lo que ocupa varias celdas aparece una sola vez."""
        cells = Cells(0.01)
        cells.add("plaza", -58.43, -34.60, -58.40, -34.57)
        cells.add("estación", -58.415, -34.585)
        self.assertEqual(sorted(cells.near(-58.415, -34.585, 500)), ["estación", "plaza"])
        solo_puntos = Cells(0.01)
        solo_puntos.add(1, -58.415, -34.585)
        solo_puntos.add(2, -58.416, -34.585)
        self.assertEqual(sorted(solo_puntos.near(-58.415, -34.585, 200)), [1, 2])
        self.assertEqual(solo_puntos.near(-58.30, -34.40, 200), [])

    def test_simplificar(self):
        """Saca los puntos casi encima del anterior."""
        ring = [[0, 0], [0.00001, 0], [0.001, 0], [0.001, 0.001], [0, 0]]
        self.assertEqual(simplify(ring), [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0]])
        self.assertAlmostEqual(meters(0, 0, 0, 0.001), 91.6, delta=0.1)


class DescargaTest(unittest.TestCase):
    """Las descargas: reintentos y archivos grandes."""

    def test_reintenta_si_el_servidor_esta_ocupado(self):
        """Un 503 (servidor ocupado) se reintenta; un 404, no."""
        respuestas = [HTTPError("u", 503, "ocupado", {}, None), b"ok"]

        def bajar(*_, **__):
            r = respuestas.pop(0)
            if isinstance(r, Exception):
                raise r
            return r

        with (
            mock.patch.object(geo, "_download", bajar),
            mock.patch.object(capas.time, "sleep") as dormir,
        ):
            self.assertEqual(capas._download_text("https://ejemplo/a.csv"), "ok")
        dormir.assert_called_once_with(capas.RETRY_WAIT[0])
        no_esta = HTTPError("u", 404, "no", {}, None)
        with (
            mock.patch.object(geo, "_download", side_effect=no_esta),
            self.assertRaises(HTTPError),
        ):
            capas._download_text("https://ejemplo/b.csv")

    def test_archivo_grande(self):
        """Más de 60 MB (el arbolado): a disco, y no quedan restos."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        datos = "nombre_cientifico\nJacarandá mimosifolia\n".encode("latin-1")
        with (
            mock.patch.object(geo, "GEO_DIR", carpeta),
            mock.patch.object(capas, "open_url", return_value=io.BytesIO(datos)),
        ):
            texto = capas._download_text("https://ejemplo/arbolado.csv", big=True)
        self.assertIn("Jacarandá", texto)
        self.assertEqual(list(carpeta.iterdir()), [])  # sin restos


class ActualizarTest(unittest.TestCase):
    """capas.ensure: qué se baja, cuándo se reintenta."""

    ARCHIVOS: ClassVar = {
        "estaciones_de_subte": "subte.csv",
        "premetro": "premetro.geojson",
        "metrobus": "metrobus.csv",
        "ferroviarias": "trenes.csv",
        "paradas-de-colectivo": "paradas.geojson",
        "espacio_verde": "verdes.csv",
        "padron-establecimientos": "padron.csv",
        "pba.csv": "escuelas_pba.csv",
        "obras_iniciadas": "obras.csv",
        "arbolado-publico-lineal": "arbolado.csv",
        "arbolado-en-espacios": "arbolado_ev.csv",
    }

    def bajar(self, url, **_):
        """Lo que contestaría cada dirección (archivos de prueba)."""
        self.pedidos.append(url)
        if url in self.caidos:
            raise HTTPError(url, 503, "ocupado", {}, None)
        if "catalogo.datos.gba" in url:
            return json.dumps(
                {"result": {"resources": [{"format": "CSV", "url": "https://x/pba.csv"}]}}
            )
        if "delitos_" in url:
            return (
                '"tipo","latitud","longitud","anio"\n' + '"Robo","-34.58","-58.42","2025"\n' * 1200
            )
        return leer(next(f for k, f in self.ARCHIVOS.items() if k in url))

    def bajar_archivo(self, url, dest, **_):
        """El tejido urbano: dos edificios (uno, en metros)."""
        self.pedidos.append(url)
        if url in self.caidos:
            raise ValueError("cortado")
        dest.write_text(json.dumps({"type": "FeatureCollection", "features": EDIFICIOS}))

    def setUp(self):
        """La Ciudad (un cuadrado) y las capas viejas, al día."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.dir = Path(tmp)
        self.pedidos, self.caidos = [], set()
        square = [
            [
                [-58.53, -34.71],
                [-58.33, -34.71],
                [-58.33, -34.53],
                [-58.53, -34.53],
                [-58.53, -34.71],
            ]
        ]
        (self.dir / "barrios.geojson").write_text(
            json.dumps({"features": [{"geometry": {"type": "Polygon", "coordinates": square}}]})
        )
        viejas = ("riesgo", "anegamiento", "arroyos", "boliches")
        (self.dir / capas.VECTOR_FILE).write_text(
            json.dumps(
                {
                    "fechas": dict.fromkeys(viejas, capas.now_iso()),
                    "versiones": {k: capas.VERSIONS.get(k, 1) for k in viejas},
                    # fallaron hace un rato, con la versión anterior
                    "errores": {"verdes": f"{capas.now_iso()} Error: campo enorme"},
                }
            )
        )

    def actualizar(self):
        """Corre ensure con las descargas de prueba."""
        with (
            mock.patch.object(geo, "GEO_DIR", self.dir),
            mock.patch.object(capas, "NOISE", ()),
            mock.patch.object(capas, "_download_text", self.bajar),
            mock.patch.object(capas, "_download_file", self.bajar_archivo),
            mock.patch.object(cerca, "MIN_PARADAS", 2),
            mock.patch.object(obras, "MIN_OBRAS", 2),
            mock.patch.object(obras, "now", return_value=datetime(2026, 12, 26)),
            mock.patch.object(alturas, "MIN_EDIFICIOS", 2),
        ):
            return capas.ensure(None, log=lambda *_: None), json.loads(
                (self.dir / capas.VECTOR_FILE).read_text()
            )

    def test_baja_todo_y_despues_nada(self):
        """La primera vez arma todo; la segunda no baja nada."""
        changed, data = self.actualizar()
        self.assertTrue(changed)
        self.assertEqual(data["errores"], {})
        for kind in ("estaciones", "verdes", "escuelas", "jacarandas", "obras"):
            self.assertTrue(data["capas"][kind], kind)
        self.assertEqual(data["delitos"]["total"], 1200)
        self.assertEqual(data["versiones"]["delitos"], capas.VERSIONS["delitos"])
        self.assertEqual(len(data["capas"]["colectivos"]), 2)
        for celda in data["alturas"]["celdas"]:
            self.assertTrue((self.dir / "alturas" / f"{celda}.bin.gz").exists())
        self.pedidos.clear()
        self.assertEqual(self.actualizar()[0], False)
        self.assertEqual(self.pedidos, [])

    def test_si_falla_espera_un_rato(self):
        """Lo que falla con esta versión no se reintenta enseguida."""
        self.caidos = {capas.URLS["verdes"]}
        with mock.patch.object(capas.time, "sleep"):
            _, data = self.actualizar()
        self.assertIn("HTTPError", data["errores"]["verdes"])
        self.assertTrue(data["capas"]["estaciones"])  # lo demás, igual
        self.pedidos.clear()
        self.actualizar()
        self.assertNotIn(capas.URLS["verdes"], self.pedidos)

    def test_lo_pesado_espera_una_semana(self):
        """Si falla el tejido urbano, no se vuelve a bajar cada día."""
        self.caidos = {capas.URLS["alturas"]}
        _, data = self.actualizar()
        self.assertIn("cortado", data["errores"]["alturas"])
        for dias, pide in ((2, False), (8, True)):
            self.pedidos.clear()
            hace = (capas.now() - timedelta(days=dias)).isoformat(timespec="seconds")
            data["errores"]["alturas"] = f"{hace} ValueError: cortado"
            (self.dir / capas.VECTOR_FILE).write_text(json.dumps(data))
            self.actualizar()
            self.assertEqual(capas.URLS["alturas"] in self.pedidos, pide, dias)


def edificio(lng, lat, metros, altura):
    """Un edificio cuadrado de tantos metros de lado."""
    x, y = metros / 91600, metros / 111320
    ring = [[lng, lat], [lng + x, lat], [lng + x, lat + y], [lng, lat + y], [lng, lat]]
    return {
        "type": "Feature",
        "properties": {"altura": altura},
        "geometry": {"type": "MultiPolygon", "coordinates": [[ring]]},
    }


# Uno de 30 m de alto, otro bajo que se encima, y dos sin altura
EDIFICIOS = [
    edificio(-58.4300, -34.5900, 20, "30.4"),
    edificio(-58.4300, -34.5900, 40, "3,2"),
    edificio(-58.5000, -34.6500, 20, None),
    edificio(-58.5000, -34.6500, 20, "-2"),
]


class AlturasTest(unittest.TestCase):
    """La grilla con la altura de los edificios (para la sombra)."""

    def leer_punto(self, info, carpeta, lng, lat):
        """La altura publicada en un punto."""
        c = int((lng - info["lon0"]) / info["dlon"])
        f = int((info["lat1"] - lat) / info["dlat"])
        lado = info["lado"]
        celda = carpeta / f"{c // lado}_{f // lado}.bin.gz"
        if not celda.exists():
            return None
        return gzip.decompress(celda.read_bytes())[f % lado * lado + c % lado]

    def armar(self, features):
        """Arma la grilla con esos edificios."""
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        archivo = carpeta / "tejido.geojson"
        archivo.write_text(
            json.dumps({"type": "FeatureCollection", "name": "x", "features": features})
        )
        with mock.patch.object(alturas, "MIN_EDIFICIOS", 1):
            return alturas.armar(archivo, carpeta / "alturas", capas.tramos), carpeta / "alturas"

    def test_grilla(self):
        """La altura redondeada; encimados, gana el más alto."""
        info, carpeta = self.armar(EDIFICIOS)
        self.assertEqual(len(info["celdas"]), 1)  # solo el cuadrado con algo
        self.assertEqual(self.leer_punto(info, carpeta, -58.4299, -34.5899), 30)
        self.assertEqual(self.leer_punto(info, carpeta, -58.42965, -34.5897), 3)
        self.assertEqual(self.leer_punto(info, carpeta, -58.4305, -34.5899), 0)
        self.assertIsNone(self.leer_punto(info, carpeta, -58.5, -34.65))

    def test_en_metros(self):
        """Si vienen en Gauss-Krüger (metros), se pasan a grados."""
        ring = [[102000, 104000], [102040, 104000], [102040, 104040], [102000, 104040]]
        f = {
            "properties": {"altura": 12},
            "geometry": {"type": "Polygon", "coordinates": [[*ring, ring[0]]]},
        }
        info, carpeta = self.armar([f])
        lng, lat = gkba_to_lnglat(102020, 104020)
        self.assertEqual(self.leer_punto(info, carpeta, lng, lat), 12)

    def test_archivo_enorme(self):
        """Se lee de a pedazos, aunque corten un edificio al medio."""
        archivo = Path(self.enterContext(tempfile.TemporaryDirectory())) / "x.geojson"
        archivo.write_text(json.dumps({"type": "x", "features": EDIFICIOS}, indent=1))
        self.assertEqual(list(alturas.rasgos(archivo, bloque=64)), EDIFICIOS)

    def test_muy_pocos(self):
        """Un archivo casi vacío no pisa lo anterior."""
        with self.assertRaises(ValueError):
            archivo = Path(self.enterContext(tempfile.TemporaryDirectory())) / "x.geojson"
            archivo.write_text(json.dumps({"features": EDIFICIOS}))
            alturas.armar(archivo, archivo.parent / "alturas", capas.tramos)


class DelitosTest(unittest.TestCase):
    """El mapa del delito: conteos, radio y comparación."""

    def test_conteo(self):
        """Robos y hurtos con lugar; ni lesiones ni hechos sin punto."""
        counts, anio, total = capas.delitos_counts(leer("delitos.csv"))
        self.assertEqual((anio, total), ("2025", 4))  # uno con cantidad 2
        self.assertEqual(sum(counts), 4)

    def test_suma_en_el_radio(self):
        """Cada celda suma lo de 300 m a la redonda, no más lejos."""
        counts = [0] * (capas.DEL_W * capas.DEL_H)
        r, c = 200, 200
        counts[r * capas.DEL_W + c] = 5
        sums = capas.delitos_sums(counts)
        self.assertEqual(sums[r * capas.DEL_W + c], 5)
        self.assertEqual(sums[(r + 5) * capas.DEL_W + c], 5)  # ~254 m al sur
        self.assertEqual(sums[(r + 7) * capas.DEL_W + c], 0)  # ~356 m
        self.assertEqual(sums[r * capas.DEL_W + c + 6], 5)  # ~275 m al este
        self.assertEqual(sums[r * capas.DEL_W + c + 7], 0)  # ~321 m

    def test_mapa_y_consulta(self):
        """Arma la grilla y el PNG, y da el % de la Ciudad con menos."""
        filas = ['"tipo","latitud","longitud","cantidad","anio"']
        # muchos en Plaza Italia, algunos en Caballito, nada en el resto
        filas += ['"Robo","-34.5812","-58.4210",1,"2025"'] * 900
        filas += ['"Hurto","-34.6180","-58.4370",1,"2025"'] * 200
        carpeta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        mask = bytearray([1]) * (capas.DEL_W * capas.DEL_H)  # toda la grilla es "la Ciudad"
        with mock.patch.object(geo, "GEO_DIR", carpeta):
            info = capas.build_delitos("\n".join(filas), mask)
            self.assertEqual((info["anio"], info["total"]), ("2025", 1100))
            self.assertTrue((carpeta / "delitos.png").read_bytes().startswith(b"\x89PNG"))
            (carpeta / capas.VECTOR_FILE).write_text(
                json.dumps({"capas": {}, "delitos": info}), encoding="utf-8"
            )
            env = capas.Layers()
            italia = env.at(-34.5812, -58.4210)["dl"]
            caballito = env.at(-34.6180, -58.4370)["dl"]
            lejos = env.at(-34.65, -58.50).get("dl")
            self.assertEqual(italia[0], 900)
            self.assertGreater(italia[1], caballito[1])
            self.assertEqual(lejos, [0, 0])
            self.assertNotIn("dl", env.at(-34.5812, -58.4210, caba=False))
            self.assertEqual(capas.delitos_anio(), "2025")

    def test_ultimo_anio_publicado(self):
        """Si el año pasado todavía no está publicado, el anterior."""
        pedidos = []

        def bajar(url, **_):
            pedidos.append(url[-8:-4])
            if url.endswith(f"{capas.now().year - 1}.csv"):
                raise HTTPError(url, 404, "no", {}, None)
            return "texto"

        with mock.patch.object(capas, "_download_text", bajar):
            self.assertEqual(capas._delitos_text(), "texto")
        self.assertEqual(pedidos, [str(capas.now().year - 1), str(capas.now().year - 2)])

    def test_muy_pocos(self):
        """Un archivo casi vacío no pisa el mapa anterior."""
        with self.assertRaises(ValueError):
            capas.build_delitos('"tipo","latitud","longitud"\n"Robo","-34.6","-58.4"', b"")


def cuadra(lng, lat, lado=0.002):
    """Un cuadrado con centro en un punto (en grados)."""
    m = lado / 2
    return [
        [lng - m, lat - m],
        [lng + m, lat - m],
        [lng + m, lat + m],
        [lng - m, lat + m],
        [lng - m, lat - m],
    ]


def wkt(ring):
    """El mismo cuadrado, como lo escriben los CSV de la Ciudad."""
    return "POLYGON ((" + ", ".join(f"{x} {y}" for x, y in ring) + "))"


class PuntoTest(unittest.TestCase):
    """Qué dice cada capa de un punto (inundación, ruido, boliches)."""

    AQUI = (-34.6000, -58.4400)

    def setUp(self):
        """Arma las capas con el formato de cada archivo oficial."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        p = mock.patch.object(geo, "GEO_DIR", Path(tmp))
        self.enterContext(p)
        lat, lng = self.AQUI
        sitios = [("Medio", lng, lat), ("Crítico", lng, lat), ("Medio", lng + 0.01, lat)]
        anegamiento = "WKT,Clasif\n" + "".join(
            f'"{wkt(cuadra(x, y))}",{clase}\n' for clase, x, y in sitios
        )
        cano = f"LINESTRING ({lng - 0.01} {lat - 0.001}, {lng + 0.01} {lat - 0.001})"
        arroyos = f'nombre,tipo,geometry\nMaldonado,Arroyo,"{cano}"\nOtro,Canal,"{cano}"\n'
        self.capas = {
            "anegamiento": capas.build_anegamiento(anegamiento),
            "arroyos": capas.build_arroyos(arroyos),
            "boliches": [
                {"n": "Cerca", "la": lat + 0.001, "lo": lng},
                {"n": "Más lejos", "la": lat + 0.004, "lo": lng},
                {"n": "Lejísimos", "la": lat + 0.05, "lo": lng},
            ],
        }

    def guardar(self):
        """Guarda las capas como las deja capas.ensure."""
        common.write_json(
            capas.ruta(capas.VECTOR_FILE),
            {"capas": self.capas, "grilla": {"w": capas.W, "h": capas.H}},
        )
        return capas.Layers()

    def test_inundacion_arroyo_y_boliches(self):
        """Un punto adentro de todo, y uno lejos de todo."""
        entorno = self.guardar()
        self.assertTrue(entorno)
        dice = entorno.at(*self.AQUI)
        self.assertEqual(dice["sa"], "c")  # le gana el crítico
        self.assertEqual(dice["ar"], ["Maldonado", 110])
        self.assertEqual(dice["bo"], [1, 110, "Cerca"])
        self.assertNotIn("rh", dice)
        self.assertEqual(entorno.at(-34.60, -58.43)["sa"], "m")
        self.assertEqual(entorno.at(-34.68, -58.50), {})
        # fuera de la Ciudad no se dice nada de lo que es de la Ciudad
        self.assertEqual(entorno.at(*self.AQUI, caba=False), {})
        self.assertEqual(entorno.errors, 0)

    def test_no_se_calcula_dos_veces(self):
        """Lo de cada punto se guarda mientras no cambien las capas."""
        entorno = self.guardar()
        dice = entorno.at(*self.AQUI)
        entorno.at(-34.68, -58.50)
        entorno.save()
        with mock.patch.object(capas.Layers, "_noise", side_effect=AssertionError):
            otro = capas.Layers()
            self.assertEqual(otro.at(*self.AQUI), dice)
            self.assertEqual(otro.at(-34.68, -58.50), {})
        # cambió una capa: se calcula de nuevo
        self.capas["boliches"] = []
        self.assertNotIn("bo", self.guardar().at(*self.AQUI))

    def test_riesgo_hidrico(self):
        """El archivo oficial viene en las coordenadas de la Ciudad."""
        anillo = [[100000, 100000], [100500, 100000], [100500, 100500], [100000, 100500]]
        gj = {"features": [{"geometry": {"type": "Polygon", "coordinates": [anillo]}}]}
        self.capas["riesgo"] = capas.build_riesgo(json.dumps(gj))
        entorno = self.guardar()
        lng, lat = gkba_to_lnglat(100250, 100250)
        self.assertEqual(entorno.at(lat, lng)["rh"], 1)
        lng, lat = gkba_to_lnglat(100600, 100250)
        self.assertNotIn("rh", entorno.at(lat, lng))

    def test_ruido(self):
        """El de la calle más cercana; adentro de la manzana no hay."""
        lat, lng = self.AQUI
        calle = [cuadra(lng, lat, 0.0008)]
        rasgos = [
            {
                "properties": {"dba_low": "70", "color": "rgb(255, 0, 0)"},
                "geometry": {"type": "Polygon", "coordinates": calle},
            },
            {"properties": {"dba_low": None}, "geometry": None},
        ]
        with (
            mock.patch.object(capas, "_download_file", lambda _u, dest, **_: dest.write_text("")),
            mock.patch.object(alturas, "rasgos", return_value=rasgos),
        ):
            self.assertEqual(capas.build_noise("ruido_diurno"), {"70": [255, 0, 0]})
        self.assertTrue(capas.ruta("ruido_diurno.png").read_bytes().startswith(b"\x89PNG"))
        self.assertEqual(list(capas.ruta(".").glob("*.tmp")), [])
        entorno = self.guardar()
        self.assertEqual(entorno.at(lat, lng)["rd"], 70)
        self.assertEqual(entorno.at(lat, lng + 0.0008)["rd"], 70)  # a 40 m
        self.assertNotIn("rd", entorno.at(lat, lng + 0.003))
        self.assertNotIn("rn", entorno.at(lat, lng))  # (no se bajó)

    def test_ruido_vacio(self):
        """Un mapa de ruido sin nada no pisa el que hay."""
        with (
            mock.patch.object(capas, "_download_file", lambda _u, dest, **_: dest.write_text("")),
            mock.patch.object(alturas, "rasgos", return_value=[]),
            self.assertRaises(ValueError),
        ):
            capas.build_noise("ruido_diurno")
        self.assertFalse(capas.ruta("ruido_diurno.bin").exists())

    def test_boliches(self):
        """Solo los que tienen la inscripción al día, ubicados."""
        texto = (
            "NOMBRE;DOMICILIO;Nº;CAPACIDAD;ESTADO\n"
            "EL  UNO;AV. CORDOBA;5500;300 PERSONAS;Renovado 2026\n"
            "DOS;NICETO VEGA;5510;;Inscripción 2025\n"
            "VIEJO;THAMES;100;50;Renovado 2019\n"
            "SIN ALTURA;THAMES;S/N;50;Renovado 2026\n"
            "ESQUINA;R. OBLIGADO Y SARMIENTO S/N;2222;;Renovado 2026\n"
            "MAL ESCRITO;AV. HIPOÍLITO IRIGOYEN;968;;Renovado 2026\n"
        )
        items = capas.boliches_activos(texto, year=2026)
        self.assertEqual(
            [(b["n"], b["d"], b["cap"]) for b in items],
            [
                ("El Uno", "Cordoba 5500", 300),
                ("Dos", "Niceto Vega 5510", None),
                ("Esquina", "R. Obligado Y Sarmiento 2222", None),
                ("Mal Escrito", "Hipólito Yrigoyen 968", None),
            ],
        )
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.executescript(dbm.SCHEMA)
        hay = dict.fromkeys(
            ("Cordoba 5500", "R. Obligado 2222", "Hipólito Yrigoyen 968"), self.AQUI
        )
        dijo = []
        with mock.patch.object(geo, "geocode_one", side_effect=hay.get) as pide:
            for _ in range(2):
                ubicados = capas.locate_boliches(items, con, log=dijo.append)
        self.assertEqual([b["n"] for b in ubicados], ["El Uno", "Esquina", "Mal Escrito"])
        self.assertEqual((ubicados[0]["la"], ubicados[0]["lo"]), self.AQUI)
        self.assertIn("Dos", dijo[0])
        # la segunda vez pregunta solo por lo que no encontró
        self.assertEqual(
            [c.args[0] for c in pide.call_args_list],
            [*(b["d"] for b in items[:3]), "R. Obligado 2222", items[3]["d"], items[1]["d"]],
        )
        with self.assertRaises(ValueError):
            capas.boliches_activos("otra;cosa\n1;2\n")


if __name__ == "__main__":
    unittest.main()
