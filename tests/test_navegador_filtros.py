"""Los filtros: la ventana, los puestos, los guardados y las frases.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import re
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
  computeCounts();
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
        # la fecha marca las opciones de los que están en obra; se saca
        # una y sigue, y sin ninguna marcada se va
        obra = "CLAVES_OBRA.map(k => S.state.tri[k] || 0).join()"
        self.assertEqual(ev(pg, obra), "2,2,2")
        pozo = pg.locator("[data-tri='an:En pozo']")
        self.assertEqual(pozo.get_attribute("aria-pressed"), "true")
        pozo.click(button="right")
        self.assertEqual(ev(pg, "[S.filtered.length, S.state.entrega.max].join()"), "0,203103")
        ev(pg, "void CLAVES_OBRA.forEach(k => { delete S.state.tri[k]; })")
        pozo.click()
        self.assertEqual(ev(pg, "S.state.entrega.max"), 203103)
        pozo.click()
        self.assertEqual(pg.input_value("[data-entrega='max.anio']"), "")
        self.assertIsNone(ev(pg, "S.state.entrega.max"))
        pozo.click(button="right")
        pg.select_option("[data-entrega='max.anio']", "2031")
        pg.select_option("[data-entrega='max.mes']", "3")
        self.assertIn("entrega=-203103", pg.url)
        self.assertIn("En obra con entrega hasta 03/2031", pg.inner_text("#activeFilters"))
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
    tri: { 'an:En pozo': 2, 'f:aire': 1, 'f:balcon': 2, 'b:Palermo': 2,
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
                "0 a 30 años o en pozo",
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
        # si es angosta, al menos uno, que se llegue a leer
        pg.set_viewport_size({"width": 1000, "height": 800})
        pg.wait_for_timeout(300)
        self.assertEqual(ev(pg, "$$('#activeFilters .puesto:not([hidden])').length"), 1)
        self.assertGreater(ev(pg, "$('#activeFilters .puesto').offsetWidth"), 110)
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
                fines = ev(pg, "$$('.fcol').map(c => c.getBoundingClientRect().bottom)")
                if fines:  # (en el celular no hay columnas)
                    medidas = """(() => { const c = $('#filterBody');
return [c.scrollTop, c.scrollHeight, c.clientHeight, c.getBoundingClientRect().bottom,
  getComputedStyle(c).gridTemplateRows, $$('.fcol').map(f => f.getBoundingClientRect().height)];
})()"""
                    self.assertLessEqual(max(fines) - min(fines), 1, (fines, ev(pg, medidas)))
                    # (y no pegadas al pie)
                    margen = ev(pg, medidas)[3] - max(fines)
                    self.assertAlmostEqual(margen, 16, delta=1.5)
                self.assertEqual(errores, [])
                pg.context.close()

    def test_filtros_guardados(self):
        """Guardar los filtros, volver a ellos, renombrar y borrar."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        bajaron = "[data-quick=drop]"
        antes = ev(pg, "S.filtered.length")
        pg.click(bajaron)
        con_atajo = ev(pg, "S.filtered.length")
        self.assertNotEqual(con_atajo, antes)
        pg.click(".results [data-showfilters]")
        pg.click("#presetMenu summary")
        pg.fill("#presetName", "Los que bajaron")
        pg.press("#presetName", "Enter")
        esperar(pg, "S.state.presets.length === 1", 5)
        self.assertEqual(pg.inner_text("#presetMenu summary"), "Los que bajaron")
        pg.click("#hideFilters")
        pg.click(bajaron)
        self.assertEqual(ev(pg, "S.filtered.length"), antes)
        pg.click(".results [data-showfilters]")
        pg.click("#presetMenu summary")
        pg.click(".pm-name")
        self.assertEqual(ev(pg, "S.filtered.length"), con_atajo)
        # si fue sin querer, se deshace
        pg.click("#toast button:has-text('Deshacer')")
        self.assertEqual(ev(pg, "S.filtered.length"), antes)
        esperar(pg, f"$('#count').textContent === fmt({antes})", 3)
        pg.click("#presetMenu summary")
        pg.click(".pm-name")
        self.assertEqual(ev(pg, "S.filtered.length"), con_atajo)
        pg.click("#presetMenu summary")
        pg.click("[data-preset=rename]")
        pg.fill(".pm-edit", "Rebajados")
        pg.press(".pm-edit", "Enter")
        # queda guardado en el perfil: está al volver a entrar
        for _ in range(60):
            if any("Rebajados" in t for t in self.gh.guardado.values()):
                break
            pg.wait_for_timeout(200)
        pg.reload()
        self.listo(pg)
        pg.click(".results [data-showfilters]")
        self.assertEqual(pg.inner_text("#presetMenu summary"), "Rebajados")
        pg.click("#presetMenu summary")
        pg.click("[data-preset=del]")
        pg.click("dialog.pregunta [value=si]")
        esperar(pg, "S.state.presets.length === 0", 5)
        self.assertEqual(errores, [])

    def test_el_asistente_tiene_todos_los_filtros(self):
        """Lo mismo que la ventana; y si se sale, nada cambia."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        pg.click(".results [data-showfilters]")
        # cada botón, casillero y opción de una caja, con su nombre
        ev(
            pg,
            """void (window.queHay = caja => $$('button, input, select', caja).map(e =>
  ['tri', 'num', 'cant', 'bool', 'entrega', 'zona', 'nearR'].filter(k => k in e.dataset)
    .map(k => `${k}:${e.dataset[k]}`)[0] || (e.type === 'radio' ? `${e.name}=${e.value}` : e.id))
  .filter(Boolean))""",
        )
        secciones = "$$('#filterBody .fgroup').map(g => [g.dataset.g, queHay($('.fbody', g))])"
        ventana = dict(ev(pg, secciones))
        self.assertEqual(len(ventana), 8)
        pg.click("#wizardBtn")
        antes = ev(pg, "JSON.stringify([S.state.tri, S.state.entrega, S.state.zona])")
        pasos = {}
        while not pg.is_visible(".wiz-sum"):
            self.assertEqual(ev(pg, CORTADO), [])
            pasos[ev(pg, "WIZ_STEPS[WZ.i].id")] = ev(pg, "queHay($('.wiz-step'))")
            pg.click("[data-wiz=next]")
        self.assertEqual(pasos, ventana)
        # un barrio, con los tres toques; la entrega marca sus opciones
        paso = "FILTER_GROUPS.findIndex(([g]) => g === '%s')"
        ir = lambda g: ev(pg, f"void (WZ.i = {paso % g}, renderWizard())")  # noqa: E731
        ir("barrios")
        barrio = pg.locator(".wiz [data-tri^='b:']").first
        for queda in (2, 1, -1):
            barrio.click()
            clave = barrio.get_attribute("data-tri")
            self.assertEqual(ev(pg, f"S.state.tri[{json.dumps(clave)}]"), queda)
        barrio.click(button="right")
        self.assertEqual(ev(pg, "Object.keys(S.state.tri).length"), 0)
        ir("antig")
        pg.select_option(".wiz [data-entrega='max.anio']", "2028")
        self.assertEqual(ev(pg, "CLAVES_OBRA.map(k => S.state.tri[k]).join()"), "2,2,2")
        self.assertEqual(ev(pg, "groupSummary('antig')"), "En obra con entrega hasta 12/2028")
        # la zona se dibuja en el mapa de atrás, y se vuelve
        ir("barrios")
        for termina in ("cancelar", "dibujar"):
            pg.click(".wiz [data-zona]")
            pg.wait_for_selector("#zonaAviso")
            self.assertFalse(pg.is_visible(".wiz"))
            if termina == "cancelar":
                pg.click("#zonaAviso button")
            else:
                caja = pg.locator("#map").bounding_box()
                x, y = caja["x"] + 120, caja["y"] + 200
                pg.mouse.move(x, y)
                pg.mouse.down()
                for dx, dy in ((150, 0), (150, 150), (0, 150), (0, 20)):
                    pg.mouse.move(x + dx, y + dy, steps=4)
                pg.mouse.up()
            pg.wait_for_selector(".wiz")
            hay = ev(pg, "!!S.state.zona")
            self.assertEqual(hay, termina == "dibujar")
        self.assertIn("Borrar la zona", pg.inner_text(".wiz [data-zona]"))
        pg.click(".wiz [data-zona]")
        self.assertIsNone(ev(pg, "S.state.zona"))
        # al salir sin cambios, todo como estaba
        pg.click(".wiz-x")
        despues = ev(pg, "JSON.stringify([S.state.tri, S.state.entrega, S.state.zona])")
        self.assertEqual(despues, antes)
        self.assertEqual(errores, [])

    def test_cada_orden(self):
        """La lista queda ordenada por lo que se elige."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(
            pg,
            """void (() => {
  S.items.forEach((x, i) => { x.dr = i % 7; x.fs = `2026-12-${10 + i % 20}`; x.pu = null; });
  S.state.near = { label: 'Acá', lat: S.items[3].la, lng: S.items[3].lo, r: 90000 };
})()""",
        )
        claves = {
            "new": ("x.fs", -1),
            "price_asc": ("x.p ?? 1e12", 1),
            "price_desc": ("x.p ?? -1", -1),
            "m2_asc": ("x.m2 ?? 1e12", 1),
            "supt_desc": ("x.st || x.sc || -1", -1),
            "supc_desc": ("x.sc || x.st || -1", -1),
            "drop": ("x.dr", -1),
            "deal": ("x._c?.d ?? 1e6", 1),
            "near": ("x._d ?? 1e12", 1),
        }
        opciones = ev(pg, "[...$('#sort').options].map(o => o.value)")
        self.assertEqual(set(opciones), {"score", *claves})
        pg.click("#ordenMenu summary")
        for orden, (clave, signo) in claves.items():
            pg.select_option("#sort", orden)
            valores = ev(pg, f"S.filtered.map(x => {clave})")
            self.assertGreater(len(set(valores)), 1, orden)
            self.assertEqual(valores, sorted(valores, reverse=signo < 0), orden)
        self.assertEqual(errores, [])

    def test_cada_filtro_se_saca_y_se_explica(self):
        """Todos puestos: por qué no pasa un favorito, y la ×."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ev(
            pg,
            """(async () => {
  const x = S.filtered.find(hasSpot);
  await setMark(x, 'fav', true);
  const vacio = JSON.stringify(S.state);
  Object.assign(S.state, {
    price: { min: 1, max: 2 }, m2max: 1, expmax: 1, noPrice: 'hide',
    near: { label: 'Lejos', lat: x.la + 1, lng: x.lo, r: 300 },
    zona: [[x.lo + 1, x.la], [x.lo + 1.1, x.la], [x.lo + 1.1, x.la + 0.1]],
    supc: { min: 900, max: 901 }, supt: { min: 900, max: 901 }, antig: { min: 98, max: 99 },
    entrega: { min: 203001, max: 203002 }, maxNoise: 55, noBoliche: true, maxCrime: 25,
    avoidFlood: true, pub: 3, sold: 'only', marks: 'visited', hideDiscarded: false,
    hideOdd: true, unknown: true, useDesc: false, q: 'nadadice',
  });
  for (const k of Object.keys(RANGES)) S.state.rng[k] = { min: 8, max: 9 };
  for (const q of QUICK) q.set(S.state, true);
  for (const d of Object.keys(DIMS)) {
    const b = $(`#filterBody [data-tri^="${d}:"]`);
    if (b) S.state.tri[b.dataset.tri] = 2;
  }
  Object.assign(S.state.tri, { 'f:balcon': 2, 'f:cochera': -1, 'f:pileta': 1 });
  S.searchIds = new Set();
  window.vacio = vacio;
  renderFilters();
  refresh();
})()""",
        )
        cuantos = ev(pg, "filtrosPuestos().length")
        self.assertGreater(cuantos, 35)
        self.assertEqual(ev(pg, "S.filtered.length"), 0)
        mudos = "filtrosPuestos().filter(p => !p.texto || !p.corto).map(p => JSON.stringify(p))"
        self.assertEqual(ev(pg, mudos), [])
        self.assertEqual(ev(pg, "document.body.innerText.match(/undefined|NaN|null/g)"), None)
        # en Favoritos aparece igual, y dice todo lo que no cumple
        ev(pg, "setFavView(true)")
        self.assertEqual(ev(pg, "S.filtered.length"), 1)
        motivos = ev(pg, "S.evals.get(S.filtered[0].id).why")
        self.assertGreater(len(motivos), 15)
        self.assertFalse([m for m in motivos if re.search("undefined|NaN|null", m)])
        ev(pg, "setFavView(false)")
        # sacar uno saca ese y ningún otro
        for quedan in range(cuantos - 1, -1, -1):
            ev(pg, "void (filtrosPuestos()[0].quitar(), refresh())")
            self.assertEqual(ev(pg, "filtrosPuestos().length"), quedan)
        distinto = """(() => { const a = JSON.parse(vacio);
return Object.keys(a).filter(k => JSON.stringify(a[k]) !== JSON.stringify(S.state[k])); })()"""
        self.assertEqual(ev(pg, distinto), [])
        self.assertEqual(ev(pg, "S.filtered.length"), self.n)
        self.assertEqual(errores, [])

    def test_que_es_cada_atajo(self):
        """Al pasar por encima o con el teclado, dice qué es."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        atajos = "$$('#quick button').map(b => b.textContent).join()"
        self.assertEqual(ev(pg, atajos), "Nuevos,Bajaron,Buen precio")
        cartel = pg.locator("#queEs")
        que_es = {"new": "últimos 3 días", "drop": "Bajaron", "deal": "15 % menos"}
        for nombre, dice in que_es.items():
            pg.hover(f"[data-quick={nombre}]")
            pg.wait_for_timeout(400)
            self.assertIn(dice, cartel.inner_text())
        self.assertEqual(ev(pg, CORTADO), [])
        pg.mouse.move(700, 700)
        cartel.wait_for(state="hidden")
        pg.focus(".results [data-showfilters]")
        pg.keyboard.press("Tab")
        while not ev(pg, "document.activeElement.matches('[data-quick]')"):
            pg.keyboard.press("Tab")
        self.assertIn("últimos 3 días", cartel.inner_text())
        pg.keyboard.press("Escape")
        self.assertTrue(cartel.is_hidden())
        # balcón y apto crédito, en los filtros (este, con el precio)
        pg.click(".results [data-showfilters]")
        pg.click("[data-g=precio] [data-tri='f:apto_credito']")
        self.assertEqual(pg.inner_text("[data-badge=precio]"), "1")
        self.assertEqual(pg.locator("[data-tri='f:apto_credito']").count(), 1)
        self.assertEqual(pg.locator("[data-g=caract] [data-tri='f:balcon']").count(), 1)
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
