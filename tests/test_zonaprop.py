"""Pruebas de los favoritos de la cuenta de Zonaprop.

La PC lee los favoritos con la sesión de la cuenta (ver
jacaranda/zonaprop.py); tests/datos/favoritos-leidos.json es lo que
saca jacaranda/extractors.js de tests/datos/favoritos.json (ver
tests/extractores.test.js). Lo que se guarda para la página, los que se
suman a la base y los que siguen aunque queden fuera del rango.
"""

import asyncio
import contextlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import candado, diagnostico, estado, fotos, programa, secretos, zonaprop
from jacaranda import db as dbm
from jacaranda.gh import GitHubError
from jacaranda.ventana import WINDOWS

FAVORITOS = json.loads(
    (Path(__file__).parent / "datos" / "favoritos-leidos.json").read_text("utf-8")
)
LEIDOS = {"status": "ok", "total": len(FAVORITOS), "items": FAVORITOS}


def base(test):
    """Una base vacía."""
    con = sqlite3.connect(":memory:")
    test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    return con


def aviso(con, uid):
    """El aviso guardado en la base."""
    return con.execute("SELECT * FROM listings WHERE uid=?", (uid,)).fetchone()


class Carpetas(unittest.TestCase):
    """Las cuentas y los secretos, en una carpeta aparte."""

    def setUp(self):
        """Todo en una carpeta temporal (y sin abrir Chrome)."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.tmp = Path(tmp)
        patches = [
            mock.patch.object(zonaprop, "ACCOUNTS", self.tmp / "zonaprop"),
            mock.patch.object(secretos, "FILE", self.tmp / "secretos.json"),
            # (en Windows van al Administrador de credenciales: con otro
            # nombre, para no pisar las de verdad)
            mock.patch.object(secretos, "PREFIX", "Jacarandá (pruebas)/"),
            mock.patch.object(candado, "LOCKS", self.tmp / "candados"),
            mock.patch.object(fotos, "FOLDER", self.tmp / "fotos"),
            mock.patch.object(fotos, "CHROME", self.tmp / "fotos-chrome"),
        ]
        for p in patches:
            self.enterContext(p)

    def chrome(self, perfil):
        """Como si la cuenta tuviera su Chrome en esta PC."""
        (zonaprop.account_dir(perfil) / "chrome").mkdir(parents=True)


class GuardarTest(Carpetas):
    """Lo que se guarda de cada lectura para la página."""

    def test_lo_que_ve_la_pagina(self):
        """Cada favorito, con lo que la página muestra de él."""
        con = base(self)
        data = zonaprop.save(con, "Matías", LEIDOS)
        self.assertEqual(data["estado"], "ok")
        self.assertEqual(data["leidos"], data["fecha"])
        self.assertEqual(
            [f["uid"] for f in data["favoritos"]], ["zo:60000001", "zo:55000002", "zo:51000003"]
        )
        f = data["favoritos"][0]
        self.assertEqual(
            (f["tipo"], f["precio"], f["moneda"], f["zona"], f["direccion"], f["agregado"]),
            ("PROPERTY", 100000, "USD", "Coghlan", "Estomba 2900", "2026-12-19"),
        )
        self.assertTrue(f["online"])
        self.assertEqual(dbm.meta_get(con, "zonaprop"), {"cuentas": {"Matías": data}})

    def test_si_no_se_pudo_leer_queda_la_ultima_lista(self):
        """Sin sesión o con un error no cambia nada en la página.

        No está "ok": si no, sacaría de Jacarandá todos los favoritos.
        """
        con = base(self)
        ok = zonaprop.save(con, "Matías", LEIDOS)
        vencida = zonaprop.save(con, "Matías", {"status": "sin-sesion"})
        self.assertEqual(vencida["estado"], "sin-sesion")
        self.assertEqual(vencida["leidos"], ok["leidos"])
        self.assertEqual(vencida["favoritos"], ok["favoritos"])
        error = zonaprop.save(con, "Matías", {"status": "error", "error": "challenge"})
        self.assertEqual((error["estado"], error["error"]), ("error", "challenge"))
        self.assertEqual(len(error["favoritos"]), 3)
        # cerró la ventana antes de entrar: tampoco hay sesión
        cerrada = zonaprop.save(con, "Matías", {"status": "cerrada"})
        self.assertEqual(cerrada["estado"], "sin-sesion")

    def test_una_cuenta_por_perfil(self):
        """La página ve la cuenta de cada perfil (y si sigue)."""
        con = base(self)
        self.assertIsNone(zonaprop.for_page(con))
        zonaprop.save(con, "Matías", LEIDOS)
        zonaprop.save(con, "Camila", {"status": "ok", "items": FAVORITOS[:1]})
        # sin la sesión en la PC (se borró la carpeta)
        cuentas = zonaprop.for_page(con)["cuentas"]
        self.assertEqual(
            {p: c["estado"] for p, c in cuentas.items()},
            {"Matías": "desconectada", "Camila": "desconectada"},
        )
        self.chrome("Matías")
        self.chrome("Camila")
        page = zonaprop.for_page(con)
        self.assertIsNone(page["clave"])
        self.assertEqual(
            {p: (c["estado"], len(c["favoritos"])) for p, c in page["cuentas"].items()},
            {"Matías": ("ok", 3), "Camila": ("ok", 1)},
        )
        self.assertEqual(sorted(zonaprop.accounts(con)), ["Camila", "Matías"])
        # cada perfil en su carpeta
        self.assertEqual(zonaprop.account_dir("Matías").name, "matias")
        # desconectar una no toca la otra
        zonaprop.forget(con, "Camila")
        self.assertFalse(zonaprop.account_dir("Camila").exists())
        cuentas = zonaprop.for_page(con)["cuentas"]
        self.assertEqual(
            (cuentas["Camila"]["estado"], cuentas["Camila"]["favoritos"]), ("desconectada", [])
        )
        self.assertEqual(cuentas["Matías"]["estado"], "ok")
        self.assertEqual(zonaprop.accounts(con), ["Matías"])

    def test_el_email_se_muestra_a_medias(self):
        """Para saber qué cuenta es, sin publicarlo entero."""
        self.assertEqual(zonaprop.mask("matias@gmail.com"), "ma•••@gmail.com")
        self.assertEqual(zonaprop.mask("sinarroba"), "•••")


class ContrasenaTest(Carpetas):
    """El email y la contraseña: guardarlos y volver a entrar solo."""

    def test_secretos(self):
        """Se guardan, se leen y se borran.

        Fuera de Windows, en un archivo que solo lee su dueño.
        """
        secretos.save("Zonaprop/Matías", "m@x.com", "una contraseña ñ")
        self.assertEqual(secretos.load("Zonaprop/Matías"), ("m@x.com", "una contraseña ñ"))
        if not WINDOWS:
            self.assertEqual(secretos.FILE.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("una contraseña", secretos.FILE.read_text())  # (no a la vista)
        secretos.delete("Zonaprop/Matías")
        secretos.delete("Zonaprop/Matías")  # (si no está, no pasa nada)
        self.assertIsNone(secretos.load("Zonaprop/Matías"))
        with self.assertRaises(secretos.SecretError):
            secretos.save("x", "u", "x" * 3000)

    def guardada(self, con, **auto):
        """Una cuenta con la contraseña guardada (y un intento)."""
        secretos.save("Zonaprop/Matías", "m@x.com", "clave")
        zonaprop.save(con, "Matías", LEIDOS, guardada=True, email="m•••@x.com")
        if auto:
            data = {**zonaprop._cuentas(con)["Matías"], "auto": auto}
            zonaprop._put(con, "Matías", data)

    def test_cuando_vuelve_a_entrar_sola(self):
        """No si Zonaprop la rechazó, ni enseguida de un error."""
        con = base(self)
        self.assertIsNone(zonaprop.saved_login(con, "Matías"))
        self.guardada(con)
        self.assertEqual(zonaprop.saved_login(con, "Matías"), ("m@x.com", "clave"))
        self.guardada(con, resultado="rechazada", fecha=zonaprop.now_iso())
        self.assertIsNone(zonaprop.saved_login(con, "Matías"))
        self.guardada(con, resultado="error", fecha=zonaprop.now_iso())
        self.assertIsNone(zonaprop.saved_login(con, "Matías"))
        self.guardada(con, resultado="error", fecha="2026-01-01T00:00:00-03:00")
        self.assertIsNotNone(zonaprop.saved_login(con, "Matías"))
        # «Leer ahora» (a mano) prueba igual, salvo si la rechazó
        self.guardada(con, resultado="error", fecha=zonaprop.now_iso())
        self.assertIsNotNone(zonaprop.saved_login(con, "Matías", now_too=True))
        self.guardada(con, resultado="rechazada", fecha=zonaprop.now_iso())
        self.assertIsNone(zonaprop.saved_login(con, "Matías", now_too=True))
        # con la contraseña guardada está conectada (sin Chrome)
        self.assertTrue(zonaprop.connected(con, "Matías"))

    def test_se_anota_si_volvio_a_entrar(self):
        """Si la rechazó, no se prueba de nuevo con la misma."""
        con = base(self)
        self.guardada(con)
        rechazada = {"status": "sin-sesion", "login": {"estado": "rechazada", "error": "Clave"}}
        data = zonaprop.save(con, "Matías", rechazada)
        self.assertEqual((data["estado"], data["auto"]["resultado"]), ("sin-sesion", "rechazada"))
        self.assertTrue(data["guardada"])
        self.assertIsNone(zonaprop.saved_login(con, "Matías"))
        entro = {**LEIDOS, "login": {"estado": "ok"}}
        self.assertEqual(zonaprop.save(con, "Matías", entro)["auto"]["resultado"], "ok")

    def test_guardar(self):
        """Se guarda si Zonaprop la acepta.

        Si no, la cuenta queda como estaba (o desconectada, si era la
        primera vez).
        """
        con = base(self)
        no = {"status": "sin-sesion", "login": {"estado": "rechazada", "error": "Datos"}}
        self.chrome("Camila")
        data = zonaprop._store_result(con, "Camila", no, was_connected=False)
        self.assertEqual(
            (data["estado"], data["intento"]["resultado"]), ("desconectada", "rechazada")
        )
        self.assertFalse(zonaprop.connected(con, "Camila"))
        self.assertFalse(zonaprop.account_dir("Camila").exists())
        # una que ya estaba conectada sigue igual
        zonaprop.save(con, "Matías", LEIDOS)
        self.chrome("Matías")
        data = zonaprop._store_result(con, "Matías", no, was_connected=True)
        self.assertEqual((data["estado"], len(data["favoritos"])), ("ok", 3))
        self.assertEqual(data["intento"]["error"], "Datos")
        si = {**LEIDOS, "login": {"estado": "ok"}, "email": "matias@gmail.com"}
        data = zonaprop._store_result(con, "Matías", si, was_connected=True)
        self.assertEqual((data["email"], data["guardada"]), ("ma•••@gmail.com", True))
        self.assertEqual((data["auto"]["resultado"], data["intento"]["resultado"]), ("ok", "ok"))

    def test_guardar_desde_la_pagina(self):
        """El flujo: lo cifrado llega en una variable de entorno."""
        con = base(self)
        secretos.save(zonaprop.KEY_NAME, "Jacarandá", "privada")
        dbm.meta_set(con, zonaprop.KEY_META, {"kty": "RSA"})
        si = {**LEIDOS, "login": {"estado": "ok"}, "email": "camila@x.com"}
        with (
            mock.patch.object(zonaprop.dbm, "connect", return_value=SinCerrar(con)),
            mock.patch.object(zonaprop, "Log", return_value=lambda *_: None),
            mock.patch.object(zonaprop, "load_config", return_value={}),
            mock.patch.object(zonaprop, "store", new=mock.AsyncMock(return_value=si)) as store,
            mock.patch.dict(
                "os.environ", {"JACARANDA_PERFIL": "Camila", "JACARANDA_CUENTA": "xyz"}
            ),
        ):
            self.assertEqual(zonaprop.run("guardar"), 0)
            store.assert_awaited_once_with({}, mock.ANY, "Camila", "xyz")
            # sin perfil o sin lo cifrado, no
            self.assertEqual(zonaprop.run("guardar", perfil=""), 2)
        cuenta = zonaprop.for_page(con)["cuentas"]["Camila"]
        self.assertEqual((cuenta["estado"], cuenta["email"]), ("ok", "ca•••@x.com"))
        self.assertEqual(zonaprop.for_page(con)["clave"], {"kty": "RSA"})

    def test_la_busqueda_vuelve_a_entrar_sola(self):
        """Cada cuenta, con su contraseña (si la tiene)."""
        con = base(self)
        secretos.save(zonaprop.KEY_NAME, "Jacarandá", "privada")
        dbm.meta_set(con, zonaprop.KEY_META, {"kty": "RSA"})
        self.guardada(con)
        zonaprop.save(con, "Camila", LEIDOS)
        self.chrome("Camila")
        leer = mock.AsyncMock(
            side_effect=[
                {"status": "sin-sesion", "login": {"estado": "rechazada"}},
                {**LEIDOS, "items": FAVORITOS[:1]},
            ]
        )
        with mock.patch.object(zonaprop, "read", new=leer):
            asyncio.run(zonaprop.sync(con, 2, {}, lambda *_: None))
        self.assertEqual(
            [c.args[2:] for c in leer.await_args_list],
            [("Matías", ("m@x.com", "clave")), ("Camila", None)],
        )
        cuentas = zonaprop.for_page(con)["cuentas"]
        self.assertEqual(cuentas["Matías"]["auto"]["resultado"], "rechazada")
        self.assertEqual(len(cuentas["Camila"]["favoritos"]), 1)


class SumarTest(unittest.TestCase):
    """Los favoritos que la búsqueda no trae se suman a la base."""

    def test_suma_los_que_la_busqueda_no_trae(self):
        """Los de otro barrio o fuera del rango, con su ficha."""
        con = base(self)
        # el primero ya lo trajo la búsqueda en su barrio
        dbm.upsert_list_item(con, 1, {**FAVORITOS[0], "lat": -34.56}, seg="Coghlan")
        con.commit()
        self.assertEqual(zonaprop.add_missing(con, 2, FAVORITOS), 1)
        # el de la búsqueda no se toca
        a = aviso(con, "zo:60000001")
        self.assertEqual((a["seg"], a["last_run"]), ("Coghlan", 1))
        self.assertEqual(json.loads(a["list_json"])["lat"], -34.56)
        # la unidad se suma (sin marcarse como nueva), con su link
        u = aviso(con, "zo:55000002")
        self.assertEqual(
            (u["seg"], u["active"], u["first_run"], u["last_run"]), (dbm.FAV_SEG, 1, 0, 2)
        )
        self.assertEqual(u["url"], "https://www.zonaprop.com.ar/propiedades/-55000002.html")
        self.assertNotIn("online", json.loads(u["list_json"]))
        self.assertEqual(
            [r[0] for r in con.execute("SELECT uid FROM prices")], ["zo:55000002", "zo:60000001"]
        )
        # el emprendimiento entero no (en Jacarandá están sus unidades)
        self.assertIsNone(aviso(con, "zo:51000003"))
        # se baja su ficha, como la de cualquier aviso nuevo
        plan, *_ = dbm.details_plan(con, "zonaprop")
        self.assertIn(("zo:55000002", u["url"]), plan)
        # en la búsqueda siguiente sigue (no está en ningún barrio,
        # pero no se da de baja)
        self.assertEqual(zonaprop.add_missing(con, 3, FAVORITOS), 0)
        self.assertEqual(aviso(con, "zo:55000002")["last_run"], 3)

    def test_vuelve_uno_que_habia_salido_y_no_los_que_ya_no_estan(self):
        """Vuelve uno que salió de la búsqueda; uno finalizado, no."""
        con = base(self)
        # salió de la búsqueda (subió de precio) pero sigue publicado
        dbm.upsert_list_item(con, 1, FAVORITOS[0], seg="Coghlan")
        con.execute("UPDATE listings SET active=0, gone_at='2026-12-10' WHERE uid='zo:60000001'")
        finalizado = {**FAVORITOS[1], "online": False}
        self.assertEqual(zonaprop.add_missing(con, 2, [FAVORITOS[0], finalizado]), 1)
        a = aviso(con, "zo:60000001")
        self.assertEqual((a["active"], a["seg"], a["gone_at"]), (1, dbm.FAV_SEG, None))
        self.assertIsNone(aviso(con, "zo:55000002"))

    def test_una_unidad_fuera_del_rango_que_es_favorito_sigue(self):
        """Una unidad favorita fuera del rango no se da de baja."""
        con = base(self)
        dev = {"source": "zonaprop", "id": "9", "kind": "DEVELOPMENT", "price": 100000}
        dbm.upsert_list_item(con, 1, dev, seg="Saavedra")
        unidad = {**FAVORITOS[1], "price": 150000}
        otras = [{**unidad, "id": f"5500009{i}"} for i in range(3)]
        dbm.save_units(con, 1, "zo:9", [unidad, *otras], 0, 200000)
        # la unidad está en favoritos (se pasó de Zonaprop); otra
        # tiene una nota
        con.execute("INSERT INTO marks(profile, uid, fav) VALUES('Matías', 'zo:55000002', 1)")
        con.execute("INSERT INTO marks(profile, uid, note) VALUES('Camila', 'zo:55000090', 'ver')")
        # el rango baja a 115.000: todas quedan fuera; la última ya
        # no está publicada
        stats = dbm.save_units(con, 2, "zo:9", [unidad, *otras[:2]], 0, 115000)
        self.assertEqual(stats.get("gone"), 2)
        activas = [r[0] for r in con.execute("SELECT uid FROM listings WHERE active=1")]
        self.assertEqual(sorted(activas), ["zo:55000002", "zo:55000090", "zo:9"])
        # la que se sumó desde los favoritos de Zonaprop (todavía sin
        # marca) también sigue
        con.execute("DELETE FROM marks")
        con.execute("UPDATE listings SET active=0 WHERE uid='zo:55000002'")
        zonaprop.add_missing(con, 3, [unidad])
        # (la de la nota ya no tiene nota: se da de baja)
        stats = dbm.save_units(con, 3, "zo:9", [unidad, *otras[:2]], 0, 115000)
        self.assertEqual(stats, {"gone": 1})
        self.assertEqual(aviso(con, "zo:55000090")["active"], 0)
        self.assertEqual(aviso(con, "zo:55000002")["active"], 1)
        self.assertEqual(aviso(con, "zo:55000002")["parent"], "zo:9")


class SinCerrar:
    """La conexión de la prueba, para quien la cierra al terminar."""

    def __init__(self, con):
        """con: la base de la prueba."""
        self.con = con

    def __getattr__(self, name):
        """Lo mismo que la conexión."""
        return getattr(self.con, name)

    def close(self):
        """No la cierra (la prueba sigue usándola)."""


class DesconectadaTest(Carpetas):
    """Después de «Desconectar» no se lee más, aunque quede algo."""

    def test_no_se_lee_si_se_desconecto(self):
        """En Windows puede quedar algún archivo del perfil."""
        con = base(self)
        zonaprop.save(con, "Matías", LEIDOS)
        self.chrome("Matías")
        self.assertTrue(zonaprop.connected(con, "Matías"))
        with mock.patch.object(zonaprop.shutil, "rmtree"):  # no se pudo borrar
            zonaprop.forget(con, "Matías")
        self.assertTrue(zonaprop.account_dir("Matías").exists())
        self.assertFalse(zonaprop.connected(con, "Matías"))
        with (
            mock.patch.object(zonaprop.dbm, "connect", return_value=SinCerrar(con)),
            mock.patch.object(zonaprop, "Log", return_value=lambda *_: None),
            mock.patch.object(zonaprop, "has_key", return_value=True),
            mock.patch.object(zonaprop, "read") as leer,
        ):
            self.assertEqual(zonaprop.run("leer", perfil="Matías"), 1)  # sin abrir Chrome
            self.assertEqual(zonaprop.run("leer", perfil=""), 1)
            leer.assert_not_called()
        # volver a entrar la vuelve a conectar
        zonaprop.save(con, "Matías", LEIDOS)
        self.assertTrue(zonaprop.connected(con, "Matías"))


class GitHubFalso:
    """Lo mínimo de la API de GitHub para publicar (con lo pedido)."""

    def __init__(self, publicado=None):
        """publicado: el árbol de «publicado» (None si no hay)."""
        self.publicado, self.pedidos = publicado, []

    def call(self, method, path, body=None, **_kw):
        """Responde como GitHub (y anota el pedido)."""
        self.pedidos.append((method, path.split("?")[0], body))
        if method == "GET" and path.startswith("/git/trees/"):
            if self.publicado is None:
                raise GitHubError(404, "no hay")
            return self.publicado
        if path == "/git/blobs":
            return {"sha": f"blob{len(self.pedidos)}"}
        return {"sha": "nuevo"}


class PublicarTest(unittest.TestCase):
    """Publicar solo meta.json (al leer los favoritos) o todo."""

    def setUp(self):
        """Una base cualquiera (publicar se reemplaza)."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        db = Path(tmp) / "buscador.db"
        db.write_bytes(b"")
        patches = [
            mock.patch.object(estado, "DB_PATH", db),
            mock.patch.object(estado, "BLOB_PAUSE", 0),
            mock.patch.object(candado, "LOCKS", Path(tmp) / "candados"),
            mock.patch.object(estado.publicar, "publish_meta", side_effect=self.solo_meta),
            mock.patch.object(estado.publicar, "publish", side_effect=self.todo),
        ]
        for p in patches:
            self.enterContext(p)

    @staticmethod
    def solo_meta(out):
        """En lugar de publicar.publish_meta."""
        out.mkdir(parents=True)
        (out / "meta.json").write_text('{"zonaprop": {}}')
        return out

    @staticmethod
    def todo(out, _log, _actual=None, whole=True):  # noqa: ARG004
        """En lugar de publicar.publish."""
        out.mkdir(parents=True)
        for name in ("meta.json", "lista.json.gz", "fichas/00.json.gz"):
            (out / name).parent.mkdir(parents=True, exist_ok=True)
            (out / name).write_text(name)
        return ()

    def test_solo_meta_sobre_lo_publicado(self):
        """Sube meta.json y arma el árbol sobre el anterior."""
        gh = GitHubFalso({"sha": "arbol-viejo", "tree": [{"type": "blob", "sha": "x"}]})
        estado.publish(gh, lambda *_: None, only_meta=True)
        blobs = [p for p in gh.pedidos if p[1] == "/git/blobs"]
        tree = next(p[2] for p in gh.pedidos if p[1] == "/git/trees")
        self.assertEqual(len(blobs), 1)
        self.assertEqual(tree["base_tree"], "arbol-viejo")
        self.assertEqual([e["path"] for e in tree["tree"]], ["meta.json"])
        commit = next(p[2] for p in gh.pedidos if p[1] == "/git/commits")
        self.assertEqual(commit["parents"], [])  # sin historia, como siempre

    def test_saca_las_fotos_que_ya_no_van(self):
        """Con base_tree, las de los que dejaron de ser favoritos."""

        def con_fotos(out):
            (out / "fotos").mkdir(parents=True)
            (out / "fotos" / "ar-1.json.gz").write_bytes(b"1")
            return out

        paths = ("fotos/ar-1.json.gz", "fotos/zo-2.json.gz", "fichas/00.json.gz")
        gh = GitHubFalso(
            {"sha": "a", "tree": [{"type": "blob", "sha": p, "path": p} for p in paths]}
        )
        with mock.patch.object(estado.publicar, "publish_meta", side_effect=con_fotos):
            estado.publish(gh, lambda *_: None, only_meta=True)
        tree = next(p[2] for p in gh.pedidos if p[1] == "/git/trees")
        self.assertEqual(
            [(e["path"], bool(e["sha"])) for e in tree["tree"]],
            [(paths[0], True), (paths[1], False)],
        )

    def test_si_no_hay_nada_publicado_publica_todo(self):
        """La primera vez no hay sobre qué: va todo."""
        gh = GitHubFalso(None)
        estado.publish(gh, lambda *_: None, only_meta=True)
        tree = next(p[2] for p in gh.pedidos if p[1] == "/git/trees")
        self.assertNotIn("base_tree", tree)
        self.assertEqual(len(tree["tree"]), 3)
        # lo que ya está publicado (mismo sha) no se vuelve a subir
        meta = estado.publicar.blob_sha(b"meta.json")
        gh = GitHubFalso({"sha": "a", "tree": [{"type": "blob", "path": "m", "sha": meta}]})
        estado.publish(gh, lambda *_: None)
        self.assertEqual(len([p for p in gh.pedidos if p[1] == "/git/blobs"]), 2)


