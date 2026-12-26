"""Pruebas de lo que habla con GitHub (sin internet).

El cliente (gh.py), el progreso que se publica mientras busca
(progreso.py) y las copias de la base en Releases (estado.py).
"""

import base64
import io
import json
import tarfile
import tempfile
import unittest
import urllib.error
from compression import zstd
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from jacaranda import db as dbm
from jacaranda import estado, gh, progreso


class Respuesta(io.BytesIO):
    """Una respuesta de urllib (con encabezados)."""

    def __init__(self, body=b"", headers=None):
        """body: lo que devuelve; headers: sus encabezados."""
        super().__init__(body)
        self.headers = headers or {}


class ClienteTest(unittest.TestCase):
    """El cliente mínimo de la API."""

    def setUp(self):
        """Un cliente y lo que se le pide a urllib."""
        self.client = gh.GitHub("yo/datos", "TOKEN")
        self.pedidos = []

    def opener(self, *respuestas):
        """Un urllib falso que responde en orden (y anota lo pedido)."""
        cola, pedidos = list(respuestas), self.pedidos

        class Opener:
            @staticmethod
            def open(req, **_kw):
                pedidos.append(req)
                r = cola.pop(0)
                if isinstance(r, Exception):
                    raise r
                return r

        return mock.patch.object(gh.urllib.request, "build_opener", return_value=Opener())

    def test_pedido_con_token_y_json(self):
        """A la API del repositorio, con el token y JSON."""
        with self.opener(Respuesta(b'{"sha": "abc"}')):
            res = self.client.call("POST", "/git/blobs", {"content": "x"})
        self.assertEqual(res, {"sha": "abc"})
        req = self.pedidos[0]
        self.assertEqual(req.full_url, "https://api.github.com/repos/yo/datos/git/blobs")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("Authorization"), "Bearer TOKEN")
        self.assertEqual(json.loads(req.data), {"content": "x"})

    def test_errores_de_github(self):
        """El código y el mensaje de GitHub, en GitHubError."""
        err = urllib.error.HTTPError(
            "u", 404, "Not Found", {}, io.BytesIO(b'{"message": "No existe"}')
        )
        with self.opener(err), self.assertRaises(gh.GitHubError) as ctx:
            self.client.call("GET", "/releases/tags/estado")
        self.assertEqual(ctx.exception.status, 404)
        self.assertIn("No existe", str(ctx.exception))

    def test_lo_que_falla_de_paso_se_reintenta(self):
        """La red, los 5xx y lo que GitHub cortó por tiempo."""

        def falla(codigo, texto):
            cuerpo = io.BytesIO(json.dumps({"message": texto}).encode())
            return urllib.error.HTTPError("u", codigo, "Error", {}, cuerpo)

        def bien():
            return Respuesta(b'{"sha": "abc"}')

        casos = [
            # (lo que responde, cuánto se espera para cada reintento)
            ([falla(422, "Sorry, your request timed out."), bien()], [2]),
            ([falla(502, "Server Error"), OSError("sin red"), bien()], [2, 8]),
            ([falla(403, "You have exceeded a secondary rate limit"), bien()], [60]),
            ([falla(422, "Reference does not exist")], None),
            ([falla(500, "")] * 4, None),
        ]
        for respuestas, esperas in casos:
            self.pedidos.clear()
            self.client.retries = 0
            with (
                self.subTest(respuestas[0]),
                self.opener(*respuestas),
                mock.patch.object(gh.time, "sleep") as dormir,
            ):
                if esperas is None:
                    with self.assertRaises(gh.GitHubError):
                        self.client.call("POST", "/git/blobs", {})
                else:
                    self.assertEqual(self.client.call("POST", "/git/blobs", {}), {"sha": "abc"})
                    self.assertEqual([c.args[0] for c in dormir.call_args_list], esperas)
                self.assertEqual(len(self.pedidos), len(respuestas))
                self.assertEqual(self.client.retries, len(respuestas) - 1)
        # lanzar una búsqueda no se repite: podrían quedar dos
        with self.opener(OSError("sin red")), self.assertRaises(OSError):
            self.client.call("POST", "/dispatches", {}, waits=())

    def test_solo_github(self):
        """Ninguna otra dirección (y menos con el token)."""
        with self.assertRaises(ValueError):
            self.client._open("https://otro.sitio/x")

    def test_la_descarga_va_sin_el_token(self):
        """La dirección firmada de la descarga no recibe el token."""
        firmada = "https://objects.githubusercontent.com/f?firma=1"
        redir = urllib.error.HTTPError("u", 302, "Found", {"Location": firmada}, None)
        bajadas = []

        def urlopen(req, **_kw):
            bajadas.append(req)
            return Respuesta(b"datos")

        with (
            tempfile.TemporaryDirectory() as tmp,
            self.opener(redir),
            mock.patch.object(gh.urllib.request, "urlopen", side_effect=urlopen),
        ):
            dest = Path(tmp) / "copia.tar.gz"
            self.client.download_asset(7, dest)
            self.assertEqual(dest.read_bytes(), b"datos")
        self.assertEqual(self.pedidos[0].get_header("Authorization"), "Bearer TOKEN")
        self.assertIsNone(bajadas[0].get_header("Authorization"))
        self.assertTrue(bajadas[0].full_url.startswith("https://objects.githubusercontent.com/"))

    def test_descarga_sin_direccion(self):
        """Sin una dirección https para bajar, no baja nada."""
        redir = urllib.error.HTTPError("u", 302, "Found", {"Location": "http://x/f"}, None)
        with self.opener(redir), self.assertRaises(gh.GitHubError):
            self.client.download_asset(7, "/tmp/no-se-usa")  # noqa: S108


