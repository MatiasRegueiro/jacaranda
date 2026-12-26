"""Pruebas de las fotos de los favoritos (jacaranda/fotos.py).

Qué fotos se eligen, cuándo se bajan de nuevo y qué queda publicado. La
lectura de verdad (Chrome y jacaranda/fotos.js) está en
tests/test_navegador_portales.py.
"""

import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from apoyo import ChromeFalso, base_vacia

from jacaranda import candado, fotos, perfiles
from jacaranda import db as dbm


def avisos(con, cluster, *photos):
    """Los avisos de un departamento, cada uno con sus fotos."""
    for i, ph in enumerate(photos):
        con.execute(
            "INSERT INTO listings(uid, source, source_id, cluster, norm_json, active) "
            "VALUES(?, 'zonaprop', ?, ?, ?, 1)",
            (f"{cluster}{i}", str(i), cluster, json.dumps({"photos": ph})),
        )


def urls(host, n, start=0):
    """Direcciones de n fotos."""
    return [f"https://{host}/{i}.jpg" for i in range(start, start + n)]


class Servidor:
    """Una pestaña: las fotos que hay y las que son la misma."""

    def __init__(self, faltan=(), huellas=None):
        """faltan: las que ya no están; huellas: {foto: su huella}."""
        self.faltan, self.huellas = set(faltan), huellas or {}
        self.pedidas = []

    async def goto(self, url, **_):
        """Abre una foto."""

    async def close(self):
        """Cierra la pestaña."""

    async def evaluate(self, _js, a):
        """Una foto achicada."""
        self.pedidas.append(a["url"])
        if a["url"] in self.faltan:
            return {"error": "HTTP 404"}
        n = len(self.pedidas)
        huella = self.huellas.get(a["url"]) or f"{n * 0x9E3779B97F4A7C15 % 2**64:064b}"
        return {"w": 600, "h": 450, "jpg": "eA==", "huella": huella}


