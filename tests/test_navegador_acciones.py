"""Lo que se le pide a la PC de casa y lo que se abre desde una ficha.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import re
import unittest

from navegador import REVISAR_PAGINA, ConPagina, anotar_errores, esperar, ev

# Lo que se copia queda acá (el portapapeles de verdad pide permiso)
PORTAPAPELES = """void Object.defineProperty(navigator, 'clipboard', {
  value: { writeText: async t => { window.copiado = t; } },
})"""


class AccionesTest(ConPagina):
    """Botones que piden algo o que muestran otra cosa."""

    def avance(self, **datos):
        """Lo que publica la PC mientras busca."""
        base = {"state": "corriendo", "run": 7, "corrida": "7", "portals": {}}
        self.gh.guardado["progreso.json"] = json.dumps({**base, **datos})

    def test_buscar_novedades(self):
        """Pedirla, ver cómo va, ocultarla, detenerla y qué trajo."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.searchAsked", 10)  # (la del día, sola)
        self.gh.lanzados.clear()
        self.assertEqual(pg.inner_text("#updateBtn"), "Buscar novedades")
        pg.click("#updateBtn")
        esperar(pg, "S.running", 5)
        self.assertEqual(self.gh.lanzados, [{"completa": "false", "borrar": "nada"}])
        self.assertIn("Pidiéndole la búsqueda", pg.inner_text("#run"))
        self.assertEqual(pg.inner_text("#updateBtn"), "Ocultar progreso")
        # cómo va cada portal
        self.gh.corridas = [self.corrida(7, "buscar", 1, status="in_progress", conclusion=None)]
        fichas = {"fase": "fichas", "hechas": 40, "total": 80, "eta": 300, "mensaje": "40 de 80"}
        listo = {"fase": "listo", "hechas": 9, "total": 9, "mensaje": "9 avisos"}
        self.avance(portals={"zonaprop": fichas, "cabaprop": listo})
        ev(pg, "pollStatus()")
        esperar(pg, "$('#run').textContent.includes('40 de 80')", 5)
        texto = pg.inner_text("#run")
        for dice in ("Bajando fichas", "faltan ~5 min", "termina aprox.", "Listo", "Zonaprop"):
            self.assertIn(dice, texto)
        self.assertEqual(ev(pg, "$('#run .f-fichas .run-bar i').style.width"), "50%")
        pg.click("#updateBtn")
        self.assertFalse(pg.is_visible("#run"))
        self.assertEqual(pg.inner_text("#updateBtn"), "Ver progreso")
        pg.click("#updateBtn")
        # detenerla pide que se confirme
        pg.click("#runStop")
        pg.click("dialog [value=no]")
        self.assertFalse([p for p in self.gh.pedidos if p.endswith("/cancel")])
        # terminó: qué trajo y qué portal quedó por la mitad
        self.gh.corridas = [self.corrida(7, "buscar", 1)]
        falla = {"fase": "incompleto", "mensaje": "Dejó de contestar"}
        self.avance(
            state="terminado",
            status="parcial",
            mensaje="Terminó con problemas",
            nuevos=2,
            bajas_precio=1,
            minutos=8.5,
            portals={"zonaprop": falla, "cabaprop": listo},
        )
        ev(pg, "pollStatus()")
        esperar(pg, "!S.running && $('#run').textContent.includes('Dejó de contestar')", 5)
        texto = pg.inner_text("#run")
        for dice in ("2 departamentos nuevos y 1 bajó de precio", "en 8,5 min", "Zonaprop:"):
            self.assertIn(dice, texto)
        # «Ver los nuevos» lo cierra y filtra; no vuelve a aparecer
        pg.click("#runNew")
        self.assertFalse(pg.is_visible("#run"))
        self.assertTrue(ev(pg, "S.state.onlyNew"))
        ev(pg, "pollStatus()")
        pg.wait_for_timeout(300)
        self.assertFalse(pg.is_visible("#run"))
        self.assertEqual(errores, [])

    def test_mapa_y_parecidos(self):
        """De la tarjeta al mapa, y los parecidos de una ficha."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(pg, "void (S.state.view = 'list', applyView())")
        x = ev(pg, "S.filtered.find(hasSpot).id")
        pg.click(f".card[data-id='{x}'] [data-vermapa]")
        pg.wait_for_selector(".maplibregl-popup")
        self.assertEqual(ev(pg, "[S.state.view, S.selected].join()"), f"split,{x}")
        esperar(pg, "S.mapa.map.getZoom() > 14", 10)
        # los parecidos: solo esos, del más barato al más caro por m²
        x = ev(pg, "S.items.find(x => x._c && similarItems(x).length > 2).id")
        ev(pg, f"void openDetail({json.dumps(x)})")
        pg.wait_for_selector("[data-sim]")
        dice = pg.inner_text("[data-sim]")
        pg.click("[data-sim]")
        esperar(pg, "!!S.simView && !fichaAbierta()", 5)
        n = ev(pg, "S.filtered.length")
        self.assertIn(n - int(re.search(r"\d+", dice)[0]), (0, 1))  # (y él mismo)
        self.assertTrue(ev(pg, "S.filtered.every((x, i, a) => !i || a[i - 1].m2 <= x.m2)"))
        self.assertIn("parecidos a", pg.inner_text(".fav-banner"))
        pg.click("[data-simexit]")
        self.assertIsNone(ev(pg, "S.simView"))
        self.assertGreater(ev(pg, "S.filtered.length"), n)
        self.assertEqual(errores, [])

    def test_gastos_y_credito_desde_la_ficha(self):
        """Las cuentas de un departamento, sin salir de su ficha."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.locator(".card:not(.sk) .title").first.click()
        pg.locator("#ficha [data-calc]").first.click()
        pg.wait_for_selector("#modal .m-title")
        self.assertEqual(pg.inner_text(".m-title"), "Gastos de compra")
        self.assertRegex(pg.inner_text("#modalBody"), r"USD [\d.]+")
        self.assertEqual(ev(pg, REVISAR_PAGINA), [])
        link = pg.get_attribute("#modalBody a[href^='/gastos/compra/']", "href")
        self.assertRegex(link, r"precio=\d+&donde=caba")
        pg.locator("#modalBody [data-credito]").first.click()
        esperar(pg, "$('.m-title').textContent.startsWith('Crédito')", 5)
        esperar(pg, "$$('#crOut tbody tr').length > 3", 5)
        self.assertEqual(ev(pg, REVISAR_PAGINA), [])
        pg.keyboard.press("Escape")
        pg.wait_for_selector("#modal", state="hidden")
        self.assertTrue(ev(pg, "fichaAbierta()"))
        self.assertEqual(errores, [])

    def test_jacarandas(self):
        """Se prenden y se apagan desde una ficha."""
        punto = "[S.filtered.find(hasSpot)].map(x => [x.lo, x.la])[0]"
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        lo, la = ev(pg, punto)
        self.publicar({"jacarandas.json.gz": [[lo, la], [lo + 0.001, la]]})
        pg.reload()
        self.listo(pg)
        esperar(pg, "S.version === 'd'.repeat(40)", 10)
        ev(pg, "void S.items.forEach(x => { x.ja = 2; })")
        ev(pg, "void openDetail(S.filtered.find(hasSpot).id)")
        pg.wait_for_selector("[data-jaca]")
        self.assertIn("Hay 2 jacarandás", pg.inner_text(".jaca-line"))
        pg.click("[data-jaca]")
        esperar(pg, "!!S.mapa?.map.getLayer('jacarandas') && !fichaAbierta()", 10)
        self.assertIn("2 jacarandás", pg.inner_text("#toast"))
        ev(pg, "void openDetail(S.filtered.find(hasSpot).id)")
        pg.click("[data-jaca]")
        esperar(pg, "!S.mapa.map.getLayer('jacarandas')", 5)
        self.assertEqual(errores, [])

    def test_conectar_zonaprop(self):
        """El email y la contraseña viajan cifrados para la PC."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.goto(self.url + "ajustes/")
        pg.wait_for_selector("#zonaprop h2")
        esperar(pg, "!!S.meta", 5)
        # una clave como la que publica la PC (la privada, para mirar)
        ev(
            pg,
            """(async () => {
  const tipo = { name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]) };
  const par = await crypto.subtle.generateKey(tipo, true, ['encrypt', 'decrypt']);
  window.privada = par.privateKey;
  const { kty, n, e } = await crypto.subtle.exportKey('jwk', par.publicKey);
  S.meta.zonaprop = { clave: { kty, n, e }, cuentas: {} };
  renderZp();
})()""",
        )
        self.gh.lanzados.clear()
        for email, aviso in (
            ("matias", "Revisá el email"),
            ("matias@casa.test", "Falta la contraseña"),
        ):
            pg.fill("#zpEmail", email)
            pg.click("#zpForm [type=submit]")
            esperar(pg, f"$('#toast').textContent.includes({json.dumps(aviso)})", 5)
        self.assertEqual(self.gh.lanzados, [])
        pg.fill("#zpPass", "una clave secreta")
        pg.click("#zpForm [type=submit]")
        pg.wait_for_selector("#zpRun .zp-steps")
        self.assertEqual(pg.locator("#zpPass").count() and pg.input_value("#zpPass"), "")
        [pedido] = self.gh.lanzados
        self.assertEqual((pedido["accion"], pedido["perfil"]), ("guardar", "Matías"))
        self.assertNotIn("secreta", json.dumps(pedido))
        abrir = """(async sobre => {
  const de = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
  const { k, iv, c } = JSON.parse(new TextDecoder().decode(de(sobre)));
  const cruda = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privada, de(k));
  const aes = await crypto.subtle.importKey('raw', cruda, 'AES-GCM', false, ['decrypt']);
  const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: de(iv) }, aes, de(c));
  return JSON.parse(new TextDecoder().decode(claro));
})"""
        abierto = ev(pg, f"{abrir}({json.dumps(pedido['cuenta'])})")
        self.assertEqual(abierto["email"], "matias@casa.test")
        self.assertEqual(abierto["password"], "una clave secreta")
        # cómo va: la PC lo toma, entra y termina
        corre = {"display_title": "Zonaprop: guardar la contraseña (Matías)"}
        en_curso = {"status": "in_progress", "conclusion": None}
        self.gh.corridas = [self.corrida(9, "zonaprop", 0, 0, **corre, **en_curso)]
        hora = self.gh.corridas[0]["created_at"]
        self.gh.pasos = [
            {
                "name": "Zonaprop",
                "status": "in_progress",
                "conclusion": None,
                "started_at": hora,
                "completed_at": None,
            }
        ]
        esperar(pg, "$('#zpRun').textContent.includes('Entrando a tu cuenta')", 10)
        self.assertTrue(ev(pg, "$$('#zonaprop [data-zp]').every(b => b.disabled)"))
        self.gh.pasos[0].update(status="completed", conclusion="failure", completed_at=hora)
        self.gh.corridas[0].update(status="completed", conclusion="failure")
        esperar(pg, "$('#zpRun').textContent.includes('No se pudo entrar')", 10)
        self.assertTrue(ev(pg, "$('#zpRun').classList.contains('bad')"))
        # leer los favoritos y desconectarla (que se confirma)
        ev(
            pg,
            """void (S.meta.zonaprop = { cuentas: { Matías: { estado: 'ok',
  email: 'matias@casa.test', leidos: new Date().toISOString(),
  favoritos: [{ uid: 'zo:1', titulo: 'Uno que falta' }] } } }, renderZp())""",
        )
        self.assertIn("matias@casa.test", pg.inner_text("#zonaprop"))
        self.gh.corridas, self.gh.pasos = [], []
        pg.click("[data-zp=leer]")
        esperar(pg, "$('#zpRun').textContent.includes('Esperando a la PC')", 5)
        self.assertEqual(self.gh.lanzados[-1], {"accion": "leer", "perfil": "Matías"})
        ev(pg, "void (S.zpRun = null, S.zpAsked = 0, clearTimeout(zpPoll.t), renderZp())")
        pg.click("[data-zp=salir]")
        pg.click("dialog [value=si]")
        esperar(pg, "$('#zpRun').textContent.includes('Esperando a la PC')", 5)
        self.assertEqual(self.gh.lanzados[-1], {"accion": "salir", "perfil": "Matías"})
        self.assertEqual(errores, [])

    def test_zonaprop_en_favoritos(self):
        """De cuándo son, los que faltan y la sesión vencida."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        cuenta = """{ estado: 'ok', leidos: new Date().toISOString(), favoritos: [
  { uid: 'zo:1', direccion: 'THAMES 1500', tipo: 'DEVELOPMENT' },
  { uid: 'zo:2', titulo: 'Con balcón', online: false }, { uid: 'zo:3', titulo: 'Otro' }] }"""
        ev(pg, f"void (S.meta.zonaprop = {{ cuentas: {{ Matías: {cuenta} }} }}, setFavView(true))")
        texto = pg.inner_text(".zp-line")
        for dice in ("«Thames 1500» no está acá", "ya no está publicado", "próxima búsqueda"):
            self.assertIn(dice, texto)
        self.gh.lanzados.clear()
        pg.click("[data-zpread]")
        esperar(pg, "$('.zp-line').textContent.includes('esperando a la PC')", 5)
        self.assertEqual(self.gh.lanzados, [{"accion": "leer", "perfil": "Matías"}])
        # la sesión venció: se avisa una vez por día, y cómo volver
        ev(
            pg,
            """void (S.zpRun = null, clearTimeout(zpPoll.t), clearInterval(zpPoll.tick),
S.meta.zonaprop.cuentas.Matías.estado = 'sin-sesion', zpExpired(zpAccount()), refresh())""",
        )
        self.assertIn("la sesión venció", pg.inner_text(".zp-line"))
        esperar(pg, "$('#toast').textContent.includes('La sesión de Zonaprop venció')", 5)
        self.assertEqual(errores, [])

    def test_mantenimiento(self):
        """La copia de la base, bajar todo de nuevo y el detalle."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.searchAsked", 10)  # (la del día, sola)
        pg.goto(self.url + "ajustes/#pc")
        # la copia de hace una semana: se puede pedir otra
        pg.wait_for_selector("#pcCopia:not(:empty)")
        ev(
            pg,
            """(async () => {
  const J0 = J(), copia = J0.copia.bind(J0), creada = '2026-01-02T03:00:00Z';
  J0.copia = async () => ({ ...await copia(), ultima: { creada, bytes: 90e6 } });
  await verCopia();
})()""",
        )
        self.assertIn("(90 MB)", pg.inner_text("#pcCopia"))
        pg.click("#pedirCopia")
        esperar(pg, "$('#pcCopia').textContent.includes('Se va a hacer otra')", 5)
        self.assertIn("copia", json.loads(self.gh.guardado["datos/ajustes.json"]))
        # el diagnóstico, al portapapeles
        ev(pg, PORTAPAPELES)
        pg.click("#diagCopy")
        esperar(pg, "!!window.copiado", 5)
        self.assertNotIn("github_pat_", ev(pg, "copiado"))
        # una búsqueda completa: pasa a Estado
        self.gh.lanzados.clear()
        pg.click("#fullSearch")
        pg.wait_for_url("**/estado/")
        self.assertEqual(self.gh.lanzados, [{"completa": "true", "borrar": "nada"}])
        # el detalle de una corrida, para mandarlo
        self.gh.corridas = [self.corrida(7, "buscar", 5)]
        pg.reload()
        pg.click("[data-ver=c7]")
        ev(pg, PORTAPAPELES)
        pg.click("[data-copiar=c7]")
        esperar(pg, "!!window.copiado", 5)
        self.assertEqual(json.loads(ev(pg, "copiado"))["corrida"]["id"], 7)
        self.assertEqual(errores, [])

    def test_sin_conexion_al_abrir(self):
        """Dice qué pasó, y deja probar de nuevo."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        self.gh.falla = "/git/"
        ev(pg, "caches.delete('jacaranda-datos')")
        pg.reload()
        esperar(pg, "$('#list .empty h2')?.textContent.startsWith('No se pud')", 40)
        self.gh.falla = ""
        pg.click("#list .empty button")
        self.listo(pg)
        self.assertGreater(ev(pg, "$$('.card[data-id]').length"), 8)
        self.assertEqual(errores, [])

    def test_evolucion(self):
        """Sumar y sacar barrios del gráfico."""
        pg = self.contexto(viewport={"width": 1200, "height": 900}).new_page()
        errores = anotar_errores(pg)
        pg.goto(self.url + "precios/evolucion/")
        pg.wait_for_selector("#evChart svg")
        barrios = "$$('.ev-key').map(k => k.textContent.trim().replace(/\\W+$/, ''))"
        antes = ev(pg, barrios)
        pg.select_option("#evAdd", "Boedo")
        esperar(pg, "$('[data-evdel=Boedo]') !== null", 5)
        self.assertEqual(len(ev(pg, barrios)), len(antes) + 1)
        # hasta cuatro; la elección queda para la próxima vez
        while pg.locator("#evAdd").count():
            pg.select_option("#evAdd", ev(pg, "$('#evAdd').options[1].value"))
        self.assertIn("Hasta 4 barrios", pg.inner_text(".ev-legend"))
        pg.reload()
        pg.wait_for_selector("[data-evdel=Boedo]")
        pg.click("[data-evdel=Boedo]")
        esperar(pg, "$('[data-evdel=Boedo]') === null", 5)
        self.assertEqual(pg.locator("[data-evdel]").count(), 3)
        pg.set_viewport_size({"width": 600, "height": 900})
        esperar(pg, "$('#evChart svg').getBoundingClientRect().right <= innerWidth", 5)
        self.assertEqual(errores, [])


if __name__ == "__main__":
    unittest.main()
