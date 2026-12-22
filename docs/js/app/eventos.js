'use strict';

// Vista (lista, mapa o las dos), paneles con ancho ajustable y eventos de la página.

// ----------------------------------------------------------------------------
// Vista
// ----------------------------------------------------------------------------
const enOtraPestania = e => e.ctrlKey || e.metaKey || e.shiftKey;

function applyView() {
  const v = S.state.view;
  $('#layout').dataset.view = v;
  $$('.seg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  syncSort();
  $('#inBounds').checked = !!S.state.inBounds;
  marcarBase();
  abrirMapa().catch(() => {});  // (si con esta vista se ve el mapa)
}

// ----------------------------------------------------------------------------
// Paneles con ancho ajustable (se arrastran los bordes; doble clic vuelve al original)
// ----------------------------------------------------------------------------
function initGutters() {
  const layout = $('#layout');
  const KEYS = ['fw', 'mw'];  // ancho de filtros y de mapa
  const get = k => parseInt(layout.style.getPropertyValue('--' + k), 10) || null;
  const setVar = (k, px) => layout.style.setProperty('--' + k, px + 'px');
  const clamp = (k, v) => {
    const W = layout.clientWidth;
    if (k === 'fw') return Math.round(Math.min(Math.max(v, 220), Math.max(220, Math.min(520, W - 420))));
    return Math.round(Math.min(Math.max(v, 280), Math.max(280, W - $('.filters').offsetWidth - 14 - 340)));
  };
  const save = () => store('anchos', JSON.stringify(Object.fromEntries(KEYS.filter(get).map(k => [k, get(k)]))));
  try { const saved = JSON.parse(store('anchos') || '{}'); for (const k of KEYS) if (saved[k]) setVar(k, saved[k]); } catch (e) { /* valor viejo */ }

  for (const g of $$('.gutter')) {
    const k = g.dataset.gutter === 'filters' ? 'fw' : 'mw';
    const moveTo = x => {
      const r = layout.getBoundingClientRect();
      setVar(k, clamp(k, k === 'fw' ? x - r.left : r.right - x));
    };
    g.addEventListener('pointerdown', e => {
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('dragging');
      document.body.classList.add('resizing');
      const move = ev => moveTo(ev.clientX);
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.removeEventListener('pointercancel', up);
        g.classList.remove('dragging');
        document.body.classList.remove('resizing');
        save();
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
      g.addEventListener('pointercancel', up);
    });
    g.addEventListener('dblclick', () => { layout.style.removeProperty('--' + k); save(); });
    g.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = k === 'fw' ? $('.filters').offsetWidth : $('.mapwrap').offsetWidth;
      const step = (e.key === 'ArrowRight' ? 20 : -20) * (k === 'fw' ? 1 : -1);  // el mapa crece hacia la izquierda
      setVar(k, clamp(k, cur + step));
      save();
    });
  }
  window.addEventListener('resize', debounce(() => { for (const k of KEYS) if (get(k)) setVar(k, clamp(k, get(k))); abrirMapa().catch(() => {}); }, 200));
}

