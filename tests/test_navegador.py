"""La página en un navegador de verdad, con datos inventados.

Arma lo publicado con publicar.py (los avisos de tests/datos, repetidos
con otros números y precios hasta tener unos cientos), sirve docs/ en
este equipo y contesta lo que la página le pide a GitHub con esos
datos. Entra con un usuario de prueba y recorre lo principal: la lista,
el detalle, los filtros, el mapa, los ajustes y el celular; falla si la
página da algún error.

Necesita Chromium para Playwright: corre solo con
JACARANDA_NAVEGADOR=1 (en GitHub, en el paso «Página en el navegador»;
antes, python -m patchright install chromium).
"""

import asyncio
import base64
import copy
import functools
import gzip
import hashlib
import http.server
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from test_pagina import base

from jacaranda import alturas, capas, fotos, geo, palabras, publicar, scrape
from jacaranda import db as dbm

# el de la búsqueda (patchright) o, con JACARANDA_NAVEGADOR=playwright,
# el común
PATCHRIGHT = os.environ.get("JACARANDA_NAVEGADOR") != "playwright"
if PATCHRIGHT:
    from patchright.async_api import async_playwright
    from patchright.sync_api import sync_playwright
else:
    from playwright.async_api import async_playwright
    from playwright.sync_api import sync_playwright


def ev(pg, expresion):
    """Evalúa en la página (patchright, si no, lo hace aparte).

    Patchright corre lo evaluado en un contexto aislado (para que los
    portales no lo noten): así no vería S, WZ ni las funciones.
    """
    if PATCHRIGHT:
        return pg.evaluate(expresion, isolated_context=False)
    return pg.evaluate(expresion)


RAIZ = Path(__file__).resolve().parent.parent
ACA = timezone(timedelta(hours=-3))  # (Windows no trae los nombres de los husos)
REPO = "MatiasRegueiro/jacaranda-datos"
SITIO = "MatiasRegueiro/jacaranda"
CLAVE = "una frase de prueba"
COPIAS = 80  # cada uno de los departamentos de prueba, repetido


# Lo que está mal en una página: más ancha que la pantalla, botones y
# campos sin nombre (para los lectores de pantalla), imágenes sin alt,
# id repetidos, y títulos que saltean un nivel
REVISAR_PAGINA = """(() => {
  const mal = [], ancho = document.documentElement;
  if (ancho.scrollWidth > ancho.clientWidth) mal.push(`mide ${ancho.scrollWidth} de ancho`);
  const seVe = e => e.checkVisibility({ visibilityProperty: true });
  const que = e => e.outerHTML.slice(0, 120);
  const nombre = e => [
    e.ariaLabel, e.title, e.textContent, e.placeholder, e.querySelector?.('img')?.alt,
    ...[...(e.labels ?? [])].map(l => l.textContent),
    ...(e.getAttribute('aria-labelledby') ?? '').split(' ')
      .map(id => id && document.getElementById(id)?.textContent),
  ].some(t => t?.trim());
  for (const e of document.querySelectorAll('button, a[href], input, select, textarea, summary'))
    if (e.type !== 'hidden' && !e.closest('[role=img]') && seVe(e) && !nombre(e))
      mal.push('sin nombre: ' + que(e));
  for (const e of document.querySelectorAll('img:not([alt])')) mal.push('sin alt: ' + que(e));
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
  const repetidos = new Set(ids.filter((v, i) => ids.indexOf(v) !== i));
  mal.push(...[...repetidos].map(id => 'id repetido: ' + id));
  let antes = 0;
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5')) {
    if (!seVe(h)) continue;
    const n = +h.tagName[1];
    if (n > antes + 1) mal.push(`de h${antes} a: ` + que(h));
    antes = n;
  }
  return mal;
})()"""

# Lo que se ve cortado: se sale por un costado de algo que recorta (una
# ventana, por ejemplo). Los textos que terminan en "…" no cuentan.
CORTADO = """(() => {
  const mal = [], modo = { visibilityProperty: true, opacityProperty: true };
  const seVe = e => e.checkVisibility(modo);
  const mirar = 'button, a, input, select, p, li, h2, h3, h4, label';
  for (const e of document.querySelectorAll(mirar)) {
    const r = e.getBoundingClientRect();
    if (!r.width || !seVe(e)) continue;
    if (e.closest('svg, .sr, #map, [inert]')) continue;
    for (let p = e.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p), q = p.getBoundingClientRect();
      if (s.textOverflow === 'ellipsis' || s.scrollbarWidth === 'none') break;  // (se desliza)
      if (s.overflowX !== 'visible' && (r.right > q.right + 1 || r.left < q.left - 1)) {
        mal.push(`${e.outerHTML.slice(0, 90)} en ${p.id || p.className}`);
        break;
      }
    }
    if (r.right > innerWidth + 1 || r.left < -1) mal.push('afuera: ' + e.outerHTML.slice(0, 90));
  }
  return mal;
})()"""


# Botones, casilleros y enlaces sueltos demasiado chicos para tocarlos
# (los que están en medio de un texto no cuentan)
CHICOS = """(min => [...document.querySelectorAll('button, a[href], select, summary, input')]
  .filter(e => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !e.checkVisibility({ visibilityProperty: true })) return false;
    if (e.closest('.sr, .pub-saltar, svg, .maplibregl-ctrl-attrib, .place')) return false;
    if (e.matches('input') && e.closest('label')) return false;
    if (s.display === 'inline' && e.closest('p, li, dd, td, small, span')) return false;
    // (algunos responden también alrededor)
    const mas = -parseFloat(getComputedStyle(e, '::after').top) || 0;
    return r.height + 2 * Math.max(0, mas) < min - 0.5 || r.width < 24;
  }).map(e => e.outerHTML.slice(0, 110)))"""

PUNTO = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")


def sin_internet(ruta):
    """Lo que no es de GitHub: una foto de un punto, o nada.

    Como en los portales, se ven pero no se pueden leer (para el PDF).
    """
    pedido = ruta.request
    if pedido.resource_type == "image" and "origin" not in pedido.headers:
        ruta.fulfill(body=PUNTO, content_type="image/gif")
    else:
        ruta.fulfill(status=204)


def blob_sha(data):
    """El sha de git de un archivo."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()


def leer_gz(path):
    """Un .json.gz."""
    return json.loads(gzip.decompress(path.read_bytes()))


def escribir_gz(path, data):
    """Un .json.gz."""
    path.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False).encode(), mtime=0))


def publicado(carpeta):
    """Lo que publica una búsqueda, con unos cientos de deptos."""
    db = carpeta / "buscador.db"
    con = base(sqlite3.connect(db))
    hoy = dbm.now().isoformat(timespec="seconds")
    resumen = json.dumps({"resumen": {"unicos": 31369}})
    con.execute("INSERT INTO runs VALUES(1, ?, ?, 'ok', ?)", (hoy, hoy, resumen))
    con.commit()
    con.close()
    with (
        mock.patch.object(dbm, "DB_PATH", db),
        mock.patch.object(geo, "GEO_DIR", carpeta / "geo"),
    ):
        out = carpeta / "pub"
        publicar.publish(out, lambda *_: None)
    lista = leer_gz(out / "lista.json.gz")
    fichas = {}
    for f in (out / "fichas").glob("*.json.gz"):
        fichas.update(leer_gz(f))
        f.unlink()
    textos = {}
    items = []
    for n in range(COPIAS):
        for x in lista["items"]:
            y = copy.deepcopy(x)
            y["id"] = f"{x['id']}{n:03d}" if n else x["id"]
            y["u"] = [y["id"]]
            y["p"] = x["p"] + 1500 * (n % 30) - 20000 if x.get("p") else x.get("p")
            if y.get("la"):
                y["la"] += (n % 9 - 4) * 0.004
                y["lo"] += (n // 9 % 9 - 4) * 0.004
            items.append(y)
            fichas[y["id"]] = fichas.get(x["id"])
            textos[y["id"]] = " ".join(a["description"] or "" for a in fichas[x["id"]])
    lista["items"] = items
    escribir_gz(out / "lista.json.gz", lista)
    (out / "buscar.bin.gz").write_bytes(gzip.compress(palabras.index(textos), mtime=0))
    grupos = {}
    for cid, f in fichas.items():
        grupos.setdefault(publicar.ficha_bucket(cid), {})[cid] = f
    for g, data in grupos.items():
        escribir_gz(out / "fichas" / f"{g}.json.gz", data)
    # un edificio de 60 m al norte del primero, para la sombra, y una
    # parada de colectivo a la vuelta
    x = next(i for i in items if i.get("la"))
    lo, la = x["lo"] - 0.0002, x["la"] + 0.0003
    ring = [[lo, la], [lo + 0.0004, la], [lo + 0.0004, la + 0.0003], [lo, la + 0.0003], [lo, la]]
    tejido = carpeta / "tejido.geojson"
    tejido.write_text(
        json.dumps(
            {
                "features": [
                    {
                        "properties": {"altura": "60"},
                        "geometry": {"type": "Polygon", "coordinates": [ring]},
                    }
                ]
            }
        )
    )
    entorno = json.loads((out / "capas.json").read_text())
    with mock.patch.object(alturas, "MIN_EDIFICIOS", 1):
        entorno["alturas"] = alturas.armar(tejido, out / "alturas", capas.tramos)
    (out / "capas.json").write_text(json.dumps(entorno))
    escribir_gz(out / "colectivos.json.gz", [[x["la"] + 0.001, x["lo"], [60, 152]]])
    # un edificio en obra a media cuadra y un terreno demolido a dos
    en_obra = [x["la"] + 0.0005, x["lo"], 3, 2672, "2026-03", "2026-08", "Acevedo 479", 0]
    lote = [x["la"] + 0.0012, x["lo"], 0, None, "2026-02", "2026-06", "Av. Santa Fe 3383", 0]
    escribir_gz(out / "obras.json.gz", [en_obra, lote])
    return out, len(items)


def acceso():
    """acceso.json con un token inventado (con docs/js/cifrado.js)."""
    cifrado = (RAIZ / "docs" / "js" / "cifrado.js").as_uri()
    codigo = f"""