class GitHubFalso:
    """La API con respuestas armadas por cada prueba (y lo pedido)."""

    def __init__(self, responder):
        """responder(método, ruta, cuerpo) → respuesta (o excepción)."""
        self.responder, self.pedidos = responder, []

    def call(self, method, path, body=None, **_kw):
        """Como GitHub.call."""
        self.pedidos.append((method, path, body))
        r = self.responder(method, path, body)
        if isinstance(r, Exception):
            raise r
        return r


class ProgresoTest(unittest.TestCase):
    """El avance que lee la página mientras busca."""

    def test_publica_y_reintenta_si_el_archivo_ya_estaba(self):
        """Sin el sha del archivo GitHub responde 409: lo busca."""
        enviados = []

        def responder(method, path, body):
            if path == "/git/ref/heads/main":
                return {"object": {"sha": "m"}}
            if method == "PATCH":
                return gh.GitHubError(422, "no hay rama")
            if method == "PUT":
                if "sha" not in body:
                    return gh.GitHubError(409, "falta el sha")
                enviados.append(json.loads(base64.b64decode(body["content"])))
                return {"content": {"sha": "s2"}}
            if method == "GET":
                return {"sha": "s1"}
            return {}

        fake = GitHubFalso(responder)
        with mock.patch.object(progreso.threading, "Thread"):  # sin el hilo
            pub = progreso.Publisher(fake, log=lambda *_: None)
        # la rama no estaba: la crea desde main
        rama = {"ref": "refs/heads/progreso", "sha": "m"}
        self.assertIn(("POST", "/git/refs", rama), fake.pedidos)
        pub({"state": "corriendo", "mensaje": "Buscando"})
        pub.flush()
        self.assertEqual(enviados[0]["mensaje"], "Buscando")
        self.assertEqual(pub.sha, "s2")

    def test_sin_conexion_no_frena_la_busqueda(self):
        """Un error de red se ignora (va en el próximo turno)."""

        def responder(method, *_):
            return OSError("sin red") if method == "PUT" else {"object": {"sha": "m"}}

        with mock.patch.object(progreso.threading, "Thread"):
            pub = progreso.Publisher(GitHubFalso(responder), log=lambda *_: None)
        pub({"state": "terminado"})
        pub.flush()  # no levanta nada
        self.assertIsNone(pub.sha)


