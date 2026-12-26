"""Los filtros: la ventana, los puestos, los guardados y las frases.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import unittest
from datetime import datetime

from navegador import CORTADO, REVISAR_PAGINA, ConPagina, esperar, ev


class FiltrosTest(ConPagina):
    """Elegir qué se ve en la lista."""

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

    def test_filtrar_todos_es_rapido(self):
        """31.000 departamentos, con varios filtros y sin ninguno."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(
            pg,
            """void (() => {
  const base = S.items;
  S.items = Array.from({ length: 31000 }, (_, i) => {
    const x = base[i % base.length];
    return { ...x, id: 'x' + i, u: ['x' + i], p: x.p && x.p + i % 900, _k: undefined };
  });
  S.byId = new Map(S.items.map(x => [x.id, x]));
})()""",
        )
        # (la primera vez arma lo que después reusa)
        medir = """(() => {
  const ms = [];
  for (let i = 0; i < 6; i++) {
    S.state.price.max = i % 2 ? 90000 : null;
    S.state.tri = i % 2 ? { 'f:balcon': 1, 'b:Balvanera': 2 } : {};
    const antes = performance.now();
    refresh();
    ms.push(performance.now() - antes);
  }
  return Math.max(...ms.slice(1));
})()"""
        tardo = ev(pg, medir)
        # (en una compu común, unos 50 ms: si pasa de un segundo, algo
        # se hace de más con cada departamento)
        self.assertLess(tardo, 1000)
        self.assertEqual(errores, [])


if __name__ == "__main__":
    unittest.main()
