"""La página en un navegador de verdad, con datos inventados.

Lo que usan las pruebas test_navegador_*.py. Arma lo publicado con
publicar.py (los avisos de tests/datos, repetidos con otros números y
precios hasta tener unos cientos), sirve docs/ en este equipo y contesta
lo que la página le pide a GitHub con esos datos. Las pruebas entran con
un usuario inventado y fallan si la página da algún error.

Necesita Chromium para Playwright: corren solo con
JACARANDA_NAVEGADOR=1 (en GitHub, en el paso «Página en el navegador»;
antes, python -m patchright install chromium). JACARANDA_MOTOR=webkit
(el de Safari) o firefox: en ese (python -m playwright install webkit).
"""

import atexit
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
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from apoyo import RAIZ, base_con_avisos

from jacaranda import alturas, capas, geo, palabras, publicar
from jacaranda import db as dbm

MOTOR = os.environ.get("JACARANDA_MOTOR") or "chromium"
if MOTOR == "chromium":  # el mismo que usa la búsqueda
    from patchright.sync_api import sync_playwright
else:
    from playwright.sync_api import sync_playwright


def ev(pg, expresion):
    """Evalúa en la página.

    Patchright corre lo evaluado en un contexto aislado (para que los
    portales no lo noten): así no vería S, WZ ni las funciones.
    """
    if MOTOR == "chromium":
        return pg.evaluate(expresion, isolated_context=False)
    return pg.evaluate(expresion)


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
    if (e.type !== 'hidden' && !e.closest('[role=img], [aria-hidden=true]') && seVe(e)
      && !nombre(e))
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
    con = base_con_avisos(archivo=db)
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
        self.lanzados = []  # lo que se le pidió a la PC
        self.falla = ""  # lo que no contesta (parte de su dirección)
        self.version = "c" * 40  # el commit de lo publicado

    def responder(self, route):
        """Contesta un pedido de la página."""
        req = route.request
        path = req.url.split("api.github.com", 1)[1].partition("?")[0]
        self.pedidos.append(f"{req.method} {path}")
        if self.falla and self.falla in path:
            return route.abort()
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
            self.lanzados.append(json.loads(req.post_data)["inputs"])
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


def anotar_errores(pg, errores=None):
    """Lo que falla en esa pestaña, en una lista.

    (Menos un fundido entre páginas que se cortó: no es un error. La
    página tampoco lo anota, ver comun.js. Y WebKit cuenta como error
    lo que se estaba pidiendo al pasar a otra página.)
    """
    errores = [] if errores is None else errores
    no_es = r"\btransition\b"
    if MOTOR == "webkit":
        no_es += r"|due to access control checks|Context is stopped"

    def anotar(e):
        if not re.search(no_es, str(e), re.IGNORECASE):
            errores.append(str(e))

    pg.on("pageerror", anotar)
    return errores


def esperar(pg, expresion, segundos=30, ver="null"):
    """Espera a que la expresión dé verdadero en la página.

    (wait_for_function no sirve: evalúa texto y la página no lo deja,
    por su Content-Security-Policy.) ver: qué mostrar si no pasa,
    además de lo último que anotó la página.
    """
    for _ in range(int(segundos * 5)):
        try:
            if ev(pg, expresion):
                return
        except Exception:  # la página está cambiando de dirección
            pg.wait_for_timeout(100)
        pg.wait_for_timeout(200)
    try:
        hay = ev(pg, f"[{ver}, localStorage.getItem('jacaranda:errores')?.slice(-600)]")
    except Exception as e:
        hay = e
    raise AssertionError(f"no pasó: {expresion} (en {pg.url}): {hay}")


def sin_https(carpeta):
    """Deja la página lista para verse en este equipo, por http.

    Pide que todo vaya por https: Chromium exceptúa a este equipo; los
    otros motores, no.
    """
    for html in carpeta.rglob("*.html"):
        texto = html.read_text(encoding="utf-8")
        html.write_text(texto.replace("; upgrade-insecure-requests", ""), encoding="utf-8")
    return carpeta


@functools.cache
def docs():
    """La página que se prueba."""
    if MOTOR == "chromium":
        return RAIZ / "docs"
    carpeta = Path(tempfile.mkdtemp())
    atexit.register(shutil.rmtree, carpeta, ignore_errors=True)
    return sin_https(Path(shutil.copytree(RAIZ / "docs", carpeta / "docs")))


class Servidor(http.server.ThreadingHTTPServer):
    """docs/ en un puerto libre de este equipo."""

    def __init__(self, carpeta=None):
        """Arranca en un hilo."""
        if carpeta and MOTOR != "chromium":
            sin_https(carpeta)
        carpeta = carpeta or docs()
        manejador = functools.partial(Silencioso, directory=str(carpeta))
        super().__init__(("127.0.0.1", 0), manejador)
        self.ultimo = time.monotonic()
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def handle_error(self, request, client_address):
        """Si la página se fue a mitad de un pedido, no es un error."""
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)

    def quieto(self, pg, segundos=1):
        """Espera a que pase un rato sin que se le pida nada."""
        while time.monotonic() - self.ultimo < segundos:
            pg.wait_for_timeout(100)


