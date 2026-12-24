"""Pruebas de los eventos (jacaranda/eventos.py) y del registro.

Lo que la PC anota de cada corrida es lo único que dice cómo salió de
verdad: si se pierde o se equivoca, la página de Estado también.
"""

import contextlib
import io
import json
import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from jacaranda import __main__ as comandos
from jacaranda import common, diagnostico, eventos
from jacaranda import db as dbm


class ConBase(unittest.TestCase):
    """Una base y una carpeta de registros nuevas."""

    def setUp(self):
        """Todo en una carpeta temporal."""
        self.dir = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for p in (
            mock.patch.object(dbm, "DB_PATH", self.dir / "buscador.db"),
            mock.patch.object(dbm, "_schema_ok", False),
            mock.patch.object(common, "LOGS", self.dir),
            mock.patch.dict(eventos.os.environ, GITHUB_RUN_ID="5", RUNNER_NAME="LA-PC"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.enterContext(p)

    def crear(self):
        """Crea la base vacía."""
        dbm.connect().close()

    def leer(self):
        """Los eventos, como los ve la página."""
        con = dbm.connect()
        try:
            return eventos.for_page(con)
        finally:
            con.close()


class EventosTest(ConBase):
    """Anotar cada corrida."""

    def test_se_completa_y_se_publica(self):
        """Empieza, suma lo que pasa y termina."""
        self.crear()
        with eventos.record("zonaprop") as evento:
            self.assertIsNone(self.leer()[0]["fin"])
            common.Log("zonaprop")("Zonaprop (Ana): 3 favoritos en la cuenta")
            eventos.note(algo=1)
            evento.result = "ok"
        (uno,) = self.leer()
        self.assertEqual((uno["corrida"], uno["tipo"], uno["pc"]), ("5", "zonaprop", "LA-PC"))
        self.assertEqual((uno["resultado"], uno["algo"]), ("ok", 1))
        self.assertIn("3 favoritos en la cuenta", uno["registro"][0])
        self.assertNotIn("avisos", uno)
        self.assertLessEqual(uno["inicio"], uno["fin"])
        datetime.fromisoformat(uno["inicio"])  # (con zona horaria)
        self.assertIsNotNone(datetime.fromisoformat(uno["fin"]).tzinfo)
        # lo de una corrida no pasa a la siguiente
        with eventos.record("programa"):
            pass
        self.assertNotIn("registro", self.leer()[0])

    def test_un_error_queda_anotado(self):
        """Y sigue de largo."""
        self.crear()
        with self.assertRaises(ZeroDivisionError), eventos.record("buscar"):
            _ = 1 / 0
        (uno,) = self.leer()
        self.assertEqual(uno["resultado"], "error")
        self.assertIsNotNone(uno["fin"])

    def test_sin_base_no_la_crea(self):
        """Una vacía haría que no se traiga la copia de GitHub."""
        with eventos.record("programa"):
            eventos.note("nada")
        self.assertFalse(dbm.DB_PATH.exists())

    def test_con_la_base_ocupada_sigue(self):
        """Anotar no frena a quien lo pide."""
        self.crear()
        ocupada = mock.patch.object(
            dbm, "connect", side_effect=sqlite3.OperationalError("database is locked")
        )
        with ocupada, eventos.record("programa"):
            eventos.note("nada")
        self.assertEqual(self.leer(), [])
        eventos.note("suelto")  # (sin una corrida, no hace nada)

    def test_se_guardan_90_dias(self):
        """Lo mismo que los registros."""
        self.crear()
        con = dbm.connect()
        for dias in (100, 80):
            hace = (common.now() - timedelta(days=dias)).isoformat()
            con.execute("INSERT INTO events(kind, started) VALUES('buscar', ?)", (hace,))
        con.commit()
        con.close()
        with eventos.record("programa"):
            pass
        self.assertEqual([e["tipo"] for e in self.leer()], ["programa", "buscar"])

    def test_las_busquedas_de_antes(self):
        """Las que ya estaban en la base también tienen resultado."""
        con = sqlite3.connect(dbm.DB_PATH)
        con.executescript(dbm.SCHEMA)
        con.execute("DROP TABLE events")
        con.execute(
            "INSERT INTO runs(started, finished, status) VALUES(?,?,'parcial')",
            ("2026-12-23T14:48:17", "2026-12-23T15:40:58"),
        )
        con.commit()
        con.close()
        (uno,) = self.leer()
        self.assertEqual((uno["corrida"], uno["resultado"]), (None, "parcial"))
        self.assertEqual(uno["inicio"], "2026-12-23T14:48:17-03:00")

    def test_la_version_del_programa(self):
        """El commit que bajó GitHub (en una rama, no se sabe)."""
        with mock.patch.object(common, "ROOT", self.dir):
            self.assertIsNone(eventos.version())
            (self.dir / ".git").mkdir()
            head = self.dir / ".git" / "HEAD"
            head.write_text("909885db0dee15a488bebe917c568ffb8a31cebe\n")
            self.assertEqual(eventos.version(), "909885d")
            head.write_text("ref: refs/heads/main\n")
            self.assertIsNone(eventos.version())


class RegistroTest(ConBase):
    """Qué renglones del registro cuentan algo que salió mal."""

    def setUp(self):
        """Sin nada de otra prueba."""
        super().setUp()
        common.Log.issues.clear()
        common.Log.recent.clear()

    def test_lo_que_salio_mal(self):
        """Renglones de verdad (los mensajes de cada módulo)."""
        log = common.Log()
        mal = [
            "Mercado Libre: Mercado Libre sigue frenando las consultas; 4 fichas quedan",
            "Mercado Libre: No hay conexión con Mercado Libre; lo que falta queda para la próxima",
            "Mercado Libre: 19.808 avisos (135 nuevos) — quedó incompleto: Recoleta p.18",
            "  (no pude actualizar el dólar: timeout)",
            "  ¡Ojo! Cabaprop: casi no llegan las fotos (3 % de 40 fichas). ¿Cambió su página?",
            "Zonaprop (Ana): no hay sesión abierta (o venció); para pasar los favoritos, volvé a",
            "No pude publicar los datos para la página: sin internet",
            "ERROR: columna",
        ]
        bien = [
            "  Se prueba de nuevo con 3 fichas que daban error",
            "  Cabaprop frenó las consultas. Espero 2 min y sigo más despacio (0.8/s).",
            "=== Listo (ok) en 12.2 min ===",
            "  Mercado Libre: 1 ficha sin leer (1 noinfo): https://x.test/1",
        ]
        for renglon in mal + bien:
            log(renglon)
        self.assertEqual([r.split(" ", 1)[1] for r in log.issues], [m.strip() for m in mal])

    def test_un_error_largo_se_acorta(self):
        """El principio y el final: qué falló y dónde."""
        largo = "ERROR X\n" + "\n".join(f"  File {i}" for i in range(50)) + "\nKeyError: 'a'"
        common.Log()(largo)
        corto = common.Log.issues[0].splitlines()
        self.assertEqual((len(corto), corto[-1]), (8, "KeyError: 'a'"))
        self.assertIn("ERROR X", corto[0])
        # el archivo lo tiene entero
        self.assertIn("File 25", next(self.dir.glob("*.log")).read_text("utf-8"))

    def test_no_crece_sin_fin(self):
        """Si falla todo, alcanza con los primeros."""
        for _ in range(100):
            common.Log()("ERROR")
        self.assertEqual(len(common.Log.issues), common.Log.MAX_ISSUES)


class ComandosTest(ConBase):
    """Lo que anota cada comando."""

    def programa(self, busca, favoritos):
        """Una revisión de la búsqueda automática."""

        def corre(_gh, _ajustes=None, log=print):
            log("Ya hubo una búsqueda: no hace falta otra.")
            return busca

        with (
            mock.patch.object(comandos.gh, "from_env", return_value=mock.Mock()),
            mock.patch.object(comandos.programa, "run", side_effect=corre),
            mock.patch.object(comandos.programa, "zonaprop", side_effect=[favoritos]),
        ):
            sale = comandos.main(["programa"])
        return sale, self.leer()[0]

    def test_la_busqueda_automatica(self):
        """Si no tocaba, si la pidió o si pidió los favoritos."""
        self.crear()
        sale, evento = self.programa(busca=False, favoritos=False)
        self.assertEqual((sale, evento["resultado"]), (0, "nada"))
        self.assertIn("no hace falta otra", evento["registro"][0])
        self.assertEqual(self.programa(True, None)[1]["resultado"], "busqueda")
        self.assertEqual(self.programa(False, True)[1]["resultado"], "zonaprop")
        sale, evento = self.programa(False, OSError("sin internet"))
        self.assertEqual((sale, evento["resultado"]), (0, "error"))
        self.assertIn("sin internet", evento["avisos"][0])

    def test_segun_como_sale(self):
        """Un comando que devuelve 1 no terminó bien."""
        self.crear()
        for codigo, resultado in ((0, "ok"), (1, "error")):
            with mock.patch.object(comandos.zonaprop, "run", return_value=codigo):
                self.assertEqual(comandos.main(["zonaprop", "leer"]), codigo)
            self.assertEqual(self.leer()[0]["resultado"], resultado)

    def test_un_error_de_cualquier_comando_va_al_archivo(self):
        """En la pantalla solo queda en GitHub."""
        roto = mock.patch.object(comandos.diagnostico, "run", side_effect=OSError("disco"))
        with roto:
            self.assertEqual(comandos.main(["diagnostico"]), 1)
        log = next(self.dir.glob("*-diagnostico.log")).read_text("utf-8")
        self.assertIn("Traceback", log)
        self.assertIn("OSError: disco", log)

    def test_el_diagnostico_se_guarda_para_publicarlo(self):
        """Con los errores de las fichas; si falla, no frena."""
        self.crear()
        con = dbm.connect()
        for i, error in enumerate(("noinfo", "noinfo", "baja")):
            con.execute(
                "INSERT INTO listings(uid, source, source_id, active, detail_error) "
                "VALUES(?, 'cabaprop', ?, 1, ?)",
                (f"ca:{i}", str(i), error),
            )
        dbm.meta_set(con, "ritmo_cabaprop", 0.8)
        con.commit()
        con.close()
        cfg = mock.patch.object(diagnostico, "load_config", return_value={"precio_max_usd": 1})
        with cfg, mock.patch.object(diagnostico, "DB_PATH", dbm.DB_PATH):
            diagnostico.save()
            salida = io.StringIO()
            with contextlib.redirect_stdout(salida):
                self.assertEqual(comandos.main(["diagnostico"]), 0)
        con = dbm.connect()
        guardado = dbm.meta_get(con, "diagnostico")
        con.close()
        texto = "\n".join(guardado["lineas"])
        self.assertIn("Error de ficha en Cabaprop: noinfo (2)", texto)
        self.assertNotIn("baja (", texto)
        self.assertIn("Cabaprop 0,8", texto)
        self.assertIn("GB libres", texto)
        self.assertIn("MB) · sana", texto)
        self.assertIn("Error de ficha en Cabaprop: noinfo (2)", salida.getvalue())
        json.dumps(guardado)  # (se publica como JSON)
        avisos = []
        with mock.patch.object(diagnostico, "report", side_effect=ValueError("x")):
            diagnostico.save(avisos.append)
        self.assertIn("no pude armar el diagnóstico", avisos[0])

    def test_la_copia_y_lo_publicado(self):
        """Cada pedido del flujo hace lo suyo (y sin token, nada)."""
        with (
            mock.patch.object(comandos.gh, "from_env", return_value="github") as cliente,
            mock.patch.object(comandos, "estado") as estado,
        ):
            self.assertEqual(comandos.main(["estado", "traer"]), 0)
            estado.traer.assert_called_once_with("github", mock.ANY)
            self.assertEqual(comandos.main(["estado", "guardar", "--cada-dias", "7"]), 0)
            estado.guardar.assert_called_once_with("github", mock.ANY, every_days=7)
            self.assertEqual(comandos.main(["estado", "publicar", "--solo-meta"]), 0)
            estado.publish.assert_called_once_with("github", mock.ANY, only_meta=True)
            cliente.return_value = None
            for pedido in (["estado", "traer"], ["programa"]):
                self.assertEqual(comandos.main(pedido), 2)
            self.assertEqual(estado.traer.call_count, 1)

    def test_sin_base(self):
        """Lo dice, y no la crea."""
        with mock.patch.object(diagnostico, "DB_PATH", dbm.DB_PATH):
            self.assertEqual(comandos.main(["diagnostico"]), 1)
        self.assertFalse(dbm.DB_PATH.exists())


if __name__ == "__main__":
    unittest.main()
