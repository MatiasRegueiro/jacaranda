"""La ficha de un departamento.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import re
import unittest

from navegador import ConPagina, esperar, ev


class FichaTest(ConPagina):
    """Los datos, las fotos y lo que hay cerca."""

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
        # desde cuándo está publicado, o que no se sabe
        publicado = pg.locator(".d-cab .d-publicado span")
        publicado.wait_for()
        self.assertRegex(publicado.inner_text(), r"^(Publicado (hoy|ayer|hace)|No se sabe) .*\.$")
        # volver deja la lista donde estaba, con el foco en la tarjeta
        pg.click("#fichaVolver")
        esperar(pg, "location.pathname === '/buscar/'", 5)
        self.assertEqual(ev(pg, "$('.results').scrollTop"), antes)
        en_foco = "document.activeElement.closest('.card')?.dataset.id"
        self.assertEqual(ev(pg, en_foco), ids[12])
        # el borde de la que se eligió, igual de los cuatro lados
        borde = f"getComputedStyle($(\".card[data-id='{ids[12]}']\")).boxShadow"
        ev(pg, f"$(\".card[data-id='{ids[12]}']\").classList.add('sel')")
        self.assertRegex(ev(pg, borde), r"\) 0px 0px 0px 1px$")
        # la siguiente con el botón y con la flecha; Atrás vuelve igual
        pg.keyboard.press("Enter")
        pg.wait_for_selector(".d-precio")
        total = ev(pg, "fmt(S.filtered.length)")
        self.assertEqual(pg.inner_text(".d-puesto"), f"13 de {total}")
        pg.click(".d-paso[aria-label=Siguiente]")
        esperar(pg, f"S.selected === {json.dumps(ids[13])}", 5)
        esperar(pg, f"$('.d-puesto').textContent === '14 de {total}'", 5)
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

    def test_pasar_fotos_mientras_carga(self):
        """En el celular, el contador sigue en la foto que se ve."""
        pg, errores = self.abrir(viewport={"width": 390, "height": 800}, has_touch=True)
        llega = "new Promise(r => { window.llegar = r })"
        ev(pg, f"void (J().ficha = () => {llega}.then(() => []))")
        ev(pg, "void openDetail(S.items.find(x => x.ph?.length > 2 && x.p).id)")
        pg.wait_for_selector(".d-precio")
        ev(pg, "$('.d-fotos').scrollTo(390, 0)")
        esperar(pg, "$('.d-cuenta').textContent.startsWith('2 de')", 5)
        ev(pg, "window.llegar()")
        esperar(pg, "!$('.d-main').textContent.includes('Cargando lo que dice')", 5)
        self.assertEqual(ev(pg, "Math.round($('.d-fotos').scrollLeft / 390)"), 1)
        self.assertRegex(pg.inner_text(".d-cuenta"), "^2 de")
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
        ev(
            pg,
            """void (() => {
  window.toques = [];
  for (const t of ['pointerdown', 'pointerup', 'click'])
    addEventListener(t, e => toques.push([t, Math.round(e.timeStamp), e.detail, e.clientX,
      e.target.outerHTML.slice(0, 60), !!transicion.actual, $('.lightbox')?.open]), true);
})()""",
        )
        pg.click(".d-allph")
        esperar(pg, "document.getAnimations().length", 5)
        pg.mouse.click(5, 400)
        esperar(pg, "!$('.lightbox')", 5, "toques")
        # y si se aprieta mientras se abre y se suelta cuando terminó
        esperar(pg, "!transicion.actual", 5)
        pg.click(".d-allph")
        esperar(pg, "!!transicion.actual && !!$('.lightbox')", 5)
        pg.mouse.down()
        esperar(pg, "!transicion.actual", 5)
        pg.mouse.up()
        pg.wait_for_selector(".lightbox", state="detached")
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


if __name__ == "__main__":
    unittest.main()
