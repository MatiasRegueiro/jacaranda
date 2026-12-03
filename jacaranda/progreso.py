"""Progreso de la búsqueda para la página, publicado en GitHub.

Mientras corre en GitHub Actions, el estado (data/progreso.json) se
copia a la rama «progreso» del repositorio de datos cada unos segundos;
la página lo lee de ahí. Usa el token de la corrida (GITHUB_TOKEN), que
solo sirve para ese repositorio y vence al terminar.
"""

import base64
import json
import os
import threading
import time
import urllib.error
import urllib.request

API = "https://api.github.com"
BRANCH = "progreso"
FILE = "progreso.json"
EVERY = 12  # segundos entre una copia y la siguiente (salvo cambios importantes)


class Publisher:
    """Copia el progreso a GitHub sin frenar la búsqueda."""

    def __init__(self, repo, token, log=print):
        """Prepara la rama: igual a la principal, sin historia."""
        self.repo, self.token, self.log = repo, token, log
        self.sha = None
        self.pending = None
        self.last = 0.0
        self.cv = threading.Condition()
        self._reset_branch()
        threading.Thread(target=self._loop, daemon=True).start()

    def _request(self, method, path, body=None):
        """Pedido a la API de GitHub."""
        req = urllib.request.Request(  # noqa: S310  # nosec B310
            f"{API}/repos/{self.repo}{path}",
            data=None if body is None else json.dumps(body).encode("utf-8"),
            method=method,
            headers={
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {self.token}",
                "X-GitHub-Api-Version": "2022-11-28",
                "Content-Type": "application/json",
                "User-Agent": "Jacaranda",
            },
        )
        with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310  # nosec B310
            return json.loads(r.read() or b"null")

    def _reset_branch(self):
        try:
            main = self._request("GET", "/git/ref/heads/main")["object"]["sha"]
            try:
                self._request("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": main, "force": True})
            except urllib.error.HTTPError:
                self._request("POST", "/git/refs", {"ref": f"refs/heads/{BRANCH}", "sha": main})
        except Exception as e:
            self.log(f"  (no pude preparar la rama del progreso: {e})")

    def __call__(self, d):
        """Anota el estado nuevo; se publica en el próximo turno."""
        with self.cv:
            # la página reconoce de qué corrida es el avance
            self.pending = {**d, "corrida": os.environ.get("GITHUB_RUN_ID")}
            urgent = d.get("state") != "corriendo" or not self.last
            if urgent:
                self.cv.notify()

    def _loop(self):
        while True:
            with self.cv:
                self.cv.wait(timeout=EVERY)
                d, self.pending = self.pending, None
            if d is not None:
                self._send(d)

    def _send(self, d):
        content = base64.b64encode(json.dumps(d, ensure_ascii=False).encode("utf-8")).decode()
        body = {"message": "Progreso", "content": content, "branch": BRANCH}
        for _ in range(2):
            if self.sha:
                body["sha"] = self.sha
            try:
                res = self._request("PUT", f"/contents/{FILE}", body)
                self.sha = res["content"]["sha"]
                self.last = time.monotonic()
                return
            except urllib.error.HTTPError as e:
                if e.code not in (409, 422):
                    break
                try:  # el archivo ya estaba: hace falta su sha
                    self.sha = self._request("GET", f"/contents/{FILE}?ref={BRANCH}")["sha"]
                except Exception:
                    self.sha = None
            except Exception:
                break  # sin conexión: va en el próximo turno

    def flush(self):
        """Publica lo pendiente antes de terminar."""
        with self.cv:
            d, self.pending = self.pending, None
        if d is not None:
            self._send(d)


def from_env(log=print):
    """El publicador, si corre en GitHub Actions (si no, None)."""
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    return Publisher(repo, token, log) if repo and token else None