class DiagnosticoTest(unittest.TestCase):
    """El resumen del estado de la base."""

    def test_resumen(self):
        """Avisos, búsquedas, marcas y favoritos de Zonaprop."""
        con = base(self)
        dbm.upsert_list_item(con, 1, FAVORITOS[0], seg="Coghlan")
        zonaprop.add_missing(con, 1, FAVORITOS)
        con.execute(
            "INSERT INTO runs(started, finished, status, stats) VALUES(?, ?, 'ok', ?)",
            ("2026-12-19T09:00:00", "2026-12-19T09:20:00", '{"departamentos_nuevos": 12}'),
        )
        con.execute("INSERT INTO marks(profile, uid, fav, note) VALUES('Matías', 'zo:1', 1, 'x')")
        zonaprop.save(con, "Matías", LEIDOS)
        # uno que cambió dos veces y el aviso general de un edificio
        (uno, otro) = [r[0] for r in con.execute("SELECT uid FROM listings ORDER BY uid")]
        con.execute("UPDATE listings SET dirty=2 WHERE uid=?", (uno,))
        con.execute("UPDATE listings SET dirty=0, dev=1 WHERE uid=?", (otro,))
        with (
            mock.patch.object(diagnostico, "load_config", return_value={"precio_max_usd": 1}),
            mock.patch.object(zonaprop, "connected", return_value=True),
            mock.patch.object(zonaprop, "has_key", return_value=False),
        ):
            texto = "\n".join(diagnostico.report(con))
        self.assertIn("Zonaprop: 2 · 0 · 2 · 0", texto)  # 2 activos, 2 sin ficha
        self.assertIn(": 1 · avisos generales de emprendimientos, aparte: 1 · por nor", texto)
        self.assertIn("por normalizar: 1", texto)
        self.assertIn("#1 2026-12-19T09:00:00 · ok · 20 min · 12 nuevos", texto)
        self.assertIn("Matías: 1 · 1 · 0", texto)
        self.assertIn("Zonaprop (Matías): ok · 3 favoritos", texto)
        self.assertIn("Zonaprop: 1 sumados a la búsqueda · clave de la PC: no", texto)
        self.assertRegex(texto, r"^Programa .* · Python 3\.")


