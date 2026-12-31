"""Las demás páginas: Ajustes, Estado, la ayuda y los precios.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import re
import unittest
import zipfile
from datetime import datetime, timedelta

from apoyo import RAIZ
from navegador import ACA, CHICOS, CLAVE, REVISAR_PAGINA, ConPagina, anotar_errores, esperar, ev


class PaginasTest(ConPagina):
    """Con sesión y sin ella, en la compu y en el celular."""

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
        # el modo oscuro, desde el menú
        pg.click(".menu-btn")
        pg.click("#temaBtn")
        esperar(pg, "document.documentElement.dataset.theme === 'dark'", 5)
        ev(pg, "history.back()")
        pg.wait_for_url("**/buscar/**", wait_until="commit")
        self.listo(pg)
        # (la misma tarjeta, a la misma altura; se corre un renglón
        # cuando terminan de llegar las letras)
        corrida = """(({ id, y }) =>
$(`.card[data-id="${id}"]`).getBoundingClientRect().top - y)(JSON.parse(sessionStorage.lugar))"""
        esperar(pg, f"Math.abs({corrida}) < 25", 10, corrida)
        lugar = ev(pg, "$('.results').scrollTop")
        self.assertGreater(lugar, 1000)
        # Safari, al volver, tiene la página entera pero con la lista
        # arriba de todo
        ev(
            pg,
            """void (() => {
  dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  $('.results').scrollTop = 0;
  dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
})()""",
        )
        self.assertAlmostEqual(ev(pg, "$('.results').scrollTop"), lugar, delta=5)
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

    def test_barra_y_textos(self):
        """El buscador en la barra, y los textos justificados."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#busqueda .hint")
        barra = "$$('.pub-nav a').filter(a => a.offsetWidth).map(a => a.textContent)"
        self.assertEqual(ev(pg, barra)[:2], ["Buscador", "¿Dónde me alcanza?"])
        self.assertFalse(pg.is_visible(".hdr-entrar"))
        textos = "$$('.settings :is(p.hint, .steps li, dd)')"
        self.assertEqual(
            ev(pg, f"[...new Set({textos}.map(p => getComputedStyle(p).textAlign))]"), ["justify"]
        )
        pg.goto(self.url + "ayuda/#uso")
        pg.wait_for_selector("#helpBody .bt")
        self.assertEqual(errores, [])
        # sin haber entrado, en vez del buscador está Entrar
        pg = self.contexto(viewport={"width": 1400, "height": 860}).new_page()
        pg.goto(self.url + "ayuda/")
        pg.wait_for_selector("#helpBody .bt")
        self.assertEqual(ev(pg, barra)[0], "¿Dónde me alcanza?")
        self.assertTrue(pg.is_visible(".hdr-entrar"))

    def test_ajustes_y_cuenta(self):
        """El rango, el horario, las personas y la contraseña."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#capVal")

        def ajustes():
            return json.loads(self.gh.guardado["datos/ajustes.json"])

        pg.fill("#capVal", "1000")  # (menos que lo que se busca)
        pg.click("#rango button")
        self.assertNotIn("datos/ajustes.json", self.gh.guardado)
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
        pg.fill(".pregunta input", "borrar")
        self.assertTrue(pg.is_enabled("dialog.pregunta [value=si]"))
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
        errores = anotar_errores(pg)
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
        # el índice no repite lo que está en la barra de arriba, y todos
        # sus temas (y los links de una guía a otra) existen
        temas = ev(pg, "$$('.help-nav a').map(a => a.getAttribute('href'))")
        self.assertTrue(all(t.startswith("#") for t in temas), temas)
        for tema in temas:
            ev(pg, f"location.hash = '{tema}'")
            esperar(pg, f"$('.help-nav [aria-current]')?.hash === '{tema}'", 5)
            links = "$$('#helpBody a[href^=\"#\"]').map(a => a.getAttribute('href'))"
            self.assertLessEqual(set(ev(pg, links)), set(temas), tema)
        # sin sesión, el menú no ofrece lo que necesita entrar
        pg.click(".menu-btn")
        self.assertFalse(pg.is_visible("#menuFavoritos"))
        self.assertTrue(pg.is_visible("#menu a[href='/']"))
        pg.keyboard.press("Escape")
        pg.click(".help-nav a[href='#visita']")
        esperar(pg, "location.hash === '#visita'", 5)
        self.assertEqual(pedidos_github, [])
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


if __name__ == "__main__":
    unittest.main()
