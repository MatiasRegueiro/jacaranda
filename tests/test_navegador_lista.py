"""La lista: las tarjetas, el orden, los favoritos y volver al lugar.

En un Chromium de verdad, con datos inventados (ver navegador.py).
"""

import json
import re
import unittest
import zipfile

from apoyo import RAIZ
from navegador import CORTADO, ConPagina, esperar, ev

from jacaranda import fotos


class ListaTest(ConPagina):
    """Las tarjetas y lo que se hace con ellas."""

    def test_compu(self):
        """La lista, el detalle, un filtro, el mapa y los ajustes."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        self.assertGreater(pg.locator(".card:not(.sk)").count(), 5)
        # cada tarjeta, con su primera foto
        ev(pg, "$('.results').scrollTop = 1500")
        mal = """$$('.card[data-id]').filter(c => {
  const x = S.byId.get(c.dataset.id), foto = c.querySelector('.ph img');
  const { top, bottom } = c.getBoundingClientRect(), aLaVista = bottom > 0 && top < innerHeight;
  return x.ph.length && (foto.getAttribute('src') !== safeImg(x.ph[0])
    || aLaVista && !foto.complete);  // (las de más abajo, cada navegador las baja a su tiempo)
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
        ev(
            pg,
            """(async () => {  // (hasta que la lista se quede quieta)
  for (let antes = -1; antes !== $('.results').scrollTop;) {
    antes = $('.results').scrollTop;
    await new Promise(r => setTimeout(r, 300));
  }
})()""",
        )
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
        esperar(pg, "S.desde < 1200", 5)  # (y se sumaron las de arriba)
        desde = ev(pg, "S.desde")
        self.assertGreater(desde, 1000)
        subir = """(async () => {
  const r = $('.results'), saltos = [];
  for (let k = 0; k < 22; k++) {
    const vista = $$('#list .card').find(c => c.getBoundingClientRect().top > 100);
    const antes = vista.getBoundingClientRect().top;
    r.scrollTop -= 500;
    // (lo de arriba se suma un momento después de acercarse)
    let i = 0;
    do await new Promise(q => setTimeout(q, 80)); while (r.scrollTop < 600 && i++ < 25);
    saltos.push(Math.round(vista.getBoundingClientRect().top - antes));
  }
  return saltos;
})()"""
        # (Safari redondea: un píxel no se ve)
        self.assertTrue(all(abs(n - 500) <= 1 for n in ev(pg, subir)))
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

    def test_los_que_encantan(self):
        """Otro clic en el corazón: dorado, primero y aparte."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860}, accept_downloads=True)
        tarjetas = pg.locator(".card:not(.sk)")

        def corazon(i):
            return tarjetas.nth(i).locator(".heart")

        def como_estan(cuantos=4):
            clases = [corazon(i).get_attribute("class") for i in range(cuantos)]
            return [c.replace("heart", "").strip() for c in clases]

        ids = ev(pg, "S.filtered.slice(0, 4).map(x => x.id)")
        # un clic guarda, otro le encanta y otro lo saca (se puede
        # deshacer); da lo mismo si son seguidos
        for i in (0, 1, 1, 2, 2, 2):
            corazon(i).click()
        self.assertEqual(como_estan(), ["on", "on encanta", "", ""])
        self.assertIn("Ya no está en tus favoritos", pg.inner_text("#toast"))
        pg.click("#toast button")
        self.assertEqual(como_estan(), ["on", "on encanta", "on encanta", ""])
        corazon(1).click()
        corazon(1).click()
        self.assertEqual(como_estan(), ["on", "on", "on encanta", ""])
        pg.wait_for_selector(".chispas", state="detached")
        corazon(0).dblclick()
        self.assertEqual(como_estan(1), [""])
        self.assertEqual(pg.locator(".chispas i").count(), 10)
        corazon(0).click()
        # en la ficha, igual; y con el teclado
        tarjetas.nth(3).locator(".title").click()
        boton = pg.locator("#ficha .d-botones .fav")
        self.assertEqual(boton.inner_text(), "Guardar")
        boton.press("Enter")
        boton.press("Enter")
        self.assertEqual(boton.inner_text(), "Me encanta")
        self.assertEqual(ev(pg, "S.favN"), 4)
        ev(pg, "closeDetail()")
        pg.wait_for_selector(".card:not(.sk)")
        pg.click("#favBtn")
        esperar(pg, "S.favView && S.filtered.length === 4", 5)
        self.assertEqual(ev(pg, "S.filtered.map(x => x.id)"), [ids[2], ids[3], ids[0], ids[1]])
        solo = pg.locator("[data-encantan]")
        self.assertEqual(solo.inner_text(), "Solo los que me encantan (2)")
        solo.click()
        self.assertEqual(ev(pg, "S.filtered.map(x => x.id)"), ids[2:4])
        self.assertEqual(ev(pg, CORTADO), [])
        with pg.expect_download() as baja:
            pg.click("[data-export=xlsx]")
        self.assertRegex(
            baja.value.suggested_filename, r"^Me[ _]encantan[ _]de[ _]Matías[ _].*\.xlsx$"
        )
        # cuando no queda ninguno, se vuelve a ver a los demás
        corazon(0).click()
        corazon(1).click()
        ev(pg, "refresh()")
        self.assertCountEqual(ev(pg, "S.filtered.map(x => x.id)"), ids[:2])
        self.assertEqual(solo.count(), 0)
        self.assertEqual(ev(pg, "Object.values(S.marks).filter(m => m.encanta).length"), 0)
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
        self.assertRegex(baja.value.suggested_filename, r"^Favoritos[ _]de[ _]Matías[ _].*\.pdf$")
        pdf = baja.value.path().read_bytes()
        self.assertTrue(pdf.startswith(b"%PDF-1.7") and pdf.endswith(b"%%EOF\n"))
        self.assertEqual(len(re.findall(rb"/Type /Page ", pdf)), 3)
        self.assertEqual(len(re.findall(rb"/Subtype /Widget", pdf)), 9)
        # las fotos de dos y el mapa de los tres
        self.assertEqual(len(re.findall(rb"/Filter /DCTDecode", pdf)), 2 + 3)
        self.assertIn("Visitar el sábado".encode("utf-16-be").hex().upper().encode(), pdf)
        esperar(pg, "$('#toast').textContent.includes('A uno le faltan fotos')", 5)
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
        # (ni se mueven: en Safari, moverlas hace saltar la lista)
        ev(
            pg,
            """void (window.movidas = 0, $$('.card').forEach(e => { e.estaba = 1; }),
new MutationObserver(cambios => {
  for (const c of cambios) for (const e of c.addedNodes) if (e.estaba && e.dataset.id) movidas++;
}).observe($('#list'), { childList: true }))""",
        )
        pg.click(f"{elegida} [data-mark=discard]")
        esperar(pg, f"!$(\"{elegida}\") && !$('.se-va')", 5)
        self.assertEqual(ev(pg, "movidas"), 0)
        self.assertAlmostEqual(ev(pg, "$('.results').scrollTop"), antes, delta=2)
        self.assertEqual(ev(pg, f"$(\".card[data-id='{ids[21]}']\").marca"), 1)
        self.assertEqual(ev(pg, orden)[:39], [*ids[:20], *ids[21:]])
        pg.click("#descarte [data-deshacer]")
        pg.wait_for_selector(elegida)
        self.assertEqual(ev(pg, orden)[:40], ids)
        self.assertAlmostEqual(ev(pg, "$('.results').scrollTop"), antes, delta=2)
        pg.wait_for_selector("#descarte", state="hidden")
        self.assertEqual(errores, [])

    def test_por_que_se_descarto(self):
        """Se anota al descartar, se ve después y se cambia."""
        pg, errores = self.abrir(viewport={"width": 1400, "height": 860})
        ids = ev(pg, "S.filtered.slice(0, 3).map(x => x.id)")

        def motivo(i):
            return ev(pg, f"markFor(S.byId.get({json.dumps(ids[i])})).motivo")

        caja = pg.locator("#descarte")
        campo = caja.locator("input")
        self.assertFalse(caja.is_visible())
        # con los comunes y con lo que uno escribe; Enter lo cierra
        pg.click(f".card[data-id='{ids[0]}'] [data-mark=discard]")
        caja.locator("[data-motivo=Caro]").click()
        caja.locator("[data-motivo='Poca luz']").click()
        self.assertEqual(motivo(0), "Caro, poca luz")
        campo.press_sequentially("no entra la mesa")
        campo.press("Enter")
        pg.wait_for_selector("#descarte", state="hidden")
        self.assertEqual(motivo(0), "Caro, poca luz, no entra la mesa")
        # si se descarta otro sin terminar, cada uno queda con el suyo
        pg.click(f".card[data-id='{ids[1]}'] [data-mark=discard]")
        self.assertEqual(caja.locator("[aria-pressed=true]").count(), 0)
        campo.click()
        campo.press_sequentially("Sin sol")
        pg.click(f".card[data-id='{ids[2]}'] [data-mark=discard]")
        esperar(pg, f"markFor(S.byId.get({json.dumps(ids[1])})).motivo === 'Sin sol'", 5)
        esperar(pg, "$('#descarte input').value === ''", 5)
        self.assertIsNone(motivo(2))
        self.assertEqual(ev(pg, CORTADO), [])
        pg.click("#descarte [data-cerrar]")
        pg.wait_for_selector("#descarte", state="hidden")
        # en la lista de los descartados, y en la ficha, donde se cambia
        ev(pg, "void (S.state.marks = 'discard', refresh())")
        esperar(pg, "S.filtered.length === 3", 5)
        primera = f".card[data-id='{ids[0]}']"
        dice = "Lo descartaste: caro, poca luz, no entra la mesa"
        self.assertEqual(pg.inner_text(f"{primera} .porque"), dice)
        self.assertEqual(pg.locator(".card .porque").count(), 2)
        pg.click(f"{primera} .title")
        pg.wait_for_selector(".d-precio")
        en_ficha = pg.locator("#ficha .motivo")
        self.assertEqual(en_ficha.locator("[aria-pressed=true]").count(), 2)
        en_ficha.locator("[data-motivo=Caro]").click()
        self.assertEqual(motivo(0), "Poca luz, no entra la mesa")
        self.assertEqual(en_ficha.locator("input").input_value(), "no entra la mesa")
        # al sacarlo de los descartados, no se pregunta más
        pg.click("#ficha [data-mark=discard]")
        self.assertFalse(en_ficha.is_visible())
        self.assertEqual(motivo(0), None)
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
        self.assertTrue(pg.is_visible("#descarte"))
        self.assertEqual(ev(pg, se_mueve), [])
        self.assertEqual(ev(pg, "desplazar()"), "auto")
        ev(pg, "void openDetail(S.filtered[0].id)")
        pg.wait_for_selector(".d-precio")
        self.assertEqual(ev(pg, "document.activeViewTransition ?? null"), None)
        pg.click("#fichaVolver")
        self.assertFalse(ev(pg, "fichaAbierta()"))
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
        self.assertEqual(errores, [])


if __name__ == "__main__":
    unittest.main()