class Silencioso(http.server.SimpleHTTPRequestHandler):
    """Sin anotar cada pedido; si no existe, 404.html (como Pages)."""

    def log_message(self, *_args):
        """Nada, salvo cuándo fue el último."""
        self.server.ultimo = time.monotonic()

    def send_error(self, code, message=None, explain=None):
        """Para 404, la página propia."""
        if code != 404:
            return super().send_error(code, message, explain)
        cuerpo = (docs() / "404.html").read_bytes()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)
        return None


@functools.cache
def datos():
    """Lo publicado, cuántos hay y acceso.json: una vez para todas."""
    carpeta = Path(tempfile.mkdtemp())
    atexit.register(shutil.rmtree, carpeta, ignore_errors=True)
    return *publicado(carpeta), acceso()


class ConNavegador(unittest.TestCase):
    """Con un Chromium (JACARANDA_CHROMIUM: otro) o el del motor."""

    @classmethod
    def setUpClass(cls):
        """Lo abre."""
        if not os.environ.get("JACARANDA_NAVEGADOR"):
            raise unittest.SkipTest("falta JACARANDA_NAVEGADOR=1")
        cls.pw = sync_playwright().start()
        cls.addClassCleanup(cls.pw.stop)
        opciones = {}
        if MOTOR == "chromium":
            opciones["executable_path"] = os.environ.get("JACARANDA_CHROMIUM") or None
        elif MOTOR == "firefox":
            # sin pantalla no tiene gráficos, y sin gráficos no hay mapa
            # (en GitHub, con una virtual: xvfb-run)
            opciones["headless"] = not os.environ.get("DISPLAY")
            opciones["firefox_user_prefs"] = {"webgl.force-enabled": True}
        cls.browser = getattr(cls.pw, MOTOR).launch(**opciones)
        cls.addClassCleanup(cls.browser.close)


class ConPagina(ConNavegador):
    """La página, de punta a punta."""

    sesion = None  # la de la primera vez que se entra: sirve para las demás

    @classmethod
    def setUpClass(cls):
        """Los datos y el servidor."""
        super().setUpClass()
        pub, cls.n, cls.acceso = datos()
        cls.gh = GitHubFalso(pub, cls.acceso)
        cls.server = Servidor()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}/"

    def setUp(self):
        """Cada prueba empieza sin nada guardado."""
        # (el perfil ya vio el asistente de la primera vez)
        perfil = json.dumps({"nombre": "Matías", "orden": 1, "estado": {"wiz": 1}, "marcas": {}})
        self.gh.guardado = {"datos/perfiles/matias.json": perfil}
        self.gh.pedidos, self.gh.acceso = [], self.acceso
        self.gh.corridas, self.gh.pasos, self.gh.cambios = [], [], []
        self.gh.lanzados, self.gh.falla = [], ""
        self.gh.version = "c" * 40

    def contexto(self, **opciones):
        """Un navegador nuevo, con GitHub de mentira y sin internet."""
        # la hora de acá (si no, de noche ya está en otro día)
        opciones.setdefault("timezone_id", "America/Argentina/Buenos_Aires")
        # (lo que guarda la página en el aparato tiene su propia prueba)
        opciones.setdefault("service_workers", "block")
        if MOTOR == "firefox":  # (no lo tiene)
            opciones.pop("is_mobile", None)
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

    def entrar(self, pg):
        """Con usuario y contraseña, desde la portada."""
        pg.goto(self.url)
        pg.fill("#accesoUsuario", "Matías")
        pg.fill("#accesoClave", CLAVE)
        pg.click("#formAcceso button[type=submit]")
        pg.wait_for_url("**/buscar/**")

    def abrir(self, **opciones):
        """Una pestaña nueva, ya adentro (con la lista cargada)."""
        if not ConPagina.sesion:
            pg = self.contexto().new_page()
            self.entrar(pg)
            leer = "import('/js/sesion.js').then(m => m.leerSesion()).then(JSON.stringify)"
            ConPagina.sesion = ev(pg, leer)
            pg.context.close()
        guardado = {
            "jacaranda:sesion": self.sesion,
            "jacaranda:nombre": '"Matías"',
            "recorridoVisto": "1",
        }
        sitio = {
            "origin": self.url.rstrip("/"),
            "localStorage": [{"name": k, "value": v} for k, v in guardado.items()],
        }
        ctx = self.contexto(storage_state={"cookies": [], "origins": [sitio]}, **opciones)
        pg = ctx.new_page()
        errores = anotar_errores(pg)
        pg.goto(self.url + "buscar/")
        self.listo(pg)
        pg.wait_for_selector(".card:not(.sk)")
        return pg, errores

    def listo(self, pg):
        """Espera a que el buscador termine de arrancar."""
        esperar(pg, f"typeof S !== 'undefined' && S.items?.length === {self.n} && R.lista")

    def publicar(self, archivos):
        """Suma archivos a lo publicado (y los saca al terminar)."""
        for ruta, datos in archivos.items():
            cuerpo = json.dumps(datos).encode()
            if ruta.endswith(".gz"):
                cuerpo = gzip.compress(cuerpo)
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
