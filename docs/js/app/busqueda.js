'use strict';

// Búsqueda por texto, estado de la búsqueda en los portales y cerca de una dirección.

// ----------------------------------------------------------------------------
// Búsqueda por texto
// ----------------------------------------------------------------------------
async function runSearch(q) {
  if (!q.trim()) { S.searchIds = null; return; }
  try {
    S.searchIds = new Set(await J().buscar(q, fold));
  } catch (e) { S.searchIds = null; toast(`No se pudo buscar: ${e.message}`); }
}

// ----------------------------------------------------------------------------
// Estado de actualización
// ----------------------------------------------------------------------------
function whenText(iso) {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  const hm = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const days = daysSince(iso.slice(0, 10));
  if (days <= 0) return `hoy ${hm}`;
  if (days === 1) return `ayer ${hm}`;
  return `${d.toLocaleDateString('es-AR')} ${hm}`;
}

function updateStatus() {
  const lo = S.meta.last_ok;
  const closing = S.running && Object.values(S.progress?.portals || {}).length
    && Object.values(S.progress.portals).every(x => ['listo', 'error', 'detenido'].includes(x.fase));
  $('#statusText').textContent = closing ? 'Terminando la búsqueda…' : S.running ? 'Buscando novedades…' : `${fmt(S.items.length)} departamentos · actualizado ${whenText(lo?.finished || lo?.started)}`;
  const b = $('#updateBtn');
  b.textContent = S.running ? (S.runHidden ? 'Ver progreso' : 'Ocultar progreso') : 'Buscar novedades';
  b.classList.toggle('running', S.running);
}

const FASE = { esperando: 'En espera', listados: 'Leyendo avisos', fichas: 'Bajando fichas', pausa: 'En pausa', verificacion: 'Pide verificación', listo: 'Listo', error: 'No se pudo', detenido: 'Detenido' };
const minsTxt = s => (s == null ? '' : s < 60 ? 'menos de un minuto' : `~${Math.round(s / 60)} min`);

function renderRun(p) {
  _renderRun(p);
  const box = $('#run');
  document.documentElement.style.setProperty('--run-h', box.hidden ? '0px' : box.offsetHeight + 'px');
  if (S.map) setTimeout(() => S.map.invalidateSize(), 50);
}

