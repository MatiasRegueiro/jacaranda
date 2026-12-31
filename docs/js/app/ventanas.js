'use strict';

// Las ventanas del buscador (comparar, y las cuentas de crédito y gastos de un departamento), los favoritos de Zonaprop
// en la lista y el arranque.

// ----------------------------------------------------------------------------
// Ventanas
// ----------------------------------------------------------------------------
function openModal(html, cls = '') {
  openModal.volver = document.activeElement;  // al cerrar, el foco vuelve a donde estaba
  $('#modal').className = `modal ${cls}`;
  $('#modalBody').innerHTML = html;
  $('#modalBg').hidden = false;
  $('#modalClose').focus();
}

function closeModal() {
  $('#modalBg').hidden = true;
  pausa(200).then(() => { if ($('#modalBg').hidden) $('#modalBody').innerHTML = ''; });  // (cuando terminó de apagarse)
  if (openModal.volver?.isConnected) openModal.volver.focus();
}

// Las cuentas de un departamento, sin salir de su ficha. También están en su página, con el precio ya puesto.
const enSuPagina = (ruta, precio, where) => `<p class="hint">También está <a href="${ruta}?${new URLSearchParams({ precio: Math.round(precio), donde: where })}">en su página</a>, por si querés compartirlo.</p>`;

async function irACredito(precio, m2, where = LUGAR.where) {
  await loadCreditos();
  Object.assign(CR, { precio: Math.round(precio || CR.precio), m2: m2 || null, bank: '' });
  LUGAR.where = where;
  openModal(`<h2 class="m-title">Crédito hipotecario UVA</h2>${creditoHTML()}${enSuPagina('/creditos-hipotecarios/', CR.precio, where)}`, 'wide');
  updateCredito();
}

function openCalc(precio, where = LUGAR.where) {
  LUGAR.where = where;
  openModal(`<h2 class="m-title">Gastos de compra</h2>${calcHTML(precio)}${enSuPagina('/gastos/compra/', precio, where)}`);
  updateCalc();
}

// El aviso de que el token de GitHub vence pronto (dos semanas antes) o ya venció ('' si falta más o no se sabe)
function textoVencimiento(vence, hoy = todayISO(), { admin = false, adminNombre = '' } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vence || '')) return '';
  const dias = Math.round((Date.parse(vence) - Date.parse(hoy)) / 86400000);
  if (dias > 14) return '';
  const cuando = dias < 0 ? `venció el ${dmy(vence)}` : dias === 0 ? 'vence hoy' : `vence el ${dmy(vence)} (${dias === 1 ? 'mañana' : `en ${dias} días`})`;
  const que = admin ? 'Creá uno nuevo en GitHub y cargalo en Ajustes → Token de GitHub.' : `Avisale a ${adminNombre || 'quien administra Jacarandá'} que cargue uno nuevo.`;
  return `El token de GitHub ${cuando}: después Jacarandá no va a poder leer ni guardar nada. ${que}`;
}

function avisosDeLaCuenta() {
  const yo = window.Jacaranda.sesion || {};
  // (si no está anotada la fecha, se le pide una sola vez a quien administra)
  const falta = yo.admin && yo.tokenVence === '' && !store('avisoToken');
  const texto = falta ? 'Jacarandá no sabe si el token de GitHub vence. Anotalo en Ajustes y, si vence, te avisa dos semanas antes.' : textoVencimiento(yo.tokenVence, todayISO(), yo);
  if (texto && store('avisoToken') !== todayISO()) avisoDeCuenta(texto, yo.admin && 'Ajustes', () => store('avisoToken', todayISO()));
  // (la contraseña con la que se entró es de cuando se pedían menos caracteres: acceso.js)
  else if (guardado('claveCorta')) avisoDeCuenta('Tu contraseña es corta: ahora se piden 14 caracteres o más.', 'Cambiarla', () => localStorage.removeItem('jacaranda:claveCorta'));
}

function avisoDeCuenta(texto, boton, despues) {
  if ($('.version-nueva')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'alert');
  bar.innerHTML = `${esc(texto)} ${boton ? `<a class="primary small boton" href="/ajustes/#cuenta">${boton}</a>` : ''}<button class="link" aria-label="Más tarde">Más tarde</button>`;
  bar.querySelector('.link').addEventListener('click', () => { despues(); bar.remove(); });
  document.body.appendChild(bar);
}

