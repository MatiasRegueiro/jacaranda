'use strict';

// Vista (lista, mapa o las dos), el ancho del mapa y eventos de la página.

// ----------------------------------------------------------------------------
// Vista
// ----------------------------------------------------------------------------
const enOtraPestania = e => e.ctrlKey || e.metaKey || e.shiftKey;

function applyView() {
  const v = S.state.view;
  $('#layout').dataset.view = v;
  for (const b of $$('.seg [data-view]')) b.setAttribute('aria-pressed', b.dataset.view === v);
  syncSort();
  $('#inBounds').checked = !!S.state.inBounds;
  marcarBase();
  abrirMapa().then(mapa => { if (mapa) dibujarPuntos(); }).catch(() => {});  // (si con esta vista se ve el mapa)
}

// ----------------------------------------------------------------------------
// El borde entre la lista y el mapa: se arrastra (o se mueve con las flechas); con doble clic, el mapa vuelve a un tercio
// ----------------------------------------------------------------------------
function initGutter() {
  const layout = $('#layout'), borde = $('.gutter');
  const elegido = () => parseInt(layout.style.getPropertyValue('--mw'), 10) || null;
  const decir = () => borde.setAttribute('aria-valuenow', Math.round(100 * $('.mapwrap').offsetWidth / layout.clientWidth) || 0);  // (qué parte del ancho es el mapa)
  const poner = px => { layout.style.setProperty('--mw', `${Math.round(Math.min(Math.max(px, 280), Math.max(280, layout.clientWidth - 7 - 340)))}px`); decir(); };
  const guardar = () => store('anchoMapa', String(elegido() || ''));
  if (Number(store('anchoMapa'))) poner(Number(store('anchoMapa')));
  decir();

  borde.addEventListener('pointerdown', e => {
    e.preventDefault();
    borde.setPointerCapture(e.pointerId);
    borde.classList.add('dragging');
    document.body.classList.add('resizing');
    const mover = ev => poner(layout.getBoundingClientRect().right - ev.clientX);
    const soltar = () => {
      borde.removeEventListener('pointermove', mover);
      borde.removeEventListener('pointerup', soltar);
      borde.removeEventListener('pointercancel', soltar);
      borde.classList.remove('dragging');
      document.body.classList.remove('resizing');
      guardar();
    };
    borde.addEventListener('pointermove', mover);
    borde.addEventListener('pointerup', soltar);
    borde.addEventListener('pointercancel', soltar);
  });
  borde.addEventListener('dblclick', () => { layout.style.removeProperty('--mw'); decir(); guardar(); });
  borde.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    poner($('.mapwrap').offsetWidth + (e.key === 'ArrowLeft' ? 20 : -20));  // (el mapa crece hacia la izquierda)
    guardar();
  });
  window.addEventListener('resize', debounce(() => { if (elegido()) poner(elegido()); decir(); abrirMapa().catch(() => {}); }, 200));
}