class FotosTest(unittest.TestCase):
    """Elegir, bajar y publicar."""

    def setUp(self):
        """Todo en una carpeta temporal."""
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for p in (
            mock.patch.object(fotos, "FOLDER", self.tmp / "fotos"),
            mock.patch.object(fotos, "CHROME", self.tmp / "chrome"),
            mock.patch.object(candado, "LOCKS", self.tmp / "candados"),
            mock.patch.object(perfiles, "all_read", return_value=False),
        ):
            self.enterContext(p)
        self.con = base_vacia(self)

    def favorito(self, uid, fav=1):
        """Lo marca (o lo desmarca)."""
        self.con.execute("DELETE FROM marks WHERE uid=?", (uid,))
        self.con.execute("INSERT INTO marks(profile, uid, fav) VALUES('Matías', ?, ?)", (uid, fav))

    def bajar(self, servidor=None):
        """fotos.update, con un Chrome de mentira."""
        servidor = servidor or Servidor()
        with mock.patch.object(fotos.scrape, "Browser", ChromeFalso(servidor)):
            fotos.update(self.con, {}, lambda *_: None)
        return servidor

    def guardadas(self, cid):
        """Las fotos guardadas de un departamento."""
        data = json.loads(gzip.decompress((fotos.FOLDER / fotos.file_name(cid)).read_bytes()))
        return [f["url"] for f in data["fotos"]]

    def test_elige_repartidas_del_aviso_con_mas(self):
        """Seis repartidas; después las demás, sin repetir."""
        largo = [u + "?isFirstImage=true" for u in urls("a", 20)]
        orden = fotos.order([urls("b", 4), largo, urls("b", 4)])
        self.assertEqual(orden[:6], [f"https://a/{i}.jpg" for i in (0, 3, 6, 10, 13, 16)])
        self.assertEqual((len(orden), len(set(orden))), (24, 24))
        self.assertEqual(fotos.order([urls("b", 3), ["http://x/1.jpg"]]), urls("b", 3))
        self.assertEqual(fotos.order([]), [])

    def test_baja_solo_las_que_faltan(self):
        """Una vez por departamento; las de otro, cuando se marca."""
        avisos(self.con, "zo:1", urls("a", 8))
        avisos(self.con, "zo:2", urls("a", 8, 100))
        self.favorito("zo:10")
        s = self.bajar()
        self.assertEqual((len(s.pedidas), len(self.guardadas("zo:1"))), (6, 6))
        self.assertEqual(self.bajar().pedidas, [])
        self.favorito("zo:20")
        self.assertEqual(len(self.bajar().pedidas), 6)
        # al desmarcarlo se borran; con la base recién borrada, no
        self.favorito("zo:10", 0)
        self.bajar()
        self.assertEqual([f.name for f in fotos.FOLDER.iterdir()], ["zo-2.json.gz"])
        self.favorito("zo:20", 0)
        self.bajar()
        self.assertEqual(len(list(fotos.FOLDER.iterdir())), 1)

    def test_las_que_no_estan_o_se_repiten(self):
        """Prueba con las siguientes hasta tener seis distintas."""
        a, b = urls("a", 6), urls("b", 5)
        avisos(self.con, "zo:1", a, b)
        self.favorito("zo:10")
        igual = "01" * 32
        s = self.bajar(Servidor(faltan=a[:1], huellas={a[1]: igual, b[0]: "11" + igual[2:]}))
        self.assertEqual(self.guardadas("zo:1"), [*a[1:], b[1]])  # b[0] es a[1]
        self.assertEqual(len(s.pedidas), 8)

    def test_si_no_da_ninguna_prueba_al_otro_dia(self):
        """Queda anotado, y no se abre Chrome cada hora."""
        avisos(self.con, "zo:1", urls("a", 3))
        self.favorito("zo:10")
        roto = Servidor(faltan=urls("a", 3))
        self.bajar(roto)
        self.assertEqual((len(roto.pedidas), self.guardadas("zo:1")), (3, []))
        self.assertEqual(self.bajar().pedidas, [])
        with mock.patch.object(fotos, "_hours", return_value=fotos.RETRY_HOURS + 1):
            self.assertEqual(len(self.bajar().pedidas), 3)
        self.assertEqual(len(self.guardadas("zo:1")), 3)

    def test_si_el_aviso_cambia_las_fotos(self):
        """Se bajan de nuevo."""
        avisos(self.con, "zo:1", urls("a", 6))
        self.favorito("zo:10")
        self.bajar()
        nuevas = json.dumps({"photos": urls("a", 6, 3)})
        self.con.execute("UPDATE listings SET norm_json=?", (nuevas,))
        self.bajar()
        self.assertEqual(self.guardadas("zo:1"), urls("a", 6, 3))

    def test_los_de_la_cuenta_de_zonaprop(self):
        """Aunque la página todavía no los haya marcado."""
        avisos(self.con, "zo:1", urls("a", 2))
        cuentas = {"Camila": {"estado": "ok", "favoritos": [{"uid": "zo:10"}, {"uid": "zo:99"}]}}
        dbm.meta_set(self.con, "zonaprop", {"cuentas": cuentas})
        self.assertEqual(fotos.wanted(self.con), {"zo:1": urls("a", 2)})
        cuentas["Camila"]["estado"] = "desconectada"
        dbm.meta_set(self.con, "zonaprop", {"cuentas": cuentas})
        self.assertEqual(fotos.wanted(self.con), {})

    def test_se_publican_y_un_error_no_frena(self):
        """Van a fotos/; si Chrome no abre, sigue lo demás."""
        avisos(self.con, "zo:1", urls("a", 2))
        self.favorito("zo:10")
        logs = []
        with mock.patch.object(fotos.scrape, "Browser", side_effect=OSError("sin Chrome")):
            self.assertEqual(fotos.try_update(self.con, {}, logs.append), 0)
        self.assertIn("sin Chrome", logs[-1])
        out = self.tmp / "out"
        out.mkdir()
        fotos.publish(out)
        self.assertEqual(list(out.iterdir()), [])
        self.bajar()
        (fotos.FOLDER / "a medias.tmp").write_bytes(b"")
        fotos.publish(out)
        self.assertEqual([f.name for f in (out / "fotos").iterdir()], ["zo-1.json.gz"])


if __name__ == "__main__":
    unittest.main()
