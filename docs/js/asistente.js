/* Jacarandá: asistente que arma la búsqueda en pasos.
   Se abre solo la primera vez de cada perfil y después con el botón "✦ Asistente" de los filtros.
   Cambia los filtros de verdad (la lista de atrás se actualiza y se ve cuántos quedan); "Salir sin cambios" vuelve
   a como estaban. Usa las mismas piezas que el panel de filtros (chip, rangeRow, numInput, radios). */

const WIZ_ANT = [['', 'No importa'], ['0', 'A estrenar'], ['10', 'Hasta 10 años'], ['20', 'Hasta 20 años'], ['50', 'Hasta 50 años']];
const WIZ_POZO = 'an:En pozo o en construcción', WIZ_DUDOSO = 'an:A estrenar, pero parece pozo';

const WIZ_STEPS = [
  {
    id: 'precio', title: '¿Cuánto querés gastar?',
    lead: 'En dólares. Si no tenés un mínimo, dejalo vacío.',
    body: () => `${sub('Precio (USD)', rangeInputs('price'))}
      ${sub('Expensas, como máximo ($ por mes)', numInput('expmax', 'Ej: 150.000'))}
      <p class="hint">Jacarandá trae avisos de hasta USD ${fmt(S.meta.precio_max || 110000)}. Ese tope se cambia en Ajustes.</p>`,
  },
  {
    id: 'barrios', title: '¿En qué barrios?',
    lead: 'Tocá los que te interesan. Si no marcás ninguno, se muestran todos.',
    body: () => {
      const mine = myBarrios();
      const resto = (S.meta.barrios_resto || []).slice().sort((a, b) => a.localeCompare(b, 'es'));
      const wchip = b => {
        const k = barrioKey(b), on = S.state.tri[k] === 2, n = barrioCount(b);
        return `<button class="chip s${on ? 2 : 0}${n ? '' : ' zero'}" data-wsel="${esc(k)}" aria-pressed="${on}">${esc(b)} <span class="n">${fmt(n)}</span></button>`;
      };
      const gba = S.meta.partidos || [];
      return `<div class="chips">${mine.map(wchip).join('')}</div>
        <details class="more-b"${resto.some(b => S.state.tri[barrioKey(b)] === 2) ? ' open' : ''}><summary>Más barrios de la Ciudad (${resto.length})</summary>
          <div class="chips">${resto.map(wchip).join('')}</div></details>
        ${gba.length ? `<div><div class="sub">Gran Buenos Aires</div><div class="chips">${gba.map(wchip).join('')}</div></div>` : ''}
        <p class="hint">¿Querés estar cerca de un lugar (el trabajo, el subte)? Eso se elige después en <b>Filtros → Ubicación</b>.</p>`;
    },
  },
  {
    id: 'tamano', title: '¿De qué tamaño?',
    lead: 'Un 2 ambientes es living más un dormitorio. Lo que no te importe, dejalo en “Mín.” y “Máx.”.',
    body: () => `<div class="rngs">${['am', 'do', 'ba'].map(k => rangeRow(k)).join('')}${numRow('supc', 'Cubierta (m²)')}</div>`,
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
    body: () => `<div class="chips">${TOP_FEATS.map(k => S.meta.features.find(f => f.key === k)).filter(Boolean)
      .map(f => chip('f:' + f.key, f.label, S.counts.f?.[f.key] || 0)).join('')}</div>
      <p class="hint">Hay ${S.meta.features.length - TOP_FEATS.length} más (dependencia, parrilla, gimnasio…) en <b>Filtros → Características</b>.</p>`,
  },
  {
    id: 'entorno', title: '¿Y el entorno?',
    lead: 'Lo que querés tener cerca y lo que preferís evitar, con mapas oficiales.',
    body: () => `${S.ent?.estaciones?.length ? sub('Cerca, a menos de', `${radios('cercaR', CERCA_OPTS, S.state.cercaR)}
        <div class="chips">${['tp', 'es', 'pv'].flatMap(d => DIMS[d].values.map(v => chip(`${d}:${v}`, DIMS[d].fmt(v), S.counts[d]?.[v] || 0))).join('')}</div>`) : ''}
      <label class="toggle big"><input type="checkbox" data-bool="avoidFlood"${S.state.avoidFlood ? ' checked' : ''}> Evitar zonas inundables</label>
      <label class="toggle big"><input type="checkbox" data-bool="noBoliche"${S.state.noBoliche ? ' checked' : ''}> Sin boliches a menos de 300 m</label>
      ${sub('Ruido de día en la calle', radios('maxNoise', NOISE_OPTS, S.state.maxNoise || 0))}
      ${S.meta.delitos_anio ? sub('Robos y hurtos denunciados', radios('maxCrime', CRIME_OPTS, S.state.maxCrime || 0)) : ''}`,
  },
  {
    id: 'fin', title: 'Listo',
    lead: '',
    body: () => {
      const rows = Object.entries({ precio: 'Precio', barrios: 'Ubicación', tamano: 'Tamaño', antig: 'Antigüedad', caract: 'Características', entorno: 'Entorno' })
        .map(([g, l]) => `<tr><th>${l}</th><td>${esc(groupSummary(g) || 'Sin filtro')}</td></tr>`).join('');
      return `<table class="wiz-sum"><tbody>${rows}</tbody></table>
        <label class="toggle big"><input type="checkbox" id="wizSave"${S.state.preset ? '' : ' checked'}> <span>Guardar como <b>Mis filtros</b>, para volver a ellos con un clic</span></label>
        <p class="hint">Todo se puede ajustar después en el panel de filtros, o volviendo a abrir este asistente con <b>✦ Asistente</b>.</p>`;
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
  WZ.el = el;
  wireWizard(el);
  renderWizard();
}

function renderWizard() {
  const step = WIZ_STEPS[WZ.i], last = WZ.i === WIZ_STEPS.length - 1;
  WZ.el.querySelector('.wiz-dots').innerHTML = WIZ_STEPS.map((s, i) =>
    `<li class="${i === WZ.i ? 'on' : i < WZ.i ? 'done' : ''}"><button data-wiz-go="${i}" title="${esc(s.title)}" aria-label="Paso ${i + 1}: ${esc(s.title)}"${i === WZ.i ? ' aria-current="step"' : ''}></button></li>`).join('');
  const hello = WZ.first && WZ.i === 0
    ? `<p class="wiz-hello">Te hago unas preguntas para armar tu búsqueda. Podés saltear las que quieras${Object.keys(S.state.tri).length || S.state.price.max ? '; arrancan con tus filtros de ahora' : ''}.</p>` : '';
  $('#wizBody').innerHTML = `${hello}<p class="wiz-n">Paso ${WZ.i + 1} de ${WIZ_STEPS.length}</p>
    <h2 class="m-title" id="wizTitle">${esc(step.title)}</h2>${step.lead ? `<p class="m-lead">${step.lead}</p>` : ''}
    <div class="wiz-step" data-step="${step.id}">${step.body()}</div>`;
  const back = WZ.el.querySelector('.wiz-back'), next = WZ.el.querySelector('.wiz-next');
  back.textContent = WZ.i ? 'Atrás' : 'Salir sin cambios';
  back.dataset.wiz = WZ.i ? 'back' : 'cancel';
  next.textContent = last ? 'Ver los departamentos' : 'Siguiente';
  wizCount();
  (WZ.el.querySelector('.wiz-step input, .wiz-step button') || next).focus({ preventScroll: true });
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

let wizRefreshFn = null;  // se arma al usarlo: debounce() está en app.js, que carga después
const wizRefresh = () => (wizRefreshFn ||= debounce(() => { refresh(); if (WZ.el) wizCount(); }, 150))();

function closeWizard(keep) {
  if (!WZ.el) return;
  if (keep) {
    S.state.wiz = 1;
    if ($('#wizSave')?.checked) savePreset(); else saveState();
  } else {
    S.state = JSON.parse(WZ.snap);
    S.state.wiz = 1;  // ya lo vio: no vuelve a abrirse solo
    saveState();
  }
  store('asistenteVisto', '1');
  WZ.el.remove();
  WZ.el = null;
  renderFilters();
  refresh();
  if (keep) toast('Listo. Podés ajustar todo en el panel de filtros.');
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
    const sel = e.target.closest('[data-wsel]');  // barrios: se marcan o desmarcan, sin vueltas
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
  el.addEventListener('input', e => { if (e.target.dataset.num) { readNum(e.target); wizRefresh(); } });
  el.addEventListener('change', e => {
    const t = e.target, st = S.state;
    if (t.dataset.num) {
      readNum(t);
      const d = t.value.replace(/\D/g, '');
      t.value = d ? fmt(Number(d)) : '';
      if (fixRange(rangeOf(t.dataset.num))) { renderWizard(); wizRefresh(); }
      return;
    }
    if (t.dataset.bool) st[t.dataset.bool] = t.checked;
    else if (t.dataset.rng) {
      const [k, w] = t.dataset.rng.split('.');
      st.rng[k][w] = t.value === '' ? null : Number(t.value);
      if (fixRange(st.rng[k])) renderWizard();
    }
    else if (t.name === 'maxNoise') st.maxNoise = Number(t.value) || null;
    else if (t.name === 'maxCrime') st.maxCrime = Number(t.value) || null;
    else if (t.name === 'cercaR') { st.cercaR = Number(t.value) || 500; computeCounts(); renderWizard(); }
    else if (t.name === 'wizAnt') {  // al cambiar de "no importa" a años (o al revés), pozo vuelve a lo normal: con años, afuera
      st.antig = t.value === '' ? { min: null, max: null } : { min: t.value === '0' ? 0 : null, max: Number(t.value) };
      delete st.tri[WIZ_POZO];
      $('#wizPozo').checked = wizPozoOn();
    } else if (t.id === 'wizPozo') wizSetPozo(t.checked);
    else if (t.id === 'wizDudoso') { if (t.checked) st.tri[WIZ_DUDOSO] = -1; else delete st.tri[WIZ_DUDOSO]; }
    else return;
    wizRefresh();
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWizard(false); }  // sin cerrar también el detalle de atrás
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text') { e.preventDefault(); WZ.el.querySelector('.wiz-next').click(); }
  });
}

// La primera vez de cada perfil (con avisos ya cargados) se abre solo
function maybeStartWizard() {
  if (S.state.wiz || !S.items.length || WZ.el) return false;
  setTimeout(() => openWizard(true), 400);
  return true;
}
