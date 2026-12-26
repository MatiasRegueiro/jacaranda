"""Lo que comparten las pruebas: la base, los avisos y lo de mentira.

Una base vacía o con los avisos de tests/datos, los límites de unos
barrios, y GitHub y Chrome de mentira.
"""

import json
import sqlite3
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest import mock

from jacaranda import db as dbm
from jacaranda import geo
from jacaranda.gh import GitHubError
from jacaranda.normalizar import normalize

RAIZ = Path(__file__).resolve().parent.parent
DATOS = RAIZ / "tests" / "datos"


def leer_datos(nombre):
    """Un archivo de tests/datos."""
    return json.loads((DATOS / nombre).read_text("utf-8"))


# ----------------------------------------------------------------------
# La base
# ----------------------------------------------------------------------
# Cuatro avisos, uno por portal, de dos departamentos: {uid: grupo}
AVISOS = leer_datos("avisos.json")
GRUPOS = {
    "zo:59428722": "me:MLA1847954027",
    "me:MLA1847954027": "me:MLA1847954027",
    "ar:20436126": "ar:20436126",
    "ca:6aa315a33e6a16a1804ba38d": "ar:20436126",
}


def base_vacia(test=None, archivo=":memory:"):
    """Una base sin nada; con test, se cierra cuando termina."""
    con = sqlite3.connect(archivo)
    if test:
        test.addCleanup(con.close)
    con.row_factory = sqlite3.Row
    con.executescript(dbm.SCHEMA)
    return con


def base_con_avisos(test=None, archivo=":memory:"):
    """Una base con los cuatro avisos normalizados y agrupados."""
    con = base_vacia(test, archivo)
    hace = (dbm.now() - timedelta(days=3)).isoformat(timespec="seconds")
    for uid, a in AVISOS.items():
        n = normalize(a["source"], a["list"], a["detail"], 1450)
        con.execute(
            "INSERT INTO listings(uid, source, source_id, url, list_json, detail_json, "
            "detail_at, norm_json, cluster, first_seen, first_run) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,1)",
            (
                uid,
                a["source"],
                uid.split(":", 1)[1],
                a["list"]["url"],
                json.dumps(a["list"]),
                a["detail"] and json.dumps(a["detail"]),
                a["detail"] and hace,
                json.dumps(n),
                GRUPOS[uid],
                hace,
            ),
        )
    con.execute("INSERT INTO prices VALUES('zo:59428722', '2026-11-01', 75000, 'USD')")
    con.execute("INSERT INTO prices VALUES('zo:59428722', '2026-12-01', 69900, 'USD')")
    con.commit()
    return con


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


# ----------------------------------------------------------------------
# Los límites de los barrios
# ----------------------------------------------------------------------
def cuadrado(x0, y0, x1, y1):
    """Un polígono GeoJSON rectangular (lng, lat)."""
    ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
    return {"type": "Polygon", "coordinates": [ring]}


BARRIOS = {
    "PALERMO": cuadrado(-58.44, -34.59, -58.42, -34.57),
    "RECOLETA": cuadrado(-58.42, -34.59, -58.40, -34.57),
    "FLORES": cuadrado(-58.48, -34.64, -58.46, -34.62),
}
PARTIDOS = {"Vicente López": cuadrado(-58.50, -34.54, -58.46, -34.50)}


def indice():
    """Un geo.Index con los límites inventados."""
    barrios = [{"properties": {"nombre": k}, "geometry": g} for k, g in BARRIOS.items()]
    partidos = [{"properties": {"nam": k}, "geometry": g} for k, g in PARTIDOS.items()]
    with (
        tempfile.TemporaryDirectory() as carpeta,
        mock.patch.object(geo, "GEO_DIR", Path(carpeta)),
    ):
        geo.save("barrios", json.dumps({"features": barrios}))
        geo.save("partidos", json.dumps({"features": partidos}))
        return geo.Index()


# ----------------------------------------------------------------------
# GitHub y Chrome, de mentira
# ----------------------------------------------------------------------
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


class GitHubPublicado(GitHubFalso):
    """Lo mínimo de la API de GitHub para publicar."""

    def __init__(self, publicado=None):
        """publicado: el árbol de «publicado» (None si no hay)."""
        super().__init__(self.responde)
        self.publicado = publicado

    def responde(self, method, path, _body):
        """Lo que contesta GitHub."""
        if method == "GET" and path.startswith("/git/trees/"):
            return self.publicado or GitHubError(404, "no hay")
        if path == "/git/blobs":
            return {"sha": f"blob{len(self.pedidos)}"}
        return {"sha": "nuevo"}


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