class PaginaFalsa:
    """Una pestaña de Chrome que responde lo que se le diga."""

    def __init__(self, respuestas):
        """respuestas: {función: [lo que devuelve cada vez, …]}."""
        self.respuestas, self.llamadas, self.url = respuestas, [], None

    async def goto(self, url, **_):
        """Va a una dirección."""
        self.url = url

    async def evaluate(self, js, args=None):
        """Corre una función de cuenta.js (o la de los favoritos)."""
        fn = next(
            k
            for k in self.respuestas
            if f"__JZ.{k}(" in js or (k == "favoritos" and "favorites" in js)
        )
        self.llamadas.append((fn, args))
        r = self.respuestas[fn].pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    async def close(self):
        """Cierra la pestaña."""


class ChromeFalso:
    """En lugar de scrape.Browser: una pestaña y nada más."""

    def __init__(self, pagina):
        """pagina: la PaginaFalsa."""
        self.ctx = mock.Mock(pages=[pagina])
        self.ctx.new_page = mock.AsyncMock(return_value=pagina)
        self.ctx.route = mock.AsyncMock()

    def __call__(self, *_a, **_k):
        """Como Browser(cfg, log, profile=…)."""
        return self

    async def __aenter__(self):
        """Abre el navegador."""
        return self

    async def __aexit__(self, *_):
        """Lo cierra."""


