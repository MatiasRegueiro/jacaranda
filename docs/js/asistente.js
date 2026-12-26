'use strict';
// El asistente que arma la búsqueda en pasos. Se abre solo la primera vez de cada perfil y después con el botón
// "✦ Asistente" de los filtros. Cambia los filtros de verdad (la lista de atrás se actualiza y se ve cuántos quedan);
// "Salir sin cambios" vuelve a como estaban. Usa las mismas piezas que la ventana de filtros (app/filtros.js).

const WIZ_ANT = [['', 'No importa'], ['0', 'A estrenar'], ['10', 'Hasta 10 años'], ['20', 'Hasta 20 años'], ['50', 'Hasta 50 años']];
const WIZ_POZO = 'an:En pozo o en construcción', WIZ_DUDOSO = 'an:A estrenar, pero parece pozo';

// Los pasos siguen las secciones de los filtros (FILTER_GROUPS), en el mismo orden, y usan sus mismas piezas.
// Ubicación y antigüedad tienen una versión más simple: los barrios se marcan o desmarcan, y los años son opciones.
const WIZ_STEPS = [
  {
    id: 'precio', title: '¿Cuánto querés gastar?',
    lead: 'En dólares. Si no tenés un mínimo, dejalo vacío.',
    body: () => `${GROUP_BODY.precio()}
      <p class="hint">Jacarandá trae avisos ${capRange(S.meta.precio_min, S.meta.precio_max || 115000)}. Ese rango se cambia en Ajustes.</p>`,
  },
  {
    id: 'barrios', title: '¿Dónde?',
    lead: 'Tocá los barrios que te interesan; si no marcás ninguno, se muestran todos. También podés buscar cerca de un lugar.',
    body: () => {
      const st = S.state, on = k => st.tri[k] === 2;
      const wchip = (k, label, n, title) => `<button class="chip s${on(k) ? 2 : 0}${n ? '' : ' zero'}" data-wsel="${esc(k)}" aria-pressed="${on(k)}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)} <span class="n">${fmt(n)}</span></button>`;
      const bchip = b => wchip(barrioKey(b), b, barrioCount(b));
      const resto = otherBarrios(), gba = S.meta.partidos || [], comunas = DIMS.cm.values, zonas = otherZones();
      return `${chipRow(myBarrios().slice().sort(abcName).map(bchip))}
        ${moreBox(`Más barrios de la Ciudad (${resto.length})`, resto.some(b => on(barrioKey(b))), chipRow(resto.map(bchip)))}
        ${gba.length ? sub('Gran Buenos Aires', chipRow(gba.map(bchip))) : ''}
        ${moreBox('Comunas y zonas', comunas.some(v => on('cm:' + v)) || zonas.some(z => on('zo:' + z)),
          sub('Comunas', chipRow(comunas.map(v => wchip('cm:' + v, 'Comuna ' + v, S.counts.cm?.[v] || 0, comunaTitle(v)))))
          + (zonas.length ? sub('Zona según el aviso', chipRow(zonas.map(z => wchip('zo:' + z, z, S.counts.zo[z]))), zonesHint()) : ''))}
        ${sub('Cerca de una dirección o lugar', nearHTML())}`;
    },
  },
  {
    id: 'tamano', title: '¿De qué tamaño?',
    lead: 'Un 2 ambientes es living más un dormitorio. Podés marcar varios seguidos: el 2 y el 4 es de 2 a 4. Lo que no te importe, dejalo sin marcar.',
    body: () => GROUP_BODY.tamano(),
  },
  {
    id: 'antig', title: '¿Nuevo o usado?',
    lead: '“A estrenar” es que nadie vivió antes.',
    body: () => {
      const a = S.state.antig, std = (a.min == null || a.min === 0) && WIZ_ANT.some(([v]) => v !== '' && Number(v) === a.max);
      const cur = a.min == null && a.max == null ? '' : std ? String(a.max) : null;
      return `<div class="radios">${WIZ_ANT.map(([v, l]) => `<label><input type="radio" name="wizAnt" value="${v}"${cur === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>
        ${cur === null ? `<p class="hint">Ahora tenés elegido: ${esc(rangeTxt(a.min, a.max, ' años'))}.</p>` : ''}
        <label class="toggle"><input type="checkbox" id="wizPozo"${wizPozoOn() ? ' checked' : ''}> Incluir los que están en pozo o en construcción</label>
        <label class="toggle"><input type="checkbox" id="wizDudoso"${S.state.tri[WIZ_DUDOSO] === -1 ? ' checked' : ''}> Sacar los que dicen “a estrenar” pero parecen de pozo</label>`;
    },
  },
  {
    id: 'caract', title: '¿Qué tiene que tener?',
    lead: 'Un toque: <b>lo necesitás</b>. Dos: <b>te gustaría</b> (no saca a nadie, pero suben en la lista). Tres: <b>no lo querés</b>.',
    body: () => GROUP_BODY.caract(),
  },
  {
    id: 'entorno', title: '¿Y el entorno?',
    lead: 'Lo que querés tener cerca y lo que preferís evitar, con mapas oficiales.',
    body: () => GROUP_BODY.entorno(),
  },
  {
    id: 'pub', title: '¿Desde cuándo y en qué portales?',
    lead: 'Para ver solo lo más nuevo o dejar afuera algún portal. Si no te importa, seguí.',
    body: () => GROUP_BODY.pub(),
  },
  {
    id: 'avanzado', title: '¿Algo más?',
    lead: 'Tus marcas (visitados, contactados, descartados) y otras opciones. La primera vez, dejalo como está.',
    body: () => GROUP_BODY.avanzado(),
  },
  {
    id: 'fin', title: 'Listo',
    lead: '',
    body: () => {
      const rows = FILTER_GROUPS.map(([g, l]) => `<tr><th>${esc(l)}</th><td>${esc(groupSummary(g) || 'Sin filtro')}</td></tr>`).join('');
      return `<table class="wiz-sum"><tbody>${rows}</tbody></table>
        <label class="toggle big"><input type="checkbox" id="wizSave"${S.state.presets.length ? '' : ' checked'}> <span>Guardarlos en <b>Mis filtros</b>, para volver a ellos con un clic</span></label>
        <label class="wiz-name">Con el nombre <input type="text" id="wizSaveName" maxlength="80" value="${esc(suggestPresetName())}" autocomplete="off"></label>
        <p class="hint">Todo se puede ajustar después con el botón <b>Filtros</b>. Ahí también está <b>✦ Asistente</b>, para volver a empezar.</p>`;
    },
  },
];

// Con años elegidos, pozo y construcción se suman con su opción obligatoria; sin años, entran salvo que estén excluidos
const wizHasYears = () => S.state.antig.min != null || S.state.antig.max != null;
const wizPozoOn = () => (wizHasYears() ? S.state.tri[WIZ_POZO] === 2 : S.state.tri[WIZ_POZO] !== -1);
function wizSetPozo(on) {
  const t = S.state.tri;
  if (wizHasYears()) { if (on) t[WIZ_POZO] = 2; else delete t[WIZ_POZO]; }
  else if (on) delete t[WIZ_POZO]; else t[WIZ_POZO] = -1;
}

const WZ = { i: 0, snap: null, first: false, el: null };  // estado del asistente abierto
const W_ACTIVE = () => !!WZ.el;

function openWizard(first = false) {
  if (WZ.el) return;
  WZ.i = 0;
  WZ.first = first;
  WZ.snap = JSON.stringify(S.state);
  if (S.favView) { S.favView = false; refresh(); }
  const el = document.createElement('div');
  el.className = 'wiz-bg';
  el.innerHTML = `<div class="wiz" role="dialog" aria-modal="true" aria-labelledby="wizTitle">
      <div class="wiz-head"><ol class="wiz-dots" aria-label="Pasos"></ol>
        <button class="wiz-x" data-wiz="cancel" title="Salir sin cambios" aria-label="Salir sin cambios">×</button></div>
      <div class="wiz-body" id="wizBody"></div>
      <div class="wiz-foot"><span class="wiz-count" aria-live="polite"></span>
        <button class="ghost wiz-back" data-wiz="back">Atrás</button><button class="primary wiz-next" data-wiz="next">Siguiente</button></div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('wiz-open');  // la ayuda ("Qué miden") se abre encima
  WZ.el = el;
  WZ.antes = null;
  wireWizard(el);
  renderWizard();
}

// Cómo volver a encontrar un control después de redibujar
const wizKey = e => (!e || !WZ.el?.contains(e) ? null : e.id ? '#' + e.id
  : ['num', 'cant', 'bool', 'tri', 'wsel'].map(k => e.dataset?.[k] != null && `[data-${k}="${CSS.escape(e.dataset[k])}"]`).find(Boolean)
  || (e.name ? `input[name="${e.name}"][value="${CSS.escape(e.value)}"]` : null));

// keep: se redibuja el mismo paso (cambiaron los números o "cerca de"), sin cerrar lo desplegado ni perder el foco
function renderWizard(keep = false) {
  const step = WIZ_STEPS[WZ.i], last = WZ.i === WIZ_STEPS.length - 1;
  const opened = keep ? [...WZ.el.querySelectorAll('.wiz-step details[open] > summary')].map(s => s.textContent) : [];
  const focused = keep && wizKey(document.activeElement);
  const ventana = WZ.el.querySelector('.wiz'), alto = ventana.offsetHeight;
  actualizar(WZ.el.querySelector('.wiz-dots'), WIZ_STEPS.map((s, i) =>
    `<li class="${i === WZ.i ? 'on' : i < WZ.i ? 'done' : ''}"><button data-wiz-go="${i}" title="${esc(s.title)}" aria-label="Paso ${i + 1}: ${esc(s.title)}"${i === WZ.i ? ' aria-current="step"' : ''}></button></li>`).join(''));
  const hello = WZ.first && WZ.i === 0
    ? `<p class="wiz-hello">Te hago unas preguntas para armar tu búsqueda. Podés saltear las que quieras${Object.keys(S.state.tri).length || S.state.price.max ? '; arrancan con tus filtros de ahora' : ''}.</p>` : '';
  $('#wizBody').innerHTML = `${hello}<p class="wiz-n">Paso ${WZ.i + 1} de ${WIZ_STEPS.length}</p>
    <h2 class="m-title" id="wizTitle">${esc(step.title)}</h2>${step.lead ? `<p class="m-lead">${step.lead}</p>` : ''}
    <div class="wiz-step">${step.body()}</div>`;
  WZ.el.querySelectorAll('.wiz-step details > summary').forEach(s => { if (opened.includes(s.textContent)) s.parentElement.open = true; });
  const back = WZ.el.querySelector('.wiz-back'), next = WZ.el.querySelector('.wiz-next');
  back.textContent = WZ.i ? 'Atrás' : 'Salir sin cambios';
  back.dataset.wiz = WZ.i ? 'back' : 'cancel';
  next.textContent = last ? 'Ver los departamentos' : 'Siguiente';
  wizCount();
  if (!keep && WZ.antes != null && WZ.antes !== WZ.i) {  // el paso entra del lado hacia donde se va
    animar($('#wizBody'), [{ opacity: 0, transform: `translateX(${WZ.i > WZ.antes ? 24 : -24}px)` }, { opacity: 1, transform: 'none' }]);
    animar(ventana, [{ height: `${alto}px` }, { height: `${ventana.offsetHeight}px` }]);  // (cada paso tiene su alto)
  }
  WZ.antes = WZ.i;
  if (keep) { if (focused) WZ.el.querySelector(focused)?.focus({ preventScroll: true }); }
  else (WZ.el.querySelector('.wiz-step input, .wiz-step button') || next).focus({ preventScroll: true });
}

function wizCount() {
  const n = S.filtered.length;
  WZ.el.querySelector('.wiz-count').innerHTML = `<b>${fmt(n)}</b> ${n === 1 ? 'departamento' : 'departamentos'} con lo elegido`;
  if (WZ.i === WIZ_STEPS.length - 1) {
    const lead = $('#wizBody .m-lead') || $('#wizTitle');
    if (lead && !$('#wizBody .wiz-total')) lead.insertAdjacentHTML('afterend', '<p class="wiz-total"></p>');
    const t = $('#wizBody .wiz-total');
    if (t) t.innerHTML = n ? `Con lo que elegiste hay <b>${fmt(n)}</b> ${n === 1 ? 'departamento' : 'departamentos'}.`
      : 'Con todo esto no queda ningún departamento. Volvé atrás y aflojá algún filtro.';
  }
}

const wizRefresh = debounce(() => { refresh(); if (WZ.el) wizCount(); }, 150);

function closeWizard(keep) {
  if (!WZ.el) return;
  if (keep) {
    S.state.wiz = 1;
    if ($('#wizSave')?.checked) savePreset($('#wizSaveName')?.value); else saveState();
  } else {
    S.state = JSON.parse(WZ.snap);
    S.state.wiz = 1;  // ya lo vio: no vuelve a abrirse solo
    saveState();
  }
  store('asistenteVisto', '1');
  irse(WZ.el);
  WZ.el = null;
  document.body.classList.remove('wiz-open');
  renderFilters();
  renderNear(false);
  refresh();
  if (keep) toast('Listo. Podés ajustar todo con el botón “Filtros”.');
  maybeStartTour();
}

function wireWizard(el) {
  el.addEventListener('click', e => {
    if (e.target === el) return;  // un clic afuera no cierra: se perdería lo elegido
    const go = e.target.closest('[data-wiz-go]');
    if (go) { WZ.i = Number(go.dataset.wizGo); renderWizard(); return; }
    const a = e.target.closest('[data-wiz]')?.dataset.wiz;
    if (a === 'cancel') { closeWizard(false); return; }
    if (a === 'back') { WZ.i = Math.max(0, WZ.i - 1); renderWizard(); return; }
    if (a === 'next') { if (WZ.i === WIZ_STEPS.length - 1) closeWizard(true); else { WZ.i++; renderWizard(); } return; }
    if (e.target.closest('#nearGo')) { searchNear(); return; }  // cerca de una dirección: lo mismo que en los filtros
    const nb = e.target.closest('[data-near]');
    if (nb) { applyNear(S._nearRes[+nb.dataset.near], nearEl('#nearQ').value.trim()); return; }
    if (e.target.closest('#nearClear')) { clearNear(); return; }
    const pr = e.target.closest('[data-near-r]');
    if (pr) { setNearRadius(Number(pr.dataset.nearR)); return; }
    const cant = e.target.closest('[data-cant]');
    if (cant) { tocarCantidad(cant); wizRefresh(); return; }
    const sel = e.target.closest('[data-wsel]');  // barrios, comunas y zonas: se marcan o desmarcan, sin vueltas
    if (sel) {
      const k = sel.dataset.wsel, on = S.state.tri[k] !== 2;
      if (on) S.state.tri[k] = 2; else delete S.state.tri[k];
      sel.classList.replace(on ? 's0' : 's2', on ? 's2' : 's0');  // sin perder "zero" (barrio sin avisos)
      sel.setAttribute('aria-pressed', String(on));
      wizRefresh();
      return;
    }
    const t = e.target.closest('[data-tri]');  // características: obligatoria → deseable → excluir → nada
    if (t) {
      const cur = S.state.tri[t.dataset.tri] || 0;
      const nx = cur === 0 ? 2 : cur === 2 ? 1 : cur === 1 ? -1 : 0;
      if (nx) S.state.tri[t.dataset.tri] = nx; else delete S.state.tri[t.dataset.tri];
      t.className = t.className.replace(/\bs-?\d\b/, 's' + nx);
      t.setAttribute('aria-pressed', String(nx !== 0));
      wizRefresh();
    }
  });
  el.addEventListener('input', e => {
    if (e.target.dataset.num) { readNum(e.target); wizRefresh(); }
    else if (e.target.id === 'wizSaveName') $('#wizSave').checked = true;  // escribir un nombre es querer guardarlos
  });
  el.addEventListener('change', e => {
    const t = e.target, st = S.state;
    if (t.name === 'wizAnt') {  // al cambiar de "no importa" a años (o al revés), pozo vuelve a lo normal: con años, afuera
      st.antig = t.value === '' ? { min: null, max: null } : { min: t.value === '0' ? 0 : null, max: Number(t.value) };
      delete st.tri[WIZ_POZO];
      $('#wizPozo').checked = wizPozoOn();
    } else if (t.id === 'wizPozo') wizSetPozo(t.checked);
    else if (t.id === 'wizDudoso') { if (t.checked) st.tri[WIZ_DUDOSO] = -1; else delete st.tri[WIZ_DUDOSO]; }
    else {  // el resto, igual que en los filtros
      const r = readFilterInput(t, el);
      if (r === 'redraw') setTimeout(() => { if (WZ.el) renderWizard(true); });  // después de que el foco pasó al siguiente
      if (r) wizRefresh();
      return;
    }
    wizRefresh();
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWizard(false); }  // sin cerrar también la ficha de atrás
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    if (e.target.id === 'nearQ') { e.preventDefault(); searchNear(); }
    else if (e.target.id === 'nearVal') { e.preventDefault(); const r = nearRadius(); if (r) setNearRadius(r); }
    else if (e.target.type === 'text') { e.preventDefault(); WZ.el.querySelector('.wiz-next').click(); }
  });
}

// La primera vez de cada perfil (con avisos ya cargados) se abre solo
function maybeStartWizard() {
  if (S.state.wiz || !S.items.length || WZ.el) return false;
  setTimeout(() => openWizard(true), 400);
  return true;
}
