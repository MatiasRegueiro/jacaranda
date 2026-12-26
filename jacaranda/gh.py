"""Cliente mínimo de la API de GitHub para la búsqueda.

Usa el token de la corrida de GitHub Actions (GITHUB_TOKEN), que solo
sirve para el repositorio de datos y vence al terminar la corrida.
"""

import http.client
import json
import os
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://api.github.com"
UPLOADS = "https://uploads.github.com"
# Segundos que se esperan antes de volver a pedir algo que falló de paso
# (con "rate limit", GitHub pide al menos un minuto)
WAITS = (2, 8, 20)
RATE_WAIT = 60


class GitHubError(Exception):
    """GitHub respondió con un error."""

    def __init__(self, status, message):
        """Guarda el código y el mensaje de GitHub."""
        super().__init__(f"GitHub respondió {status}: {message}")
        self.status = status


def _wait_for(error, wait):
    """Cuánto esperar para repetir el pedido, o None si no es de paso.

    Son de paso la red, los 5xx y los pedidos que GitHub cortó por
    tiempo (los contesta con un 422: "your request timed out").
    """
    if not isinstance(error, GitHubError):
        return wait if isinstance(error, (OSError, http.client.HTTPException)) else None
    text = str(error).lower()
    if error.status in (403, 429) and "rate limit" in text:
        return max(wait, RATE_WAIT)
    return wait if error.status >= 500 or "timed out" in text else None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Sin redirecciones: la descarga va a otro sitio, sin el token."""

    def redirect_request(self, *_args, **_kwargs):
        return None


class GitHub:
    """Pedidos a la API de GitHub para un repositorio."""

    def __init__(self, repo, token):
        """Repositorio ("dueño/nombre") y token."""
        self.repo, self.token = repo, token
        self.retries = 0  # cuántos pedidos hubo que repetir

    def _headers(self, extra=None):
        return {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {self.token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Jacaranda",
            **(extra or {}),
        }

    def _open(self, url, method="GET", data=None, headers=None, timeout=60, follow=True):
        if not url.startswith(("https://api.github.com/", "https://uploads.github.com/")):
            raise ValueError(f"Dirección no permitida: {url}")
        req = urllib.request.Request(  # noqa: S310  # nosec B310
            url, data=data, method=method, headers=self._headers(headers)
        )
        opener = (
            urllib.request.build_opener() if follow else urllib.request.build_opener(_NoRedirect)
        )
        try:
            return opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            if not follow and e.code in (301, 302, 303, 307, 308):
                return e  # la redirección: la dirección está en Location
            try:
                msg = json.loads(e.read() or b"{}").get("message", "")
            except ValueError:
                msg = ""
            raise GitHubError(e.code, msg or e.reason) from None

    def call(self, method, path, body=None, timeout=60, waits=WAITS):
        """Pedido con cuerpo y respuesta en JSON (path: "/git/refs").

        waits: cuánto esperar antes de cada reintento, si falla de paso
        (vacío: sin reintentos).
        """
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"Content-Type": "application/json"} if data is not None else None
        url = f"{API}/repos/{self.repo}{path}"
        for wait in (*waits, None):
            try:
                with self._open(url, method, data, headers, timeout) as r:
                    raw = r.read()
                return json.loads(raw) if raw else None
            except (GitHubError, OSError, http.client.HTTPException) as e:
                pause = None if wait is None else _wait_for(e, wait)
                if pause is None:
                    raise
                self.retries += 1
                time.sleep(pause)
        raise AssertionError  # (el último intento devuelve o falla)

    def upload_asset(self, release_id, name, path):
        """Sube un archivo a una versión (Releases)."""
        q = urllib.parse.urlencode({"name": name})
        url = f"{UPLOADS}/repos/{self.repo}/releases/{int(release_id)}/assets?{q}"
        size = Path(path).stat().st_size
        headers = {"Content-Type": "application/gzip", "Content-Length": str(size)}
        with Path(path).open("rb") as f, self._open(url, "POST", f, headers, timeout=1800) as r:
            return json.loads(r.read())

    def download_asset(self, asset_id, dest):
        """Baja un archivo de una versión (Releases) a dest."""
        url = f"{API}/repos/{self.repo}/releases/assets/{int(asset_id)}"
        r = self._open(url, headers={"Accept": "application/octet-stream"}, follow=False)
        location = r.headers.get("Location")
        r.close()
        if not location or urllib.parse.urlsplit(location).scheme != "https":
            raise GitHubError(0, "GitHub no dio la dirección de descarga")
        # la dirección firmada ya autoriza: el token no va a otro sitio
        req = urllib.request.Request(location, headers={"User-Agent": "Jacaranda"})  # noqa: S310  # nosec B310
        with urllib.request.urlopen(req, timeout=1800) as src, Path(dest).open("wb") as out:  # noqa: S310  # nosec B310
            shutil.copyfileobj(src, out, 1 << 20)


def from_env():
    """El cliente del repositorio de la corrida (o None, afuera)."""
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    return GitHub(repo, token) if repo and token else None
