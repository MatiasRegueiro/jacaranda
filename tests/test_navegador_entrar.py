"""La portada, entrar, salir y abrir la página de nuevo.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import hashlib
import json
import re
import shutil
import tempfile
import unittest
from pathlib import Path

from apoyo import RAIZ
from navegador import CLAVE, MOTOR, REPO, ConPagina, Servidor, anotar_errores, esperar, ev


class EntrarTest(ConPagina):
    """Con la sesión, sin ella y con una versión nueva."""

    def test_la_primera_vez(self):
        """La contraseña, el asistente y la recorrida."""
        del self.gh.guardado["datos/perfiles/matias.json"]
        pg = self.contexto(viewport={"width": 1400, "height": 860}).new_page()
        errores = anotar_errores(pg)
        self.entrar(pg)
        self.listo(pg)
        esperar(pg, "!!WZ.el")
        pg.click(".wiz-x")
        esperar(pg, "!WZ.el && !!T.el")
        ev(pg, "endTour()")
        self.assertIn("datos/perfiles/matias.json", self.gh.guardado)
        # al volver, ninguno de los dos
        pg.reload()
        self.listo(pg)
        pg.wait_for_timeout(1000)
        self.assertTrue(ev(pg, "!WZ.el && !T.el"))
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

    def test_dos_pestanias(self):
        """Una ficha en otra pestaña: los cambios se ven en las dos."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        cid = ev(pg, "S.filtered[0].id")
        with pg.context.expect_page() as nueva:
            pg.locator(".card:not(.sk) .specs").first.click(modifiers=["Control"])
        otra = nueva.value
        anotar_errores(otra, errores)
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
        self.assertLessEqual(quedan, {"tema", "horas", "recorridoVisto"})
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

    @unittest.skipIf(MOTOR == "webkit", "ahí lo guardado se saltea al GitHub de mentira")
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
        esperar(pg, "!!navigator.serviceWorker.controller", 10)
        pg.reload()
        esperar(pg, guardada.format("/ayuda/"), 10)
        # una nueva: se ve la guardada, y la próxima vez, la nueva
        servidor.quieto(pg)  # (que termine de fijarse si había otra)
        huella = publicar_otra("ayuda", '"use strict";', '"use strict";window.cual="Nueva";')
        de_antes = f"caches.match('{ev(pg, '$(`script[src*="/ayuda.js"]`).src')}')"
        pg.reload()
        self.assertIsNone(ev(pg, "window.cual ?? null"))
        esperar(pg, guardada.format("/ayuda/") + f".then(t => t.includes('{huella}'))", 10)
        self.assertIn("versión nueva", pg.inner_text(".version-nueva"))
        # el código de la que se ve queda hasta la próxima: si tarda en
        # pedirlo, no recibe el nuevo
        self.assertTrue(ev(pg, f"{de_antes}.then(r => !!r)"))
        pg.reload()
        self.assertEqual(ev(pg, "window.cual"), "Nueva")
        esperar(pg, f"{de_antes}.then(r => !r)", 10)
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
        huella = publicar_otra("ayuda", '"Nueva"', '"Tercera"')
        publicar_otra("buscador", "Todavía no hay avisos", "Todavía no hay nada")
        pg.reload()
        self.listo(pg)
        # (aunque haya otro aviso)
        ev(pg, "avisoDeCuenta('Tu token vence', '', () => {})")
        pg.click(".version-nueva .primary")
        esperar(pg, "typeof renderList === 'function' && `${renderList}`.includes('hay nada')", 10)
        self.listo(pg)
        # y las otras ya quedaron al día: se ven nuevas de entrada
        al_dia = guardada.format("/ayuda/") + ".then(t => t.includes('{}'))"
        esperar(pg, al_dia.format(huella), 10)
        pg.goto(self.url + "ayuda/")
        self.assertEqual(ev(pg, "window.cual"), "Tercera")
        servidor.quieto(pg)
        self.assertFalse(pg.locator(".version-nueva").count())
        # si la que se abre no cambió, se revisan cada una hora
        huella = publicar_otra("ayuda", '"Tercera"', '"Cuarta"')
        pg.goto(self.url + "buscar/")
        self.listo(pg)
        servidor.quieto(pg)
        self.assertFalse(ev(pg, al_dia.format(huella)))
        hace_rato = "caches.open('jacaranda-pagina-1').then(c => c.put('/revisadas', {}))"
        ev(pg, hace_rato.format("new Response('1')"))
        pg.reload()
        esperar(pg, al_dia.format(huella), 10)
        self.listo(pg)
        # sin red, abre igual
        pg.wait_for_load_state("networkidle")
        servidor.shutdown()
        servidor.server_close()
        pg.goto(self.url + "ayuda/")
        esperar(pg, "$$('main h3').length > 3", 5)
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


if __name__ == "__main__":
    unittest.main()