function _renderRun(p) {
  const box = $('#run');
  if (!p) { box.hidden = true; return; }
  const running = S.running;
  const seen = store('runSeen');
  if (!running && (p.state !== 'terminado' || String(p.run) === seen)) { box.hidden = true; return; }
  if (running && S.runHidden) { box.hidden = true; return; }
  box.hidden = false;
  const portals = Object.entries(p.portals || {});
  if (!running) {
    const ok = p.status === 'ok';
    const parts = [];
    if (p.nuevos) parts.push(`<b>${fmt(p.nuevos)}</b> ${p.nuevos === 1 ? 'departamento nuevo' : 'departamentos nuevos'}`);
    if (p.bajas_precio) parts.push(`<b>${fmt(p.bajas_precio)}</b> ${p.bajas_precio === 1 ? 'bajó' : 'bajaron'} de precio`);
    // Después de "Borrar todo" (o la primera vez) no hay con qué comparar: se bajó todo y nada es nuevo
    let sum = p.desde_cero
      ? `Se bajaron todos los avisos${p.sumados ? `: <b>${fmt(p.sumados)}</b> departamentos` : ''}. Desde la próxima búsqueda, los que aparezcan se marcan como nuevos.`
      : (parts.length ? parts.join(' y ') + '.' : 'No hay departamentos nuevos desde la búsqueda anterior.');
    if (!p.desde_cero && p.sumados) sum += ` Además se sumaron <b>${fmt(p.sumados)}</b> de barrios que se buscaron por primera vez (no se marcan como nuevos).`;
    box.className = 'run done' + (ok ? '' : ' warn');
    box.innerHTML = `<div class="run-head">
        <div class="run-title">${ok ? 'Listo' : esc(p.mensaje || 'Terminó')}${p.minutos ? ` <span class="run-eta">en ${String(p.minutos).replace('.', ',')} min</span>` : ''}</div>
        <div class="run-actions">${p.nuevos ? '<button class="primary small" id="runNew">Ver los nuevos</button>' : ''}<button class="ghost small" id="runClose">Cerrar</button></div>
      </div>
      <p class="run-sum">${sum}
      ${portals.filter(([, x]) => x.fase === 'error').map(([s, x]) => `<br><b>${esc(S.meta.sources[s] || s)}:</b> ${esc(x.mensaje)}`).join('')}
      ${p.error ? `<br>${esc(p.error)}` : ''}</p>`;
    return;
  }
  const etas = portals.map(([, x]) => x.eta).filter(e => e != null);
  const anyListing = portals.some(([, x]) => x.fase === 'listados' || x.fase === 'esperando');
  const maxEta = etas.length && !anyListing ? Math.max(...etas) : null;
  const fin = maxEta != null ? new Date(Date.now() + maxEta * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : null;
  const help = portals.find(([, x]) => x.fase === 'verificacion');
  // Todos los portales listos: queda ordenar y ubicar en el mapa (se muestra qué está haciendo, no un "falta 0")
  const closing = portals.length && portals.every(([, x]) => ['listo', 'error', 'detenido'].includes(x.fase));
  box.className = 'run' + (help ? ' help' : '');
  box.innerHTML = `<div class="run-head">
      <div class="run-title">${closing ? `Terminando <span class="run-eta">${esc(p.mensaje || 'ordenando los avisos…')}</span>`
        : `Buscando novedades <span class="run-eta">${fin ? `termina aprox. a las ${fin}` : 'calculando cuánto falta…'}</span>`}</div>
      <div class="run-actions"><button class="ghost small" id="runStop">Detener</button><button class="ghost small" id="runHide">Ocultar</button></div>
    </div>
    ${help ? `<div class="run-help"><b>${esc(S.meta.sources[help[0]])} pide una verificación anti-robots.</b> Si alguien está en la PC de casa, puede tildar la casilla en la ventana de Chrome que apareció; si no, ese portal queda para la próxima búsqueda.</div>` : ''}
    <div class="run-rows">${portals.length ? portals.map(([s, x]) => {
      const pct = x.fase === 'listo' ? 100 : x.total ? Math.min(100, (x.hechas / x.total) * 100) : 0;
      const extra = x.fase === 'fichas' && x.eta != null && x.hechas < x.total ? ` · faltan ${minsTxt(x.eta)}` : '';
      return `<div class="run-row f-${esc(x.fase)}">
        <span class="run-name">${esc(S.meta.sources[s] || s)}</span>
        <span class="run-fase">${esc(FASE[x.fase] || x.fase)}</span>
        <div class="run-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <span class="run-msg">${esc(x.mensaje || '')}${extra}</span>
      </div>`;
    }).join('') : `<div class="run-row solo"><span class="run-msg">${esc(p.mensaje || 'Abriendo el navegador…')}</span></div>`}</div>
    <p class="run-note">Busca la PC de casa: podés seguir usando la página o cerrarla. La lista se actualiza cuando termina.</p>`;
}

async function pollStatus() {
  let st;
  clearTimeout(pollStatus.t);
  try { st = await J().estado(); } catch (e) { pollStatus.t = setTimeout(pollStatus, 30000); return; }
  const wasRunning = S.running;
  S.running = st.running;
  if (!S.running) S.runHidden = false;
  S.progress = st.progress;
  renderRun(st.progress);
  try {
    if (st.version && st.version !== S.version && (!st.running || !S.items.length || Date.now() - (pollStatus.lastReload || 0) > 90000)) {
      pollStatus.lastReload = Date.now();
      S.meta = await J().meta();
      diaDeLaBusqueda();
      await loadData(true);
      if (wasRunning && !st.running) toast('Búsqueda terminada: la lista está actualizada');
    }
    updateStatus();
  } catch (e) { /* GitHub no respondió: se reintenta en el próximo turno */ }
  // Mientras busca, cada 10 segundos; si no, cada minuto (y al volver a la pestaña): así, cuando
  // cualquier persona busca novedades, la lista se actualiza sola en todas las páginas abiertas
  pollStatus.t = setTimeout(pollStatus, st.running ? 10000 : 60000);
}

async function startUpdate(full = false, borrar = 'nada') {
  try {
    const r = await J().buscarNovedades({ completa: full, borrar });
    S.running = true;
    S.runHidden = false;
    if (!r.ok) toast('Ya hay una búsqueda en curso.');
    // (sin el avance de la búsqueda anterior, que diría "Terminando la búsqueda…")
    S.progress = { state: 'corriendo', mensaje: 'Pidiéndole la búsqueda a la PC de casa…', portals: {} };
    renderRun(S.progress);
    updateStatus();
    clearTimeout(pollStatus.t);
    pollStatus.t = setTimeout(pollStatus, 8000);
    return true;
  } catch (e) { toast(`No se pudo iniciar la búsqueda: ${e.message}`, 6000); return false; }
}

// ----------------------------------------------------------------------------
// Cerca de una dirección
// ----------------------------------------------------------------------------
// El buscador está en el panel y en el paso "¿Dónde?" del asistente: con el asistente abierto, se usa el suyo
const nearEl = sel => (W_ACTIVE() && WZ.el.querySelector(sel)) || $(sel);

// Algo cambió en "cerca de": se redibuja el panel (y el asistente, si está abierto), el mapa y la lista
function nearChanged() {
  renderFilters();
  if (W_ACTIVE()) renderWizard(true);
  renderNear();
  saveState();
  refresh();
  if (W_ACTIVE()) wizCount();
}

function clearNear() {
  S.state.near = null;
  nearChanged();
}

function nearRadius() {
  const v = parseFloat(String(nearEl('#nearVal')?.value || '').replace(',', '.'));
  if (!v || v <= 0) return null;
  const m = nearEl('#nearUnit')?.value === 'km' ? v * 1000 : v;
  return Math.max(50, Math.min(30000, Math.round(m)));
}

function setNearRadius(r) {
  S.state.nearR = r;
  if (S.state.near) S.state.near.r = r;
  nearChanged();
}

async function searchNear() {
  const q = nearEl('#nearQ').value.trim();
  const box = nearEl('#nearResults');
  if (!q) { box.textContent = 'Escribí una dirección, una esquina o un lugar.'; return; }
  box.textContent = 'Buscando…';
  let res = [];
  try { res = await J().geocode(q); } catch (e) { /* sin conexión */ }
  if (!res.length) {
    box.textContent = 'No encontré esa dirección. Probá con calle y altura (Thames 1500) o con una esquina (Thames y Honduras).';
    return;
  }
  if (res.length === 1) { applyNear(res[0], q); return; }
  S._nearRes = res;
  box.innerHTML = '<div class="sub">¿Cuál de estas?</div><div class="chips">' + res.map((r, i) => `<button class="chip" data-near="${i}">${esc(r.label)}</button>`).join('') + '</div>';
}

function applyNear(r, q) {
  const radius = nearRadius() || S.state.nearR || 800;
  S.state.nearR = radius;
  S.state.near = { label: r.label, lat: r.lat, lng: r.lng, r: radius, q };
  nearChanged();
  toast(`Mostrando lo que está a menos de ${fmtDist(radius)} de ${r.label}`);
}