// ----------------------------------------------------------------------------
// Qué es cada botón (data-que): un cartelito al pasar por encima o al llegar con el teclado. El del navegador (title) tarda
// y se ve distinto en cada uno
// ----------------------------------------------------------------------------
function initQueEs() {
  const cartel = document.createElement('div');
  let de = null, espera;
  Object.assign(cartel, { id: 'queEs', className: 'que-es', hidden: true });
  cartel.setAttribute('role', 'tooltip');
  document.body.appendChild(cartel);
  const sacar = () => { clearTimeout(espera); cartel.hidden = true; de?.removeAttribute('aria-describedby'); de = null; };
  const mostrar = b => {
    sacar();
    if (!b.isConnected) return;
    de = b;
    cartel.textContent = b.dataset.que;
    cartel.hidden = false;
    b.setAttribute('aria-describedby', cartel.id);
    const r = b.getBoundingClientRect(), { offsetWidth: ancho, offsetHeight: alto } = cartel;
    cartel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - ancho - 8))}px`;
    cartel.style.top = `${r.bottom + alto + 14 > innerHeight ? r.top - alto - 6 : r.bottom + 6}px`;
  };
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch' || cartel.contains(e.target)) return clearTimeout(espera);
    const b = e.target.closest?.('[data-que]');
    if (b && b === de) return clearTimeout(espera);
    clearTimeout(espera);
    espera = setTimeout(() => (b ? mostrar(b) : sacar()), b ? 250 : 120);  // (el segundo, para poder pasar el mouse al cartel)
  });
  document.addEventListener('focusin', e => { if (e.target.matches('[data-que]:focus-visible')) mostrar(e.target); else sacar(); });
  document.addEventListener('focusout', sacar);
  document.addEventListener('pointerdown', sacar);
  document.addEventListener('scroll', sacar, { capture: true, passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !cartel.hidden) { e.stopPropagation(); sacar(); } }, true);
}

// ----------------------------------------------------------------------------
// Eventos
// ----------------------------------------------------------------------------
function wireUI() {
  const changed = () => { saveState(); refresh(); };

  conectarOpciones($('#filterBody'), changed);
  $('#filterBody').addEventListener('click', e => {
    if (e.target.closest('[data-zona]')) { botonDeZona(); return; }
    const q = e.target.closest('[data-quitar]');
    if (!q) return;
    quitarFiltros(puestosEn(q.dataset.quitar));
    $(`#filters [data-g="${q.dataset.quitar}"]`).querySelector('button, input')?.focus();
  });
  // Mientras se escribe. Si antes de los 350 ms se salió del casillero (y los filtros se redibujaron, por ejemplo al
  // dar vuelta mínimo y máximo), ese casillero ya no está y su valor viejo no se aplica.
  $('#filterBody').addEventListener('input', debounce(e => {
    const el = e.target;
    if (el.dataset.num && el.isConnected) { readNum(el); changed(); }
  }, 350));
  $('#filterBody').addEventListener('change', e => {
    const r = readFilterInput(e.target, $('#filterBody'));
    if (r === 'redraw') renderFilters();
    if (r) changed();
  });
  $('#filterBody').addEventListener('keydown', e => {
    if (e.target.id === 'nearQ' && e.key === 'Enter') { e.preventDefault(); searchNear(); }
    if (e.target.id === 'nearVal' && e.key === 'Enter') { e.preventDefault(); const r = nearRadius(); if (r) setNearRadius(r); }
  });
  $('#filterBody').addEventListener('toggle', e => {
    const d = e.target.closest('details[data-g]');
    if (d) { S.state.open[d.dataset.g] = d.open; saveState(); }
  }, true);

  const quitarFiltros = partes => {
    for (const p of partes) p.quitar();
    renderFilters();
    changed();
    if (partes.length > 1) toast(`Se quitaron ${partes.length} filtros`, 3000);
  };
  for (const b of $$('#hideFilters, #verLista')) b.addEventListener('click', cerrarFiltros);
  for (const b of $$('[data-showfilters]')) b.addEventListener('click', () => abrirFiltros());
  $('#filters').addEventListener('click', e => { if (e.target.id === 'filters') cerrarFiltros(); });  // (al tocar afuera)
  $('#resetFilters').addEventListener('click', () => {
    const keep = { view: S.state.view, sort: S.state.sort, sort2: S.state.sort2, open: S.state.open, compare: S.state.compare, mapa: S.state.mapa,
      presets: S.state.presets, wiz: S.state.wiz };  // "Limpiar todo" no borra los filtros guardados
    const pmax = S.state.price.max;
    S.state = Object.assign(defaultState(), keep);
    S.state.price.max = pmax;
    S.searchIds = null;
    $('#q').value = '';
    dibujarZona();
    renderNear();
    renderFilters();
    changed();
    toast(pmax ? `Filtros limpiados (se mantuvo el precio hasta USD ${fmt(pmax)})` : 'Filtros limpiados');
  });

  $('#activeFilters').addEventListener('click', e => {
    const ex = e.target.closest('[data-export]');
    if (ex) { (ex.dataset.export === 'xlsx' ? exportExcel : exportPdf)(ex); return; }
    const cambiar = e.target.closest('[data-acambiar]'), x = e.target.closest('[data-aclear]');
    if (cambiar) { abrirFiltros(cambiar.dataset.acambiar); return; }
    if (!x) return;
    const i = $$('#activeFilters [data-aclear]').indexOf(x);
    quitarFiltros(puestosEn(x.dataset.aclear));
    ($$('#activeFilters [data-aclear]').filter(seVe).at(Math.max(0, i - 1)) || $$('[data-showfilters]').find(seVe))?.focus();
  });
  new ResizeObserver(acomodarActivos).observe($('#activeFilters'));

  // La caja de buscar: lo que se reconoce se ofrece como filtros (frases.js); lo demás se busca en los avisos
  $('#q').addEventListener('input', debounce(async e => {
    if (fichaAbierta()) closeDetail();  // lo que se busca, se ve en la lista
    const texto = e.target.value.trim(), q = tambienTexto(mostrarFrase(texto), texto) ? texto : '';
    if (q === S.state.q) return;
    S.state.q = q;
    await runSearch(q);
    changed();
  }, 350));
  $('#q').addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#frase').hidden) { e.stopPropagation(); $('#frase').hidden = true; return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (esFrase(mostrarFrase(e.target.value.trim()))) usarFrase();
  });
  $('#frase').addEventListener('click', e => { if (e.target.closest('#fraseUsar')) usarFrase(); });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#frase').hidden = true; });

  $('#sort').addEventListener('change', e => { S.state.sort = e.target.value; syncSort(); changed(); });
  $('#sort2').addEventListener('change', e => { S.state.sort2 = e.target.value; syncSort(); changed(); });
  $$('.seg [data-view]').forEach(b => b.addEventListener('click', () => {
    S.state.view = b.dataset.view;
    saveState();
    transicion(() => { applyView(); if (S.state.inBounds) refresh(); if (S.selected) irALaTarjeta(S.selected); });
  }));
  $('#mapBase').addEventListener('click', e => { const b = e.target.closest('[data-base]'); if (b) cambiarBase(b.dataset.base); });
  $('#zonaBtn').addEventListener('click', botonDeZona);
  $('#map').addEventListener('click', e => { const o = e.target.closest('.pop [data-open]'); if (o) openDetail(o.dataset.open); });
  $('#inBounds').addEventListener('change', e => { S.state.inBounds = e.target.checked; changed(); });

  $('#list').addEventListener('click', e => {
    const cardEl = e.target.closest('.card');
    if (!cardEl) return;
    const x = S.byId.get(cardEl.dataset.id);
    if (e.target.closest('[data-stop]')) return;
    const nav = e.target.closest('[data-ph]');
    if (nav) {
      e.stopPropagation();
      const ph = cardEl.querySelector('.ph');
      const n = x.ph.length;
      const i = (Number(ph.dataset.i) + Number(nav.dataset.ph) + n) % n;
      ph.dataset.i = i;
      const foto = ph.querySelector('img');
      foto.src = safeImg(x.ph[i]);
      // entra del lado de la flecha, cuando ya está (mientras tanto queda la anterior)
      foto.decode().catch(() => {}).then(() => { if (ph.dataset.i === String(i)) animar(foto, [{ transform: `translateX(${nav.dataset.ph * 40}%)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }]); });
      ph.querySelectorAll('.dots i').forEach((d, k) => d.classList.toggle('on', k === i));
      return;
    }
    if (e.target.closest('[data-why]')) { toast(e.target.closest('[data-why]').title, 9000); return; }  // (en el celular no hay mouse)
    if (e.target.closest('[data-cmp]')) { toggleCompare(x.id); return; }
    if (e.target.closest('[data-vermapa]')) { showOnMap(x.id); return; }
    if (e.target.closest('[data-unseen]')) { setSeen(x, false); toast('Marcado como no visto'); return; }
    const mb = e.target.closest('[data-mark]');
    if (mb) {
      if (mb.dataset.mark === 'fav') tocarCorazon(x, mb);
      else (markFor(x).discard ? setMark(x, 'discard', false) : descartar(x)).catch(() => toast('No se pudo guardar la marca'));
      return;
    }
    // con Ctrl (o ⌘), en otra pestaña, como cualquier link; en el título ya lo hace el navegador
    if (enOtraPestania(e)) { if (!e.target.closest('a.title')) window.open(urlDe('depto', { id: x.id }), '_blank', 'noopener'); return; }
    e.preventDefault();
    openDetail(x.id);
  });
  $('#list').addEventListener('auxclick', e => {  // lo mismo con el botón del medio
    const c = e.button === 1 && !e.target.closest('a') && e.target.closest('.card');
    if (c) window.open(urlDe('depto', { id: c.dataset.id }), '_blank', 'noopener');
  });
  $('#list').addEventListener('mousedown', e => { if (e.button === 1 && e.target.closest('.card')) e.preventDefault(); });  // (sin el desplazamiento automático)
  $('#list').addEventListener('mouseover', e => {
    const c = e.target.closest('.card');
    if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    S.hoverId = c.dataset.id;
    updateHot();
    // si el mouse se queda en una tarjeta, puede que la abra: se va bajando su ficha
    setTimeout(() => { if (S.hoverId === c.dataset.id) adelantarFicha(c.dataset.id); }, 150);
  });
  $('#list').addEventListener('mouseout', e => {
    const c = e.target.closest('.card');
    if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    if (S.hoverId === c.dataset.id) { S.hoverId = null; updateHot(); }
  });

  for (const el of [$('.results'), window]) el.addEventListener('scroll', alDesplazar, { passive: true });
  $('#alPrincipio').addEventListener('click', () => { renderList(); (listaPropia() ?? window).scrollTo(0, 0); });

  document.addEventListener('keydown', e => {
    const lb = $('.lightbox');
    if (lb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); lb.querySelector(e.key === 'ArrowLeft' ? '.lb-prev' : '.lb-next')?.click(); return; }
    if (e.key !== 'Escape' || lb) return;  // (las fotos en grande se cierran solas: son un dialog)
    const menu = $$('details.menu[open]').find(m => m.contains(document.activeElement));
    if (menu) { e.preventDefault(); menu.open = false; $('summary', menu).focus(); return; }
    if (W_ACTIVE()) closeWizard(false);
    else if (!$('#modalBg').hidden) closeModal();
    else if (filtrosAbiertos()) { e.preventDefault(); if ($('#presetMenu').open) $('#presetMenu').open = false; else cerrarFiltros(); }
    else volverDeLaFicha();
  });
  wireFicha();
  wireMotivos();

  $('#updateBtn').addEventListener('click', () => {
    if (S.running) { S.runHidden = !S.runHidden; renderRun(S.progress); updateStatus(); return; }
    startUpdate();
  });
  $('#run').addEventListener('click', async e => {
    if (e.target.closest('#runStop')) {
      if (!(await preguntar('¿Detener la búsqueda? Lo que ya se bajó queda guardado y la próxima vez sigue desde ahí.', { si: 'Detenerla' }))) return;
      try {
        await J().detener();
        toast('Deteniendo… guarda lo que bajó y para (tarda un minuto).', 5000);
      } catch (e) { toast(`No se pudo detener: ${e.message}`); }
    } else if (e.target.closest('#runHide')) {
      S.runHidden = true; renderRun(S.progress); updateStatus();
    } else if (e.target.closest('#runClose') || e.target.closest('#runNew')) {
      if (S.running) S.runHidden = true; else store('runSeen', String(S.progress?.run));
      if (e.target.closest('#runNew')) {
        Object.assign(S.state, { onlyNew: true, sort: 'new' });
        renderFilters(); applyView(); saveState(); refresh();
        toast('Mostrando solo los que aparecieron en la última búsqueda');
      }
      renderRun(S.progress);
      updateStatus();
    }
  });
  document.addEventListener('click', e => { if (e.target.closest('#emptyStart')) startUpdate(); });
}

function wireFicha() {
  const caja = $('#ficha');
  caja.addEventListener('click', e => {
    // (al pasar a otra, por un momento sigue a la vista la anterior: los botones son de la que se ve)
    const en = sel => e.target.closest(sel), x = S.byId.get($('#noteBox', caja)?.dataset.id || S.selected);
    if (en('#fichaVolver')) volverDeLaFicha();
    else if (en('[data-ir]')) openDetail(en('[data-ir]').dataset.ir);
    else if (en('[data-lb]')) lightbox(Number(en('[data-lb]').dataset.lb));
    else if (en('[data-lugar]')) marcarLugar(en('[data-lugar]'));
    else if (en('[data-onmap]')) showOnMap(x.id);
    else if (en('[data-sim]')) showSimilar(x.id);
    else if (en('[data-jaca]')) toggleJacarandas(x.id);
    else if (en('[data-leer]')) {
      const texto = $('.d-desc.corta', caja), alto = h => ({ height: `${h}px`, overflow: 'hidden' }), corto = alto(texto.offsetHeight);
      texto.classList.remove('corta');
      en('[data-leer]').remove();
      animar(texto, [corto, alto(texto.offsetHeight)]);
    }
    else if (en('[data-seentoggle]')) { setSeen(x, !isSeen(x)); en('[data-seentoggle]').textContent = isSeen(x) ? 'Marcar como no visto' : 'Marcar como visto'; }
    else if (en('[data-cmp]')) { toggleCompare(x.id); pintarAcciones(x); }
    else if (en('[data-mark]')) {
      const boton = en('[data-mark]'), k = boton.dataset.mark, pintar = () => pintarAcciones(x);
      if (k === 'fav') tocarCorazon(x, boton, pintar);
      else setMark(x, k, !markFor(x)[k]).then(pintar).catch(() => toast('No se pudo guardar la marca'));
    }
  });
  caja.addEventListener('input', debounce(e => guardarNota(e.target), 900));
  caja.addEventListener('change', e => guardarNota(e.target));
  addEventListener('pagehide', () => guardarNota($('#noteBox')), { capture: true });  // (antes que datos.js, que sube los cambios)
  // con las flechas, la anterior o la siguiente (si no se está escribiendo ni moviendo el mapa)
  document.addEventListener('keydown', e => {
    if (!fichaAbierta() || $('.lightbox') || !$('#modalBg').hidden || e.target.closest('input, textarea, select, .d-map, #menu') || e.altKey || enOtraPestania(e)) return;
    const paso = { ArrowLeft: 'Anterior', ArrowRight: 'Siguiente' }[e.key];
    if (paso) $(`.d-paso[aria-label="${paso}"]:not(:disabled)`, caja)?.click();
  });
}
