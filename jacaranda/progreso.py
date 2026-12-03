"""Progreso de la búsqueda para la página, publicado en GitHub.

Mientras corre, el estado (data/progreso.json) se copia a la rama
«progreso» del repositorio de datos cada unos segundos; la página lo lee
de ahí.
"""

import base64
import json
import os
import threading

from .gh import GitHubError

BRANCH = "progreso"
FILE = "progreso.json"
EVERY = 12  # segundos entre una copia y la siguiente (salvo cambios importantes)


class Publisher:
    """Copia el progreso a GitHub sin frenar la búsqueda."""

    def __init__(self, gh, log=print):
        """Prepara la rama: igual a la principal, sin historia."""
        self.gh, self.log = gh, log
        self.sha = None
        self.pending = None
        self.sent_once = False
        self.cv = threading.Condition()
        self._reset_branch()
        threading.Thread(target=self._loop, daemon=True).start()

    def _reset_branch(self):
        try:
            main = self.gh.call("GET", "/git/ref/heads/main")["object"]["sha"]
            try:
                self.gh.call("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": main, "force": True})
            except GitHubError:
                self.gh.call("POST", "/git/refs", {"ref": f"refs/heads/{BRANCH}", "sha": main})
        except Exception as e:
            self.log(f"  (no pude preparar la rama del progreso: {e})")

    def __call__(self, d):
        """Anota el estado nuevo; se publica en el próximo turno."""
        with self.cv:
            # la página reconoce de qué corrida es el avance
            self.pending = {**d, "corrida": os.environ.get("GITHUB_RUN_ID")}
            if d.get("state") != "corriendo" or not self.sent_once:
                self.cv.notify()

    def _loop(self):
        while True:
            with self.cv:
                self.cv.wait(timeout=EVERY)
                d, self.pending = self.pending, None
            if d is not None:
                self._send(d)

    def _send(self, d):
        raw = json.dumps(d, ensure_ascii=False).encode("utf-8")
        body = {"message": "Progreso", "content": base64.b64encode(raw).decode(), "branch": BRANCH}
        for _ in range(2):
            if self.sha:
                body["sha"] = self.sha
            try:
                self.sha = self.gh.call("PUT", f"/contents/{FILE}", body, timeout=20)["content"][
                    "sha"
                ]
                self.sent_once = True
                return
            except GitHubError as e:
                if e.status not in (409, 422):
                    return
                try:  # el archivo ya estaba: hace falta su sha
                    self.sha = self.gh.call("GET", f"/contents/{FILE}?ref={BRANCH}")["sha"]
                except Exception:
                    self.sha = None
            except Exception:
                return  # sin conexión: va en el próximo turno

    def flush(self):
        """Publica lo pendiente antes de terminar."""
        with self.cv:
            d, self.pending = self.pending, None
        if d is not None:
            self._send(d)