import {{ crearAcceso }} from "{cifrado}";
const a = await crearAcceso({{
  token: "github_pat_" + "Prueba1234".repeat(6),
  repoDatos: "{REPO}", repoSitio: "{SITIO}", tokenVence: "2099-12-31",
  usuarios: [{{ nombre: "Matías", contrasenia: "{CLAVE}", perfil: "matias" }}],
}});
console.log(JSON.stringify(a));
"""
    node = shutil.which("node")
    out = subprocess.run(  # noqa: S603 (node, con código propio)
        [node, "--input-type=module", "-e", codigo],
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    )
    return out.stdout.strip()


class GitHubFalso:
    """Lo que contesta GitHub (api.github.com) a la página."""

    def __init__(self, pub, acceso_json):
        """pub: la carpeta con lo publicado."""
        self.blobs = {}
        self.arbol = []
        for f in sorted(p for p in pub.rglob("*") if p.is_file()):
            data = f.read_bytes()
            sha = blob_sha(data)
            self.blobs[sha] = data
            self.arbol.append({"path": f.relative_to(pub).as_posix(), "type": "blob", "sha": sha})
        self.acceso = acceso_json
        self.guardado = {}
        self.pedidos = []
        self.corridas, self.pasos, self.cambios = [], [], []
        self.version = "c" * 40  # el commit de lo publicado

    def responder(self, route):
        """Contesta un pedido de la página."""
        req = route.request
        path = req.url.split("api.github.com", 1)[1].partition("?")[0]
        self.pedidos.append(f"{req.method} {path}")
        cors = {"Access-Control-Allow-Origin": "*"}

        def js(data, status=200):
            route.fulfill(
                status=status, body=json.dumps(data), content_type="application/json", headers=cors
            )

        if path in (f"/repos/{REPO}", f"/repos/{SITIO}"):
            return js({"private": path.endswith("datos"), "permissions": {"push": True}})
        if path == f"/repos/{REPO}/git/ref/heads/publicado":
            return js({"object": {"sha": self.version}})
        if path.startswith(f"/repos/{REPO}/git/trees/"):
            return js({"tree": self.arbol})
        m = re.match(rf"/repos/{REPO}/git/blobs/([0-9a-f]{{40}})$", path)
        if m and m.group(1) in self.blobs:
            return route.fulfill(status=200, body=self.blobs[m.group(1)], headers=cors)
        if path == f"/repos/{SITIO}/contents/docs/acceso.json":
            if req.method == "PUT":
                self.acceso = base64.b64decode(json.loads(req.post_data)["content"]).decode()
                return js({"content": {"sha": blob_sha(self.acceso.encode())}})
            texto = base64.b64encode(self.acceso.encode()).decode()
            return js({"encoding": "base64", "content": texto, "sha": "a" * 40})
        m = re.match(rf"/repos/{REPO}/contents/(.+)$", path)
        if m:
            ruta = m.group(1)
            if req.method == "PUT":
                body = json.loads(req.post_data)
                self.guardado[ruta] = base64.b64decode(body["content"]).decode()
                return js({"content": {"sha": blob_sha(self.guardado[ruta].encode())}})
            if ruta in self.guardado:
                texto = self.guardado[ruta]
                contenido = base64.b64encode(texto.encode()).decode()
                return js(
                    {"encoding": "base64", "content": contenido, "sha": blob_sha(texto.encode())}
                )
            if ruta == "datos/perfiles":
                return js([])
            return js({"message": "Not Found"}, 404)
        if path.endswith("/runs"):
            flujo = path.split("/")[-2] if "/workflows/" in path else ""
            pagina = int((re.search(r"[?&]page=(\d+)", req.url) or [0, 1])[1])
            suyas = [c for c in self.corridas if c["path"].endswith(flujo)]
            return js({"workflow_runs": suyas[(pagina - 1) * 40 : pagina * 40]})
        if path.endswith("/jobs"):
            return js({"jobs": [{"steps": self.pasos}]})
        if path.endswith("/commits"):
            return js(self.cambios if "ajustes" in req.url else [])
        if path.endswith("/dispatches"):
            return route.fulfill(status=204, headers=cors)
        return js({"message": f"sin respuesta de prueba para {path}"}, 404)


def _varint(n):
    """Un entero, como lo escribe Protocol Buffers."""
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    return bytes([*out, n])


def _campo(n, datos):
    return _varint(n << 3 | 2) + _varint(len(datos)) + datos


def tesela():
    """Una tesela del mapa: una calle, una plaza y comercios.

    Es la misma en todos lados: alcanza para ver que el mapa dibuja y
    que la lista de lo que hay cerca la lee.
    """

    def capa(nombre, rasgos):
        claves, valores, cuerpo = [], [], _campo(1, nombre.encode())
        for tipo, puntos, etiquetas in rasgos:
            pares = b""
            for k, v in etiquetas.items():
                claves += [k] * (k not in claves)
                valores += [v] * (v not in valores)
                pares += _varint(claves.index(k)) + _varint(valores.index(v))
            # mover al primero, línea a los demás (y cerrar, si es zona)
            geo, x0, y0 = [9], 0, 0
            for i, (x, y) in enumerate(puntos):
                geo += [(len(puntos) - 1) << 3 | 2] * (i == 1)
                geo += [(d << 1) ^ (d >> 31) for d in (x - x0, y - y0)]
                x0, y0 = x, y
            geo += [15] * (tipo == 3)
            cuerpo += _campo(
                2,
                _campo(2, pares)
                + _varint(24)
                + _varint(tipo)
                + _campo(4, b"".join(map(_varint, geo))),
            )
        for k in claves:
            cuerpo += _campo(3, k.encode())
        for v in valores:
            cuerpo += _campo(4, _campo(1, v.encode()))
        return _campo(3, cuerpo + _varint(40) + _varint(4096) + _varint(120) + _varint(2))

    comercios = [
        (
            1,
            [(400 * (i % 10) + 200, 400 * (i // 10) + 200)],
            {"subclass": sub, "name": f"{sub} {i}"},
        )
        for i in range(100)
        for sub in [("supermarket", "cafe", "pharmacy", "hospital", "bus_stop")[i % 5]]
    ]
    return (
        capa("transportation", [(2, [(0, 2048), (4096, 2048)], {"class": "primary"})])
        + capa("landcover", [(3, [(0, 0), (900, 0), (900, 900), (0, 900)], {"class": "grass"})])
        + capa("poi", comercios)
    )


TESELA = tesela()


def mapa_de_prueba(route):
    """Lo que contesta el servidor de mapas."""
    url = route.request.url
    cors = {"Access-Control-Allow-Origin": "*"}
    if url.endswith("/planet"):
        tiles = ["https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf"]
        return route.fulfill(
            json={"tilejson": "3.0.0", "tiles": tiles, "maxzoom": 14}, headers=cors
        )
    return route.fulfill(status=200, body=TESELA if "/t/" in url else b"", headers=cors)


def esperar(pg, expresion, segundos=30):
    """Espera a que la expresión dé verdadero en la página.

    (wait_for_function no sirve: evalúa texto y la página no lo deja,
    por su Content-Security-Policy.)
    """
    for _ in range(int(segundos * 5)):
        try:
            if ev(pg, expresion):
                return
        except Exception:  # la página está cambiando de dirección
            pg.wait_for_timeout(100)
        pg.wait_for_timeout(200)
    raise AssertionError(f"no pasó: {expresion} (en {pg.url})")


class Servidor(http.server.ThreadingHTTPServer):
    """docs/ en un puerto libre de este equipo."""

    def __init__(self, carpeta=RAIZ / "docs"):
        """Arranca en un hilo."""
        manejador = functools.partial(Silencioso, directory=str(carpeta))
        super().__init__(("127.0.0.1", 0), manejador)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def handle_error(self, request, client_address):
        """Si la página se fue a mitad de un pedido, no es un error."""
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


class Silencioso(http.server.SimpleHTTPRequestHandler):
    """Sin anotar cada pedido; si no existe, 404.html (como Pages)."""

    def log_message(self, *args):
        """Nada."""

    def send_error(self, code, message=None, explain=None):
        """Para 404, la página propia."""
        if code != 404:
            return super().send_error(code, message, explain)
        cuerpo = (RAIZ / "docs" / "404.html").read_bytes()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)
        return None


FOTO = "https://www.argenprop.com/static-content/77/00000000-0000-0000-0000-{:012d}_u_small.jpg"


def tarjeta(i, barrio="Palermo"):
    """Un aviso del listado de Argenprop."""
    return (
        f'<div class="listing__item" id="{i}"><a class="card" idaviso="{i}" idmoneda="2" '
        f'montooperacion="90000" href="/departamento-en-venta--{i}">'
        f'<p class="card__address">Calle {i}, {barrio}</p></a></div>'
    )


def ficha_argenprop(fotos):
    """Una ficha: trae las primeras 5 fotos."""
    imgs = "".join(f'<img src="{FOTO.format(i)}">' for i in range(min(5, fotos)))
    ld = {"address": {"streetAddress": "Calle 1"}, "image": FOTO.format(0)}
    mas = f"<button>Ver {fotos - 5} fotos más</button>" if fotos > 5 else ""
    return (
        f'<ul class="property-main-features"><li>2 amb.</li></ul>{imgs}{mas}'
        f'<script type="application/ld+json">{json.dumps(ld)}</script>'
    )


@unittest.skipUnless(os.environ.get("JACARANDA_NAVEGADOR"), "necesita Chromium (ver arriba)")
class PortalesTest(unittest.TestCase):
    """extractors.js adentro de los portales (de mentira)."""

    @classmethod
    def setUpClass(cls):
        """Un navegador."""
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(
            executable_path=os.environ.get("JACARANDA_CHROMIUM") or None
        )

    @classmethod
    def tearDownClass(cls):
        """Lo cierra."""
        cls.browser.close()
        cls.pw.stop()

    def portal(self, src, responder):
        """Una pestaña en ese portal. responder(ruta) → cuerpo o código.

        Devuelve cómo correr código en la página, como lo hace la
        búsqueda (scrape.Portal.call), y los pedidos que se hicieron.
        """
        ctx = self.browser.new_context()
        self.addCleanup(ctx.close)
        pedidos = []

        def contesta(route):
            url = route.request.url
            ruta = "/" + url.split("//", 1)[1].partition("/")[2]
            if url == scrape.START[src]:
                return route.fulfill(body="<title>Portal</title>", content_type="text/html")
            pedidos.append(ruta)
            r = responder(ruta)
            if isinstance(r, int):
                return route.fulfill(status=r, body="")
            tipo = "application/json" if isinstance(r, dict) else "text/html; charset=utf-8"
            return route.fulfill(
                body=json.dumps(r) if isinstance(r, dict) else r, content_type=tipo
            )

        ctx.route("**/*", contesta)
        pg = ctx.new_page()
        pg.goto(scrape.START[src])

        def corre(cuerpo, arg):
            codigo = f"{scrape.EXTRACTORS}\n;return await (async () => {{ {cuerpo} }})();"
            return pg.evaluate(f"async (a) => {{\n{codigo}\n}}", arg)

        return corre, pedidos

    def paginas(self, corre, src, opts, tareas):
        """Lee páginas de listados, como la búsqueda."""
        arg = {"s": scrape.CODES[src], "o": opts, "t": tareas, "c": 3, "g": 1}
        return corre("return await window.__BD.pages(a.s, a.o, a.t, a.c, a.g);", arg)

    def fichas(self, corre, src, urls, gap=1, pocas=()):
        """Lee fichas, como la búsqueda."""
        arg = {"s": scrape.CODES[src], "u": urls, "c": 3, "g": gap, "f": list(pocas)}
        return corre("return await window.__BD.details(a.s, a.u, a.c, a.g, a.f);", arg)

    def test_listado_de_argenprop(self):
        """Sin redirecciones, y sin los avisos "sugeridos"."""

        def responder(ruta):
            if "soldati" in ruta:
                return 403
            propios = "".join(tarjeta(i) for i in range(1, 5))
            otros = "".join(tarjeta(i, "Villa Celina") for i in range(90, 95))
            return (
                f"<h1>4 Departamentos en venta</h1><div class='listing__items'>{propios}</div>"
                f"<div class='listing__items listing__items--suggested'>{otros}</div>"
            )

        corre, pedidos = self.portal("argenprop", responder)
        zonas = [
            {"basePath": f"/departamentos/venta/{z}/dolares-1-2"} for z in ("boedo", "soldati")
        ]
        uno, dos, frenado = self.paginas(corre, "argenprop", zonas, [[0, 1], [0, 2], [1, 1]])
        base_ = "/departamentos/venta/boedo/dolares-1-2/orden-masnuevos"
        self.assertEqual(sorted(p for p in pedidos if "boedo" in p), [base_, base_ + "?pagina-2"])
        self.assertEqual(
            (uno["total"], [x["id"] for x in uno["items"]]), (4, ["1", "2", "3", "4"])
        )
        self.assertEqual((dos["page"], uno["items"][0]["price"]), (2, 90000))
        self.assertEqual(frenado, {"error": "challenge", "status": 403})

    def test_todas_las_fotos_de_argenprop(self):
        """La página trae 5; las demás se piden aparte, a su turno."""

        def responder(ruta):
            if "idAviso=3" in ruta:
                return 500
            if ruta.startswith("/aviso/gallerypartial"):
                return "".join(f'<img data-src="{FOTO.format(i)}">' for i in range(12))
            return ficha_argenprop(4 if ruta.endswith("--2") else 12)

        corre, pedidos = self.portal("argenprop", responder)
        con12, con4, falla = self.fichas(corre, "argenprop", [f"/depto--{i}" for i in (1, 2, 3)])
        self.assertEqual((len(con12["gallery"]), con12["fotos_v"]), (12, 2))
        self.assertTrue(con12["gallery"][11].endswith("-000000000011.jpg"))
        self.assertEqual((len(con4["gallery"]), con4["fotos_v"]), (4, 2))
        # si la galería no contesta quedan las 5, y se vuelve a pedir
        self.assertEqual((falla["ok"], len(falla["gallery"]), falla["fotos_v"]), (True, 5, 1))
        self.assertIn("/aviso/gallerypartial?idAviso=1&tipo=fotos", pedidos)
        self.assertFalse(any("idAviso=2" in p for p in pedidos))
        # las que ya están en otro portal no se piden
        pedidos.clear()
        una, otra = self.fichas(corre, "argenprop", ["/a--7", "/a--8"], pocas=[True, False])
        self.assertEqual([len(una["gallery"]), una["fotos_v"]], [5, 1])
        self.assertEqual([len(otra["gallery"]), otra["fotos_v"]], [12, 2])
        self.assertEqual(sum("gallerypartial" in p for p in pedidos), 1)
        # la galería también espera su turno: dos fichas, cuatro pedidos
        t0 = time.monotonic()
        self.fichas(corre, "argenprop", ["/depto--7", "/depto--8"], gap=300)
        self.assertGreater(time.monotonic() - t0, 0.9)

    def test_cabaprop_toda_la_ciudad(self):
        """Sin barrios; los parámetros, en orden alfabético."""
        propiedad = {
            "id": "a1",
            "price": {"total": 70000, "currency": 1},
            "location": {"barrios": []},
        }
        corre, pedidos = self.portal(
            "cabaprop", lambda _: {"allPropertiesLength": 1, "result": [propiedad]}
        )
        opts = [{"priceMin": 55000, "priceMax": 59999}, {"priceMax": 9, "barrioIds": [9, 10]}]
        r, _ = self.paginas(corre, "cabaprop", opts, [[0, 1], [1, 2]])
        self.assertEqual((r["total"], r["items"][0]["price"]), (1, 70000))
        self.assertIsNone(r["items"][0]["cp_barrio_id"])
        base_ = "/api/busqueda/propiedades?"
        todo = base_ + "limit=24&operacion=venta&precioMax=59999&precioMin=55000&tipos=1"
        barrio = base_ + "barrios=9%2C10&limit=24&operacion=venta&pagina=2&precioMax=9&tipos=1"
        self.assertEqual(sorted(pedidos), sorted([todo, barrio]))

    def ml(self, componentes, html=""):
        """Una ficha de Mercado Libre con esos componentes."""
        estado = {"appProps": {"pageProps": {"initialState": {"components": componentes}}}}
        return f"<script>_n.ctx.r={json.dumps(estado)};</script>{html}"

    def test_fotos_para_el_pdf(self):
        """Achica las de cada portal, aunque no las deje leer.

        Las que son la misma (en otro portal, más chica) no se repiten.
        """
        # en vez de una foto, un dibujo distinto por número
        dibujo = """(a) => { const c = new OffscreenCanvas(a.w, a.w * 0.75);
          const x = c.getContext('2d');
          for (let i = 0; i < 48; i++) {
            x.fillStyle = `hsl(${(i * 97 * a.n) % 360} 80% ${20 + (i * 31 * a.n) % 60}%)`;
            x.fillRect((i % 8) * a.w / 8, (i >> 3) * a.w / 8, a.w / 8, a.w / 8); }
          return c.convertToBlob({ type: a.t, quality: 0.9 }).then(b => b.arrayBuffer())
            .then(b => btoa(String.fromCharCode(...new Uint8Array(b)))); }"""
        ctx = self.browser.new_context()
        self.addCleanup(ctx.close)
        pg = ctx.new_page()
        hechas = {}

        def foto(host, n, w=1280, t="image/jpeg"):
            url = f"https://{host}/{n}.jpg"
            datos = base64.b64decode(ev(pg, f"({dibujo})({json.dumps({'n': n, 'w': w, 't': t})})"))
            hechas[url] = (datos, t)
            return url

        uno = [foto("fotos.uno", n) for n in range(1, 6)]
        dos = [foto("fotos.dos", n, 400, "image/webp") for n in (2, 3, 7, 8)]
        falta = "https://fotos.uno/9.jpg"

        async def bajar():
            async with async_playwright() as pw:
                b = await pw.chromium.launch(
                    executable_path=os.environ.get("JACARANDA_CHROMIUM") or None
                )
                cx = await b.new_context()

                async def responder(route):
                    datos, tipo = hechas.get(route.request.url, (b"no", "text/html"))
                    estado = 200 if route.request.url in hechas else 404
                    await route.fulfill(status=estado, body=datos, content_type=tipo)

                await cx.route("**/*", responder)
                lector = fotos.Reader(mock.Mock(ctx=cx))
                todas = await lector.home([falta, *uno, *dos])
                await b.close()
                return todas

        with ThreadPoolExecutor(1) as hilo:  # (el lector es asincrónico, como la búsqueda)
            todas = hilo.submit(asyncio.run, bajar()).result()
        self.assertEqual([f["url"] for f in todas], [*uno, dos[2]])
        self.assertEqual([(f["w"], f["h"]) for f in todas], [(600, 450)] * 5 + [(400, 300)])
        for f in todas:
            self.assertEqual(base64.b64decode(f["jpg"])[:3], b"\xff\xd8\xff")

    def test_fotos_de_mercado_libre(self):
        """Donde estaban, en otro lugar de la galería o en el HTML."""
        ids = [f"{n}00001-MLA9{n}_122026" for n in (6, 7)]
        encabezado = {"header": {"subtitle": "Publicado hace 2 meses por Norte"}}
        figura = "<figure class='ui-pdp-gallery__figure'><img data-zoom='{}'></figure>".format
        paginas = {
            "/a": self.ml({**encabezado, "gallery": {"pictures": [{"id": i} for i in ids]}}),
            "/b": self.ml(
                {"fixed": {"gallery_v2": {"items": [{"picture": {"id": i}} for i in ids]}}}
            ),
            "/c": self.ml(
                {"title": {}},
                "".join(figura(f"https://http2.mlstatic.com/D_NQ_NP_2X_{i}-F.webp") for i in ids),
            ),
            "/d": self.ml({"title": {}, "photo_box": {"rows": [{"src": "x"}]}}),
        }
        corre, _ = self.portal("mercadolibre", lambda ruta: paginas[ruta])
        a, b, c, d = self.fichas(corre, "mercadolibre", ["/a", "/b", "/c", "/d"])
        fotos = [f"https://http2.mlstatic.com/D_NQ_NP_{i}-O.webp" for i in ids]
        self.assertEqual(
            [a["gallery"], b["gallery"], c["gallery"], d["gallery"]], [fotos] * 3 + [[]]
        )
        self.assertNotIn("pista", a)
        # sin fotos: qué trae la página, para encontrarlas
        self.assertIn("photo_box={rows:[{src}]}", d["pista"])
        hace = (dbm.now() - timedelta(days=60)).date().isoformat()
        self.assertEqual(a["published_at"], hace)

    def test_publicados_hoy_en_mercado_libre(self):
        """El filtro de la página, y toda la Ciudad."""
        corre, pedidos = self.portal("mercadolibre", lambda _: "<title>x</title>")
        opts = [
            {"slug": "", "priceMin": 1, "priceMax": 2, "today": True},
            {"slug": "boedo", "priceMax": 2},
        ]
        self.paginas(corre, "mercadolibre", opts, [[0, 2], [1, 1]])
        ciudad = "/departamentos/venta/capital-federal/"
        self.assertEqual(
            sorted(pedidos),
            [
                f"{ciudad}_Desde_49_PriceRange_1USD-2USD_PublishedToday_YES_NoIndex_True",
                f"{ciudad}boedo/_PriceRange_0USD-2USD_NoIndex_True",
            ],
        )


@unittest.skipUnless(os.environ.get("JACARANDA_NAVEGADOR"), "necesita Chromium (ver arriba)")
class NavegadorTest(unittest.TestCase):
    """De punta a punta, en Chromium."""

    @classmethod
    def setUpClass(cls):
        """Datos, servidor y navegador."""
        cls.tmp = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        pub, cls.n = publicado(cls.tmp)
        cls.acceso = acceso()
        cls.gh = GitHubFalso(pub, cls.acceso)
        cls.server = Servidor()
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}/"
        cls.pw = sync_playwright().start()
        # (JACARANDA_CHROMIUM: otro Chromium, si no está el suyo)
        cls.browser = cls.pw.chromium.launch(
            executable_path=os.environ.get("JACARANDA_CHROMIUM") or None
        )

    @classmethod
    def tearDownClass(cls):
        """Cierra todo."""
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        """Cada prueba empieza sin nada guardado."""
        self.gh.guardado, self.gh.pedidos, self.gh.acceso = {}, [], self.acceso
        self.gh.corridas, self.gh.pasos, self.gh.cambios = [], [], []
        self.gh.version = "c" * 40

    def contexto(self, **opciones):
        """Un navegador nuevo, con GitHub de mentira y sin internet."""
        # la hora de acá (si no, de noche ya está en otro día)
        opciones.setdefault("timezone_id", "America/Argentina/Buenos_Aires")
        # (lo que guarda la página en el aparato tiene su propia prueba)
        opciones.setdefault("service_workers", "block")
        ctx = self.browser.new_context(**opciones)
        self.addCleanup(ctx.close)
        ctx.route("https://api.github.com/**", self.gh.responder)
        ctx.route(
            re.compile(rf"{self.url}acceso\.json(\?.*)?$"),
            lambda r: r.fulfill(body=self.gh.acceso, content_type="application/json"),
        )
        # sin internet: las fotos son un punto (y el mapa, de prueba)
        ctx.route(re.compile(r"https://(?!api\.github\.com).*"), sin_internet)
        ctx.route("https://tiles.openfreemap.org/**", mapa_de_prueba)
        return ctx

    def abrir(self, **opciones):
        """Una pestaña nueva, ya adentro (con la lista cargada)."""
        ctx = self.contexto(**opciones)
        pg = ctx.new_page()
        errores = []
        pg.on("pageerror", lambda e: errores.append(str(e)))
        # la portada: se entra y pasa al buscador
        pg.goto(self.url)
        pg.fill("#accesoUsuario", "Matías")
        pg.fill("#accesoClave", CLAVE)
        pg.click("#formAcceso button[type=submit]")
        pg.wait_for_url("**/buscar/**")
        esperar(pg, f"typeof S !== 'undefined' && S.items?.length === {self.n}")
        pg.wait_for_selector(".card:not(.sk)")
        # la primera vez de cada perfil: el asistente y la recorrida
        esperar(pg, "!!WZ.el")
        ev(pg, "closeWizard(false)")
        esperar(pg, "!!T.el")
        ev(pg, "endTour()")
        return pg, errores

    def listo(self, pg):
        """Espera a que el buscador termine de arrancar."""
        esperar(pg, f"typeof S !== 'undefined' && S.items?.length === {self.n} && R.lista")

    def test_direcciones(self):
        """Ficha y Favoritos con dirección, y los filtros de un link."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        base = self.url.rstrip("/")
        # la ficha: /depto/?id=…, y Atrás vuelve a la lista
        pg.locator(".card:not(.sk) .title").first.click()
        pg.wait_for_url("**/depto/?id=*")
        esperar(pg, "fichaAbierta()", 5)
        pg.go_back()
        esperar(pg, "!fichaAbierta()", 5)
        self.assertTrue(pg.url.startswith(base + "/buscar/"))
        # el link de una ficha abre la ficha (también si se recarga)
        cid = ev(pg, "S.items[3].id")
        pg.goto(f"{base}/depto/?id={cid}")
        self.listo(pg)
        abierta = f"S.selected === {json.dumps(cid)} && fichaAbierta()"
        esperar(pg, abierta, 10)
        pg.click("#fichaVolver")
        esperar(pg, "location.pathname === '/buscar/'", 5)
        # Favoritos: con el botón y con el menú, sin volver a cargar
        ev(pg, "window.sigue = true")
        pg.click("#favBtn")
        pg.wait_for_url("**/favoritos/")
        pg.go_back()
        esperar(pg, "!S.favView && location.pathname === '/buscar/'", 5)
        pg.click(".menu-btn")
        pg.click("#menuFavoritos")
        pg.wait_for_url("**/favoritos/")
        self.assertTrue(
            ev(pg, "S.favView && window.sigue && !$('#menu').matches(':popover-open')")
        )
        # los filtros van en la dirección y un link los aplica
        pg.goto(f"{base}/buscar/?precio=-60000&ambientes=2-")
        self.listo(pg)
        self.assertEqual(ev(pg, "[S.state.price.max, S.state.rng.am.min]"), [60000, 2])
        self.assertIn("precio=-60000", pg.url)
        self.assertTrue(ev(pg, "S.state.presets.some(p => p.name === 'Antes del link')"))
        self.assertEqual(errores, [])

    def test_portada_y_links_viejos(self):
        """Con sesión, la portada va al buscador; links viejos."""
        pg, errores = self.abrir(viewport={"width": 1300, "height": 900})
        base = self.url.rstrip("/")
        pg.goto(base + "/")
        pg.wait_for_url("**/buscar/**")
        pg.goto(base + "/?inicio")
        pg.wait_for_selector("#portadaSesion:not([hidden])")
        self.assertIn("Matías", pg.inner_text("#portadaNombre"))
        pg.goto(base + "/credito")
        pg.wait_for_url("**/creditos-hipotecarios/")
        pg.goto(base + "/no-existe")
        pg.wait_for_selector("#perdida:not([hidden])")
        # sin sesión: a la portada, y de vuelta después de entrar
        ctx = self.contexto(viewport={"width": 1300, "height": 900})
        otra = ctx.new_page()
        otra.goto(base + "/favoritos/")
        otra.wait_for_url("**/?volver=*")
        otra.fill("#accesoUsuario", "Matías")
        otra.fill("#accesoClave", CLAVE)
        otra.click("#formAcceso button[type=submit]")
        otra.wait_for_url("**/favoritos/")
        self.assertEqual(errores, [])

    def test_persona_borrada(self):
        """A quien borraron se le cierra la sesión y no queda nada."""
        for ruta, llega in (("buscar/", "**/?volver=*"), ("precios/", "**/precios/")):
            with self.subTest(ruta):
                self.gh.acceso = self.acceso
                pg, errores = self.abrir(viewport={"width": 1300, "height": 900})
                self.assertTrue(ev(pg, "caches.has('jacaranda-datos')"))
                otra = json.loads(self.acceso)
                otra["usuarios"][0].update(nombre="Otra", clave="otra")
                self.gh.acceso = json.dumps(otra)
                pg.goto(self.url + ruta)
                pg.wait_for_url(llega)
                esperar(pg, "!localStorage.getItem('jacaranda:sesion')")
                if ruta != "buscar/":  # (el buscador ya lleva a la portada)
                    # (se vuelve a cargar sola, ya sin la sesión)
                    esperar(pg, "performance.getEntriesByType('navigation')[0].type === 'reload'")
                    pg.wait_for_load_state()
                    pg.goto(self.url)
                pg.wait_for_selector("text=Tu usuario ya no está en Jacarandá")
                self.assertFalse(ev(pg, "caches.has('jacaranda-datos')"))
                self.assertEqual(errores, [])

    def test_compu(self):
        """La lista, el detalle, un filtro, el mapa y los ajustes."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        self.assertGreater(pg.locator(".card:not(.sk)").count(), 5)
        # cada tarjeta, con su primera foto
        ev(pg, "$('.results').scrollTop = 1500")
        mal = """$$('.card[data-id]').filter(c => {
  const x = S.byId.get(c.dataset.id), foto = c.querySelector('.ph img');
  return x.ph.length && (foto.getAttribute('src') !== safeImg(x.ph[0]) || !foto.complete);
}).length"""
        esperar(pg, f"$$('.card[data-id]').length > 8 && {mal} === 0", 5)
        ev(pg, "$('.results').scrollTop = 0")
        pg.locator(".card:not(.sk) .title").first.click()
        pg.wait_for_selector(".d-precio")
        self.assertIn("USD", pg.inner_text(".d-precio"))
        pg.keyboard.press("Escape")
        esperar(pg, "!fichaAbierta() && !$('#layout').inert", 5)
        antes = ev(pg, "S.filtered.length")
        pg.click(".results [data-showfilters]")
        pg.fill("[data-num='price.max']", "60.000")
        pg.keyboard.press("Enter")
        esperar(pg, f"S.filtered.length < {antes}", 5)
        pg.click("#verLista")
        pg.locator("[data-view='map']:visible").first.click()
        esperar(pg, "document.querySelector('#layout').dataset.view === 'map'", 5)
        self.assertEqual(errores, [])

    def test_orden_y_tarjeta(self):
        """Los dos órdenes en un menú, y lo que dice cada tarjeta."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.click("#ordenMenu summary")
        pg.select_option("#sort", "price_asc")
        pg.select_option("#sort2", "supt_desc")
        self.assertEqual(pg.inner_text("#ordenTxt"), "Menor precio, más grandes (total)")
        precios = ev(pg, "S.filtered.map(x => x.p).filter(Boolean)")
        self.assertEqual(precios, sorted(precios))
        pg.locator("#sort").focus()
        pg.keyboard.press("Escape")
        self.assertFalse(ev(pg, "$('#ordenMenu').open"))
        self.assertTrue(ev(pg, "document.activeElement === $('#ordenMenu summary')"))
        # antes de la primera tarjeta, menos de 110 px (sin contar el
        # encabezado de la página)
        ev(pg, "(S.state.tri = { 'f:balcon': 1, 'f:pileta': 1, 'b:Palermo': 1 }, refresh(), 1)")
        alto = "$('.card').getBoundingClientRect().top - $('.top').offsetHeight"
        self.assertLess(ev(pg, alto), 110)
        # las deseables: cuántas tiene y, de las que faltan, si no tiene
        # o si no se sabe
        textos = pg.locator(".card .match").all_inner_texts()
        self.assertTrue(all("deseables" in t for t in textos))
        self.assertRegex(" ".join(textos), "(No dice|Sin):? ?(balcón|pileta)")
        # el transporte, solo si se pide
        transporte = "$$('.card .env.tr').length"
        self.assertEqual(ev(pg, transporte), 0)
        ev(
            pg,
            """void (() => {
  S.ent.estaciones = [['s', 'D', 'Palermo', -58.42, -34.58]];
  for (const x of S.items) x.tp = [[0, 270]];
  refresh();
})()""",
        )
        self.assertEqual(ev(pg, transporte), 0)
        ev(pg, "(S.state.tri['tp:s'] = 1, refresh(), 1)")
        self.assertGreater(ev(pg, transporte), 0)
        self.assertIn("Subte D · 270 m", pg.locator(".card .env.tr").first.inner_text())
        self.assertEqual(errores, [])

    def test_pie_de_la_foto(self):
        """«Ya lo viste», las etiquetas y los puntitos no se pisan."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        for ancho in (1400, 900, 390):
            pg.set_viewport_size({"width": ancho, "height": 860})
            pisados = ev(
                pg,
                """(() => {
  const x = S.filtered.find(x => x.ph.length > 1);
  x.an = 0; x.eo = 'Terminado'; x.ob = null; x.f.pileta = 1;
  setSeen(x, true);
  rerenderCard(x.id);
  const c = document.querySelector(`.card[data-id="${CSS.escape(x.id)}"]`);
  const cajas = ['.seen-tag', '.ph-tags', '.dots i:first-child', '.dots i:last-child']
    .map(q => c.querySelector(q).getBoundingClientRect());
  const pisa = (a, b) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return cajas.flatMap((a, i) => cajas.slice(i + 1).map(b => pisa(a, b))).filter(Boolean).length;
})()""",
            )
            self.assertEqual((pisados, errores), (0, []), ancho)

    def test_dos_pestanias(self):
        """Una ficha en otra pestaña: los cambios se ven en las dos."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        cid = ev(pg, "S.filtered[0].id")
        with pg.context.expect_page() as nueva:
            pg.locator(".card:not(.sk) .specs").first.click(modifiers=["Control"])
        otra = nueva.value
        otra.on("pageerror", lambda e: errores.append(str(e)))
        self.listo(otra)
        self.assertEqual(ev(otra, "S.selected"), cid)
        self.assertFalse(ev(pg, "fichaAbierta()"))
        otra.wait_for_selector("#ficha [data-mark=fav]")
        otra.click("#ficha [data-mark=fav]")
        esperar(pg, f"!!$('.card[data-id=\"{cid}\"] .heart.on')", 5)
        # la otra no pisa los filtros que se cambiaron después
        pg.click(".results [data-showfilters]")
        pg.fill("[data-num='price.max']", "90.000")
        pg.keyboard.press("Enter")
        esperar(otra, "PESTANIAS.otra?.price.max === 90000", 5)
        pg.click("#hideFilters")
        otra.click("#ficha [data-cmp]")
        esperar(pg, f"S.state.compare.includes({json.dumps(cid)})", 5)
        self.assertTrue(pg.is_visible("#compareBar"))
        ev(otra, "Jacaranda.datos.guardarPendientes()")
        guardado = json.loads(self.gh.guardado["datos/perfiles/matias.json"])
        self.assertEqual(guardado["estado"]["price"]["max"], 90000)
        self.assertEqual(guardado["estado"]["compare"], [cid])
        # al salir en una, sale la otra
        pg.click(".menu-btn")
        pg.click("#salirBtn")
        otra.wait_for_url("**/?volver=*")
        self.assertEqual(errores, [])

    def test_favoritos_vacio(self):
        """Sin favoritos dice cómo guardar uno, y sin los filtros."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.click("#favBtn")
        pg.wait_for_selector(".empty h2:has-text('no tenés favoritos')")
        self.assertFalse(pg.is_visible(".results [data-showfilters]"))
        self.assertFalse(pg.is_visible("[data-export]"))
        pg.click("[data-favexit]")
        pg.wait_for_selector(".results [data-showfilters]", state="visible")
        self.assertEqual(errores, [])

    def test_version_nueva(self):
        """Avisa solo si la página publicada pide otros archivos."""
        pg, errores = self.abrir()
        revisar = (
            "(async () => { checkCode.at = 0; await checkCode(); return !!$('.update-bar') })()"
        )
        self.assertFalse(ev(pg, revisar))
        html = (RAIZ / "docs" / "buscar" / "index.html").read_text(encoding="utf-8")
        nuevo = html.replace("/juntos/buscador.js?v=", "/juntos/buscador.js?v=0")
        self.assertNotEqual(html, nuevo)
        pg.route("**/buscar/", lambda r: r.fulfill(body=nuevo, content_type="text/html"))
        self.assertTrue(ev(pg, revisar))
        self.assertEqual(errores, [])

    def test_pedidos_al_abrir(self):
        """Los ajustes, una vez; la ficha, al quedarse en la tarjeta."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        self.gh.pedidos.clear()
        pg.reload()
        self.listo(pg)
        pg.wait_for_timeout(1000)
        ajustes = [p for p in self.gh.pedidos if p.endswith("/contents/datos/ajustes.json")]
        self.assertEqual(len(ajustes), 1)
        # al pasar de largo no se baja nada; al quedarse, su archivo
        grupos = {x["path"]: x["sha"] for x in self.gh.arbol}
        grupo = ev(
            pg,
            """(() => { let h = 0x811c9dc5;
  const letras = new TextEncoder().encode(S.filtered[0].id);
  for (const b of letras) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return (h % 64).toString(16).padStart(2, '0'); })()""",
        )
        pedido = f"GET /repos/{REPO}/git/blobs/{grupos[f'fichas/{grupo}.json.gz']}"
        self.assertNotIn(pedido, self.gh.pedidos)
        pg.locator(".card").first.hover()
        pg.mouse.move(1200, 500)
        pg.wait_for_timeout(400)
        self.assertNotIn(pedido, self.gh.pedidos)
        pg.locator(".card").first.hover()
        pg.wait_for_timeout(600)
        self.assertEqual(self.gh.pedidos.count(pedido), 1)
        pg.locator(".card .title").first.click()
        esperar(pg, "fichaAbierta()", 5)
        self.assertEqual(self.gh.pedidos.count(pedido), 1)
        self.assertEqual(errores, [])

    def test_guardada_en_el_aparato(self):
        """Abre sin red, y una versión nueva entra entera o no entra."""
        docs = Path(self.enterContext(tempfile.TemporaryDirectory())) / "docs"
        shutil.copytree(RAIZ / "docs", docs, ignore=shutil.ignore_patterns("vendor", "precios"))
        servidor = Servidor(docs)
        self.url = f"http://127.0.0.1:{servidor.server_address[1]}/"

        def publicar_otra(pagina, viejo, nuevo, llega=True):
            """Cambia el código de una página, con su huella."""
            archivo, html = docs / "juntos" / f"{pagina}.js", docs / ruta[pagina] / "index.html"
            codigo = archivo.read_text(encoding="utf-8")
            self.assertIn(viejo, codigo)
            codigo = codigo.replace(viejo, nuevo)
            if llega:
                archivo.write_text(codigo, encoding="utf-8")
            huella = hashlib.sha256(codigo.encode()).hexdigest()[:10]
            texto = html.read_text(encoding="utf-8")
            texto = re.sub(rf"(/juntos/{pagina}\.js\?v=)\w+", rf"\g<1>{huella}", texto)
            html.write_text(texto, encoding="utf-8")
            return huella

        ruta = {"ayuda": "ayuda", "buscador": "buscar"}
        guardada = (
            "caches.open('jacaranda-pagina-1').then(c => c.match('{}')).then(r => r?.text())"
        )
        pg, errores = self.abrir(service_workers="allow")
        # la segunda vez, ya la da el aparato
        pg.goto(self.url + "ayuda/")
        pg.reload()
        esperar(pg, guardada.format("/ayuda/"), 10)
        # una nueva: se ve la guardada, y la próxima vez, la nueva
        pg.wait_for_timeout(500)  # (que termine de fijarse si había otra)
        huella = publicar_otra("ayuda", '"use strict";', '"use strict";window.cual="Nueva";')
        pg.reload()
        self.assertIsNone(ev(pg, "window.cual ?? null"))
        esperar(pg, guardada.format("/ayuda/") + f".then(t => t.includes('{huella}'))", 10)
        pg.reload()
        self.assertEqual(ev(pg, "window.cual"), "Nueva")
        # si el servidor todavía da el código viejo, sigue la de antes
        huella = publicar_otra("ayuda", '"Nueva"', '"Otra"', llega=False)
        pg.reload()
        pg.wait_for_timeout(800)
        self.assertEqual(ev(pg, "window.cual"), "Nueva")
        self.assertNotIn(huella, ev(pg, guardada.format("/ayuda/")))
        # en el buscador, además avisa y se recarga con un toque
        pg.goto(self.url + "buscar/")
        self.listo(pg)
        esperar(pg, guardada.format("/buscar/"), 10)
        publicar_otra("buscador", "Todavía no hay avisos", "Todavía no hay nada")
        pg.reload()
        self.listo(pg)
        pg.click(".update-bar .primary")
        esperar(pg, "typeof renderList === 'function' && `${renderList}`.includes('hay nada')", 10)
        self.listo(pg)
        # sin red, abre igual
        pg.wait_for_load_state("networkidle")
        servidor.shutdown()
        servidor.server_close()
        pg.goto(self.url + "ayuda/")
        esperar(pg, "$$('main h3').length > 3", 5)
        self.assertEqual(errores, [])

    def test_la_pc_que_busca(self):
        """El instalador para una PC nueva se baja de Ajustes."""
        pg, errores = self.abrir()
        pg.goto(self.url + "ajustes/#pc")
        esperar(pg, "$('#pcCopia')?.textContent.includes('copia')")
        with pg.expect_download() as bajada:
            pg.click("#pc a[download]")
        with zipfile.ZipFile(bajada.value.path()) as z:
            self.assertIsNone(z.testzip())
            self.assertIn("instalar.ps1", z.namelist())
        self.assertEqual(errores, [])

    def test_indice_de_ajustes(self):
        """El índice marca la sección que se lee, hasta la última."""
        pg, errores = self.abrir(viewport={"width": 1300, "height": 800})
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#ctaPersonas b")
        marcada = "$('.aj-nav [aria-current=true]').textContent"
        self.assertEqual(ev(pg, marcada), "Búsqueda")
        pg.mouse.move(700, 500)
        vistas = ["Búsqueda"]
        for _ in range(60):
            pg.mouse.wheel(0, 40)
            pg.wait_for_timeout(20)
            if (t := ev(pg, marcada)) != vistas[-1]:
                vistas.append(t)
        self.assertEqual(vistas, ev(pg, "$$('.aj-nav a').map(a => a.textContent)"))
        # la que se elige queda marcada, aunque no llegue arriba
        pg.click(".aj-nav a:has-text('Apariencia')")
        self.assertEqual(ev(pg, marcada), "Apariencia")
        # y al llegar con un link, la del link
        pg.goto(self.url + "ayuda/")
        pg.goto(self.url + "ajustes/#cuenta")
        esperar(pg, f"$('#ctaPersonas b') && {marcada} === 'Tu cuenta'", 10)
        self.assertEqual(errores, [])

    def test_menu_y_paginas(self):
        """El menú, Ajustes, Estado y volver al mismo lugar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        base = self.url.rstrip("/")
        # se baja en la lista, se pasa a Ajustes desde el menú y Atrás
        # vuelve al mismo lugar
        ev(pg, "$('.results').scrollTop = 5000")
        pg.wait_for_timeout(400)
        lugar = ev(pg, "$('.results').scrollTop")
        self.assertGreater(lugar, 1000)
        pg.click(".menu-btn")
        self.assertEqual(ev(pg, "document.activeElement.className"), "menu-btn")
        pg.keyboard.press("Escape")
        self.assertFalse(ev(pg, "$('#menu').matches(':popover-open')"))
        pg.click(".menu-btn")
        pg.click("#menu a[href='/ajustes/']")
        pg.wait_for_selector("#busqueda #rango")
        self.assertEqual(pg.text_content("#menuNombre"), "Matías")
        # el rango de precios se guarda (y el que no sirve, no)
        pg.fill("#capVal", "1000")
        pg.click("#rango button")
        self.assertNotIn("datos/ajustes.json", self.gh.guardado)
        pg.fill("#capVal", "120000")
        pg.click("#rango button")
        esperar(pg, "$('#toast').textContent.includes('USD 120.000')", 10)
        self.assertEqual(
            json.loads(self.gh.guardado["datos/ajustes.json"])["precio_max_usd"], 120000
        )
        # borrar todo pide escribir la palabra
        pg.click("#busqueda summary")
        pg.click("[data-borrar=todo]")
        self.assertTrue(pg.is_disabled(".pregunta [value=si]"))
        pg.fill(".pregunta input", "borrar")
        self.assertTrue(pg.is_enabled(".pregunta [value=si]"))
        pg.click(".pregunta [value=no]")
        pg.wait_for_selector(".pregunta", state="detached")
        # el modo oscuro, desde el menú
        pg.click(".menu-btn")
        pg.click("#temaBtn")
        esperar(pg, "document.documentElement.dataset.theme === 'dark'", 5)
        ev(pg, "history.back()")
        pg.wait_for_url("**/buscar/**", wait_until="commit")
        self.listo(pg)
        esperar(pg, f"Math.abs($('.results').scrollTop - {lugar}) < 5", 10)
        # Estado
        pg.goto(f"{base}/estado/")
        esperar(pg, "$('#evTabla').textContent.includes('Todavía no hay ninguno')")
        self.assertRegex(
            pg.inner_text("#estTexto"), r"^31\.369 departamentos, actualizados hoy \d\d:\d\d\. "
        )
        # Salir borra la sesión y lo que se bajó con ella
        pg.click(".menu-btn")
        pg.click("#salirBtn")
        pg.wait_for_selector("#formAcceso:not([hidden])")
        guardado = "Object.keys(localStorage).filter(k => k.startsWith('jacaranda:'))"
        self.assertEqual(ev(pg, guardado), [])
        self.assertFalse(ev(pg, "caches.has('jacaranda-datos')"))
        self.assertEqual(errores, [])

    def test_frases(self):
        """La caja de buscar: una frase pasa a filtros; o un texto."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.fill("#q", "2 ambientes en Balvanera hasta 150 mil")
        pg.wait_for_selector("#fraseUsar")
        pedazos = pg.locator("#frase b").all_inner_texts()
        self.assertEqual(pedazos, ["2 ambientes", "Balvanera", "hasta USD 150.000"])
        self.assertEqual(ev(pg, "S.state.q"), "")  # no se busca como texto
        pg.keyboard.press("Enter")
        esperar(pg, "S.state.price.max === 150000", 5)
        self.assertEqual(ev(pg, "S.state.rng.am"), {"min": 2, "max": 2})
        self.assertEqual(ev(pg, "S.state.tri['b:Balvanera']"), 2)
        self.assertTrue(ev(pg, "S.filtered.every(x => x.am === 2 && x.p <= 150000)"))
        self.assertEqual(pg.input_value("#q"), "")
        self.assertFalse(pg.is_visible("#frase"))
        self.assertIn("ambientes=2-2", pg.url)
        # una calle se busca en los avisos, como siempre
        pg.fill("#q", "entre rios")
        esperar(pg, "S.state.q === 'entre rios'", 5)
        self.assertFalse(pg.is_visible("#frase"))
        self.assertEqual(errores, [])

    def alternar_capa(self, pg, capa):
        """Prende o apaga una capa del mapa, desde su menú."""
        if not ev(pg, "$('#mapBar details').open"):
            pg.click("#mapBar summary")
        pg.click(f"#mapBar [data-capa={capa}]")

    def test_mapa(self):
        """Las capas, dibujar una zona, el satélite y el modo oscuro."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        capa = "id => !!S.mapa.map.getLayer(id)"
        self.assertTrue(ev(pg, f"({capa})('deptos')"))
        self.alternar_capa(pg, "compras")
        esperar(pg, f"({capa})('e-compras')", 10)
        self.assertEqual(pg.get_attribute("#mapBar [data-capa=compras]", "aria-pressed"), "true")
        # de lejos no se ven: lo dice, y el botón acerca el mapa
        # hasta un departamento de la lista
        self.alternar_capa(pg, "salud")
        pg.locator("#mapLejos", has_text="«Compras y comida» y «Salud» se ven").wait_for()
        pg.click("#mapLejos button")
        pg.wait_for_selector("#mapLejos", state="hidden")
        self.assertGreaterEqual(ev(pg, "S.mapa.map.getZoom()"), 14)
        a_la_vista = "x => S.mapa.map.getBounds().contains([x.lo, x.la])"
        self.assertTrue(ev(pg, f"S.filtered.some({a_la_vista})"))
        # las prendidas quedan a la vista: tocarlas las saca
        prendidas = pg.locator("#mapPuestas button")
        nombres = [t.strip("×\n ") for t in prendidas.all_inner_texts()]
        self.assertEqual(nombres, ["Compras y comida", "Salud"])
        pg.click("#mapPuestas [data-capa=salud]")
        self.assertEqual(prendidas.count(), 1)
        self.assertEqual(pg.get_attribute("#mapBar [data-capa=salud]", "aria-pressed"), "false")
        # el mouse sobre un punto: el precio, en un cartelito
        ev(pg, "S.mapa.map.jumpTo({ center: [S.items[0].lo, S.items[0].la], zoom: 15 })")
        esperar(pg, "S.mapa.map.loaded()")
        caja = pg.locator("#map").bounding_box()
        pg.mouse.move(caja["x"] + 20, caja["y"] + caja["height"] - 200)
        pg.mouse.move(caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2, steps=3)
        pg.wait_for_selector(".mapa-tip")
        self.assertIn("USD", pg.inner_text(".mapa-tip"))
        # con la foto satelital y el modo oscuro, siguen las capas
        pg.click("#mapBase [data-base='Satélite']")
        # uno solo queda marcado, y la vista sigue como estaba
        elegido = pg.locator("#mapBase [aria-pressed=true]")
        self.assertEqual(elegido.all_inner_texts(), ["Satélite"])
        self.assertEqual(ev(pg, "S.state.view"), "split")
        self.assertEqual(pg.locator("[data-view=split][aria-pressed=true]").count(), 2)
        esperar(pg, f"({capa})('foto') && ({capa})('e-compras') && ({capa})('deptos')", 10)
        ev(pg, "setTheme('dark')")
        pg.click("#mapBase [data-base='Calles']")
        fondo = "S.mapa.map.getPaintProperty('fondo', 'background-color')"
        esperar(pg, f"{fondo} === COLORES_CALLES.oscuro.fondo && ({capa})('deptos')", 10)
        color = "S.mapa.map.getPaintProperty('deptos', 'circle-stroke-color')"
        self.assertEqual(ev(pg, color), "#0c110f")  # los puntos, también
        self.alternar_capa(pg, "compras")
        esperar(pg, f"!({capa})('e-compras')", 10)
        # una zona alrededor de algunos puntos: quedan solo esos
        pg.wait_for_timeout(600)
        antes = ev(pg, "S.filtered.length")
        pg.click("#zonaBtn")
        pg.wait_for_selector("#zonaAviso")
        cx, cy = caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2
        pg.mouse.move(cx - 60, cy - 60)
        pg.mouse.down()
        for x, y in ((60, -60), (60, 60), (-60, 60), (-60, -50)):
            pg.mouse.move(cx + x, cy + y, steps=6)
        pg.mouse.up()
        esperar(pg, "S.state.zona?.length >= 4", 5)
        quedan = ev(pg, "S.filtered.length")
        self.assertTrue(0 < quedan < antes, quedan)
        self.assertTrue(ev(pg, "S.filtered.every(x => enPoligono(x.lo, x.la, S.state.zona))"))
        self.assertIn("dibujo=", pg.url)
        self.assertIn("En la zona que dibujaste", pg.inner_text("#activeFilters"))
        # el link abre la misma zona; borrarla, todo como antes
        link = pg.url
        pg.goto(link)
        self.listo(pg)
        self.assertEqual(ev(pg, "S.filtered.length"), quedan)
        pg.click("#zonaBtn")
        esperar(pg, f"S.filtered.length === {antes}", 5)
        self.assertEqual(errores, [])

    def test_tocar_el_mapa(self):
        """Un punto abre su cartel, y de ahí la ficha."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        ev(pg, "S.mapa.map.jumpTo({ center: [S.items[0].lo, S.items[0].la], zoom: 15 })")
        esperar(pg, "S.mapa.map.loaded()")
        caja = pg.locator("#map").bounding_box()
        pg.mouse.click(caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2)
        cartel = pg.locator(".maplibregl-popup")
        self.assertIn("USD", cartel.inner_text())
        cartel.locator("[data-open]").first.click()
        esperar(pg, "fichaAbierta()", 5)
        pg.keyboard.press("Escape")
        # cada capa del entorno se prende y se apaga (y las que todavía
        # no se bajaron, lo dicen)
        for capa in ev(pg, "$$('#mapBar [data-capa]').map(b => b.dataset.capa)"):
            boton = pg.locator(f"#mapBar [data-capa={capa}]")
            self.alternar_capa(pg, capa)
            pg.wait_for_timeout(400)
            if boton.get_attribute("aria-pressed") == "false":
                self.assertIn("todavía no se descargó", pg.inner_text("#toast"), capa)
                continue
            self.alternar_capa(pg, capa)
            self.assertEqual(boton.get_attribute("aria-pressed"), "false", capa)
        self.assertEqual(errores, [])

    def test_nombres_de_los_barrios(self):
        """De lejos, solo los de los elegidos, y todos."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        fondo = """(() => { const l = S.mapa.map.getLayer('barrio');
          return [l.minzoom, JSON.stringify(l.filter)]; })()"""
        self.assertEqual(ev(pg, fondo)[0], 11)
        # (tres cuadrados: los límites de prueba no están publicados)
        ev(
            pg,
            """void (() => {
  const de = (nombre, i) => ({ type: 'Feature', properties: { nombre },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]
      .map(([x, y]) => [-58.45 + (x + i) * 0.02, -34.6 + y * 0.02])] } });
  geoDe.pedidos = { partidos: [], comunas: [],
    barrios: ['Palermo', 'Villa Santa Rita', 'Boedo'].map(de) };
  S.meta.comunas = { Boedo: 5 };
  J().geo = async k => ({ features: geoDe.pedidos[k] });
  for (const k of ['b:Palermo', 'b:Villa Santa Rita', 'cm:5']) S.state.tri[k] = 2;
  renderContornos();
})()""",
        )
        esperar(pg, "renderContornos.nombres?.length === 3", 5)
        desde, filtro = ev(pg, fondo)
        self.assertEqual(desde, 13.5)
        for n in ("Palermo", "Villa Santa Rita", "Santa Rita", "Boedo"):
            self.assertIn(f'"{n}"', filtro)
        # con la capa «Límites» los escribe ella, y al sacarla vuelve
        self.alternar_capa(pg, "limites")
        esperar(pg, "!!S.mapa.map.getLayer('e-barrios-n')", 5)
        self.assertEqual(ev(pg, fondo)[0], 15.5)  # (nunca)
        self.assertIn("Palermo", ev(pg, "JSON.stringify(S.mapa.map.getFilter('e-barrios-n'))"))
        self.alternar_capa(pg, "limites")
        self.assertEqual(ev(pg, fondo)[0], 13.5)
        # al pasar a la foto satelital sigue igual, y sin barrios, como
        # al principio
        pg.click("#mapBase [data-base='Satélite']")
        esperar(pg, "!!S.mapa.map.getLayer('foto') && !!S.mapa.map.getLayer('contorno-n')", 10)
        self.assertEqual(ev(pg, fondo)[0], 13.5)
        ev(pg, "void (S.state.tri = {}, renderContornos())")
        esperar(pg, "S.mapa.map.getLayer('barrio').minzoom === 11", 5)
        self.assertEqual(errores, [])

    def test_al_salir_no_queda_nada_personal(self):
        """Ni lo visto, ni los gastos, ni el ingreso; sí el tema."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        # entró con una contraseña corta: se le avisa
        self.assertIsNone(ev(pg, "guardado('claveCorta')"))
        self.assertGreater(ev(pg, "guardado('apertura').segundos"), 0)
        ev(
            pg,
            """void (store('credito', '{"ingreso": 1}'), store('gastos', '{}'),
  store('tema', 'dark'), store('horas', '12'), store('vistos:Matías', '["a"]'),
  guardar('claveCorta', true))""",
        )
        pg.reload()
        self.listo(pg)
        aviso = pg.locator(".update-bar")
        aviso.wait_for()
        self.assertIn("Tu contraseña es corta", aviso.inner_text())
        aviso.locator("button").click()
        self.assertIsNone(ev(pg, "guardado('claveCorta')"))
        pg.click(".menu-btn")
        pg.click("#salirBtn")
        pg.wait_for_selector("#formAcceso")
        quedan = set(ev(pg, "Object.keys(localStorage)"))
        self.assertLessEqual({"tema", "horas"}, quedan)
        self.assertLessEqual(quedan, {"tema", "horas", "recorridoVisto", "asistenteVisto"})
        self.assertEqual(errores, [])

    def test_obras_y_street_view(self):
        """La capa de las obras, el orden del menú y ver la calle."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        nombres = [n.strip() for n in pg.locator("#mapBar [data-capa]").all_text_contents()]
        self.assertEqual(nombres, sorted(nombres, key=str.casefold))
        self.assertIn("Obras", nombres)
        self.alternar_capa(pg, "obras")
        esperar(pg, "!!S.mapa.map.getLayer('e-obras')", 10)
        # arriba de los límites, pero sin tapar los nombres de los
        # barrios ni los departamentos
        orden = ev(pg, "S.mapa.map.getStyle().layers.map(l => l.id)")
        capas = ["contorno", "e-obras", "contorno-n", "grupos", "deptos"]
        self.assertEqual([c for c in orden if c in capas], capas)
        pg.keyboard.press("Escape")
        ev(
            pg,
            """void (S.filtered = [], redrawPoints(), J().obras().then(o =>
  S.mapa.map.jumpTo({ center: [o[0][1], o[0][0]], zoom: 16 })))""",
        )
        esperar(pg, "S.mapa.map.loaded() && S.mapa.map.getZoom() === 16", 10)
        caja = pg.locator("#map").bounding_box()
        medio = caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2
        pg.mouse.click(*medio)
        cartel = pg.locator(".maplibregl-popup:not(.mapa-tip)").inner_text()
        for t in ("Acevedo 479", "2.672 m²", "levantando los pisos", "Empezó en marzo de 2026"):
            self.assertIn(t, cartel)
        pg.click(".maplibregl-popup-close-button")
        # ver la calle: se elige un lugar y se abre en otra pestaña
        pg.click(".ver-calle")
        self.assertIn("Tocá un lugar", pg.inner_text("#zonaAviso"))
        pg.keyboard.press("Escape")
        self.assertEqual(pg.locator("#zonaAviso").count(), 0)
        # (sin abrirla: acá no hay internet)
        ev(pg, "void (HTMLAnchorElement.prototype.click = function () { window.abre = this; })")
        pg.click(".ver-calle")
        pg.mouse.click(*medio)
        esperar(pg, "!!window.abre", 5)
        lugar = ev(pg, "J().obras().then(o => o[0].slice(0, 2))")
        self.assertEqual(ev(pg, "[abre.target, abre.rel]"), ["_blank", "noopener noreferrer"])
        direccion = ev(pg, "abre.href")
        self.assertIn("map_action=pano&viewpoint=", direccion)
        la, lo = (float(v) for v in direccion.split("viewpoint=")[1].split(","))
        self.assertLess(abs(la - lugar[0]) + abs(lo - lugar[1]), 0.0002)
        self.assertEqual(pg.locator("#zonaAviso, .maplibregl-popup:not(.mapa-tip)").count(), 0)
        self.assertEqual(errores, [])

    def test_robos_y_referencias(self):
        """Los colores de los robos y qué dice de cada lugar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        # una Ciudad partida en cinco franjas, de menos a más
        ev(
            pg,
            """void (() => {
  const clases = [[0, [254, 229, 217]], [25, [252, 174, 145]], [50, [251, 106, 74]],
    [75, [222, 45, 38]], [90, [165, 15, 21]]];
  const c = Object.assign(document.createElement('canvas'), { width: 50, height: 10 });
  const x = c.getContext('2d');
  clases.forEach(([, rgb], i) => { x.fillStyle = `rgb(${rgb})`; x.fillRect(i * 10, 0, 10, 10); });
  const lugar = S.items.find(hasSpot);
  S.envData = Promise.resolve({ delitos: { png: true, anio: '2025', clases },
    grilla: { lon0: lugar.lo - 0.1, lon1: lugar.lo + 0.1, lat0: lugar.la - 0.1,
      lat1: lugar.la + 0.1 } });
  J().capaImagen = () => new Promise(r => c.toBlob(b => r(URL.createObjectURL(b))));
  S.filtered = [];
  redrawPoints();
  S.mapa.map.jumpTo({ center: [lugar.lo, lugar.la], zoom: 11 });
})()""",
        )
        self.alternar_capa(pg, "seguridad")
        esperar(pg, "!!S.mapa.map.getLayer('e-delitos')", 10)
        pg.keyboard.press("Escape")
        caja = pg.locator("#map").bounding_box()
        # al tocar de izquierda a derecha, cada vez más
        dice = []
        for parte in (0.15, 0.35, 0.5, 0.65, 0.85):
            x = ev(
                pg, f"S.mapa.map.project([S.mapa.map.getCenter().lng + {parte - 0.5} * 0.2, 0]).x"
            )
            pg.mouse.click(caja["x"] + x, caja["y"] + 330)
            dice.append(pg.locator(".maplibregl-popup b").inner_text())
            pg.click(".maplibregl-popup-close-button")
        cuantos = ["Muy pocos", "Pocos", "Bastantes", "Muchos", "Muchísimos"]
        self.assertEqual(dice, [f"{c} robos y hurtos" for c in cuantos])
        # las referencias lo dicen con las mismas palabras, y al abrirse
        # no aparece por un momento la barra para desplazarlas
        barra = ev(
            pg,
            """new Promise(fin => {
  const caja = $('.map-legend'), cuerpo = $('.refs-cuerpo'), t0 = performance.now();
  const cerrada = caja.offsetHeight;
  let hubo = false;
  caja.open = true;
  const mirar = () => {
    // (en el primer cuadro todavía está cerrada y no se ve nada)
    hubo ||= getComputedStyle(caja).overflowY !== 'hidden'
      || (caja.offsetHeight > cerrada && cuerpo.scrollHeight > cuerpo.clientHeight);
    if (performance.now() - t0 < 500) requestAnimationFrame(mirar); else fin(hubo);
  };
  mirar();
})""",
        )
        self.assertFalse(barra)
        textos = pg.locator("#mapRefs .lista span").all_inner_texts()
        self.assertEqual([t.split(":")[0] for t in textos[1:]], cuantos)
        self.assertIn("Denunciados en 2025", textos[0])
        self.assertEqual(errores, [])

    def test_busqueda_del_dia(self):
        """Se pide sola al abrir por primera vez en el día."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pide = f"POST /repos/{REPO}/actions/workflows/buscar.yml/dispatches"
        esperar(pg, "!!busquedaDelDia.vista", 10)
        self.assertEqual(self.gh.pedidos.count(pide), 1)
        self.assertIn("la búsqueda de hoy", pg.inner_text("#toast"))
        # al volver a la pestaña o abrirla otra vez, no se repite
        ev(pg, "document.dispatchEvent(new Event('visibilitychange'))")
        self.gh.corridas = [self.corrida(1, "buscar", 0.1, status="queued", conclusion=None)]
        ev(pg, "localStorage.removeItem('busquedaPedida')")
        pg.reload()
        self.listo(pg)
        pg.wait_for_timeout(500)
        self.assertEqual(self.gh.pedidos.count(pide), 1)
        # quedó abierta de un día para el otro: se pide la del nuevo día
        self.gh.corridas = []
        ev(pg, "(busquedaDelDia.vista = '2026-01-01', 1)")
        ev(pg, "document.dispatchEvent(new Event('visibilitychange'))")
        esperar(pg, "busquedaDelDia.vista === todayISO() && S.searchAsked", 5)
        self.assertEqual(self.gh.pedidos.count(pide), 2)
        self.assertEqual(errores, [])

    def test_puntos_agrupados(self):
        """Con miles, de lejos se juntan; los favoritos, nunca."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        rasgos = "capa => S.mapa.map.queryRenderedFeatures({ layers: [capa] })"
        self.assertEqual(ev(pg, f"({rasgos})('grupos').length"), 0)  # son pocos: sueltos
        self.assertFalse(pg.locator("#refGrupos").evaluate("e => !e.hidden"))
        ev(
            pg,
            """void (() => {
  const uno = S.items.find(hasSpot);
  S.items = Array.from({ length: 3000 }, (_, i) => ({
    ...uno, id: 'x' + i, u: ['x' + i], _k: undefined,
    la: -34.6 + (i % 60 - 30) * 0.0011, lo: -58.44 + (Math.floor(i / 60) - 25) * 0.0013 }));
  S.byId = new Map(S.items.map(x => [x.id, x]));
  S.byUid = S.byId;
  S.marks = { x1500: { fav: 1 } };
  refresh();
})()""",
        )
        esperar(pg, f"({rasgos})('grupos').length > 5", 15)
        self.assertTrue(pg.locator("#refGrupos").evaluate("e => !e.hidden"))
        # entre todos, los que son; el favorito, aparte
        cuantos = ev(
            pg,
            f"[...new Map([...({rasgos})('grupos'), ...({rasgos})('juntos')]"
            ".map(f => [JSON.stringify(f.geometry), f.properties.cuantos ?? f.properties.n]))"
            ".values()].reduce((a, b) => a + b, 0)",
        )
        self.assertGreater(cuantos, 2500)
        self.assertEqual(ev(pg, f"({rasgos})('deptos').map(f => f.properties.id).join()"), "x1500")
        # y nada de eso queda tapado por los círculos
        orden = ev(pg, "S.mapa.map.getStyle().layers.map(l => l.id)")
        encima = [orden.index(c) for c in ("grupos", "juntos", "deptos", "grupos-n", "mirado")]
        self.assertEqual(encima, sorted(encima))
        # al tocar uno, el mapa se acerca; de cerca, están sueltos
        medio = ev(
            pg,
            f"""(() => {{
  const r = $('#map').getBoundingClientRect();
  const lejos = p => Math.hypot(p.x - r.width / 2, p.y - r.height / 2);
  return ({rasgos})('grupos').map(f => S.mapa.map.project(f.geometry.coordinates))
    .sort((a, b) => lejos(a) - lejos(b)).map(p => [p.x + r.left, p.y + r.top])[0]; }})()""",
        )
        pg.mouse.move(*medio)
        pg.wait_for_selector(".mapa-tip")
        self.assertRegex(pg.inner_text(".mapa-tip"), r"\d+ departamentos, desde USD [\d.]+\nTocá")
        antes = ev(pg, "S.mapa.map.getZoom()")
        pg.mouse.click(*medio)
        esperar(pg, f"S.mapa.map.getZoom() > {antes + 0.5} && !S.mapa.map.isMoving()", 10)
        ev(pg, "S.mapa.map.jumpTo({ zoom: 15.2 })")
        esperar(pg, f"!({rasgos})('grupos').length && ({rasgos})('juntos').length > 20", 15)
        self.assertEqual(errores, [])

    def test_cerca_de_una_direccion(self):
        """Lo que está a tantos metros de una dirección."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        punto = ev(pg, "({ x: S.items[0].lo, y: S.items[0].la })")
        hay = {"cod_partido": "caba", "direccion": "THAMES 1500, CABA", "coordenadas": punto}
        pg.route(
            "https://servicios.usig.buenosaires.gob.ar/**",
            lambda r: r.fulfill(
                json={"direccionesNormalizadas": [hay]},
                headers={"Access-Control-Allow-Origin": "*"},
            ),
        )
        antes = ev(pg, "S.filtered.length")
        ev(pg, "abrirFiltros('barrios')")
        pg.fill("#nearQ", "Thames 1500")
        pg.press("#nearQ", "Enter")
        esperar(pg, "S.state.near?.label === 'THAMES 1500'", 5)
        ev(pg, "setNearRadius(300)")
        quedan = ev(pg, "S.filtered.length")
        self.assertTrue(0 < quedan < antes, quedan)
        self.assertTrue(ev(pg, "S.filtered.every(x => x._d <= 300 || x._d == null)"))
        self.assertIn("THAMES 1500", pg.inner_text("#activeFilters"))
        ev(pg, "clearNear()")
        self.assertEqual(ev(pg, "S.filtered.length"), antes)
        self.assertEqual(errores, [])

    def test_filtros_guardados(self):
        """Guardar los filtros, volver a ellos, renombrar y borrar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        balcon = "[data-quick=balcon]"
        antes = ev(pg, "S.filtered.length")
        pg.click(balcon)
        con_balcon = ev(pg, "S.filtered.length")
        self.assertNotEqual(con_balcon, antes)
        pg.click(".results [data-showfilters]")
        pg.click("#presetMenu summary")
        pg.fill("#presetName", "Con balcón")
        pg.press("#presetName", "Enter")
        esperar(pg, "S.state.presets.length === 1", 5)
        self.assertEqual(pg.inner_text("#presetMenu summary"), "Con balcón")
        pg.click("#hideFilters")
        pg.click(balcon)
        self.assertEqual(ev(pg, "S.filtered.length"), antes)
        pg.click(".results [data-showfilters]")
        pg.click("#presetMenu summary")
        pg.click(".pm-name")
        self.assertEqual(ev(pg, "S.filtered.length"), con_balcon)
        # si fue sin querer, se deshace
        pg.click("#toast button:has-text('Deshacer')")
        self.assertEqual(ev(pg, "S.filtered.length"), antes)
        esperar(pg, f"$('#count').textContent === fmt({antes})", 3)
        pg.click("#presetMenu summary")
        pg.click(".pm-name")
        self.assertEqual(ev(pg, "S.filtered.length"), con_balcon)
        pg.click("#presetMenu summary")
        pg.click("[data-preset=rename]")
        pg.fill(".pm-edit", "Balcones")
        pg.press(".pm-edit", "Enter")
        # queda guardado en el perfil: está al volver a entrar
        for _ in range(60):
            if any("Balcones" in t for t in self.gh.guardado.values()):
                break
            pg.wait_for_timeout(200)
        pg.reload()
        self.listo(pg)
        pg.click(".results [data-showfilters]")
        self.assertEqual(pg.inner_text("#presetMenu summary"), "Balcones")
        pg.click("#presetMenu summary")
        pg.click("[data-preset=del]")
        pg.click("dialog.pregunta [value=si]")
        esperar(pg, "S.state.presets.length === 0", 5)
        self.assertEqual(errores, [])

    def test_favoritos_notas_y_comparar(self):
        """Marcar, anotar, comparar y descargar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860}, accept_downloads=True)
        tarjetas = pg.locator(".card:not(.sk)")
        for i in range(3):
            tarjetas.nth(i).locator(".heart").click()
            tarjetas.nth(i).get_by_role("button", name="Comparar").click()
        self.assertEqual(ev(pg, "S.favN"), 3)
        pg.click("#cmpOpen")
        self.assertEqual(pg.locator(".cmp-wrap tbody tr").first.locator("td").count(), 3)
        self.assertIn("USD por m²", pg.inner_text(".cmp-wrap"))
        pg.keyboard.press("Escape")
        tarjetas.nth(0).locator(".title").click()
        # la nota queda aunque se cambie de página sin esperar
        pg.fill("#noteBox", "Visitar el sábado")
        ficha = pg.url
        pg.goto(self.url + "creditos-hipotecarios/")
        pg.goto(ficha)
        self.listo(pg)
        pg.wait_for_selector("#noteBox")
        self.assertEqual(pg.input_value("#noteBox"), "Visitar el sábado")
        # cerrar la ficha y tocar Favoritos enseguida (la dirección
        # todavía está volviendo de la ficha): queda en Favoritos
        ev(pg, "closeDetail(); $('#favBtn').click()")
        pg.wait_for_timeout(500)
        esperar(pg, "S.favView && S.filtered.length === 3", 5)
        self.assertTrue(pg.url.endswith("/favoritos/"), pg.url)
        pg.go_back()
        esperar(pg, "!S.favView && location.pathname === '/buscar/'", 5)
        pg.go_forward()
        esperar(pg, "S.favView && S.filtered.length === 3", 5)
        with pg.expect_download() as baja:
            pg.click("[data-export=xlsx]")
        self.assertRegex(baja.value.suggested_filename, r"\.xlsx$")
        planilla = zipfile.ZipFile(baja.value.path())
        self.assertIsNone(planilla.testzip())
        self.assertIn("Visitar el sábado", "".join(
            planilla.read(n).decode() for n in planilla.namelist() if n.endswith(".xml")
        ))  # fmt: skip
        # el PDF, con las fotos que preparó la PC (el primero, no: se
        # las pide), y la nota en un casillero para seguir escribiendo
        ids = ev(pg, "S.filtered.map(x => x.id)")
        lienzo = "Object.assign(document.createElement('canvas'), { width: 40, height: 30 })"
        jpg = ev(pg, f"{lienzo}.toDataURL('image/jpeg').split(',')[1]")
        self.publicar(
            {
                f"fotos/{fotos.file_name(c)}": {"fotos": [{"w": 40, "h": 30, "jpg": jpg}]}
                for c in ids[1:]
            }
        )
        pg.reload()
        esperar(pg, "S.favView && S.filtered?.length === 3")
        with pg.expect_download() as baja:
            pg.click("[data-export=pdf]")
        self.assertRegex(baja.value.suggested_filename, r"^Favoritos de Matías .*\.pdf$")
        pdf = baja.value.path().read_bytes()
        self.assertTrue(pdf.startswith(b"%PDF-1.7") and pdf.endswith(b"%%EOF\n"))
        self.assertEqual(len(re.findall(rb"/Type /Page ", pdf)), 3)
        self.assertEqual(len(re.findall(rb"/Subtype /Widget", pdf)), 9)
        # las fotos de dos y el mapa de los tres
        self.assertEqual(len(re.findall(rb"/Filter /DCTDecode", pdf)), 2 + 3)
        self.assertIn("Visitar el sábado".encode("utf-16-be").hex().upper().encode(), pdf)
        esperar(pg, "$('#toast').textContent.includes('A uno le faltan fotos')", 5)
        self.assertEqual(errores, [])

    def publicar(self, archivos):
        """Suma archivos a lo publicado (y los saca al terminar)."""
        for ruta, datos in archivos.items():
            cuerpo = gzip.compress(json.dumps(datos).encode())
            sha = blob_sha(cuerpo)
            self.gh.blobs[sha] = cuerpo
            entrada = {"path": ruta, "type": "blob", "sha": sha}
            self.gh.arbol.append(entrada)
            self.addCleanup(self.gh.arbol.remove, entrada)
        self.gh.version = "d" * 40

    def registro(self, eventos, diagnostico=None):
        """Lo que publicó la PC de cada corrida, para esta prueba."""
        datos = {"eventos": eventos, "diagnostico": diagnostico}
        cuerpo = gzip.compress(json.dumps(datos).encode())
        sha = blob_sha(cuerpo)
        self.gh.blobs[sha] = cuerpo
        archivo = next(x for x in self.gh.arbol if x["path"] == "eventos.json.gz")
        self.addCleanup(archivo.update, sha=archivo["sha"])
        archivo["sha"] = sha

    def corrida(self, i, flujo, hace, tarda=0.5, **mas):
        """Una corrida de GitHub que empezó hace tantos minutos."""
        hora = lambda m: (datetime.now(UTC) - timedelta(minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
        return {
            "id": i,
            "path": f".github/workflows/{flujo}.yml",
            "status": "completed",
            "conclusion": "success",
            "event": "workflow_dispatch",
            "triggering_actor": {"login": "matias"},
            "created_at": hora(hace),
            "run_started_at": hora(hace),
            "updated_at": hora(hace - tarda),
            "html_url": f"https://github.com/x/{i}",
            "display_title": "Buscar novedades",
            **mas,
        }

    def eventos_de_prueba(self):
        """Un día de corridas, con una búsqueda incompleta."""
        sola = {"triggering_actor": {"login": "github-actions[bot]"}}
        leer = {"display_title": "Zonaprop: leer los favoritos"}
        self.gh.corridas = [
            self.corrida(9, "zonaprop", 20, **sola, **leer),
            self.corrida(
                8, "programa", 20.4, event="schedule", display_title="Búsqueda automática"
            ),
            self.corrida(7, "buscar", 90, 56, display_title="Bajar todo de nuevo"),
            self.corrida(6, "zonaprop", 100, conclusion="failure", **leer),
            *[self.corrida(100 + i, "programa", 200 + i, event="schedule") for i in range(60)],
        ]
        self.gh.pasos = [
            {
                "name": "Buscar",
                "status": "completed",
                "conclusion": "success",
                "started_at": "2026-12-23T18:00:00Z",
                "completed_at": "2026-12-23T18:55:00Z",
            }
        ]
        self.gh.cambios = [
            {
                "sha": "d" * 40,
                "commit": {
                    "message": "Rango de precios",
                    "committer": {"date": self.corrida(0, "x", 95)["created_at"]},
                },
                "html_url": "https://github.com/x/c",
            }
        ]
        portales = {
            "zonaprop": {"fase": "listo", "mensaje": "Listo: 27.531 avisos"},
            "mercadolibre": {"fase": "error", "mensaje": "Mercado Libre dejó de contestar"},
        }
        self.registro(
            [
                {
                    "corrida": "7",
                    "tipo": "buscar",
                    "inicio": self.corrida(0, "x", 89)["created_at"],
                    "fin": self.corrida(0, "x", 35)["created_at"],
                    "resultado": "parcial",
                    "portales": portales,
                    "sumados": 32008,
                    "desde_cero": True,
                    "avisos": ["15:25:50 Mercado Libre: No hay conexión con Mercado Libre"],
                    "version": "909885d",
                }
            ],
            {"fecha": "2026-12-23T16:11:38", "lineas": ["Base: 190 MB"]},
        )

    def test_eventos(self):
        """Todo lo que corrió, con su resultado de verdad."""
        self.eventos_de_prueba()
        pg, errores = self.abrir(viewport={"width": 1400, "height": 900})
        pg.goto(self.url + "estado/")
        pg.wait_for_selector("#evTabla table")
        filas = pg.locator("#evTabla tbody tr").all_inner_texts()
        self.assertEqual(len(filas), 41)  # (la primera página y un cambio)
        self.assertIn("Zonaprop: leer los favoritos", filas[0])
        self.assertIn("Control automático", filas[1])
        self.assertIn("Pidió leer los favoritos", filas[1])
        self.assertIn("Bajar todo de nuevo", filas[2])
        self.assertIn("Quedó incompleta", filas[2])
        self.assertIn("Mercado Libre", filas[2])
        self.assertIn("Rango de precios", filas[3])
        self.assertIn("Falló", filas[4])
        self.assertIn("Incompleto en la última búsqueda", pg.inner_text("#estPortales"))
        # el detalle, con los pasos de GitHub; se cierra con lo mismo
        pg.click("[data-ver=c7]")
        esperar(pg, "$('.ev-det')?.textContent.includes('Buscar: 55 min')")
        detalle = pg.inner_text(".ev-det")
        for dice in (
            "Mercado Libre dejó de contestar",
            "No hay conexión",
            "909885d",
            "una persona",
        ):
            self.assertIn(dice, detalle)
        self.assertEqual(ev(pg, "document.activeElement.dataset.ver"), "c7")
        pg.click("[data-ver=c7]")
        pg.wait_for_selector(".ev-det", state="detached")
        # los que tuvieron problemas, y los más viejos
        pg.click("#eventos .chip:has-text('Con problemas')")
        self.assertEqual(pg.locator("#evTabla tbody tr").count(), 2)
        pg.click("#eventos .chip:has-text('Todo')")
        pg.click("#evMas")
        pg.wait_for_selector("#evMas", state="detached")
        self.assertEqual(pg.locator("#evTabla tbody tr").count(), 65)
        # el diagnóstico de Ajustes lleva lo de la PC y los errores
        ev(pg, "keepError('se rompió <algo>', 'x.js:1')")
        pg.goto(self.url + "ajustes/#diag")
        pg.wait_for_selector("#diagCopy")
        esperar(pg, "!!AJ.registro")
        texto = json.loads(ev(pg, "diagText()"))
        self.assertEqual(texto["pc"]["diagnostico"]["lineas"], ["Base: 190 MB"])
        self.assertEqual(texto["pc"]["corridas"][0]["resultado"], "parcial")
        self.assertEqual(texto["errores"][-1]["msg"], "se rompió <algo>")
        pg.click("#diag summary")
        esperar(pg, "$('#diag').innerText.includes('se rompió <algo>')", 5)
        self.assertEqual(errores, [])

    def test_lo_que_se_publico_desde_la_ultima_visita(self):
        """Los eventos de ahora, no los de la versión guardada."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 900})
        # la PC busca y publica después de que se abrió la página
        self.eventos_de_prueba()
        self.gh.version = "d" * 40
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#diagCopy")
        esperar(pg, "AJ.registro?.eventos.length === 1", 10)
        self.gh.version = "e" * 40
        self.registro([{"corrida": "7", "tipo": "buscar", "resultado": "ok", "inicio": None}])
        pg.goto(self.url + "estado/")
        esperar(pg, "$('#evTabla').textContent.includes('Bajar todo de nuevo')", 10)
        esperar(pg, "EVENTOS.registro[0]?.resultado === 'ok'", 10)
        self.assertNotIn("sin datos de los portales", pg.inner_text("#evTabla"))
        self.assertEqual(errores, [])

    def test_eventos_en_el_celular(self):
        """La tabla no ensancha la página."""
        self.eventos_de_prueba()
        pg, errores = self.abrir(viewport={"width": 390, "height": 844}, has_touch=True)
        pg.goto(self.url + "estado/")
        pg.wait_for_selector("#evTabla table")
        pg.click("[data-ver=c7]")
        esperar(pg, "$('.ev-det')?.textContent.includes('Buscar: 55 min')")
        self.assertLessEqual(ev(pg, "document.documentElement.scrollWidth"), 390)
        self.assertEqual(errores, [])

    def test_ajustes_y_cuenta(self):
        """El rango, el horario, las personas y la contraseña."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#capVal")

        def ajustes():
            return json.loads(self.gh.guardado["datos/ajustes.json"])

        pg.fill("#capMin", "300000")
        pg.fill("#capVal", "200000")
        pg.click("#rango button")
        pg.wait_for_selector("text=El mínimo tiene que ser menor que el máximo")
        self.assertNotIn("datos/ajustes.json", self.gh.guardado)
        pg.fill("#capMin", "50000")
        pg.click("#rango button")
        pg.wait_for_selector("text=desde la próxima búsqueda")
        self.assertEqual(ajustes(), {"precio_max_usd": 200000, "precio_min_usd": 50000})
        # si busca sola la primera vez que se abre en el día
        self.assertTrue(pg.is_checked("#schOn"))
        pg.click("#schOn")
        pg.wait_for_selector("text=Listo: solo busca cuando tocás")
        self.assertEqual(ajustes()["programa"], {"activo": False})
        # las horas: de 24 o con a. m. y p. m.
        self.assertEqual(ev(pg, "horaCorta(new Date(2026, 0, 1, 15, 5))"), "15:05")
        pg.locator("label:has(input[name=horas][value='12'])").click()
        self.assertEqual(
            re.sub(r"\s", " ", ev(pg, "horaCorta(new Date(2026, 0, 1, 15, 5))")), "3:05 p. m."
        )
        pg.locator("label:has(input[name=horas][value='24'])").click()
        self.assertEqual(ev(pg, "horaCorta(new Date(2026, 0, 1, 0, 5))"), "00:05")
        self.assertEqual(ajustes()["precio_max_usd"], 200000)  # (lo demás queda)
        # borrar todo: hay que escribirlo (y se puede cancelar)
        self.gh.pedidos.clear()
        ev(pg, "$('[data-borrar=todo]').closest('details')?.setAttribute('open', '')")
        pg.click("[data-borrar=todo]")
        self.assertTrue(pg.is_disabled("dialog.pregunta [value=si]"))
        pg.click("dialog.pregunta [value=no]")
        self.assertFalse(any(p.endswith("/dispatches") for p in self.gh.pedidos))
        # una persona nueva, con su contraseña y su perfil
        pg.wait_for_selector("#ctaPersonas b")
        pg.click("#ctaAdmin summary:has-text('Sumar')")
        pg.fill("#ctaPersonaNombre", "Camila")
        pg.fill("#ctaPersonaClave", "otra clave larga")
        pg.fill("#ctaPersonaMia", "no es esta clave")
        pg.click("#ctaFormPersona button")
        pg.wait_for_selector(".cuenta-msg.error")
        self.assertEqual(self.gh.acceso, self.acceso)
        pg.fill("#ctaPersonaMia", CLAVE)
        pg.click("#ctaFormPersona button")
        pg.wait_for_selector("#ctaPersonas b:has-text('Camila')")
        self.assertNotIn("otra clave larga", self.gh.acceso)
        pg.click("[data-cuenta=borrar-persona]")
        pg.click("dialog.pregunta [value=si]")
        esperar(pg, "!$('#ctaPersonas').textContent.includes('Camila')", 10)
        # sin la fecha en que vence el token, se puede anotar
        self.assertFalse(pg.is_visible("#ctaFormVence"))
        sin_fecha = json.loads(self.gh.acceso)
        del sin_fecha["token_vence"]
        self.gh.acceso = json.dumps(sin_fecha)
        pg.reload()
        pg.fill("#ctaVenceEl", "2027-03-01")
        pg.click("#ctaFormVence button")
        pg.wait_for_selector("text=El token vence el 01/03/2027")
        self.assertEqual(json.loads(self.gh.acceso)["token_vence"], "2027-03-01")
        self.assertFalse(pg.is_visible("#ctaFormVence"))
        # o que no vence
        self.gh.acceso = json.dumps(sin_fecha)
        pg.reload()
        pg.click("[data-cuenta=no-vence]")
        pg.wait_for_selector("text=El token no vence")
        self.assertEqual(json.loads(self.gh.acceso)["token_vence"], "nunca")
        self.assertFalse(pg.is_visible("#ctaFormVence"))
        # al crear otro desde acá, la fecha se pone sola
        ev(pg, "$('#ctaCrearToken').closest('details').open = true")
        ev(
            pg,
            "$('#ctaCrearToken').addEventListener('click', e => e.preventDefault(), {once: true})",
        )
        pg.click("#ctaCrearToken")
        en_90 = (datetime.now(ACA) + timedelta(days=90)).date().isoformat()
        self.assertEqual(pg.input_value("#ctaTokenVence"), en_90)
        # cambiar la contraseña: la vieja deja de servir
        pg.click("[data-cuenta=clave]")
        for campo, valor in (("Actual", CLAVE), ("Nueva", "una clave nueva"), ("Repetir", "x")):
            pg.fill(f"#cta{campo}", valor)
        pg.click("#ctaFormClave button")
        pg.wait_for_selector(".cuenta-msg.error")
        pg.fill("#ctaRepetir", "una clave nueva")
        pg.click("#ctaFormClave button")
        pg.wait_for_selector("text=la próxima vez entrá con la contraseña nueva")
        pg.click("[data-cuenta=salir]")
        pg.wait_for_selector("#accesoClave")
        pg.fill("#accesoUsuario", "Matías")
        pg.fill("#accesoClave", CLAVE)
        pg.click("#formAcceso button[type=submit]")
        pg.wait_for_selector("#formAcceso [role=alert]:not(:empty), .acceso-error:not([hidden])")
        pg.fill("#accesoClave", "una clave nueva")
        pg.click("#formAcceso button[type=submit]")
        pg.wait_for_url("**/buscar/**")
        self.assertEqual(errores, [])

    def test_ficha(self):
        """Pasar de una a otra, leerla y volver al mismo lugar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ids = ev(pg, "S.filtered.slice(0, 40).map(x => x.id)")
        elegida = f".card[data-id='{ids[12]}']"
        pg.locator(elegida).scroll_into_view_if_needed()
        antes = ev(pg, "$('.results').scrollTop")
        self.assertGreater(antes, 0)
        pg.click(f"{elegida} .specs")
        pg.wait_for_selector(".d-precio")
        self.assertTrue(ev(pg, "$('#layout').inert && document.activeElement.id === 'ficha'"))
        # volver deja la lista donde estaba, con el foco en la tarjeta
        pg.click("#fichaVolver")
        esperar(pg, "location.pathname === '/buscar/'", 5)
        self.assertEqual(ev(pg, "$('.results').scrollTop"), antes)
        en_foco = "document.activeElement.closest('.card')?.dataset.id"
        self.assertEqual(ev(pg, en_foco), ids[12])
        # la siguiente con el botón y con la flecha; Atrás vuelve igual
        pg.keyboard.press("Enter")
        pg.wait_for_selector(".d-precio")
        pg.click(".d-paso[aria-label=Siguiente]")
        esperar(pg, f"S.selected === {json.dumps(ids[13])}", 5)
        pg.wait_for_selector(".d-precio")
        for _ in range(7):
            pg.keyboard.press("ArrowRight")
        pg.wait_for_selector(f"#noteBox[data-id='{ids[20]}']")
        # la nota se guarda aunque se cierre enseguida
        pg.fill("#noteBox", "Preguntar por las expensas")
        pg.check("[data-mark=contacted]")
        pg.go_back()
        esperar(pg, "location.pathname === '/buscar/' && !fichaAbierta()", 5)
        marcas = f"markFor(S.byId.get({json.dumps(ids[20])}))"
        self.assertEqual(ev(pg, f"{marcas}.note"), "Preguntar por las expensas")
        self.assertEqual(ev(pg, f"{marcas}.contacted"), 1)
        # y la lista se movió hasta la última que se vio
        tarjeta = pg.locator(f".card[data-id='{ids[20]}']").bounding_box()
        self.assertTrue(60 < tarjeta["y"] < 860)
        self.assertEqual(errores, [])

    def test_descartar_sin_perder_el_lugar(self):
        """La tarjeta se va, la lista no salta y se puede deshacer."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ids = ev(pg, "S.filtered.slice(0, 40).map(x => x.id)")
        elegida = f".card[data-id='{ids[20]}']"
        orden = "$$('.card[data-id]').map(e => e.dataset.id)"
        ev(pg, f"irALaTarjeta('{ids[20]}')")
        pg.wait_for_timeout(700)
        antes = ev(pg, "$('.results').scrollTop")
        self.assertGreater(antes, 0)
        # las que siguen son las mismas tarjetas, no unas nuevas
        ev(pg, f"$(\".card[data-id='{ids[21]}']\").marca = 1")
        pg.click(f"{elegida} [data-mark=discard]")
        esperar(pg, f"!$(\"{elegida}\") && !$('.se-va')", 5)
        self.assertAlmostEqual(ev(pg, "$('.results').scrollTop"), antes, delta=2)
        self.assertEqual(ev(pg, f"$(\".card[data-id='{ids[21]}']\").marca"), 1)
        self.assertEqual(ev(pg, orden)[:39], [*ids[:20], *ids[21:]])
        pg.click("#toast button")
        pg.wait_for_selector(elegida)
        self.assertEqual(ev(pg, orden)[:40], ids)
        self.assertAlmostEqual(ev(pg, "$('.results').scrollTop"), antes, delta=2)
        self.assertEqual(pg.locator("#toast button").count(), 0)
        self.assertEqual(errores, [])

    def test_lo_que_se_mueve_no_vuelve_a_empezar(self):
        """Al redibujar cambia solo lo distinto."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        # el corazón y Comparar dejan la foto que se estaba mirando
        x = ev(pg, "S.filtered.find(x => x.ph?.length > 2).id")
        tarjeta = f".card[data-id='{x}']"
        for _ in range(2):
            pg.click(f"{tarjeta} [data-ph='1']", force=True)
        pg.click(f"{tarjeta} .heart")
        pg.click(f"{tarjeta} [data-cmp]")
        esperar(pg, f'$("{tarjeta} .heart.on")', 5)
        self.assertEqual(pg.get_attribute(f"{tarjeta} .ph", "data-i"), "2")
        self.assertEqual(
            ev(pg, f"$$(\"{tarjeta} .dots i\").findIndex(i => i.classList.contains('on'))"), 2
        )
        # la barra de la búsqueda pasa de a poco de un ancho al otro
        portales = "{ zonaprop: { fase: 'fichas', hechas: %d, total: 100 } }"
        avance = "S.running = true; renderRun({ portals: " + portales + " })"
        ev(pg, avance % 10)
        pg.wait_for_timeout(50)
        anotar = "e => window.corre.add(e.target.className + ' ' + e.propertyName)"
        ev(pg, "void (window.corre = new Set())")
        ev(pg, f"document.addEventListener('transitionrun', {anotar})")
        ev(pg, avance % 60)
        esperar(pg, "window.corre.has(' width')", 5)
        self.assertEqual(errores, [])

    def test_ficha_con_internet_lento(self):
        """Se abre con lo de la lista y se completa cuando llega."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        x = json.dumps(ev(pg, "S.filtered.find(x => x.ph?.length && x.p).id"))
        llega = "new Promise(r => { window.llegar = r })"
        ev(pg, f"void (J().ficha = () => {llega}.then(() => []))")
        ev(pg, f"void openDetail({x})")
        pg.wait_for_selector(".d-precio")
        self.assertIn("Cargando lo que dice el aviso", pg.inner_text(".d-main"))
        self.assertGreater(pg.locator(".d-fotos img").count(), 0)
        pg.locator("#noteBox").press_sequentially("Ver el lunes")
        ev(pg, "window.llegar()")
        esperar(pg, "!$('.d-main').textContent.includes('Cargando lo que dice')", 5)
        self.assertEqual(pg.input_value("#noteBox"), "Ver el lunes")
        self.assertEqual(ev(pg, "document.activeElement.id"), "noteBox")
        pg.keyboard.press("Tab")
        ev(pg, "closeDetail()")
        esperar(pg, "location.pathname === '/buscar/'", 5)
        # Atrás antes de que se abra: no se abre
        ev(pg, f"void openDetail({x}); history.back()")
        esperar(pg, "location.pathname === '/buscar/'", 5)
        pg.wait_for_timeout(400)
        self.assertFalse(ev(pg, "fichaAbierta()"))
        self.assertEqual(errores, [])

    def test_fotos_en_grande(self):
        """Se abren, se pasan, se deslizan y se cierran."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(pg, "void openDetail(S.filtered.find(x => x.ph?.length > 2).id)")
        esperar(pg, "$('.d-main') && !$('.d-main').textContent.includes('Cargando lo que')", 5)
        n = ev(pg, "detailHTML.photos.length")
        pg.locator(".d-fotos [data-lb='1']").click()
        pg.wait_for_selector(".lightbox[open]")
        cual = (
            "Math.round($('.lb-tira').scrollLeft / $('.lb-tira').clientWidth * 100) / 100"
            " + ' ' + $('.lb-n').textContent"
        )
        esperar(pg, f"{cual} === '1 2 de {n}'", 5)
        pg.keyboard.press("ArrowRight")
        esperar(pg, f"{cual} === '2 3 de {n}'", 5)
        pg.click(".lb-prev")
        pg.click(".lb-prev")
        pg.click(".lb-prev")  # de la primera a la última
        esperar(pg, f"{cual} === '{n - 1} {n} de {n}'", 5)
        # con el dedo (o la rueda): el número sigue a la foto
        ev(pg, "$('.lb-tira').scrollTo({ left: 0, behavior: 'instant' })")
        esperar(pg, f"{cual} === '0 1 de {n}'", 5)
        # Escape cierra las fotos y no la ficha; el foco vuelve
        pg.keyboard.press("Escape")
        pg.wait_for_selector(".lightbox", state="detached")
        self.assertTrue(ev(pg, "fichaAbierta()"))
        self.assertEqual(ev(pg, "document.activeElement.dataset.lb"), "1")
        esperar(pg, "!$('[style*=view-transition]')", 5)
        # afuera de la foto, también (aunque se esté abriendo)
        pg.click(".d-allph")
        esperar(pg, "document.getAnimations().length", 5)
        pg.mouse.click(5, 400)
        pg.wait_for_selector(".lightbox", state="detached")
        self.assertEqual(errores, [])

    def test_filtros_en_una_ventana(self):
        """Se abren encima de la lista y se aplican en el momento."""
        pg, errores = self.abrir(viewport={"width": 1500, "height": 900})
        # la lista, dos tercios; el mapa, uno
        self.assertAlmostEqual(ev(pg, "$('.results').offsetWidth / innerWidth"), 2 / 3, delta=0.01)
        self.assertAlmostEqual(ev(pg, "$('.mapwrap').offsetWidth / innerWidth"), 1 / 3, delta=0.01)
        abrir = ".results [data-showfilters]"
        pg.click(abrir)
        self.assertTrue(ev(pg, "$('#layout').inert && $('.top').inert"))
        self.assertEqual(ev(pg, "$$('#filterBody section.fgroup').length"), 8)
        self.assertEqual(ev(pg, "$('#filterBody').scrollWidth - $('#filterBody').clientWidth"), 0)
        self.assertEqual(ev(pg, REVISAR_PAGINA), [])
        # una cantidad o varias seguidas; al volver a tocarla, se saca
        rango = "JSON.stringify(Object.values(S.state.rng.am))"
        ambientes = pg.locator("[data-cant^='am.']")
        pasos = [
            (1, "[2,2]"),
            (3, "[2,4]"),
            (5, "[2,null]"),
            (1, "[3,null]"),
            (4, "[5,5]"),
            (4, "[null,null]"),
            (0, "[1,1]"),
            (2, "[null,3]"),
        ]
        for i, queda in pasos:
            ambientes.nth(i).click()
            self.assertEqual(ev(pg, rango), queda, i)
        self.assertEqual(
            ev(pg, "$$(\"[data-cant^='am.'][aria-pressed=true]\").map(b => b.textContent).join()"),
            "1,2,3",
        )
        n = ev(pg, "S.filtered.length")
        self.assertIn(str(n), pg.inner_text("#verLista"))
        self.assertTrue(ev(pg, "S.filtered.every(x => x.am <= 3)"))
        pg.click("[data-quitar=tamano]")
        self.assertEqual(ev(pg, rango), "[null,null]")
        self.assertFalse(pg.is_visible("[data-quitar=tamano]"))
        # la entrega: con el mes alcanza (el próximo); al revés, se dan
        # vuelta; y sigue en la dirección
        ev(
            pg,
            """void (() => {
  S.items.forEach((x, i) => { if (i % 4 === 0) Object.assign(x, { eo: 'En pozo', an: 0 }); });
  S.items.forEach((x, i) => { if (i % 8 === 0) x.po = 'Marzo 2031'; });
  renderFilters();
})()""",
        )
        pg.select_option("[data-entrega='max.mes']", "1")
        anio = ev(pg, "Math.floor(S.state.entrega.max / 100)")
        self.assertIn(anio - datetime.now().year, (0, 1))
        pg.select_option("[data-entrega='max.anio']", "2031")
        self.assertEqual(ev(pg, "S.filtered.length"), 0)
        pg.select_option("[data-entrega='max.mes']", "3")
        self.assertTrue(ev(pg, "S.filtered.length && S.filtered.every(x => x.po)"))
        self.assertIn("entrega=-203103", pg.url)
        self.assertIn("Entrega hasta 03/2031", pg.inner_text("#activeFilters"))
        pg.select_option("[data-entrega='min.anio']", "2031")
        pg.select_option("[data-entrega='min.mes']", "9")
        self.assertEqual(
            ev(pg, "JSON.stringify(Object.values(S.state.entrega))"), "[203103,203109]"
        )
        pg.click("[data-quitar=antig]")
        self.assertEqual(ev(pg, "$$('[data-entrega]').map(e => e.value).join('')"), "")
        # Limpiar vuelve también a contar como al principio
        ev(pg, "S.items.forEach(x => { x.f.balcon = 2; })")
        ev(pg, "void (computeCounts(), renderFilters())")
        cuenta = "$(\"[data-tri='f:balcon'] .n\").textContent"
        self.assertEqual(ev(pg, cuenta), str(self.n))
        ev(pg, "$('[data-bool=useDesc]').click()")
        self.assertEqual(ev(pg, cuenta), "0")
        pg.click("#resetFilters")
        self.assertEqual(ev(pg, cuenta), str(self.n))
        # Escape cierra primero el menú de adentro
        pg.click("#presetMenu summary")
        pg.keyboard.press("Escape")
        self.assertEqual(ev(pg, "[filtrosAbiertos(), $('#presetMenu').open].join()"), "true,false")
        pg.keyboard.press("Escape")
        pg.wait_for_selector("#filters", state="hidden")
        self.assertFalse(ev(pg, "$('#layout').inert || $('.top').inert"))
        self.assertTrue(ev(pg, f"document.activeElement === $({json.dumps(abrir)})"))
        # al tocar afuera, también
        pg.click(abrir)
        pg.mouse.click(8, 500)
        pg.wait_for_selector("#filters", state="hidden")
        # desde lo que está puesto se llega a su sección
        ev(pg, "$$('#filterBody [data-tri]').slice(0, 9).forEach(b => b.click())")
        primero = pg.locator("#activeFilters .puesto:not([hidden]) button.p-ver").first
        grupo = primero.get_attribute("data-acambiar")
        primero.click()
        self.assertTrue(ev(pg, f"filtrosAbiertos() && seVe($('#filterBody [data-g={grupo}] h3'))"))
        # el asistente y el recorrido los cierran y los abren
        pg.click("#wizardBtn")
        self.assertEqual(ev(pg, "[filtrosAbiertos(), W_ACTIVE()].join()"), "false,true")
        ev(pg, "closeWizard(false)")
        ev(pg, "startTour()")
        abiertos = []
        while ev(pg, "!!T.el"):
            abiertos.append(ev(pg, "filtrosAbiertos()"))
            pg.click("[data-tnext]")
        self.assertEqual((abiertos.count(True), abiertos[0], abiertos[-1]), (6, False, False))
        self.assertFalse(ev(pg, "filtrosAbiertos()"))
        self.assertEqual(errores, [])

    def test_filtros_puestos(self):
        """Los mismos números en todos lados, en un solo renglón."""
        pg, errores = self.abrir(viewport={"width": 1500, "height": 900})
        ev(
            pg,
            """void (() => {
  Object.assign(S.state, { price: { min: 50000, max: 115000 }, noPrice: 'hide', expmax: 250000,
    antig: { min: 0, max: 30 }, avoidFlood: true, onlyNew: true, q: 'pileta',
    tri: { 'an:En pozo o en construcción': 2, 'f:aire': 1, 'f:balcon': 2, 'b:Palermo': 2,
      'b:Retiro': -1, 'tp:s': 2 } });
  S.state.rng.am = { min: 2, max: 3 };
  renderFilters();
  refresh();
})()""",
        )
        numeros = "$$('#filterBody [data-badge]').map(b => b.dataset.badge + ' ' + b.textContent)"
        self.assertEqual(
            sorted(ev(pg, f"{numeros}.filter(t => !t.endsWith(' 0'))")),
            ["antig 2", "barrios 2", "caract 2", "entorno 2", "precio 3", "tamano 1"],
        )
        self.assertEqual(pg.locator(".results .filters-badge").inner_text(), "12")
        puestos = "$$('#activeFilters .p-ver').map(e => e.textContent)"
        self.assertEqual(
            ev(pg, puestos),
            [
                "USD 50.000 a 115.000 · expensas hasta $ 250.000 · sin “a consultar”",
                "Palermo · sin Retiro",
                "2 a 3 amb.",
                "0 a 30 años o en pozo o en construcción",
                "Balcón · suman: Aire acondicionado",
                "A menos de 500 m: Subte · sin zonas inundables",
                "Dice “pileta”",
            ],
        )
        # en un renglón: lo que no entra, en «y 3 más»
        for ancho, alto in ((1500, 900), (1250, 800)):
            pg.set_viewport_size({"width": ancho, "height": alto})
            pg.wait_for_timeout(300)
            entra = "$('#activeFilters').scrollWidth <= $('#activeFilters').clientWidth"
            self.assertTrue(ev(pg, entra), ancho)
            self.assertLess(ev(pg, "$('#activeFilters').offsetHeight"), 45, ancho)
            quedan = ev(pg, "$$('#activeFilters .puesto').filter(e => !e.hidden).length")
            self.assertEqual(pg.inner_text(".p-mas"), f"y {7 - quedan} más")
        # si no hay lugar ni para leer uno, no va ninguno
        pg.set_viewport_size({"width": 1000, "height": 800})
        pg.wait_for_timeout(300)
        self.assertEqual(ev(pg, "$$('#activeFilters .puesto:not([hidden])').length"), 0)
        self.assertTrue(pg.is_visible(".p-todos"))
        # en el celular están todos, en un renglón que se desliza
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(300)
        self.assertEqual(ev(pg, "$$('#activeFilters .puesto:not([hidden])').length"), 7)
        renglon = "$('.renglon')"
        self.assertLess(ev(pg, f"{renglon}.offsetHeight"), 45)
        self.assertGreater(ev(pg, f"{renglon}.scrollWidth - {renglon}.clientWidth"), 100)
        # la cruz limpia su sección y «Quitar todos», también los atajos
        pg.set_viewport_size({"width": 1500, "height": 900})
        ev(pg, "$('#activeFilters [data-aclear=precio]').click()")
        self.assertEqual(ev(pg, "[S.state.price.max, S.state.noPrice].join()"), ",show")
        ev(pg, "$('#activeFilters [data-aclear=\"*\"]').click()")
        self.assertEqual(ev(pg, "filtrosPuestos().length + $('#q').value.length"), 0)
        self.assertEqual(errores, [])

    def test_nada_cortado_en_los_filtros(self):
        """Con nombres largos y todo desplegado, en compu y celular."""
        for ancho, alto in ((1500, 900), (1280, 640), (390, 844)):
            with self.subTest(ancho):
                self.setUp()
                pg, errores = self.abrir(viewport={"width": ancho, "height": alto})
                ev(
                    pg,
                    """void (() => {
  const largo = 'Palermo, Belgrano, Colegiales y 3 más · 2 a 3 amb. · hasta USD 115.000';
  const guardado = (name, i) => ({ id: 'p' + i, name, at: '2026-12-20', f: { pub: 7 } });
  S.state.presets = [largo, 'Con mamá'].map(guardado);
  renderFilters();
  abrirFiltros();
  for (const d of $$('#filterBody details')) d.open = true;
})()""",
                )
                pg.click("#presetMenu summary")
                pg.wait_for_timeout(400)
                self.assertEqual(ev(pg, CORTADO), [])
                # se llega a los botones de cada uno
                borrar = pg.locator(".pm-row [data-preset=del]").first
                self.assertTrue(borrar.is_visible())
                borrar.click(trial=True)
                pg.click("#presetMenu summary")
                # los recuadros miden lo que ocupan, y las dos columnas
                # llegan juntas al final (la más corta espera)
                huecos = """$$('#filterBody section.fgroup').map(s => {
  const fin = s.querySelector('.fbody').lastElementChild.getBoundingClientRect().bottom;
  return s.getBoundingClientRect().bottom - fin;
}).filter(h => h > 40)"""
                self.assertEqual(ev(pg, huecos), [])
                ev(pg, "$('#filterBody').scrollTop = 99999")
                fines = "$$('.fcol').map(c => Math.round(c.getBoundingClientRect().bottom))"
                self.assertLessEqual(len(set(ev(pg, fines))), 1)
                self.assertEqual(errores, [])
                pg.context.close()

    def test_lista_larga(self):
        """Se llega a cualquier tarjeta sin dibujar las de antes."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(
            pg,
            """void (() => {
  const base = S.items.filter(hasSpot);
  S.items = Array.from({ length: 3000 }, (_, i) => {
    const x = base[i % base.length];
    const la = -34.6 + (i % 60) * 0.0003, lo = -58.45 + Math.floor(i / 60) * 0.0003;
    return { ...x, id: 'x' + i, u: ['x' + i], la, lo, _k: undefined };
  });
  S.items[1].la = S.items[0].la;
  S.items[1].lo = S.items[0].lo;
  S.byId = new Map(S.items.map(x => [x.id, x]));
  refresh();
})()""",
        )
        tarjeta = 'document.querySelector(`.card[data-id="${window.id}"]`)'
        a_la_vista = f"{tarjeta} && seVe({tarjeta}) && {tarjeta}.classList.contains('sel')"
        # tocar un punto: baja hasta su tarjeta, esté donde esté
        for puesto in (5, 60, 500, 2999, 1200):
            ev(pg, f"void (window.id = S.filtered[{puesto}].id)")
            ev(
                pg,
                "tocarPunto({ properties: { i: S.lugares.findIndex(l => l[0].id === id), id } })",
            )
            esperar(pg, a_la_vista, 5)
            self.assertLess(pg.locator("#list .card").count(), 200, puesto)
        # si cambió la lista y el mapa todavía no, no abre otro
        ev(pg, "tocarPunto({ properties: { i: 7, id } })")
        self.assertTrue(ev(pg, "S.selected === id"))
        # donde hay varios, primero se elige cuál: la lista no se mueve
        antes = ev(pg, "$('.results').scrollTop")
        ev(
            pg,
            """void (() => {
  const i = S.lugares.findIndex(l => l.length > 1);
  tocarPunto({ properties: { i, id: S.lugares[i][0].id } });
})()""",
        )
        self.assertEqual(ev(pg, "$('.results').scrollTop"), antes)
        # y al volver de la ficha que se eligió ahí, está su tarjeta
        ev(pg, "void (window.id = S.lugares.find(l => l.length > 1)[1].id)")
        pg.locator(".pop-row").last.click()
        esperar(pg, "fichaAbierta()", 5)
        ev(pg, "void (window.id = S.selected)")
        pg.click("#fichaVolver")
        esperar(pg, f"!fichaAbierta() && {tarjeta} && seVe({tarjeta})", 5)
        # para arriba se van sumando, y lo que se mira no salta
        ev(pg, "irALaTarjeta(S.filtered[1200].id)")
        desde = ev(pg, "S.desde")
        self.assertGreater(desde, 1000)
        subir = """(async () => {
  const r = $('.results'), saltos = [];
  for (let k = 0; k < 22; k++) {
    const vista = $$('#list .card').find(c => c.getBoundingClientRect().top > 100);
    const antes = vista.getBoundingClientRect().top;
    r.scrollTop -= 500;
    await new Promise(q => setTimeout(q, 80));
    saltos.push(Math.round(vista.getBoundingClientRect().top - antes));
  }
  return saltos;
})()"""
        self.assertEqual(set(ev(pg, subir)), {500})
        self.assertLess(ev(pg, "S.desde"), desde)
        ids = "$$('#list .card').map(c => c.dataset.id).join()"
        tramo = "S.filtered.slice(S.desde, S.shown).map(x => x.id).join()"
        self.assertTrue(ev(pg, f"{ids} === {tramo}"))
        # si llega una lista nueva, tampoco
        ev(pg, "refresh(true)")
        self.assertTrue(ev(pg, f"{ids} === {tramo} && S.desde > 0"))
        pg.click("#alPrincipio")
        self.assertEqual(ev(pg, "[S.desde, $('.results').scrollTop].join()"), "0,0")
        self.assertFalse(pg.is_visible("#alPrincipio"))
        self.assertEqual(errores, [])

    def test_fotos_que_no_cargan(self):
        """Se pasa a la siguiente o a las de otro portal."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.context.route("https://mal.test/**", lambda r: r.fulfill(status=403))
        ev(
            pg,
            """void (() => {
  const [a, b, c] = S.filtered;
  a.ph = ['https://mal.test/1.jpg', 'https://bien.test/2.jpg'];
  b.ph = ['https://mal.test/3.jpg', 'https://mal.test/4.jpg'];
  c.ph = ['https://mal.test/5.jpg'];
  b.s = [['mercadolibre', 'https://a.test/'], ['zonaprop', 'https://b.test/']];
  c.s = [['mercadolibre', 'https://a.test/']];
  J().ficha = async () => [{ photos: ['https://mal.test/3.jpg', 'https://bien.test/6.jpg'] }];
  window.tres = [a, b, c].map(x => x.id);
  for (const id of tres) rerenderCard(id);
})()""",
        )
        foto = '$(`.card[data-id="${CSS.escape(tres[%d])}"] .ph img`)'
        esperar(pg, foto % 0 + ".src.endsWith('/2.jpg')", 5)
        esperar(pg, foto % 1 + ".src.endsWith('/6.jpg')", 5)
        esperar(pg, foto % 2 + ".classList.contains('broken')", 5)
        for i in (0, 1):
            esperar(pg, foto % i + ".naturalWidth === 1", 5)
            self.assertEqual(ev(pg, foto % i + ".className"), "")
        # en la ficha, las que no cargan se sacan
        ev(pg, "void openDetail(tres[1])")
        pg.wait_for_selector(".d-fotos")
        esperar(pg, "detailHTML.photos.join() === 'https://bien.test/6.jpg'", 5)
        self.assertEqual(pg.locator(".d-fotos img").count(), 1)
        self.assertEqual(errores, [])

    def test_menos_movimiento(self):
        """Si el sistema lo pide, nada se mueve."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860}, reduced_motion="reduce")
        se_mueve = "document.getAnimations().map(a => a.effect.target?.className)"
        pg.hover(".gutter")
        ev(pg, "abrirFiltros()")
        ev(pg, "$('.filters .more-b > summary').click()")
        self.assertEqual(ev(pg, se_mueve), [])
        ev(pg, "cerrarFiltros()")
        self.assertFalse(pg.is_visible("#filters"))
        pg.locator(".card .heart").first.click()
        pg.locator(".card [data-mark=discard]").nth(1).click()
        self.assertEqual(ev(pg, se_mueve), [])
        self.assertEqual(ev(pg, "desplazar()"), "auto")
        ev(pg, "void openDetail(S.filtered[0].id)")
        pg.wait_for_selector(".d-precio")
        self.assertEqual(ev(pg, "document.activeViewTransition ?? null"), None)
        pg.click("#fichaVolver")
        self.assertFalse(ev(pg, "fichaAbierta()"))
        self.assertEqual(errores, [])

    def test_ficha_en_el_celular(self):
        """El precio primero, las fotos se deslizan y abajo el aviso."""
        pg, errores = self.abrir(viewport={"width": 390, "height": 800}, has_touch=True)
        x = ev(pg, "S.items.find(x => x.ph?.length > 2 && x.t).id")
        ev(pg, f"openDetail({json.dumps(x)})")
        pg.wait_for_selector(".d-precio")
        # un ícono en cada dato y en cada característica
        dibujos = pg.eval_on_selector_all(
            ".d-datos li, .d-tiene li",
            "l => l.map(e => e.querySelector('path').getAttribute('d'))",
        )
        self.assertGreater(len(dibujos), 6)
        self.assertNotIn("undefined", dibujos)
        de = [".d-precio", ".d-cab", ".d-datos", ".d-seg", ".d-sec", ".d-pie"]
        alto = [pg.locator(c).first.bounding_box()["y"] for c in de[:-1]]
        self.assertEqual(alto, sorted(alto))
        pie = pg.locator(".d-pie").bounding_box()
        self.assertAlmostEqual(pie["y"] + pie["height"], 800, delta=2)
        ev(pg, "$('.d-fotos').scrollTo(390, 0)")
        esperar(pg, "$('.d-cuenta').textContent.startsWith('2 de')", 5)
        pg.click(".d-pie [data-mark=fav]")
        esperar(pg, "$('.d-pie .fav').classList.contains('on')", 5)
        self.assertTrue(ev(pg, "document.documentElement.scrollWidth <= innerWidth"))
        self.assertEqual(errores, [])

    def test_ficha_que_hay_cerca(self):
        """La lista de lo que hay cerca, marcar un lugar y la sombra."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        x = ev(pg, "S.items.find(x => x.la).id")
        ev(pg, f"openDetail({json.dumps(x)})")
        pg.wait_for_selector("#cercaLista [data-lugar]")
        lista = pg.inner_text("#cercaLista")
        obra = "Edificio nuevo de 2.672 m² Acevedo 479: están levantando los pisos"
        for t in ("Supermercado", "Farmacia", "Colectivos 60, 152", obra):
            self.assertIn(t, re.sub(r"\s+", " ", lista))
        esperar(pg, "S.fichaCapas && S.fichaMapa.map.loaded()")
        pg.locator("#cercaLista [data-lugar]").first.click()
        self.assertEqual(pg.locator("#cercaLista [aria-current=true]").count(), 1)
        # la sombra: a la tarde de invierno el edificio del norte tapa
        pg.click("summary:has-text('sol y sombra')")
        pg.click("#sombraBtn")
        pg.wait_for_selector(".sombra-ctrl:not([hidden])")
        pg.locator(".sombra-ctrl .chip", has_text="Invierno").click()
        esperar(pg, "!!S.fichaMapa.map.getLayer('sombra')", 5)
        mover = "r.value = 13; r.dispatchEvent(new Event('input', { bubbles: true }))"
        ev(pg, f"(r => {{ {mover} }})($('.sombra-hora input'))")
        self.assertIn("13:00", pg.inner_text(".sombra-hora"))
        # el día pasa solo, y se frena
        pg.click("#sombraDia")
        esperar(pg, "Number($('.sombra-hora input').value) > 13.3", 5)
        self.assertEqual(pg.inner_text("#sombraDia"), "Pausa")
        pg.click("#sombraDia")
        hora = pg.inner_text(".sombra-hora")
        pg.wait_for_timeout(300)
        self.assertEqual(pg.inner_text(".sombra-hora"), hora)
        pg.click("#sombraBtn")
        self.assertFalse(ev(pg, "!!S.fichaMapa.map.getLayer('sombra')"))
        pg.click("#fichaVolver")
        esperar(pg, "S.fichaMapa === null", 5)
        self.assertEqual(errores, [])

    def test_paginas_con_sesion(self):
        """Los precios suman los de tu búsqueda si entraste."""
        for pagina in ("ajustes", "estado"):  # mientras cargan, en gris
            texto = (RAIZ / "docs" / pagina / "index.html").read_text()
            self.assertIn(f'class="{pagina} sk" aria-hidden="true"', texto)
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.goto(self.url + "precios/")
        pg.wait_for_selector("input[name=m2scope]", state="attached")
        self.assertIn("tu búsqueda", pg.inner_text("table.m2t thead"))
        # la página de un barrio y «¿Dónde me alcanza?», con los avisos
        pg.goto(self.url + "precios/balvanera/")
        pg.wait_for_selector("#tuBusqueda a")
        self.assertIn("departamento", pg.inner_text("#tuBusqueda"))
        pg.goto(self.url + "donde-me-alcanza/?presupuesto=200000&ambientes=2&metros=20")
        pg.locator(".alcanza-form .chip", has_text="Avisos de Jacarandá").click()
        esperar(pg, "document.querySelector('.alcanza-res').textContent.includes('avisos')", 5)
        pg.locator(".alcanza-tabla td a", has_text="Ver").first.click()
        self.listo(pg)
        self.assertEqual(ev(pg, "S.state.rng.am"), {"min": 2, "max": 2})
        self.assertGreater(ev(pg, "S.filtered.length"), 0)
        pg.goto(self.url + "precios/evolucion/?barrio=Balvanera&serie=1u")
        pg.wait_for_selector("#evChart svg")
        self.assertIn("Balvanera", pg.inner_text(".ev-legend"))
        self.assertTrue(pg.is_checked("input[name=evamb][value='1']"))
        self.assertEqual(errores, [])

    def test_celular_y_accesible(self):
        """Todas las páginas en un celular chico, sin nada que falle."""
        pg, errores = self.abrir(viewport={"width": 360, "height": 740}, is_mobile=True)
        base = self.url.rstrip("/")
        rutas = ["/?inicio", "/buscar/", "/favoritos/", f"/depto/?id={ev(pg, 'S.items[3].id')}"]
        rutas += ["/estado/", "/ajustes/", "/ayuda/", "/precios/", "/precios/palermo/"]
        rutas += ["/precios/evolucion/", "/donde-me-alcanza/", "/creditos-hipotecarios/"]
        rutas += ["/gastos/compra/", "/gastos/venta/", "/no-existe"]
        for ruta in rutas:
            with self.subTest(ruta):
                pg.goto(base + ruta)
                if ruta.startswith(("/buscar", "/favoritos", "/depto")):
                    self.listo(pg)
                pg.wait_for_timeout(700)
                self.assertEqual(ev(pg, REVISAR_PAGINA), [])
                self.assertEqual(ev(pg, f"{CHICOS}(24)"), [])
                if ruta == "/buscar/":  # lo que más se usa, cómodo para el dedo
                    self.assertEqual(ev(pg, f"{CHICOS}(40)"), [])
        self.assertEqual(errores, [])

    def test_paginas_abiertas(self):
        """Crédito, gastos, precios y ayuda: sin entrar y sin GitHub."""
        ctx = self.browser.new_context(viewport={"width": 1300, "height": 900})
        self.addCleanup(ctx.close)
        pedidos_github = []

        def afuera(route):
            url = route.request.url
            if "api.github.com" in url:
                pedidos_github.append(url)
                return route.abort()
            if "dolarapi.com" in url:
                return route.fulfill(
                    json={"venta": 1500, "fechaActualizacion": "2026-12-21T12:00:00Z"}
                )
            if "api.bcra.gob.ar" in url:
                detalle = [{"fecha": "2026-12-21", "valor": 2245.5}]
                return route.fulfill(json={"results": [{"idVariable": 31, "detalle": detalle}]})
            return route.fulfill(status=204)

        ctx.route(re.compile(r"https://.*"), afuera)
        pg = ctx.new_page()
        errores = []
        pg.on("pageerror", lambda e: errores.append(str(e)))
        # crédito: con el precio del link, el dólar y la UVA de hoy
        pg.goto(self.url + "creditos-hipotecarios/?precio=150000&donde=caba")
        pg.wait_for_selector("#crOut table")
        self.assertEqual(pg.input_value("[data-cr=precio]"), "150.000")
        self.assertEqual(pg.input_value("[data-cr=dolar]"), "1.500")
        self.assertEqual(pg.input_value("[data-cr=uva]"), "2245.5")
        # la plata se escribe con puntos, sin que se corra el cursor
        pg.fill("[data-cr=ingreso]", "")
        pg.type("[data-cr=ingreso]", "4500000")
        self.assertEqual(pg.input_value("[data-cr=ingreso]"), "4.500.000")
        self.assertIn("¿Entrás?", pg.inner_text(".cr-t thead"))
        for tecla in ("Home", "ArrowRight"):
            pg.press("[data-cr=ingreso]", tecla)
        pg.keyboard.type("12")
        self.assertEqual(pg.input_value("[data-cr=ingreso]"), "412.500.000")
        # gastos de compra: el total cambia con el precio; «Simular un
        # crédito» lleva al crédito con ese precio
        pg.goto(self.url + "gastos/compra/")
        pg.wait_for_selector("#calc [data-out=total]")
        antes = pg.inner_text("[data-out=grand]")
        pg.fill("#calcPrice", "200000")
        self.assertNotEqual(pg.inner_text("[data-out=grand]"), antes)
        pg.click("#calc [data-credito]")
        pg.wait_for_url("**/creditos-hipotecarios/?precio=200000*")
        # gastos de venta
        pg.goto(self.url + "gastos/venta/")
        pg.wait_for_selector("#venta [data-vout=neto]")
        self.assertIn("USD", pg.inner_text("[data-vout=neto]"))
        # precio del m²: el informe, sin lo de tu búsqueda; se ordena
        pg.goto(self.url + "precios/")
        pg.wait_for_selector("table.m2t tbody tr")
        self.assertNotIn("tu búsqueda", pg.inner_text("table.m2t thead"))
        pg.click("[data-m2sort=barrio]")
        pg.wait_for_selector("th[aria-sort] [data-m2sort=barrio]")
        # el mapa de colores lleva a la página de cada barrio
        self.assertEqual(pg.locator(".mb a").count(), 48)
        pg.click("table.m2t a[href='/precios/palermo/']")
        pg.wait_for_selector("#evChart svg")
        self.assertIn("Palermo", pg.inner_text("h1"))
        self.assertIn("Colegiales", pg.inner_text(".barrio table.m2t"))
        # el gráfico dice los valores al pasar (y con el teclado)
        pg.hover("#evChart svg")
        self.assertIn("USD", pg.inner_text("#evTip"))
        self.assertFalse(pg.is_visible("#tuBusqueda"))
        # ¿dónde me alcanza?: con más plata, en más barrios; el link
        # guarda lo elegido
        pg.goto(self.url + "donde-me-alcanza/?presupuesto=60000&ambientes=1")
        pg.wait_for_selector(".alcanza-res")
        self.assertEqual(pg.input_value("[name=metros]"), "28")
        antes = pg.locator(".mb path.a-si").count()
        anotar = (
            "document.addEventListener('transitionrun', e => { window.pinta ||= e.propertyName })"
        )
        ev(pg, anotar)
        pg.fill("[name=presupuesto]", "150000")
        esperar(pg, f"document.querySelectorAll('.mb path.a-si').length > {antes}", 5)
        esperar(pg, "window.pinta === 'fill'", 5)  # (los barrios, de a poco)
        self.assertIn("presupuesto=150000", pg.url)
        self.assertEqual(pg.locator("[name=fuente]").count(), 0)  # (hay que entrar)
        # ayuda: una guía por tema, con su dirección
        pg.goto(self.url + "ayuda/#glosario")
        pg.wait_for_selector("#helpBody .gloss, #helpBody dl, #helpBody h2")
        self.assertIn("Palabras de los avisos", pg.inner_text("#helpBody h2"))
        # sin sesión, el menú no ofrece lo que necesita entrar
        pg.click(".menu-btn")
        self.assertFalse(pg.is_visible("#menuFavoritos"))
        self.assertTrue(pg.is_visible("#menu a[href='/']"))
        pg.keyboard.press("Escape")
        pg.click(".help-nav a[href='#visita']")
        esperar(pg, "location.hash === '#visita'", 5)
        self.assertEqual(pedidos_github, [])
        self.assertEqual(errores, [])

    def test_celular(self):
        """En el celular: la lista y el detalle en pantalla completa."""
        pg, errores = self.abrir(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
        )
        # la lista primero; los filtros, en una pantalla que se cierra
        self.assertFalse(pg.is_visible("#filters"))
        pg.click(".results [data-showfilters]")
        self.assertTrue(pg.is_visible("#verLista"))
        self.assertIn(str(self.n), pg.inner_text("#verLista"))
        pg.click("#verLista")
        pg.wait_for_selector("#filters", state="hidden")
        # tampoco se ven mientras carga (la página, como llega)
        como_llega = (RAIZ / "docs/buscar/index.html").read_text(encoding="utf-8")
        self.assertIn('id="countLabel">Cargando…<', como_llega)
        self.assertIn('id="filters" hidden>', como_llega)
        # nada más ancho que la pantalla; en el mapa tampoco, con el
        # aviso de una capa que se ve de cerca y muchos sin ubicar
        self.assertLessEqual(ev(pg, "document.documentElement.scrollWidth"), 390)
        pg.locator("[data-view=map]:visible").click()
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        cuenta = "<span>1.551 en el mapa</span> · <span>222 sin ubicar</span>"
        ev(pg, f"$('#mapCount').innerHTML = '{cuenta}'")
        ev(pg, "S.capas.alternar('compras')")
        pg.wait_for_selector("#mapLejos button")
        ancho = (
            "Math.max(...[...$('.map-top').children].map(e => e.getBoundingClientRect().right))"
        )
        self.assertLessEqual(ev(pg, ancho), 390)
        self.assertEqual(ev(pg, "innerWidth"), 390)
        pg.locator("[data-view=list]:visible").click()
        pg.locator(".card:not(.sk) .title").first.click()
        pg.wait_for_selector(".d-precio")
        for ruta in (
            "ajustes/",
            "estado/",
            "ayuda/",
            "precios/",
            "precios/evolucion/",
            "gastos/compra/",
        ):
            pg.goto(self.url + ruta)
            pg.wait_for_timeout(700)
            self.assertLessEqual(ev(pg, "document.documentElement.scrollWidth"), 390, ruta)
        self.assertEqual(errores, [])


if __name__ == "__main__":
    unittest.main()