// ----------------------------------------------------------------------------
// Eventos
// ----------------------------------------------------------------------------
function wireUI() {
  // Fotos que el portal ya borró: en vez del ícono de imagen rota, "Foto no disponible" (los eventos de error y
  // carga de las imágenes no suben: se escuchan en la captura)
  document.addEventListener('error', e => { if (e.target instanceof HTMLImageElement) e.target.classList.add('broken'); }, true);
  document.addEventListener('load', e => { if (e.target instanceof HTMLImageElement) e.target.classList.remove('broken'); }, true);
  const changed = () => { saveState(); refresh(); };

  $('#filterBody').addEventListener('click', e => {
    if (e.target.closest('#nearGo')) { searchNear(); return; }
    if (e.target.closest('[data-zona]')) { botonDeZona(); return; }
    const nb = e.target.closest('[data-near]');
    if (nb) { applyNear(S._nearRes[+nb.dataset.near], $('#nearQ').value.trim()); return; }
    if (e.target.closest('#nearClear')) { clearNear(); return; }
    const pr = e.target.closest('[data-near-r]');
    if (pr) { setNearRadius(Number(pr.dataset.nearR)); return; }
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    const k = b.dataset.tri;
    const cur = S.state.tri[k] || 0;
    const next = cur === 0 ? 2 : cur === 2 ? 1 : cur === 1 ? -1 : 0;  // obligatoria → deseable → excluida → nada
    if (next) S.state.tri[k] = next; else delete S.state.tri[k];
    b.className = b.className.replace(/\bs-?\d\b/, 's' + next);
    b.setAttribute('aria-pressed', next !== 0);
    changed();
  });
  $('#filterBody').addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    e.preventDefault();
    delete S.state.tri[b.dataset.tri];
    b.className = b.className.replace(/\bs-?\d\b/, 's0');
    changed();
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

  for (const b of $$('#hideFilters, #verLista')) b.addEventListener('click', () => setFiltersHidden(true));
  $$('[data-showfilters]').forEach(b => b.addEventListener('click', () => { setFiltersHidden(false); $('#filters').scrollTop = 0; }));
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
    if (ex) { (ex.dataset.export === 'xlsx' ? exportExcel : exportPdf)(); return; }
    const c = e.target.closest('[data-clear]'), g = e.target.closest('[data-agroup]'), all = e.target.closest('[data-aclear]');
    if (g) {  // abrir o cerrar el menú de un grupo
      const k = g.dataset.agroup;
      renderActive.open = renderActive.open === k ? null : k;
      renderActive();
      $(`#activeFilters [data-agroup="${CSS.escape(k)}"]`)?.focus();
      return;
    }
    const gone = c ? [renderActive.parts[+c.dataset.clear]]
      : all ? renderActive.parts.filter(p => all.dataset.aclear === '*' || p.group === all.dataset.aclear) : [];
    if (!gone.length) return;
    const inMenu = c?.closest('.ag-menu'), pos = inMenu ? [...inMenu.querySelectorAll('[data-clear]')].indexOf(c) : -1;
    for (const p of gone) p.clear();
    renderFilters();
    changed();
    if (inMenu) {  // que el foco siga en el menú (o vuelva al grupo)
      const rest = $$('#agMenu [data-clear]');
      (rest[Math.min(pos, rest.length - 1)] || $(`#activeFilters [data-agroup="${CSS.escape(gone[0].group)}"]`))?.focus();
    }
    if (all && gone.length > 1) toast(`Se quitaron ${gone.length} filtros`, 3000);
  });

  // La caja de buscar: lo que se reconoce se ofrece como filtros (frases.js); lo demás se busca en los avisos
  $('#q').addEventListener('input', debounce(async e => {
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
  $$('.seg button').forEach(b => b.addEventListener('click', () => { S.state.view = b.dataset.view; applyView(); saveState(); if (S.state.inBounds) refresh(); }));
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
      ph.querySelector('img').src = safeImg(x.ph[i]);
      ph.querySelectorAll('.dots i').forEach((d, k) => d.classList.toggle('on', k === i));
      return;
    }
    if (e.target.closest('[data-why]')) { toast(e.target.closest('[data-why]').title, 9000); return; }  // (en el celular no hay mouse)
    if (e.target.closest('[data-cmp]')) { toggleCompare(x.id); return; }
    if (e.target.closest('[data-vermapa]')) { showOnMap(x.id); return; }
    if (e.target.closest('[data-unseen]')) { setSeen(x, false); toast('Marcado como no visto'); return; }
    const mb = e.target.closest('[data-mark]');
    if (mb) {
      const key = mb.dataset.mark;
      const mk = markFor(x);
      setMark(x, key, !mk[key]).then(() => {
        if (key === 'discard' && !mk.discard && S.state.hideDiscarded) { toast('Descartado. Lo encontrás en “Mis marcas y otras opciones → Mostrar: los descartados”.'); refresh(); }
      }).catch(() => toast('No se pudo guardar la marca'));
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
  });
  $('#list').addEventListener('mouseout', e => {
    const c = e.target.closest('.card');
    if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    if (S.hoverId === c.dataset.id) { S.hoverId = null; updateHot(); }
  });

  const results = $('.results');
  results.addEventListener('scroll', () => {
    if (S.shown < S.filtered.length && results.scrollTop + results.clientHeight > results.scrollHeight - 900) renderList(false);
  });
  window.addEventListener('scroll', () => {
    if (S.shown < S.filtered.length && window.innerHeight + window.scrollY > document.body.scrollHeight - 900) renderList(false);
  });

  document.addEventListener('click', e => { if (e.target.closest('#drawerClose')) closeDetail(); });
  document.addEventListener('click', e => {  // el menú de un grupo de filtros se cierra al tocar afuera
    if (renderActive.open && !e.target.closest('.agroup')) { renderActive.open = null; renderActive(); }
  });
  $('#drawerBg').addEventListener('click', closeDetail);
  document.addEventListener('keydown', e => {
    const lb = $('.lightbox');
    if (lb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { lb.querySelector(e.key === 'ArrowLeft' ? '.lb-prev' : '.lb-next')?.click(); return; }
    if (e.key !== 'Escape') return;
    if (renderActive.open) {
      const g = renderActive.open;
      renderActive.open = null;
      renderActive();
      $(`#activeFilters [data-agroup="${CSS.escape(g)}"]`)?.focus();
      return;
    }
    if (W_ACTIVE() && $('#modalBg').hidden) closeWizard(false);  // con la ayuda abierta encima, primero se cierra la ayuda
    else if (lb) lb.remove(); else if (!$('#modalBg').hidden) closeModal(); else closeDetail();
  });
  $('#drawerBody').addEventListener('click', e => {
    const img = e.target.closest('[data-lb]');
    if (img) { lightbox(Number(img.dataset.lb)); return; }
    const l = e.target.closest('[data-lugar]');
    if (l) { marcarLugar(l); return; }
    if (e.target.closest('[data-onmap]')) { showOnMap(e.target.closest('[data-id]')?.dataset.id || S.selected); return; }
    if (e.target.closest('[data-sim]')) { showSimilar(S.selected); return; }
    if (e.target.closest('[data-jaca]')) { toggleJacarandas(e.target.closest('[data-id]')?.dataset.id || S.selected); return; }
    if (e.target.closest('[data-seentoggle]')) {
      const x = S.byId.get(S.selected);
      setSeen(x, !isSeen(x));
      $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x);
      return;
    }
    const cb = e.target.closest('[data-cmp]');
    if (cb) {
      const x = S.byId.get(cb.closest('[data-id]').dataset.id);
      toggleCompare(x.id);
      $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x);
      return;
    }
    const mb = e.target.closest('[data-mark]');
    if (mb) {
      const x = S.byId.get(mb.closest('[data-id]').dataset.id);
      const key = mb.dataset.mark;
      const mk = markFor(x);
      setMark(x, key, !mk[key]).then(() => { $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x); })
        .catch(() => toast('No se pudo guardar la marca'));
    }
  });
  // La nota se guarda al dejar de escribir, al salir del casillero o al irse a otra página
  const guardarNota = caja => {
    const x = caja?.id === 'noteBox' && S.byId.get(caja.dataset.id);
    if (!x || caja.value.trim() === (markFor(x).note || '')) return;
    setMark(x, 'note', caja.value).then(() => toast('Nota guardada', 1400)).catch(() => toast('No se pudo guardar la nota'));
  };
  $('#drawerBody').addEventListener('input', debounce(e => guardarNota(e.target), 900));
  $('#drawerBody').addEventListener('change', e => guardarNota(e.target));
  addEventListener('pagehide', () => guardarNota($('#noteBox')), { capture: true });  // (antes que datos.js, que sube los cambios)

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
      store('runSeen', String(S.progress?.run));
      if (e.target.closest('#runNew')) {
        Object.assign(S.state, { onlyNew: true, sort: 'new' });
        renderFilters(); applyView(); saveState(); refresh();
        toast('Mostrando solo los que aparecieron en la última búsqueda');
      }
      renderRun(S.progress);
    }
  });
  document.addEventListener('click', e => { if (e.target.closest('#emptyStart')) startUpdate(); });
}