// En la vista de favoritos: de cuándo son los de Zonaprop y, si se están leyendo, cómo va (con «Leer ahora»)
function zpFavLine() {
  const z = zpAccount();
  if (!z || z.estado === 'desconectada') return '';
  const r = S.zpRun;
  if (r && r.estado !== 'completed') {
    const ph = zpPhase(r);
    const txt = !ph.waiting || ph.step > 0 ? 'leyendo tus favoritos…'
      : S.running ? `se leen cuando la PC termine de buscar${zpSearchEta()}`
        : since(ph.from) > ZP_ASLEEP ? 'se leen cuando se prenda la PC de casa' : 'esperando a la PC de casa…';
    return `<span class="zp-line busy">Zonaprop: ${txt}</span>`;
  }
  if (z.estado === 'sin-sesion') return `<span class="zp-line warn">Zonaprop: la sesión venció y no se están pasando. <a class="link" href="/ajustes/#zonaprop">Volver a conectar</a></span>`;
  const when = z.leidos ? `leídos ${zpWhen(z.leidos)}` : 'todavía no se leyeron', faltan = zpFaltan(z.favoritos || []);
  return `<span class="zp-line">Zonaprop: ${when}. <button class="link" data-zpread>Leer ahora</button>${faltan ? ` <span class="zp-faltan">${esc(faltan)}</span>` : ''}</span>`;
}

// Los que están en la cuenta y no en Jacarandá, y por qué (si no, parece que se perdieron)
function zpFaltan(favoritos) {
  const grupos = { edificio: [], baja: [], nuevo: [] };
  for (const f of favoritos) if (!S.byUid.has(f.uid)) grupos[f.tipo === 'DEVELOPMENT' ? 'edificio' : f.online === false ? 'baja' : 'nuevo'].push(`«${tidy(f.direccion || f.titulo) || 'un aviso'}»`);
  const { edificio, baja, nuevo } = grupos;
  return [
    edificio.length && `${listY(edificio)} no ${edificio.length > 1 ? 'están' : 'está'} acá: ${edificio.length > 1 ? 'son edificios enteros' : 'es un edificio entero'} (guardá allá la unidad que te interesa).`,
    baja.length && `${listY(baja)} ya no ${baja.length > 1 ? 'están publicados' : 'está publicado'}.`,
    nuevo.length && `${listY(nuevo)} se ${nuevo.length > 1 ? 'suman' : 'suma'} en la próxima búsqueda.`,
  ].filter(Boolean).join(' ');
}

function zpFavRefresh() {
  const el = $('.zp-line');
  if (el) actualizarEste(el, zpFavLine() || '<span class="zp-line" hidden></span>');
}

// Al abrir Jacarandá: si tus favoritos de Zonaprop se leyeron hace más de media hora, se vuelven a leer solos (la
// PC de casa tarda unos 30 segundos); así lo que guardaste o sacaste allá aparece enseguida. No mientras busca
// (la búsqueda los lee al empezar) ni si ya se pidió hace poco (desde otra pestaña).
const ZP_STALE_MIN = 30;
async function zpOnOpen() {
  const z = zpAccount();
  if (!z || z.estado === 'desconectada' || (z.estado === 'sin-sesion' && !z.guardada) || z.auto?.resultado === 'rechazada') return;
  if (S.running || S.searchAsked || Date.now() - Date.parse(z.fecha || 0) < ZP_STALE_MIN * 60000) return;
  let r;
  try { r = await J().corridaZonaprop({ perfil: S.profile }); } catch (e) { return; }
  if (r && r.estado !== 'completed') { S.zpWatch = r.id; zpPoll(); return; }  // ya hay uno pedido: se muestra cómo va
  if (r && Date.now() - Date.parse(r.creada) < 10 * 60000) return;
  try { zpWatch(await J().zonaprop('leer', S.profile), 'leer'); } catch (e) { /* sin conexión: queda para la próxima búsqueda */ }
}

function setFavView(on) {
  S.favView = on;
  S.soloEncantan = false;
  S.simView = null;
  if (on) irA('favoritos'); else salirDe('favoritos');
  refresh();
}