class CopiasTest(unittest.TestCase):
    """Las copias de la base en Releases («estado»)."""

    def setUp(self):
        """Una carpeta de datos con una base y la carpeta geo."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.data = Path(tmp) / "data"
        (self.data / "geo").mkdir(parents=True)
        (self.data / "geo" / "barrios.geojson").write_text("{}")
        self.db = self.data / "buscador.db"
        for where, name, value in (
            (estado, "DATA", self.data),
            (estado, "DB_PATH", self.db),
            (dbm, "DB_PATH", self.db),
            (dbm, "_schema_ok", False),
        ):
            self.enterContext(mock.patch.object(where, name, value))
        con = dbm.connect()
        dbm.meta_set(con, "norm_version", 1)
        dbm.meta_set(con, "x", 42)
        con.commit()
        con.close()

    def test_guarda_y_deja_las_tres_mas_nuevas(self):
        """Sube la base y geo; borra las copias viejas."""
        viejas = [
            {"id": i, "name": f"estado-{i}.tar.gz", "created_at": f"2026-12-0{i}T09:00:00Z"}
            for i in range(1, 4)
        ]
        subidas, borradas = [], []

        class Fake(GitHubFalso):
            @staticmethod
            def upload_asset(_release_id, name, path):
                with zstd.open(path) as z, tarfile.open(fileobj=z, mode="r|") as tar:
                    subidas.append((name, sorted(tar.getnames())))
                viejas.append({"id": 9, "name": name, "created_at": "2026-12-20T09:00:00Z"})

        def responder(method, path, _body):
            if method == "DELETE":
                borradas.append(path)
                return None
            return {"id": 1, "assets": list(viejas)}

        self.assertTrue(estado.guardar(Fake(responder), log=lambda *_: None))
        self.assertTrue(subidas[0][0].endswith(".tar.zst"))
        self.assertEqual(subidas[0][1], ["buscador.db", "geo", "geo/barrios.geojson"])
        self.assertEqual(borradas, ["/releases/assets/1"])
        # si la última es reciente, no hace otra
        self.assertFalse(estado.guardar(Fake(responder), log=lambda *_: None, every_days=36500))
        # salvo que se haya pedido una (desde Ajustes) después de esa
        for pedida, hace in {
            "2026-12-19T09:00:00.000Z": False,
            "2026-12-20T09:00:01.000Z": True,
            None: False,
            "mañana": False,
        }.items():
            with mock.patch.object(estado, "settings", return_value={"copia": pedida}):
                self.assertEqual(estado._pedida(datetime(2026, 12, 20, 9, tzinfo=UTC)), hace)

    def test_trae_la_ultima_si_no_hay_base(self):
        """Baja y abre la copia más nueva, también las .gz de antes."""
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "copia.tar.gz"
            with tarfile.open(pack, "w:gz") as tar:
                tar.add(self.db, arcname="buscador.db")

            class Fake(GitHubFalso):
                @staticmethod
                def download_asset(_asset_id, dest):
                    Path(dest).write_bytes(pack.read_bytes())

            assets = [{"id": 5, "name": "estado-x.tar.gz", "size": 1, "created_at": "2026-12-20"}]
            fake = Fake(lambda *_: {"id": 1, "assets": assets})
            self.assertFalse(estado.traer(fake, log=lambda *_: None))  # ya hay base
            self.db.unlink()
            self.assertTrue(estado.traer(fake, log=lambda *_: None))
            self.assertEqual(self.valor("x"), 42)

    def valor(self, k):
        """Un valor de la tabla meta."""
        con = dbm.connect()
        try:
            return dbm.meta_get(con, k)
        finally:
            con.close()

    def test_ida_y_vuelta(self):
        """Lo que se guardó, traído en una compu nueva."""
        subida = {}

        class Fake(GitHubFalso):
            @staticmethod
            def upload_asset(_release_id, name, path):
                subida.update(id=1, name=name, size=1, created_at="2026-12-20T09:00:00Z")
                subida["datos"] = Path(path).read_bytes()

            @staticmethod
            def download_asset(_asset_id, dest):
                Path(dest).write_bytes(subida["datos"])

        fake = Fake(lambda *_: {"id": 1, "assets": [subida] if subida else []})
        self.assertTrue(estado.guardar(fake, log=lambda *_: None))
        self.db.unlink()
        self.assertTrue(estado.traer(fake, log=lambda *_: None))
        self.assertEqual(self.valor("x"), 42)
        self.assertIsNone(self.valor("norm_version"))  # (se normaliza todo de nuevo)


if __name__ == "__main__":
    unittest.main()
