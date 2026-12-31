"""El mapa: los puntos, las capas, las zonas y los nombres.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import unittest

from navegador import ConPagina, esperar, ev


class MapaTest(ConPagina):
    """Lo que se dibuja y lo que se toca."""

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
        # tocar el mapa que ya está elegido no traba las capas
        pg.click("#mapBase [data-base=Calles]")
        self.alternar_capa(pg, "verde")
        esperar(pg, f"({capa})('e-verde')", 10)
        self.alternar_capa(pg, "verde")
        esperar(pg, f"!({capa})('e-verde')", 10)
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
        # los puntos, también (los que le encantan, con el borde dorado)
        self.assertEqual(ev(pg, color)[2:], ["#e0b030", "#0c110f"])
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

    def test_limites_al_cargar(self):
        """Los barrios elegidos se dibujan, llegue lo que llegue."""
        cuadro = [[-58.43, -34.59], [-58.41, -34.59], [-58.41, -34.57], [-58.43, -34.59]]
        barrio = {
            "type": "Feature",
            "properties": {"nombre": "Balvanera"},
            "geometry": {"type": "Polygon", "coordinates": [cuadro]},
        }
        self.publicar({"geo/barrios.json": {"type": "FeatureCollection", "features": [barrio]}})
        perfil = json.loads(self.gh.guardado["datos/perfiles/matias.json"])
        perfil["estado"]["tri"] = {"b:Balvanera": 2}
        self.gh.guardado["datos/perfiles/matias.json"] = json.dumps(perfil)
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        dibujados = "S.mapa?.map.getSource('contorno')?.serialize().data.features?.length"
        esperar(pg, f"{dibujados} === 1", 10)
        # la lista se arma (o se borra una zona) mientras se prepara
        de_nuevo = """S.mapa.map.remove();
  S.mapa = S.capas = abrirMapa.pedido = null;
  $('#map').innerHTML = '';"""
        ev(
            pg,
            f"""(async () => {{
  {de_nuevo}
  const mapa = abrirMapa();
  while (!S.mapa) await null;
  refresh();
  dibujarZona();
  await mapa;
}})()""",
        )
        esperar(pg, f"{dibujados} === 1", 5)
        # los límites no llegan: se piden de nuevo
        ev(
            pg,
            f"""(async () => {{
  {de_nuevo}
  const geo = J().geo.bind(J());
  let veces = 0;
  geoDe.pedidos = {{}};
  J().geo = async que => {{ if (veces++ < 3) throw new Error('sin red'); return geo(que); }};
  await abrirMapa();
}})()""",
        )
        esperar(pg, f"{dibujados} === 1", 10)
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
        # abiertas usan el ancho del mapa, sin pisar Mapa y Satélite
        ancho, libre = ev(
            pg,
            """(() => {
  const r = s => $(s).getBoundingClientRect(), refs = r('.map-legend'), base = r('.map-base');
  return [refs.width, refs.right <= base.left || refs.bottom <= base.top];
})()""",
        )
        self.assertGreater(ancho, 300)
        self.assertTrue(libre)
        self.assertIn("Denunciados en 2025", textos[0])
        self.assertEqual(errores, [])

    def test_cada_capa(self):
        """Todas dibujan, dicen qué es cada color y se apagan."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        esperar(pg, "S.capas && S.mapa.map.loaded()")
        ev(
            pg,
            """void (() => {
  const { lo, la } = S.items.find(hasSpot), d = 0.004;
  const zona = [[[lo - d, la - d], [lo + d, la - d], [lo + d, la + d], [lo - d, la - d]]];
  const c = Object.assign(document.createElement('canvas'), { width: 40, height: 40 });
  c.getContext('2d').fillRect(0, 0, 40, 40);
  J().capaImagen = () => new Promise(r => c.toBlob(b => r(URL.createObjectURL(b))));
  J().geo = async que => que === 'partidos' ? null : ({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { nombre: 'Uno', comuna: 1 },
      geometry: { type: 'Polygon', coordinates: zona } }] });
  Object.assign(S.ent, {
    estaciones: [['sH', '', 'Hospitales', lo, la], ['m1', '', 'Una parada', lo + d, la]]
      .map(([k, l, n, x, y]) => [k, l, n, y, x]),
    escuelas: [['Escuela 1', 'IP', 'E', la, lo], ['Colegio 2', 'S', 'P', la + d, lo]],
  });
  const colores = { 55: [0, 200, 0], 80: [200, 0, 0], 85: [150, 0, 0] };
  S.envData = Promise.resolve({
    riesgo: [[zona]], anegamiento: [{ c: 'c', p: [zona] }, { c: 'm', p: [zona] }],
    arroyos: [{ n: 'Arroyo Vega', l: [zona[0]] }],
    boliches: [{ n: 'Un boliche', d: 'Acá 100', lo, la, cap: 900 }],
    ruido: { ruido_diurno: true, ruido_nocturno: true },
    ruido_colores: { ruido_diurno: colores, ruido_nocturno: colores },
    delitos: { png: true, anio: '2025', clases: [[0, [0, 0, 0]]] },
    grilla: { lon0: lo - 0.1, lon1: lo + 0.1, lat0: la - 0.1, lat1: la + 0.1 },
  });
  S.mapa.map.jumpTo({ center: [lo, la], zoom: 15 });
})()""",
        )
        suyas = "S.mapa.map.getStyle().layers.map(l => l.id).filter(id => id.startsWith('e-'))"
        capas = ev(pg, "Object.keys(CAPAS)")
        self.assertEqual(len(capas), 10)
        for tema in ("light", "dark"):
            ev(pg, f"setTheme('{tema}')")
            for capa in capas:
                with self.subTest(f"{capa} {tema}"):
                    self.alternar_capa(pg, capa)
                    esperar(pg, f"{suyas}.length > 0", 10)
                    boton = pg.locator(f"#mapBar [data-capa={capa}]")
                    self.assertEqual(boton.get_attribute("aria-pressed"), "true")
                    if capa != "limites":
                        refs = pg.text_content("#mapRefs")
                        self.assertGreater(len(refs), 20)
                        self.assertNotRegex(refs, "undefined|NaN|null")
                    self.alternar_capa(pg, capa)
                    esperar(pg, f"{suyas}.length === 0", 10)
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


if __name__ == "__main__":
    unittest.main()
