"""La ventana del navegador que usa la búsqueda no se ve (en Windows).

Abre Chrome de verdad: corre en GitHub, en una máquina con Windows, con
JACARANDA_NAVEGADOR=chrome.
"""

import asyncio
import ctypes
import os
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

from jacaranda import scrape, ventana

WM_CLOSE = 0x10
CLASES = ("Chrome_WidgetWin", "ConsoleWindowClass", "CASCADIA_HOSTING")


def a_la_vista():
    """Las ventanas que ve una persona: {ventana: (clase, título)}."""
    wintypes, user32 = ventana.wintypes, ctypes.windll.user32
    hay = {}

    def cada_una(hwnd, _):
        donde, opacidad = wintypes.RECT(), wintypes.BYTE(-1)
        user32.GetWindowRect(hwnd, ctypes.byref(donde))
        user32.GetLayeredWindowAttributes(hwnd, None, ctypes.byref(opacidad), None)
        clase, titulo = (ctypes.create_unicode_buffer(80) for _ in range(2))
        user32.GetClassNameW(hwnd, clase, 80)
        user32.GetWindowTextW(hwnd, titulo, 80)
        en_pantalla = donde.right > 0 and donde.bottom > 0 and donde.right > donde.left
        if (
            user32.IsWindowVisible(hwnd)
            and en_pantalla
            and opacidad.value
            and clase.value.startswith(CLASES)
        ):
            hay[hwnd] = (clase.value, titulo.value)
        return True

    user32.EnumWindows(ventana._ENUM(cada_una), 0)
    return hay


@unittest.skipUnless(
    ventana.WINDOWS and os.environ.get("JACARANDA_NAVEGADOR") == "chrome", "solo en Windows"
)
class VentanaTest(unittest.TestCase):
    """Lo que se ve en la pantalla mientras busca."""

    def setUp(self):
        """Mira la pantalla cada pocos milisegundos."""
        self.carpeta = Path(
            self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))
        )
        self.vistas, self.listo = {}, threading.Event()

    def mirar(self, antes):
        """Anota las ventanas que no estaban."""
        while not self.listo.is_set():
            for hwnd, que in a_la_vista().items():
                if hwnd not in antes:
                    self.vistas[hwnd] = que
            time.sleep(0.003)

    async def buscar(self):
        """Abre Chrome y pestañas, como una búsqueda."""
        for _ in range(2):
            async with scrape.Browser({}, print, profile=self.carpeta / "busqueda") as br:
                for _ in range(3):
                    pagina = await br.ctx.new_page()
                    await pagina.goto("data:text/html,<title>portal</title>hola")
                    await asyncio.sleep(1.5)
                donde = await pagina.evaluate("[screenX, screenY]")
        return donde

    def test_no_se_ve_nada(self):
        """Ni al abrir, ni con cada pestaña; y el Chrome propio, sí."""
        # el de la persona: no lo abre este proceso
        perfil = self.carpeta / "propio"
        abrir = ["cmd", "/c", "start", "", "chrome", "--no-first-run"]
        subprocess.run([*abrir, f"--user-data-dir={perfil}", "about:blank"], check=True)  # noqa: S603
        fin = time.monotonic() + 60
        while time.monotonic() < fin:
            propio = {h for h, (c, _) in a_la_vista().items() if c.startswith("Chrome")}
            if propio:
                break
            time.sleep(0.5)
        self.assertTrue(propio, "no abrió el Chrome de la persona")
        for hwnd in propio:  # (al final se cierra)
            self.addCleanup(ctypes.windll.user32.PostMessageW, hwnd, WM_CLOSE, 0, 0)
        time.sleep(3)
        antes = a_la_vista()
        hilo = threading.Thread(target=self.mirar, args=(antes,))
        hilo.start()
        try:
            donde = asyncio.run(self.buscar())
        finally:
            self.listo.set()
            hilo.join()
        self.assertEqual(self.vistas, {})
        self.assertLessEqual(propio, set(a_la_vista()))
        # la página del portal no ve nada raro
        self.assertGreaterEqual(min(donde), 0)


if __name__ == "__main__":
    unittest.main()