class EntrarSolaTest(Carpetas):
    """La sesión vencida y lo que manda la página."""

    def test_vuelve_a_entrar_con_lo_guardado(self):
        """Sin sesión: entra con el email y la contraseña, y lee."""
        pagina = PaginaFalsa(
            {"favoritos": [{"status": "sin-sesion"}, LEIDOS], "entrar": [{"estado": "ok"}]}
        )
        logs = []
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(pagina)):
            res = asyncio.run(zonaprop.read({}, logs.append, "Matías", ("m@x.com", "clave")))
        self.assertEqual((res["status"], res["login"]["estado"]), ("ok", "ok"))
        self.assertEqual(pagina.llamadas[1], ("entrar", ["m@x.com", "clave"]))
        self.assertIn("volvió a entrar sola", logs[0])
        self.assertNotIn("clave", " ".join(logs))  # (la contraseña nunca va al registro)
        # sin contraseña guardada no lo intenta
        pagina = PaginaFalsa({"favoritos": [{"status": "sin-sesion"}]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(pagina)):
            res = asyncio.run(zonaprop.read({}, logs.append, "Matías"))
        self.assertEqual((res["status"], "login" in res), ("sin-sesion", False))

    def test_guarda_solo_si_zonaprop_acepta(self):
        """Lo cifrado se abre, se prueba y recién ahí se guarda."""
        secretos.save(zonaprop.KEY_NAME, "Jacarandá", "privada")
        datos = {"perfil": "Camila", "email": "c@x.com", "password": "clave"}
        no = PaginaFalsa({"abrir": [datos], "entrar": [{"estado": "rechazada", "error": "Datos"}]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(no)):
            res = asyncio.run(zonaprop.store({}, print, "Camila", "cifrado"))
        self.assertEqual(res["login"]["estado"], "rechazada")
        self.assertEqual(no.llamadas[0], ("abrir", ["privada", "cifrado"]))
        self.assertIsNone(secretos.load("Zonaprop/Camila"))
        si = PaginaFalsa({"abrir": [datos], "entrar": [{"estado": "ok"}], "favoritos": [LEIDOS]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(si)):
            res = asyncio.run(zonaprop.store({}, print, "Camila", "cifrado"))
        self.assertEqual((res["status"], res["email"]), ("ok", "c@x.com"))
        self.assertEqual(secretos.load("Zonaprop/Camila"), ("c@x.com", "clave"))

    def test_lo_cifrado_tiene_que_ser_de_ese_perfil(self):
        """Ni de otro perfil, ni algo que no se puede abrir."""
        secretos.save(zonaprop.KEY_NAME, "Jacarandá", "privada")
        otro = PaginaFalsa({"abrir": [{"perfil": "Matías", "email": "m@x.com", "password": "x"}]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(otro)):
            res = asyncio.run(zonaprop.store({}, print, "Camila", "cifrado"))
        self.assertEqual(res, {"status": "error", "error": "los datos no son de este perfil"})
        roto = PaginaFalsa({"abrir": [ValueError("OperationError")]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(roto)):
            res = asyncio.run(zonaprop.store({}, print, "Camila", "cifrado"))
        self.assertIn("no pude descifrar", res["error"])
        secretos.delete(zonaprop.KEY_NAME)
        res = asyncio.run(zonaprop.store({}, print, "Camila", "cifrado"))
        self.assertIn("no tiene su clave", res["error"])


class PedidosTest(Carpetas):
    """Lo que se pide desde la página (python -m jacaranda zonaprop)."""

    def pedir(self, accion, perfil="Matías", clave=True, **hace):
        """Corre un pedido; hace: qué devuelve cada paso."""
        self.con = getattr(self, "con", None) or base(self)
        self.logs = []
        pasos = {k: mock.AsyncMock(side_effect=[v]) for k, v in hace.items()}
        pasos.setdefault("read", mock.AsyncMock(side_effect=AssertionError("no toca leer")))
        with (
            mock.patch.object(zonaprop.dbm, "connect", return_value=SinCerrar(self.con)),
            mock.patch.object(zonaprop, "Log", return_value=self.logs.append),
            mock.patch.object(zonaprop, "load_config", return_value={}),
            mock.patch.object(zonaprop, "has_key", return_value=clave),
            mock.patch.multiple(zonaprop, **pasos),
            mock.patch.dict("os.environ", {"JACARANDA_PERFIL": "", "JACARANDA_CUENTA": ""}),
        ):
            return zonaprop.run(accion, perfil)

    def cuenta(self, perfil="Matías"):
        """Lo guardado de esa cuenta."""
        return zonaprop._cuentas(self.con)[perfil]

    def test_entrar_a_mano(self):
        """En la ventana de Chrome, si no se cierra ni se demora."""
        self.assertEqual(self.pedir("entrar", login=LEIDOS), 0)
        self.assertEqual(self.cuenta()["estado"], "ok")
        self.assertIn("Zonaprop (Matías): 3 favoritos en la cuenta", self.logs)
        self.assertEqual(self.pedir("entrar", login={"status": "cerrada"}), 1)
        self.assertIn("Se cerró la ventana", self.logs[0])
        self.assertEqual(self.pedir("entrar", login={"status": "sin-sesion"}), 1)
        self.assertIn("a tiempo", self.logs[0])
        self.assertEqual(self.pedir("entrar", login=OSError("sin Chrome")), 1)
        self.assertIn("OSError: sin Chrome", self.cuenta()["error"])
        # (la última lista buena queda)
        self.assertEqual(len(self.cuenta()["favoritos"]), 3)

    def test_falta_algo(self):
        """Sin perfil o sin lo cifrado no se hace nada."""
        for accion in ("entrar", "guardar", "salir"):
            self.assertEqual(self.pedir(accion, perfil=""), 2)
        self.assertEqual(self.pedir("guardar"), 2)
        self.assertIn("No llegaron el email", self.logs[0])

    def test_guardar_y_que_no_la_acepte(self):
        """La primera vez no queda conectada, y se dice por qué."""
        no = {"status": "sin-sesion", "login": {"estado": "rechazada", "error": "Datos mal"}}
        with mock.patch.dict("os.environ", {"JACARANDA_CUENTA": "x"}):
            self.con = base(self)
            with (
                mock.patch.object(zonaprop.dbm, "connect", return_value=SinCerrar(self.con)),
                mock.patch.object(zonaprop, "Log", return_value=lambda *_: None),
                mock.patch.object(zonaprop, "load_config", return_value={}),
                mock.patch.object(zonaprop, "has_key", return_value=True),
                mock.patch.object(zonaprop, "store", new=mock.AsyncMock(return_value=no)),
            ):
                self.assertEqual(zonaprop.run("guardar", "Matías"), 1)
                self.assertEqual(self.cuenta()["estado"], "desconectada")
                self.assertEqual(self.cuenta()["intento"]["error"], "Datos mal")
                # ya conectada: sigue igual, con el intento anotado
                self.chrome("Matías")
                zonaprop.save(self.con, "Matías", LEIDOS)
                self.assertEqual(zonaprop.run("guardar", "Matías"), 1)
        self.assertEqual(self.cuenta()["estado"], "ok")
        self.assertEqual(self.cuenta()["intento"]["resultado"], "rechazada")

    def test_salir_y_la_clave(self):
        """Desconectar borra; la clave se prepara una vez."""
        self.pedir("entrar", login=LEIDOS)
        self.assertEqual(self.pedir("salir"), 0)
        self.assertEqual(self.cuenta()["estado"], "desconectada")
        self.assertEqual(self.pedir("clave"), 0)
        self.assertEqual(self.pedir("clave", clave=False, make_key={"kty": "RSA"}), 0)
        self.assertEqual(self.pedir("clave", clave=False, make_key=OSError("Chrome")), 1)
        self.assertIn("No pude preparar la clave de la PC (OSError: Chrome)", self.logs)

    def test_lo_que_queda_en_el_registro(self):
        """Cada cuenta, con lo que pasó (nunca la contraseña)."""
        fecha = "2026-12-24T09:00:00"
        rechazada = {"resultado": "rechazada", "fecha": fecha, "error": "Datos mal"}
        casos = [
            ({"estado": "ok", "favoritos": [1]}, "1 favorito en la cuenta"),
            ({"estado": "sin-sesion", "auto": rechazada}, "no aceptó el email y la contraseña"),
            (
                {"estado": "sin-sesion", "auto": {**rechazada, "fecha": "2026-12-01"}},
                "no hay sesi",
            ),
            ({"estado": "error", "error": "Timeout"}, "no pude leer los favoritos (Timeout)"),
        ]
        for data, dice in casos:
            logs = []
            zonaprop._report(logs.append, "Ana", {"fecha": fecha, **data})
            self.assertIn(dice, logs[0])

    def test_en_la_busqueda_un_error_no_la_frena(self):
        """Se anota en la cuenta y sigue con la otra."""
        con = base(self)
        for perfil in ("Camila", "Matías"):
            zonaprop.save(con, perfil, LEIDOS)
            self.chrome(perfil)
        logs, avance = [], mock.Mock()
        with (
            mock.patch.object(zonaprop, "make_key", side_effect=OSError("Chrome")),
            mock.patch.object(zonaprop, "read", side_effect=[TimeoutError("lento"), LEIDOS]),
            mock.patch.object(zonaprop, "has_key", return_value=False),
        ):
            asyncio.run(zonaprop.sync(con, 2, {}, logs.append, avance))
        texto = " ".join(logs)
        self.assertIn("no pude preparar la clave de la PC (OSError: Chrome)", texto)
        self.assertIn("no pude leer los favoritos (TimeoutError: lento)", texto)
        self.assertIn("3 favoritos en la cuenta", texto)
        self.assertEqual(avance.set.call_count, 2)


class PaginaLivianaTest(Carpetas):
    """Los favoritos se leen desde una página liviana del sitio."""

    def test_primero_la_liviana_y_si_falla_la_de_inicio(self):
        """La de inicio tarda varios segundos: solo si hace falta."""
        pagina = PaginaFalsa({"favoritos": [LEIDOS]})
        with mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(pagina)):
            res = asyncio.run(zonaprop.read({}, print, "Matías"))
        self.assertEqual((res["status"], pagina.url), ("ok", zonaprop.LIGHT))
        visitas = []

        class Contada(PaginaFalsa):
            async def goto(self, url, **_):
                visitas.append(url)

        pagina = Contada({"favoritos": [{"status": "error", "error": "challenge"}, LEIDOS]})
        with (
            mock.patch.object(zonaprop.scrape, "Browser", ChromeFalso(pagina)),
            mock.patch.object(zonaprop.asyncio, "sleep", new=mock.AsyncMock()),
        ):
            res = asyncio.run(zonaprop.read({}, print, "Matías"))
        self.assertEqual(res["status"], "ok")
        self.assertEqual(visitas, [zonaprop.LIGHT, zonaprop.HOME])


class DosTareasTest(Carpetas):
    """Con dos runners: la búsqueda y una tarea de Zonaprop a la vez."""

    def test_la_cuenta_no_se_abre_dos_veces(self):
        """La segunda espera; si tarda demasiado, avisa (BusyError)."""

        async def probar():
            async with zonaprop._lock("Matías", print):
                with self.assertRaises(candado.BusyError):
                    async with zonaprop._lock("Matías", print, wait=0.2):
                        pass
                async with zonaprop._lock("Camila", print, wait=0.2):
                    pass  # otra cuenta, sin esperar
            async with zonaprop._lock("Matías", print, wait=0.2):
                pass  # suelta: ahora sí

        asyncio.run(probar())

    def test_la_busqueda_saltea_la_cuenta_ocupada(self):
        """Si otra tarea la está leyendo, la búsqueda sigue."""
        con = base(self)
        secretos.save(zonaprop.KEY_NAME, "Jacarandá", "privada")
        dbm.meta_set(con, zonaprop.KEY_META, {"kty": "RSA"})
        zonaprop.save(con, "Matías", LEIDOS)
        zonaprop.save(con, "Camila", LEIDOS)
        self.chrome("Matías")
        self.chrome("Camila")
        antes = zonaprop._cuentas(con)["Matías"]["fecha"]
        leer = mock.AsyncMock(side_effect=[candado.BusyError("zonaprop-matias"), LEIDOS])
        logs = []
        with mock.patch.object(zonaprop, "read", new=leer):
            asyncio.run(zonaprop.sync(con, 2, {}, logs.append))
        self.assertEqual(leer.await_count, 2)
        self.assertEqual(leer.await_args_list[0].kwargs, {"wait": 20})
        self.assertEqual(zonaprop._cuentas(con)["Matías"]["fecha"], antes)  # sin tocar
        self.assertIn("la está leyendo otra tarea", " ".join(logs))

    def test_leer_ahora_aunque_haya_fallado_hace_poco(self):
        """A mano prueba la contraseña guardada igual."""
        con = base(self)
        secretos.save("Zonaprop/Matías", "m@x.com", "clave")
        zonaprop.save(con, "Matías", LEIDOS, guardada=True)
        data = {**zonaprop._cuentas(con)["Matías"]}
        data["auto"] = {"resultado": "error", "fecha": zonaprop.now_iso()}
        zonaprop._put(con, "Matías", data)
        leer = mock.AsyncMock(return_value=LEIDOS)
        with (
            mock.patch.object(zonaprop.dbm, "connect", return_value=SinCerrar(con)),
            mock.patch.object(zonaprop, "Log", return_value=lambda *_: None),
            mock.patch.object(zonaprop, "load_config", return_value={}),
            mock.patch.object(zonaprop, "has_key", return_value=True),
            mock.patch.object(zonaprop, "read", new=leer),
        ):
            self.assertEqual(zonaprop.run("leer", perfil="Matías"), 0)
            self.assertEqual(leer.await_args.args[3], ("m@x.com", "clave"))
            # la automática (todas las cuentas) respeta la espera
            data["auto"] = {"resultado": "error", "fecha": zonaprop.now_iso()}
            zonaprop._put(con, "Matías", data)
            self.assertEqual(zonaprop.run("leer", perfil=""), 0)
            self.assertIsNone(leer.await_args.args[3])
            # si la cuenta está ocupada, se dice por qué
            leer.side_effect = candado.BusyError("zonaprop-matias")
            self.assertEqual(zonaprop.run("leer", perfil="Matías"), 1)
        self.assertIn("otra tarea de la PC", zonaprop._cuentas(con)["Matías"]["error"])

    def test_publicar_espera_a_la_otra(self):
        """Publicar toma el candado «publicar»."""
        tomados = []

        @contextlib.contextmanager
        def anotar(name, **_):
            tomados.append(name)
            yield

        with (
            mock.patch.object(estado.candado, "lock", side_effect=anotar),
            mock.patch.object(estado, "DB_PATH", self.tmp / "buscador.db"),
            mock.patch.object(estado, "_publish", return_value=True) as publicar,
        ):
            (self.tmp / "buscador.db").write_bytes(b"")
            self.assertTrue(estado.publish(GitHubFalso(), print, only_meta=True))
        self.assertEqual(tomados, ["publicar"])
        publicar.assert_called_once()


class ProgramaZonapropTest(Carpetas):
    """La búsqueda automática pide leer los favoritos cada hora."""

    def test_cuales_toca_leer(self):
        """Las conectadas con la lectura vieja (y que pueden andar)."""
        ahora = programa.datetime(2026, 12, 21, 12, 0)
        hace = lambda m: (ahora - programa.timedelta(minutes=m)).isoformat()  # noqa: E731
        cuentas = {
            "vieja": {"estado": "ok", "fecha": hace(75)},
            "nueva": {"estado": "ok", "fecha": hace(20)},
            "vencida-sin-clave": {"estado": "sin-sesion", "fecha": hace(300)},
            "vencida-con-clave": {"estado": "sin-sesion", "guardada": True, "fecha": hace(300)},
            "rechazada": {
                "estado": "sin-sesion",
                "guardada": True,
                "fecha": hace(300),
                "auto": {"resultado": "rechazada"},
            },
            "con-error": {"estado": "error", "fecha": hace(61)},
            "sin-fecha": {"estado": "ok"},
        }
        self.assertEqual(
            programa.zonaprop_due(cuentas, ahora),
            ["vieja", "vencida-con-clave", "con-error", "sin-fecha"],
        )

    def test_la_pide_si_la_pc_esta_libre(self):
        """No si está buscando o ya hay una tarea de Zonaprop pedida."""
        con = base(self)
        zonaprop.save(con, "Matías", LEIDOS)
        self.chrome("Matías")
        data = {**zonaprop._cuentas(con)["Matías"], "fecha": "2026-01-01T09:00:00"}
        zonaprop._put(con, "Matías", data)

        class Corridas:
            def __init__(self, ocupado=None):
                self.ocupado, self.pedidos = ocupado, []

            def call(self, method, path, body=None, **_kw):
                self.pedidos.append((method, path, body))
                if method == "GET":
                    flujo = path.split("/")[3]
                    st = "in_progress" if flujo == self.ocupado else "completed"
                    return {"workflow_runs": [{"status": st}]}
                return None

        db = self.tmp / "buscador.db"
        db.write_bytes(b"")
        with (
            mock.patch.object(programa, "DB_PATH", db),
            mock.patch.object(programa.dbm, "connect", return_value=SinCerrar(con)),
        ):
            gh = Corridas()
            self.assertTrue(programa.zonaprop(gh, lambda *_: None))
            post = gh.pedidos[-1]
            self.assertEqual(post[1], "/actions/workflows/zonaprop.yml/dispatches")
            self.assertEqual(post[2]["inputs"], {"accion": "leer", "perfil": "", "cuenta": ""})
            for ocupado in ("buscar.yml", "zonaprop.yml"):
                gh = Corridas(ocupado)
                self.assertFalse(programa.zonaprop(gh, lambda *_: None))
                self.assertNotIn("POST", [m for m, *_ in gh.pedidos])
            # recién leída: nada
            zonaprop.save(con, "Matías", LEIDOS)
            gh = Corridas()
            self.assertFalse(programa.zonaprop(gh, lambda *_: None))
            self.assertEqual(gh.pedidos, [])


if __name__ == "__main__":
    unittest.main()
