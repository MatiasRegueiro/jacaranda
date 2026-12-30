'use strict';
// La página de Estado (/estado/): cómo va la búsqueda, cómo viene cada portal, todo lo que corrió en la PC con su
// resultado (corridas.js) y de cuándo es cada dato del entorno.

const DATOS = [
  ['estaciones', 'Subte, tren y Metrobús'], ['colectivos', 'Paradas de colectivo'], ['escuelas', 'Escuelas'], ['verdes', 'Plazas y parques'], ['riesgo', 'Riesgo de inundación'],
  ['anegamiento', 'Sitios de anegamiento'], ['arroyos', 'Arroyos entubados'], ['ruido_diurno', 'Ruido'], ['boliches', 'Boliches'],
  ['obras', 'Obras en construcción'], ['delitos', 'Robos y hurtos'], ['alturas', 'Altura de los edificios'], ['jacarandas', 'Jacarandás'],
];

function datosHTML({ fechas = {}, errores = {} }) {
  return `<dl class="est-datos">${DATOS.map(([k, t]) => `<div><dt>${t}</dt><dd>${fechas[k] ? dmy(fechas[k]) : 'todavía no se bajó'}${errores[k] ? ' <span class="stale">La última vez no se pudo actualizar: se reintenta solo.</span>' : ''}</dd></div>`).join('')}</dl>`;
}

// Si un portal dejó de traer un dato (lo revisa la búsqueda: ver control.py)
const DATO = {
  fotos: 'las fotos', punto: 'el punto en el mapa', descripcion: 'la descripción', precio: 'el precio', superficie: 'la superficie', ambientes: 'los ambientes',
  direccion: 'la dirección', inmobiliaria: 'la inmobiliaria',
};
function controlHTML(control) {
  const filas = (control || []).map(c => `<li><b>${esc(nombreDelPortal(c.portal))}:</b> ${esc(DATO[c.dato] || c.dato)} (${fmt(c.ahora)} % de ${fmt(c.fichas)} fichas${c.antes ? `; antes, ${fmt(c.antes)} %` : ''})</li>`).join('');
  return filas && `<div class="run-help"><b>Hay datos que casi no están llegando.</b> Seguramente el portal cambió su página y hay que actualizar Jacarandá.<ul>${filas}</ul></div>`;
}

// Arriba: la búsqueda en curso o cómo quedó la última
function dibujarAhora() {
  const ultima = S.meta.last_ok, stats = JSON.parse(ultima?.stats || '{}'), n = stats.resumen?.unicos;
  $('#estControl').innerHTML = controlHTML(stats.control);
  const sola = S.sched?.supported ? (S.sched.enabled ? 'Busca sola la primera vez que se abre Jacarandá en el día.' : conBotones('Solo busca cuando tocás “Buscar novedades”.')) : '';
  $('#estTexto').innerHTML = `${n ? `${fmt(n)} departamentos, actualizados ` : 'Actualizado '}<b>${whenText(ultima?.finished || ultima?.started)}</b>. ${sola} <a href="/ajustes/#busqueda">Cambiar</a>`;
  const caja = $('#estAhora'), p = S.progress;
  const { clase, html } = S.running ? avanceHTML(p, '<button class="ghost small" id="estDetener">Detener</button>') : p?.state === 'terminado' ? resumenHTML(p) : { clase: '', html: '' };
  caja.hidden = !html;
  caja.className = `run suelto ${clase}`;
  actualizar(caja, html);
  $('#estBuscar').hidden = S.running;
}

// Mientras busca, cada 10 segundos; si no, cada minuto
async function seguir() {
  clearTimeout(seguir.t);
  const antes = S.running;
  try {
    const st = await J().estado();
    S.running = st.running;
    S.progress = st.progress;
    const nuevos = st.version !== S.version;  // hay datos más nuevos que los de esta compu
    if (nuevos) { S.meta = await J().meta(); S.version = st.version; }
    dibujarAhora();
    if (nuevos || antes !== st.running || Date.now() - EVENTOS.leido > 120000) leerEventos();
  } catch (e) {  // GitHub no respondió: se reintenta en el próximo turno
    if (!EVENTOS.leido) leerEventos();
  }
  seguir.t = setTimeout(seguir, S.running ? 10000 : 60000);
}

async function boot() {
  const caja = $('#herramienta');
  try {
    [S.meta, S.sched] = await Promise.all([J().meta(), J().programa().catch(() => null)]);
  } catch (e) {
    caja.innerHTML = `<div class="empty"><h2>No se pudo leer el estado</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  caja.removeAttribute('aria-live');
  caja.innerHTML = `<div class="estado">
      <div class="est-cab"><p class="est-txt" id="estTexto"></p><button class="primary" id="estBuscar">Buscar novedades</button></div>
      <div id="estControl"></div>
      <section class="run suelto" id="estAhora" aria-live="polite" hidden></section>
      <section id="estPortales" hidden><h2>Cómo viene cada portal</h2><dl class="est-datos"></dl></section>
      ${eventosHTML()}
      <section><h2>De cuándo es cada dato del entorno</h2><div id="estDatos"><p class="hint">Cargando…</p></div>
        <p class="hint">Se renuevan solos cada tanto. Qué mide cada uno, en <a href="/ayuda/#entorno">Ayuda</a>. Si algo falla seguido, mandá el resumen de <a href="/ajustes/#diag">Ajustes → Si algo no anda</a>.</p></section>
    </div>`;
  caja.addEventListener('click', async e => {
    const b = e.target.closest('#estBuscar, #estDetener');
    if (!b) return;
    if (b.id === 'estDetener' && !(await preguntar('¿Detener la búsqueda? Lo que ya se bajó queda guardado y la próxima vez sigue desde ahí.', { si: 'Detenerla' }))) return;
    b.disabled = true;
    const r = await attempt(async () => { await (b.id === 'estBuscar' ? J().buscarNovedades() : J().detener()); });
    toast(!r.ok ? `No se pudo: ${r.error}` : b.id === 'estBuscar' ? 'Listo: se le pidió la búsqueda a la PC de casa.' : 'Deteniendo: guarda lo que bajó y para (tarda un minuto).', 5000);
    b.disabled = false;
    setTimeout(seguir, 3000);
  });
  dibujarAhora();
  cablearEventos($('#eventos'));
  seguir();  // (primero ve si hay algo más nuevo que lo guardado en esta compu, y después lee los eventos)
  J().capas().then(c => { $('#estDatos').innerHTML = datosHTML(c); }).catch(() => { $('#estDatos').innerHTML = '<p class="hint">No se pudo leer.</p>'; });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') seguir(); });
}

window.Jacaranda.listo.then(boot);
