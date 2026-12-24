"""Pruebas de seguridad: lo que entra de afuera y lo que no se publica.

- Solo se abren direcciones https, con el certificado verificado y un
  tope de tamaño (jacaranda/common.py).
- Una planilla de la Ciudad demasiado grande no se lee entera
  (jacaranda/historia.py).
- Lo que guarda la PC (la base, los secretos, los registros) no va al
  repositorio (.gitignore), y los secretos no quedan a la vista.
"""

import io
import re
import ssl
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from jacaranda import common, historia, secretos
from jacaranda.ventana import WINDOWS

ROOT = Path(__file__).resolve().parent.parent


class DireccionesTest(unittest.TestCase):
    """Lo que se baja de internet."""

    def test_solo_https(self):
        """Ni http, ni archivos locales, ni otros esquemas."""
        for url in (
            "http://dolarapi.com/v1/dolares/bolsa",
            "file:///etc/passwd",
            "ftp://x.com/a",
            "javascript:alert(1)",
            "//sin-esquema.com",
        ):
            with self.assertRaises(ValueError, msg=url):
                common.open_url(url)

    def test_con_certificado_y_quien_pide(self):
        """Se verifica el certificado y se dice quién pide."""
        with mock.patch.object(common.urllib.request, "urlopen") as abrir:
            common.open_url("https://api.bcra.gob.ar/x", headers={"Accept": "application/json"})
        req, ctx = abrir.call_args.args[0], abrir.call_args.kwargs["context"]
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)
        self.assertEqual(req.get_header("User-agent"), common.USER_AGENT)
        self.assertEqual(req.get_header("Accept"), "application/json")

    def test_tope_de_tamano(self):
        """Una respuesta más grande que el tope no se acepta."""
        respuesta = mock.MagicMock()
        respuesta.__enter__.return_value.read = lambda n: b"x" * min(n, 11)
        with mock.patch.object(common, "open_url", return_value=respuesta):
            self.assertEqual(common.read_url("https://a.com", max_bytes=11), b"x" * 11)
            with self.assertRaises(ValueError):
                common.read_url("https://a.com", max_bytes=10)


class PlanillasTest(unittest.TestCase):
    """Las planillas de la Ciudad (un zip con XML)."""

    def test_una_hoja_enorme_no_se_lee(self):
        """El tope es del tamaño ya descomprimido."""
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("xl/worksheets/sheet1.xml", "<a/>" + " " * 2000)
        with mock.patch.object(historia, "MAX_XML", 1000), self.assertRaises(ValueError):
            historia.read_xlsx(out.getvalue())

    def test_sin_entidades_externas(self):
        """Un XML que pide un archivo de la PC no lo trae."""
        with tempfile.TemporaryDirectory() as tmp:
            privado = Path(tmp) / "privado.txt"
            privado.write_text("SECRETO-123")
            xml = (
                f'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "{privado.as_uri()}">]>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&e;</t></is></c></row>'
                "</sheetData></worksheet>"
            )
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as z:
                z.writestr("xl/worksheets/sheet1.xml", xml)
            try:
                rows = historia.read_xlsx(out.getvalue())
            except Exception:
                return  # (también vale que no lo acepte)
            self.assertNotIn("SECRETO-123", str(rows))


class RepositorioTest(unittest.TestCase):
    """Lo que no va al repositorio público."""

    def test_los_datos_de_la_pc_no_se_suben(self):
        """La base, los secretos y los registros viven en data/."""
        ignorados = (ROOT / ".gitignore").read_text().split()
        self.assertIn("/data/", ignorados)
        self.assertIn("/datos/", ignorados)
        for ruta in (common.DB_PATH, common.LOGS, secretos.FILE, common.BROWSER_PROFILE):
            if "JACARANDA_DATA" not in common.os.environ:
                self.assertTrue(ruta.is_relative_to(ROOT / "data"), ruta)

    @unittest.skipIf(WINDOWS, "en Windows no van a un archivo")
    def test_los_secretos_no_quedan_a_la_vista(self):
        """Fuera de Windows: un archivo que solo lee su dueño."""
        with tempfile.TemporaryDirectory() as tmp:
            archivo = Path(tmp) / "secretos.json"
            with mock.patch.object(secretos, "FILE", archivo):
                secretos.save("Prueba/clave", "alguien@x.com", "una-clave-secreta")
                self.assertEqual(archivo.stat().st_mode & 0o077, 0)
                self.assertNotIn("una-clave-secreta", archivo.read_text())
                self.assertEqual(secretos.load("Prueba/clave")[1], "una-clave-secreta")

    def test_nada_parecido_a_un_token_en_el_codigo(self):
        """Ningún token de GitHub ni clave privada en el código."""
        sospechosos = ("ghp_", "github_pat_1", "-----BEGIN", "AKIA")
        for path in [*ROOT.glob("jacaranda/*.*"), *ROOT.glob("docs/**/*.js"), *ROOT.glob("*.md")]:
            texto = path.read_text("utf-8", errors="ignore")
            for s in sospechosos:
                self.assertNotIn(s, texto, f"{s} en {path.relative_to(ROOT)}")


class DependenciasTest(unittest.TestCase):
    """Versiones fijas: lo que se instala es lo que se revisó."""

    def test_paquetes_con_version_y_hash(self):
        """Cada paquete de Python, con su versión exacta y su hash."""
        for name in ("requirements.txt", "requirements-dev.txt"):
            texto = (ROOT / name).read_text(encoding="utf-8")
            bloques = re.split(r"\n(?=[a-z0-9])", texto.split("\n", 2)[2].strip())
            self.assertTrue(bloques, name)
            for b in bloques:
                self.assertRegex(b, r"^[a-z0-9._-]+==[\w.]+ ", f"{name}: {b[:40]}")
                self.assertIn("--hash=sha256:", b, f"{name}: {b[:40]}")

    def test_acciones_por_su_commit(self):
        """Las acciones de GitHub, por su commit (no por etiqueta)."""
        for wf in (ROOT / ".github" / "workflows").glob("*.yml"):
            for uso in re.findall(r"uses:\s*(\S+)", wf.read_text(encoding="utf-8")):
                self.assertRegex(uso, r"@[0-9a-f]{40}$", f"{wf.name}: {uso}")

    def test_sin_pip_para_instalar(self):
        """Se instala con uv (pip queda solo si en la PC falta uv)."""
        revisar = (ROOT / ".github" / "workflows" / "revisar.yml").read_text(encoding="utf-8")
        self.assertNotIn("pip install", revisar)
        self.assertIn("uv pip sync --require-hashes", revisar)
        ps1 = (ROOT / "instalar" / "python.ps1").read_text(encoding="utf-8-sig")
        self.assertIn("& $Uv pip install -q", ps1)
        self.assertEqual(ps1.count("-m pip install"), 1)  # (la de repuesto)


if __name__ == "__main__":
    unittest.main()