function wireExtras() {
  $('#favBtn').addEventListener('click', () => transicion(() => setFavView(!S.favView)));
  $('#wizardBtn').addEventListener('click', () => { cerrarFiltros(); openWizard(false); });
  // en el menú, Favoritos y Buscador no hace falta que vuelvan a cargar la página
  $('#menu').addEventListener('click', e => {
    const a = e.target.closest('a[href="/favoritos/"], a[href="/buscar/"]');
    if (!a || enOtraPestania(e)) return;
    e.preventDefault();
    transicion(() => { closeDetail(); setFavView(a.pathname === '/favoritos/'); });
  });
  $('#menuNovedades').addEventListener('click', () => { $('#menu').hidePopover(); $('#updateBtn').click(); });
  $('#activeFilters').addEventListener('click', e => {
    if (e.target.closest('[data-simexit]')) { S.simView = null; refresh(); return; }
    if (e.target.closest('[data-favexit]')) setFavView(false);
    if (e.target.closest('[data-encantan]')) { S.soloEncantan = !S.soloEncantan; refresh(); }
    else if (e.target.closest('[data-zpread]')) zpAction('leer', e.target.closest('[data-zpread]'));
  });
  const pm = $('#presetMenu');
  $('summary', pm).addEventListener('click', () => { if (!pm.open) renderPresetMenu(true); });  // (al abrirlo)
  pm.addEventListener('click', async e => {
    const b = e.target.closest('[data-preset]');
    if (!b || b.disabled) return;
    const row = b.closest('[data-pid]'), id = row?.dataset.pid;
    if (b.dataset.preset === 'load') { pm.open = false; loadPreset(id); }
    else if (b.dataset.preset === 'rename') startRename(row);
    else if (b.dataset.preset === 'update') {
      const p = S.state.presets.find(x => x.id === id);
      if (p && await preguntar(`¿Guardar en “${p.name}” los filtros de ahora? Se pierden los que tenía.`, { si: 'Guardar' })) savePreset(p.name);
    } else if (b.dataset.preset === 'del') deletePreset(id);
  });
  pm.addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('#presetName').value.trim(), old = S.state.presets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (old && !(await preguntar(`Ya hay uno que se llama “${old.name}”. ¿Guardar ahí los filtros de ahora?`, { si: 'Guardar' }))) return;
    if (savePreset(name)) pm.open = false;
  });
  $('#quick').addEventListener('click', e => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const q = QUICK.find(k => k.id === b.dataset.quick);
    q.set(S.state, !q.on(S.state));
    renderFilters();
    saveState();
    refresh();
  });
  $('#compareBar').addEventListener('click', e => {
    const u = e.target.closest('[data-uncmp]');
    if (u) { toggleCompare(u.dataset.uncmp); return; }
    if (e.target.closest('#cmpClear')) { const ids = [...S.state.compare]; S.state.compare = []; saveState(); ids.forEach(rerenderCard); renderCompareBar(); return; }
    if (e.target.closest('#cmpOpen')) openModal(compareHTML(), 'wide');
  });
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalBg').addEventListener('click', e => { if (e.target.id === 'modalBg') closeModal(); });
  $('#modalBody').addEventListener('click', e => {
    const o = e.target.closest('[data-open]');
    if (o) { closeModal(); openDetail(o.dataset.open); }
  });
  // los gastos y el crédito de un departamento (desde su ficha)
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-calc]');
    if (!c) return;
    const [p, where] = c.dataset.calc.split('|');
    openCalc(Number(p), where);
  });
  wireCalc();
  wireCredito();
  ZP.alCambiar = zpFavRefresh;
  ZP.alTerminar = pollStatus;  // se leen los datos nuevos (y se pasan los favoritos)
  document.addEventListener('click', e => {
    // (un botón que se redibujó al tocarlo, o que dice data-keep, deja el menú abierto: renombrar, borrar en Mis filtros)
    if (e.target.isConnected && !e.target.closest('dialog')) {
      for (const m of $$('details.menu[open]')) if (!m.contains(e.target) || e.target.closest('.menu-pop button:not([data-keep])')) m.open = false;
    }
  });
}

// Arranca después de entrar con usuario y contraseña (js/principal.js)
window.Jacaranda.listo.then(boot);
