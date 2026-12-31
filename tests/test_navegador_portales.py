"""Lo que se lee de los portales, en un Chromium de verdad.

extractors.js y fotos.js corren adentro de páginas de mentira de cada
portal, como en la búsqueda.
"""

import asyncio
import base64
import json
import os
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest import mock

from navegador import MOTOR, ConNavegador, ev
from patchright.async_api import async_playwright

from jacaranda import db as dbm
from jacaranda import fotos, scrape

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


@unittest.skipIf(MOTOR != "chromium", "los portales se leen con Chrome")
class PortalesTest(ConNavegador):
    """extractors.js adentro de los portales (de mentira)."""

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

    def test_etapa_del_emprendimiento_de_argenprop(self):
        """Para cuándo se entrega: en el cartel del emprendimiento."""
        etapa = '<p class="badge-etapa">En pozo |\n Enero 2029</p>'
        cartel = f'<section class="emp-card">{etapa}</section>'

        def responder(ruta):
            return ficha_argenprop(4) + (cartel if ruta.endswith("--1") else "")

        corre, _ = self.portal("argenprop", responder)
        uno, dos = self.fichas(corre, "argenprop", ["/depto--1", "/depto--2"])
        self.assertEqual((uno["etapa"], dos["etapa"]), ("En pozo | Enero 2029", None))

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


if __name__ == "__main__":
    unittest.main()
