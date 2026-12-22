"""Pruebas de los candados entre procesos (jacaranda/candado.py).

Con dos runners en la PC, la búsqueda y una tarea de Zonaprop pueden
correr a la vez: el candado tiene que valer entre procesos distintos y
soltarse solo si el proceso que lo tenía termina de golpe.
"""

import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from jacaranda import candado

ROOT = Path(__file__).resolve().parent.parent

# toma el candado «prueba», avisa por la salida y espera
TOMAR = """
import sys, time
from jacaranda import candado
with candado.lock("prueba", wait=5):
    print("tomado", flush=True)
    time.sleep(float(sys.argv[1]))
"""


class CandadoTest(unittest.TestCase):
    """Un candado por nombre, para toda la PC."""

    def setUp(self):
        """Los candados, en una carpeta temporal."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        p = mock.patch.object(candado, "LOCKS", self.dir / "candados")
        p.start()
        self.addCleanup(p.stop)

    def otro_proceso(self, segundos):
        """Otro proceso que toma el candado (vuelve cuando lo tiene)."""
        env = {**os.environ, "JACARANDA_DATA": str(self.dir), "PYTHONPATH": str(ROOT)}
        proc = subprocess.Popen(  # noqa: S603 (este mismo Python, con código fijo)
            [sys.executable, "-c", TOMAR, str(segundos)],
            stdout=subprocess.PIPE,
            text=True,
            env=env,
        )
        for limpiar in (proc.stdout.close, proc.wait, proc.kill):  # (al revés: kill primero)
            self.addCleanup(limpiar)
        self.assertEqual(proc.stdout.readline().strip(), "tomado")
        return proc

    def test_espera_al_otro_proceso(self):
        """Mientras el otro lo tiene, espera; después lo toma."""
        proc = self.otro_proceso(1.0)
        with self.assertRaises(candado.BusyError), candado.lock("prueba", wait=0.2):
            pass
        t0 = time.monotonic()
        avisos = []
        with candado.lock("prueba", wait=10, log=avisos.append, why="otra cosa"):
            self.assertGreater(time.monotonic() - t0, 0.3)
        self.assertEqual(len(avisos), 1)  # (una sola vez, no cada medio segundo)
        proc.wait(5)

    def test_si_el_otro_se_corta_queda_libre(self):
        """Un proceso que termina de golpe no lo deja trabado."""
        proc = self.otro_proceso(60)
        proc.kill()
        proc.wait(5)
        with candado.lock("prueba", wait=2):
            pass

    def test_nombres_distintos_no_se_esperan(self):
        """Cada cuenta tiene el suyo (con el nombre como carpeta)."""
        with candado.lock("zonaprop-Matías", wait=0.2), candado.lock("zonaprop-Camila", wait=0.2):
            pass
        nombres = sorted(p.name for p in (self.dir / "candados").iterdir())
        self.assertEqual(nombres, ["zonaprop-camila.lock", "zonaprop-matias.lock"])


if __name__ == "__main__":
    unittest.main()
