"""Pruebas del buscador (python -m unittest discover -s tests)."""

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from jacaranda import perfiles, publicar


class FichaBucketTest(unittest.TestCase):
    """El archivo de fichas coincide con el de la página."""

    def test_valores_conocidos(self):
        """Los mismos valores que grupoDeFicha (datos.test.js)."""
        casos = {"a": "2c", "b": "e5", "zo:1": "7f", "ar:123": "90", "me:MLA1": "cc"}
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


if __name__ == "__main__":
    unittest.main()