function detailActions(x) {
  const mk = markFor(x);
  const cmp = S.state.compare.includes(x.id);
  return `<div class="d-actions" data-id="${esc(x.id)}">
    <button class="act fav${mk.fav ? ' on' : ''}" data-mark="fav">${mk.fav ? '♥ En favoritos' : '♡ Guardar en favoritos'}</button>
    <button class="act con${mk.contacted ? ' on' : ''}" data-mark="contacted">${mk.contacted ? '✓ Contacté' : 'Ya contacté'}</button>
    <button class="act vis${mk.visited ? ' on' : ''}" data-mark="visited">${mk.visited ? '✓ Lo visité' : 'Ya lo visité'}</button>
    <button class="act cmp${cmp ? ' on' : ''}" data-cmp>${cmp ? '✓ Comparando' : 'Comparar'}</button>
    ${hasSpot(x) ? '<button class="act" data-onmap>Ver en el mapa</button>' : ''}
    <button class="act dis${mk.discard ? ' on' : ''}" data-mark="discard">${mk.discard ? 'Descartado' : 'Descartar'}</button>
    <button class="act" data-seentoggle title="“Ya lo viste” se marca solo al abrir un departamento">${isSeen(x) ? 'Marcar como no visto' : 'Marcar como visto'}</button>
  </div>`;
}
