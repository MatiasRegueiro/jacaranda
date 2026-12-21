'use strict';

// Ventanas (ayuda, ajustes, comparación), la cuenta de Zonaprop y el arranque.

// ----------------------------------------------------------------------------
// Ventanas: ayuda, ajustes, comparación
// ----------------------------------------------------------------------------
function openModal(html, cls = '') {
  // si había otra ventana con dirección (Ajustes, Estado), la dirección vuelve al buscador
  if (S.modalRuta) {
    if (rutaDe().vista === S.modalRuta) irA('buscar', {}, { reemplazar: true });
    S.modalRuta = null;
  }
  $('#modal').className = 'modal ' + cls;
  $('#modalBody').innerHTML = html;
  $('#modalBg').hidden = false;
  $('#modalClose').focus();
}
function closeModal() {
  const ruta = S.modalRuta;
  S.modalRuta = null;
  $('#modalBg').hidden = true;
  $('#modalBody').innerHTML = '';
  if (ruta) salirDe(ruta);
}

// La búsqueda automática se consulta aparte (está en el flujo de GitHub Actions)
function schedHTML(sc) {
  if (!sc) return '<p class="hint">Consultando la búsqueda automática…</p>';
  if (!sc.supported) return '<p class="hint">No se pudo leer la búsqueda automática.</p>';
  return `<div class="sch-time">
      <label class="toggle"><input type="checkbox" id="schOn"${sc.enabled ? ' checked' : ''}> Buscar sola todos los días a las</label>
      <select id="schTime" aria-label="Hora de la búsqueda automática">${Array.from({ length: 24 }, (_, h) => {
        const v = `${String(h).padStart(2, '0')}:00`;
        return `<option value="${v}"${v === (sc.hora || '09:00').slice(0, 2) + ':00' ? ' selected' : ''}>${v}</option>`;
      }).join('')}</select>
    </div>
    <p class="hint">Busca la PC de casa: tiene que estar prendida (si a esa hora estaba apagada, busca apenas se prende). No hace falta tener esta página abierta. Empieza unos minutos después de esa hora.</p>`;
}

async function loadSched() {
  try { S.sched = await J().programa(); } catch (e) { S.sched = S.sched || { supported: false }; }
  const box = $('#schBox');
  if (box && !box.contains(document.activeElement)) box.innerHTML = schedHTML(S.sched);
}

function openSettings(seccion) {
  openModal(`<h2 class="m-title">Ajustes</h2><div class="settings" id="settingsBody">${settingsHTML()}</div>`);
  S.modalRuta = 'ajustes';
  irA('ajustes', { seccion: ['cuenta', 'zonaprop', 'diag'].includes(seccion) ? seccion : '' });
  loadSched();
  zpPoll();
  window.Jacaranda.cuenta.mostrar($('#cuentaBox'));
  if (seccion === 'cuenta') $('#cuentaBox').scrollIntoView({ block: 'start' });
  if (seccion === 'zonaprop') $('#zpBox').scrollIntoView({ block: 'start' });
  if (seccion === 'diag') $('#diagBox').scrollIntoView({ block: 'start' });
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

function avisoDelToken() {
  const yo = window.Jacaranda.sesion || {};
  const texto = textoVencimiento(yo.tokenVence, todayISO(), yo);
  if (!texto || store('avisoToken') === todayISO()) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'alert');
  bar.innerHTML = `${esc(texto)} ${yo.admin ? '<button class="primary small">Ajustes</button>' : ''}<button class="link" aria-label="Más tarde">Más tarde</button>`;
  bar.querySelector('.primary')?.addEventListener('click', () => { bar.remove(); openSettings('cuenta'); });
  bar.querySelector('.link').addEventListener('click', () => { store('avisoToken', todayISO()); bar.remove(); });
  document.body.appendChild(bar);
}

// ----------------------------------------------------------------------------
// Estado de la búsqueda (/estado/): cómo va y las últimas búsquedas y lecturas de Zonaprop, con su resultado
// ----------------------------------------------------------------------------
const RESULTADO = {
  success: ['Terminó bien', 'ok'], failure: ['Falló', 'mal'], cancelled: ['Cancelada', 'gris'], timed_out: ['Se pasó de tiempo', 'mal'],
  skipped: ['No hizo falta', 'gris'],
};
const EN_CURSO = { queued: 'Esperando a la PC', waiting: 'Esperando a la PC', pending: 'Esperando a la PC', requested: 'Pedida', in_progress: 'En curso' };
const COMO = { schedule: 'Automática', workflow_dispatch: 'Pedida desde la página' };
const horaLocal = iso => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function corridasHTML(lista, conNombre) {
  if (!lista.length) return '<p class="hint">Todavía no hay ninguna.</p>';
  const filas = lista.map(c => {
    const [txt, cls] = c.estado === 'completed' ? (RESULTADO[c.resultado] || [c.resultado || 'Terminó', 'gris']) : [EN_CURSO[c.estado] || c.estado, 'curso'];
    const min = c.fin && c.inicio ? (new Date(c.fin) - new Date(c.inicio)) / 60000 : null;
    const nombre = conNombre ? esc(c.nombre.replace(/^Zonaprop:\s*/, '')) : esc(COMO[c.evento] || 'Otra');
    return `<tr><td>${esc(horaLocal(c.inicio))}</td><td>${nombre}</td><td class="num">${min == null ? '—' : min < 1 ? 'menos de 1 min' : `${Math.round(min)} min`}</td>
      <td><span class="corrida ${cls}">${esc(txt)}</span></td><td><a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">Ver en GitHub</a></td></tr>`;
  }).join('');
  return `<table class="ref estado-t"><thead><tr><th>Empezó</th><th>${conNombre ? 'Qué' : 'Cómo'}</th><th class="num">Tardó</th><th>Resultado</th><th></th></tr></thead><tbody>${filas}</tbody></table>`;
}

function openEstado() {
  const sched = S.sched?.supported && S.sched.enabled ? `Busca sola todos los días a las ${esc(S.sched.hora)}.` : '';
  openModal(`<h2 class="m-title">Estado de la búsqueda</h2>
    <div class="estado">
      <p class="m-lead">${esc($('#statusText').textContent)}. ${sched} Si la PC de casa está apagada, lo pedido queda «Esperando a la PC» hasta 24 horas.</p>
      <section><h3>Búsquedas</h3><div class="cmp-wrap" id="estBuscar"><p class="hint">Cargando…</p></div></section>
      <section><h3>Favoritos de Zonaprop</h3><div class="cmp-wrap" id="estZonaprop"><p class="hint">Cargando…</p></div></section>
      <p class="hint">Si alguna falla seguido, en <button class="link" data-estado-diag>Ajustes → Si algo no anda</button> está el resumen para mandar.</p>
    </div>`, 'wide');
  S.modalRuta = 'estado';
  irA('estado');
  const llenar = async (id, flujo, conNombre) => {
    let html;
    try { html = corridasHTML(await J().historial(flujo, 10), conNombre); } catch (e) { html = `<p class="hint">No se pudo leer de GitHub: ${esc(e.message)}</p>`; }
    const caja = $(`#${id}`);
    if (caja) caja.innerHTML = html;
  };
  llenar('estBuscar', 'buscar.yml', false);
  llenar('estZonaprop', 'zonaprop.yml', true);
}

// "hoy", "ayer", "hace 3 días"
const daysText = iso => { const d = daysSince(iso.slice(0, 10)); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };

function settingsHTML() {
  const full = S.meta.completa || {}, seen = seenCount();
  const where = `los 48 barrios de la Ciudad${S.meta.partidos?.length ? ` y en ${esc(partidosLabel())}` : ''}`;
  return `
    <section>
      <h3>Buscar novedades</h3>
      <div class="sub">Precio de los departamentos que busca</div>
      <div class="cap-range">
        <label>Desde (USD)<input type="text" inputmode="numeric" id="capMin" value="${S.meta.precio_min ? fmt(S.meta.precio_min) : ''}" placeholder="Sin mínimo" autocomplete="off"></label>
        <label>Hasta (USD)<input type="text" inputmode="numeric" id="capVal" value="${fmt(S.meta.precio_max || 115000)}" autocomplete="off"></label>
        <button class="primary small" id="capSave">Guardar</button>
      </div>
      <p class="hint">Busca en ${where}, solo en ese rango (el mínimo es opcional). Un rango más amplio trae más departamentos, pero cada búsqueda tarda más; los que entran por ampliarlo no se marcan como nuevos. Los que quedan afuera dejan de aparecer después de la próxima búsqueda completa, o enseguida con <b>Volver a bajar los datos → Borrar los que quedan fuera del rango</b>. Para ver menos en la lista sin cambiar lo que se busca, usá el filtro de precio. El rango es el mismo para todos los perfiles.</p>
      <div id="schBox">${schedHTML(S.sched)}</div>
      <p class="hint">En Zonaprop y Argenprop, la primera búsqueda de cada día es una <b>búsqueda completa</b>: lee los listados enteros, así saca los avisos que ya no están publicados y ve los cambios de precio de los viejos. Las demás de ese día son rápidas: leen solo hasta donde empiezan los avisos que ya conoce. ${full.ultima ? `La última fue ${daysText(full.ultima)}.` : 'La próxima búsqueda va a ser completa.'}</p>
      <button class="ghost small" id="fullSearch"${S.running ? ' disabled' : ''}>Hacer una búsqueda completa ahora</button>
      <details class="more-b">
        <summary>Volver a bajar los datos</summary>
        <div class="row-btns"><button class="ghost small" id="redoDetails"${S.running ? ' disabled' : ''}>Volver a bajar las fichas</button><button class="ghost small" id="dropRange"${S.running ? ' disabled' : ''}>Borrar los que quedan fuera del rango</button><button class="danger small" id="wipeAll"${S.running ? ' disabled' : ''}>Borrar todo y bajarlo de nuevo</button></div>
        <p class="hint">Los tres empiezan una búsqueda. <b>Volver a bajar las fichas</b> sirve si ves fotos o datos viejos: la lista sigue igual mientras las renueva (tarda más que de costumbre). <b>Borrar los que quedan fuera del rango</b> borra los departamentos que cuestan menos que el mínimo o más que el máximo de arriba (para borrar los de más de cierto monto, poné ese monto como máximo y guardalo). <b>Borrar todo</b> baja todo de nuevo (media hora o más) y esa vez nada se marca como nuevo. Siempre se mantienen los favoritos, los que tienen nota y los perfiles.</p>
      </details>
    </section>
    <section id="zpBox">${zpHTML()}</section>
    <section>
      <h3>Ya los viste</h3>
      <p class="hint">Los departamentos que abrís quedan marcados como “Ya lo viste” (se recuerda en este navegador): ${seen === 1 ? 'hay 1' : `hay ${fmt(seen)}`}.</p>
      <button class="ghost small" id="clearSeen"${seen ? '' : ' disabled'}>Marcar todos como no vistos</button>
    </section>
    <section id="cuentaBox"></section>
    <section>
      <h3>Apariencia</h3>
      <div class="radios">${THEMES.map(([v, l]) => `<label><input type="radio" name="tema" value="${v}"${themePref() === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>
      <p class="hint">También se cambia con el botón de la luna o el sol, arriba. Se recuerda en esta compu.</p>
    </section>
    <section id="diagBox">
      <h3>Si algo no anda</h3>
      <p class="hint">Copiá este resumen y mandáselo a quien te ayuda con Jacarandá: dice qué versión de la página y de los datos estás viendo y los últimos errores. No tiene contraseñas ni el token.</p>
      <div class="row-btns"><button class="ghost small" id="diagCopy">Copiar el diagnóstico</button></div>
    </section>
`;
}

// El resumen de "Si algo no anda": versiones, datos, marcas, búsqueda, Zonaprop y los últimos errores
function diagText() {
  const marks = Object.values(S.marks || {});
  const z = zpAccount(), r = S.zpRun;
  return JSON.stringify({
    pagina: { direccion: location.host, codigo: (checkCode.base || '').slice(0, 12) || null, navegador: navigator.userAgent, pantalla: `${innerWidth}x${innerHeight}`, tema: document.documentElement.dataset.theme || 'claro' },
    datos: { version: S.version || null, publicado: S.meta?.publicado || null, ultimaBusqueda: S.meta?.last_ok?.finished || null, departamentos: S.items?.length ?? null, buscando: !!S.running },
    perfil: { nombre: S.profile || null, favoritos: marks.filter(m => m.fav).length, notas: marks.filter(m => m.note).length, descartados: marks.filter(m => m.discard).length },
    zonaprop: z ? { estado: z.estado, leidos: z.leidos || null, favoritos: z.favoritos?.length || 0, guardada: !!z.guardada, auto: z.auto || null, intento: z.intento ? { ...z.intento } : null, aplicados: S.zp?.aplicados?.length ?? null, error: z.error || null, claveDeLaPC: !!S.meta?.zonaprop?.clave } : null,
    corrida: r ? { estado: r.estado, resultado: r.resultado, nombre: r.nombre, url: r.url || null } : null,
    errores: ERRS,
  }, null, 1);
}

async function copyDiag(btn) {
  const text = diagText();
  try {
    await navigator.clipboard.writeText(text);
    toast('Listo: el diagnóstico quedó copiado. Pegalo en un mensaje.', 5000);
  } catch (e) {
    // sin permiso para copiar: se muestra para copiarlo a mano
    const box = document.createElement('textarea');
    box.className = 'diag-text';
    box.readOnly = true;
    box.value = text;
    btn.closest('section').appendChild(box);
    box.select();
  }
}

// Ajustes → Favoritos de Zonaprop. Cada perfil conecta su cuenta: con su email y su contraseña (van cifrados para la
// PC de casa, que vuelve a entrar sola cuando vence la sesión) o entrando a mano en Chrome, en la PC.
const zpLink = uid => `https://www.zonaprop.com.ar/propiedades/-${encodeURIComponent(uid.slice(3))}.html`;
const zpWhen = iso => (iso ? esc(`${daysText(iso)} a las ${iso.slice(11, 16)}`) : '');
const zpWhy = f => (f.tipo === 'DEVELOPMENT' ? 'es un emprendimiento entero (en Zonaprop, guardá la unidad que te interesa)'
  : f.online === false ? 'ya no está publicado' : 'se suma en la próxima búsqueda');

// Cómo va lo que se le pidió a la PC: tres pasos (avisarle a la PC, lo de Zonaprop, publicar), con un reloj para
// que se vea que avanza. Los pasos salen de los de la corrida de GitHub (zonaprop.yml).
const ZP_ACT = {
  entrar: ['Avisarle a la PC de casa', 'Entrar a tu cuenta de Zonaprop', 'Pasar tus favoritos a la página'],
  guardar: ['Avisarle a la PC de casa', 'Entrar a tu cuenta de Zonaprop', 'Pasar tus favoritos a la página'],
  leer: ['Avisarle a la PC de casa', 'Leer tus favoritos', 'Pasarlos a la página'],
  salir: ['Avisarle a la PC de casa', 'Desconectar la cuenta', 'Avisarle a la página'],
  clave: ['Avisarle a la PC de casa', 'Preparar la clave', 'Avisarle a la página'],
};
// (por el nombre de la corrida, que dice qué se pidió: ver run-name en zonaprop.yml)
const zpAccion = r => (/desconectar|cerrar/i.test(r.nombre) ? 'salir' : /entrar a la cuenta/i.test(r.nombre) ? 'entrar'
  : /contraseña|guardar/i.test(r.nombre) ? 'guardar' : /clave/i.test(r.nombre) ? 'clave' : r.nombre ? 'leer' : S.zpWatchAccion || 'leer');
const clock = secs => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
const since = iso => Math.max(0, (Date.now() - Date.parse(iso)) / 1000) || 0;

// Si después de tanto la PC no tomó el pedido (y no está buscando), está apagada o suspendida: tomarlo tarda 5 s
const ZP_ASLEEP = 45;
// Cuánto le falta a la búsqueda en curso (si se sabe): " (faltan ~12 min)"
function zpSearchEta() {
  const etas = Object.values(S.progress?.portals || {}).map(x => x.eta).filter(e => e != null);
  return etas.length ? ` (faltan ${minsTxt(Math.max(...etas))})` : '';
}

// En qué paso está (0, 1, 2; 3 = terminó), desde cuándo y, si falló, en cuál
function zpPhase(r) {
  const steps = r.pasos || [], find = re => steps.find(x => re.test(x.nombre));
  const zp = find(/^Zonaprop/), pub = find(/^Publicar/);
  const started = x => x && x.estado !== 'queued' && x.estado !== 'pending';
  if (r.estado === 'completed') {
    const bad = steps.find(x => x.resultado === 'failure');
    return { step: 3, ok: r.resultado === 'success', failed: !bad ? 0 : bad === zp ? 1 : bad === pub ? 2 : 0 };
  }
  if (started(pub)) return { step: 2, from: pub.inicio };
  if (started(zp)) return { step: 1, from: zp.inicio };
  return { step: 0, from: r.inicio || r.creada, waiting: r.estado !== 'in_progress' };
}

// Lo último que pasó al conectar con email y contraseña (si fue después de la última lectura buena)
function zpTried(z) {
  const t = z?.intento;
  if (!t || t.resultado === 'ok' || (z.leidos && t.fecha <= z.leidos)) return '';
  return t.resultado === 'rechazada'
    ? `Zonaprop no aceptó ese email y esa contraseña${t.error ? ` (“${esc(t.error)}”)` : ''}: revisalos y probá de nuevo.`
    : `No se pudo entrar a Zonaprop ${zpWhen(t.fecha)}${t.error ? ` (${esc(t.error)})` : ''}: probá de nuevo en un rato.`;
}

function zpRunHTML() {
  const r = S.zpRun;
  if (!r || (r.estado === 'completed' && r.id !== S.zpWatch)) return '<div id="zpRun"></div>';
  const act = zpAccion(r), labels = ZP_ACT[act], ph = zpPhase(r), t = since(ph.from);
  let detail;
  if (ph.step === 3) {
    detail = ph.ok ? { salir: 'Listo: se desconectó la cuenta y se borró lo guardado en la PC.', clave: 'Listo: la PC preparó su clave. Ya podés conectar tu cuenta.' }[act]
      || 'Listo: tus favoritos ya están en la página.'
      : r.resultado === 'cancelled' ? 'Se canceló.'
        : ph.failed === 1 && act === 'entrar' ? 'No se entró a la cuenta: se cerró la ventana o pasaron los 10 minutos. Probá de nuevo.'
          : ph.failed === 1 && act === 'guardar' ? (zpTried(zpAccount()) || 'No se pudo entrar con ese email y esa contraseña: revisalos y probá de nuevo.')
            : ph.failed === 2 ? 'Se leyeron, pero no se pudieron publicar: aparecen después de la próxima búsqueda.'
              : `No se pudo${r.url ? ` (<a href="${esc(r.url)}" target="_blank" rel="noopener">ver el detalle en GitHub</a>)` : ''}. Probá de nuevo.`;
  } else if (ph.step === 0) {
    detail = !ph.waiting ? `La PC se está preparando… <span class="zp-clock">${clock(t)}</span>`
      : S.running ? `La PC está buscando novedades: sigue cuando termine${zpSearchEta()}. Podés cerrar esta ventana.`
        : t > ZP_ASLEEP ? `La PC de casa no responde: debe estar apagada o suspendida. Se hace sola cuando se prenda; podés cerrar esta ventana. <span class="zp-clock">${clock(t)}</span>`
          : `Esperando a la PC de casa… <span class="zp-clock">${clock(t)}</span>`;
  } else if (ph.step === 1) {
    detail = act === 'entrar'
      ? `<b>Se abrió Chrome en la PC de casa:</b> entrá a tu cuenta de Zonaprop en esa ventana. Cuando entrás, se cierra sola. <span class="zp-clock">Quedan ${clock(Math.max(0, 600 - t))}</span>`
      : `${{ salir: 'Desconectando la cuenta', clave: 'Preparando la clave', guardar: 'Entrando a tu cuenta de Zonaprop' }[act] || 'Leyendo tus favoritos'}… <span class="zp-clock">${clock(t)}</span>`;
  } else {
    detail = `Publicando para la página… <span class="zp-clock">${clock(t)}</span>`;
  }
  const failedAt = ph.step === 3 && !ph.ok ? ph.failed : -1, upTo = failedAt >= 0 ? failedAt : ph.step;
  const items = labels.map((label, i) => {
    const cls = i === failedAt ? 'bad' : i < upTo ? 'done' : i === ph.step ? 'now' : '';
    return `<li class="${cls}">${esc(label)}</li>`;
  }).join('');
  const pct = failedAt >= 0 ? (failedAt + 1) * 100 / 3 : ph.step === 3 ? 100
    : (ph.step + Math.min(0.9, t / (ph.step === 1 && act === 'entrar' ? 600 : ph.step === 2 ? 15 : 60))) * 100 / 3;
  return `<div id="zpRun" class="zp-run${failedAt >= 0 ? ' bad' : ph.step === 3 ? ' ok' : ''}" role="status" aria-live="polite">
      <ol class="zp-steps">${items}</ol>
      <div class="run-bar${ph.step < 3 ? ' busy' : ''}"><i style="width:${pct.toFixed(1)}%"></i></div>
      <p>${detail}</p></div>`;
}

// El formulario para conectar con el email y la contraseña (o, sin la clave de la PC, cómo prepararla)
function zpFormHTML(busy, submit = 'Conectar') {
  const pc = `<p class="hint">¿Entrás a Zonaprop con Google o Facebook? <button class="link" data-zp="entrar"${busy ? ' disabled' : ''}>Conectá desde la PC de casa</button>: se abre Chrome en esa PC y entrás ahí. De esa forma, cuando la sesión vence hay que volver a entrar.</p>`;
  if (!S.meta?.zonaprop?.clave) {
    return `<p class="hint">Para conectar con tu email y tu contraseña, la PC de casa tiene que preparar una clave para recibirlos cifrados (se hace sola en la próxima búsqueda).</p>
      <div class="row-btns"><button class="primary small" data-zp="clave"${busy ? ' disabled' : ''}>Prepararla ahora</button></div>${pc}`;
  }
  return `<form class="zp-form" id="zpForm" autocomplete="off" novalidate>
      <div class="zp-fields">
        <label>Email de Zonaprop<input type="email" id="zpEmail" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="200"></label>
        <label>Contraseña de Zonaprop<input type="password" id="zpPass" autocomplete="new-password" maxlength="200"></label>
      </div>
      <p class="hint">Se cifran en este navegador con una clave que solo tiene la PC de casa, y la PC los guarda en el Administrador de credenciales de Windows: ni GitHub ni Jacarandá pueden leerlos. Así, cuando la sesión de Zonaprop vence, la PC vuelve a entrar sola.</p>
      <div class="row-btns"><button class="primary small" type="submit"${busy ? ' disabled' : ''}>${submit}</button></div>
    </form>${pc}`;
}

function zpHTML() {
  const z = zpAccount(), st = !z || z.estado === 'desconectada' ? 'off' : z.estado;
  const busy = S.zpRun && S.zpRun.estado !== 'completed';
  const btn = (accion, label, cls = 'ghost') => `<button class="${cls} small" data-zp="${accion}"${busy ? ' disabled' : ''}>${label}</button>`;
  const head = '<h3>Favoritos de Zonaprop</h3>';
  const tried = zpTried(z) ? `<p class="hint zp-warn">${zpTried(z)}</p>` : '';
  if (st === 'off') {
    return `${head}<p class="hint">Pasá a Jacarandá los departamentos que guardás en Zonaprop: se marcan con ♥ en tus favoritos y, si sacás uno allá, se saca acá. Cada perfil conecta su propia cuenta; después se leen solos cada hora, al empezar cada búsqueda y al abrir Jacarandá.</p>
      ${tried}${zpFormHTML(busy)}${zpRunHTML()}`;
  }
  const favs = z.favoritos || [], missing = favs.filter(f => !S.byUid?.get(f.uid));
  const last = z.leidos ? ` La última lectura fue ${zpWhen(z.leidos)}: ${favs.length === 1 ? '1 favorito' : `${fmt(favs.length)} favoritos`}.` : '';
  const price = f => (f.precio ? `${f.moneda === 'USD' ? 'USD' : '$'} ${fmt(f.precio)}` : '');
  const list = missing.length && st === 'ok' ? `<details class="more-b"><summary>${missing.length === 1 ? '1 no está' : `${missing.length} no están`} en la lista de Jacarandá</summary>
      <ul class="zp-list">${missing.map(f => `<li><a href="${zpLink(f.uid)}" target="_blank" rel="noopener">${esc(f.titulo || f.direccion || f.uid)}</a>
        <span>${[[price(f), esc(f.zona || '')].filter(Boolean).join(' · '), zpWhy(f)].filter(Boolean).join(': ')}</span></li>`).join('')}</ul></details>` : '';
  const who = z.email ? ` como <b>${esc(z.email)}</b>` : '';
  const auto = z.auto || {};
  let state, form;
  if (st === 'ok') {
    state = `<p class="hint">Conectado${who}: tus favoritos de allá pasan a los tuyos cada hora, al empezar cada búsqueda y al abrir Jacarandá.${z.guardada ? ' Si la sesión vence, la PC vuelve a entrar sola.' : ''}${last}</p>`;
    form = `<details class="more-b"${tried ? ' open' : ''}><summary>${z.guardada ? 'Cambiar el email o la contraseña' : 'Guardar el email y la contraseña, para que la PC vuelva a entrar sola'}</summary>${tried}${zpFormHTML(busy, 'Guardar')}</details>`;
  } else if (st === 'sin-sesion') {
    const why = z.guardada && auto.resultado === 'rechazada'
      ? `La sesión de Zonaprop venció y Zonaprop no aceptó tu contraseña guardada${auto.error ? ` (“${esc(auto.error)}”)` : ''}: ¿la cambiaste? Escribila de nuevo`
      : z.guardada && auto.resultado === 'error'
        ? `La sesión de Zonaprop venció y la PC no pudo volver a entrar ${zpWhen(auto.fecha)}${auto.error ? ` (${esc(auto.error)})` : ''}; probá con <b>Leer ahora</b> o esperá a la próxima lectura. Si no, conectá de nuevo`
        : `${z.leidos ? 'La sesión de Zonaprop en la PC de casa venció' : 'Todavía no se entró a tu cuenta de Zonaprop en la PC de casa'}: tus favoritos no se están pasando (no se cambió nada). Para conectar, escribí tu email y tu contraseña`;
    state = `<p class="hint zp-warn">${why}.</p>${tried}`;
    form = zpFormHTML(busy);
  } else {
    state = `<p class="hint zp-warn">No se pudieron leer tus favoritos ${zpWhen(z.fecha)} (no se cambió nada); se reintenta en la próxima lectura (cada hora).${last}</p>`;
    form = z.guardada ? '' : `<details class="more-b"><summary>Guardar el email y la contraseña</summary>${tried}${zpFormHTML(busy, 'Guardar')}</details>`;
  }
  const read = st === 'sin-sesion' ? '' : btn('leer', 'Leer ahora');
  return `${head}${state}${list}${form}<div class="row-btns">${read}${btn('salir', 'Desconectar')}</div>${zpRunHTML()}`;
}

function renderZp() {
  const box = $('#zpBox');
  if (!box) return;
  // (lo que se estaba escribiendo y los desplegables abiertos siguen igual)
  const open = [...box.querySelectorAll('details')].map(d => d.open);
  const email = $('#zpEmail')?.value, focus = document.activeElement?.id;
  box.innerHTML = zpHTML();
  box.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
  if (email && $('#zpEmail')) $('#zpEmail').value = email;
  if (focus && box.querySelector(`#${focus}`)) $(`#${focus}`).focus();
}

// Se fija cómo va lo que se le pidió a la PC: cada 4 segundos mientras no termina (y el reloj, cada segundo)
async function zpPoll() {
  clearTimeout(zpPoll.t);
  let r;
  try { r = await J().corridaZonaprop({ pasos: true, perfil: S.profile }); } catch (e) { zpPoll.t = setTimeout(zpPoll, 15000); return; }
  const asked = S.zpAsked || 0;  // cuándo se pidió desde acá (la corrida tarda unos segundos en aparecer)
  const ours = r && (r.id === S.zpWatch || (asked && Date.parse(r.creada) >= asked - 10000));
  if (asked && !ours && Date.now() - asked < 120000) { zpPoll.t = setTimeout(zpPoll, 3000); return; }
  S.zpAsked = 0;
  if (r && (ours || r.estado !== 'completed')) S.zpWatch = r.id;  // también una lanzada desde otra pestaña
  const busy = x => !!x && x.estado !== 'completed';
  const changed = busy(S.zpRun) !== busy(r);
  S.zpRun = r;
  if (changed) { renderZp(); zpFavRefresh(); } else zpTick();  // (al cambiar, se habilitan o no los botones)
  clearInterval(zpPoll.tick);
  if (busy(r)) {
    zpPoll.tick = setInterval(zpTick, 1000);
    zpPoll.t = setTimeout(zpPoll, 4000);
  } else if (r && r.id === S.zpWatch && !zpPoll.done?.has(r.id)) {
    (zpPoll.done ||= new Set()).add(r.id);
    pollStatus();  // publicó para la página: se leen los datos nuevos (y se pasan los favoritos)
  }
}

function zpTick() {
  const el = $('#zpRun');
  if (el) el.outerHTML = zpRunHTML();
  zpFavRefresh();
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
  if (z.estado === 'sin-sesion') return `<span class="zp-line warn">Zonaprop: la sesión venció y no se están pasando. <button class="link" data-zpset>Volver a conectar</button></span>`;
  const when = z.leidos ? `leídos ${zpWhen(z.leidos)}` : 'todavía no se leyeron';
  return `<span class="zp-line">Zonaprop: ${when}. <button class="link" data-zpread>Leer ahora</button></span>`;
}

function zpFavRefresh() {
  const el = $('.zp-line');
  if (el) el.outerHTML = zpFavLine() || '<span class="zp-line" hidden></span>';
}

// Al abrir Jacarandá: si tus favoritos de Zonaprop se leyeron hace más de media hora, se vuelven a leer solos (la
// PC de casa tarda unos 30 segundos); así lo que guardaste o sacaste allá aparece enseguida. No mientras busca
// (la búsqueda los lee al empezar) ni si ya se pidió hace poco (desde otra pestaña o la búsqueda automática).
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

// Se le pidió algo a la PC: se muestra cómo va
function zpWatch(id, accion) {
  S.zpWatch = id;
  S.zpAsked = Date.now();
  S.zpWatchAccion = accion;
  S.zpRun = { id, estado: 'queued', nombre: '', creada: new Date().toISOString() };
  renderZp();
  zpFavRefresh();
  clearInterval(zpPoll.tick);
  zpPoll.tick = setInterval(zpTick, 1000);
  clearTimeout(zpPoll.t);
  zpPoll.t = setTimeout(zpPoll, 3000);
}

async function zpAction(accion, btn) {
  if (accion === 'salir' && !confirm('¿Desconectar tu cuenta de Zonaprop? La PC de casa cierra la sesión, borra el email y la contraseña guardados y deja de leer tus favoritos. Los que ya se pasaron a Jacarandá quedan como están.')) return;
  btn.disabled = true;
  try {
    zpWatch(await J().zonaprop(accion, accion === 'clave' ? '' : S.profile), accion);
  } catch (e) {
    toast(`No se pudo: ${e.message}`, 6000);
    btn.disabled = false;
  }
}

// Conectar con el email y la contraseña: se cifran acá y van a la PC (la contraseña no queda en la página)
async function zpConnect(form) {
  const email = $('#zpEmail').value.trim(), pass = $('#zpPass').value, btn = form.querySelector('[type=submit]');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Revisá el email.', 4000); $('#zpEmail').focus(); return; }
  if (!pass) { toast('Falta la contraseña.', 4000); $('#zpPass').focus(); return; }
  btn.disabled = true;
  try {
    const id = await J().conectarZonaprop(S.profile, email, pass, S.meta.zonaprop.clave);
    $('#zpPass').value = '';
    zpWatch(id, 'guardar');
  } catch (e) {
    toast(`No se pudo: ${e.message}`, 6000);
    btn.disabled = false;
  }
}

// El rango de precios de "Buscar novedades" (el mínimo es opcional)
const capRange = (min, max) => (min ? `de USD ${fmt(min)} a USD ${fmt(max)}` : `de hasta USD ${fmt(max)}`);

async function saveCap() {
  const num = id => Number($(id).value.replace(/\D/g, '')) || 0;
  const cap = num('#capVal'), floor = num('#capMin');
  if (!(cap >= 20000 && cap <= 5000000)) { toast('El máximo tiene que estar entre USD 20.000 y USD 5.000.000', 5000); return; }
  if (floor >= cap) { toast('El mínimo tiene que ser menor que el máximo', 5000); return; }
  const j = await attempt(() => J().guardarRango(floor || null, cap));
  if (!j.ok) { toast(j.error || 'No se pudo guardar', 5000); return; }
  S.meta.precio_max = cap;
  S.meta.precio_min = floor || null;
  $('#capVal').value = fmt(cap);
  $('#capMin').value = floor ? fmt(floor) : '';
  toast(`Listo: “Buscar novedades” trae departamentos ${capRange(floor, cap)}${S.running ? ' (desde la próxima búsqueda; la de ahora sigue con el rango anterior)' : ''}`, 6000);
}

// Cuántos departamentos de la lista cuestan menos del mínimo o más del máximo (sin favoritos ni notas)
function outOfRange(min, max) {
  return S.items.filter(x => x.p && (x.p < (min || 0) || x.p > max) && !markFor(x).fav && !markFor(x).note).length;
}

async function clearData(mode, btn) {
  if (mode === 'precio') {
    const min = S.meta.precio_min || 0, max = S.meta.precio_max || 115000, n = outOfRange(min, max);
    if (!confirm(`¿Borrar los departamentos que cuestan ${min ? `menos de USD ${fmt(min)} o ` : ''}más de USD ${fmt(max)}? En la lista hay unos ${fmt(n)}. `
      + 'Empieza una búsqueda que los borra antes de buscar. Los favoritos y los que tienen nota se mantienen. Si después ampliás el rango, vuelven sin marcarse como nuevos.')) return;
  } else if (mode === 'todo') {
    const ok = prompt(`Esto borra los ${fmt(S.items.length)} departamentos y empieza una búsqueda que baja todo de nuevo (media hora o más). `
      + 'Hasta que termine, la lista sigue como está, y esta vez nada se marca como nuevo. Los favoritos, las notas y los perfiles se mantienen.\n\nPara confirmar, escribí BORRAR:');
    if ((ok || '').trim().toUpperCase() !== 'BORRAR') { if (ok != null) toast('No se borró nada'); return; }
  } else if (!confirm('¿Volver a bajar todas las fichas? Empieza una búsqueda que las renueva (tarda más que de costumbre); mientras tanto, la lista sigue como está. Los favoritos, las notas y los perfiles se mantienen.')) return;
  btn.disabled = true;
  if (!(await startUpdate(mode !== 'precio', mode))) { btn.disabled = false; return; }
  closeModal();
  toast({ todo: 'Listo: empezó la búsqueda que borra todo y lo baja de nuevo.', fichas: 'Listo: empezó la búsqueda que vuelve a bajar las fichas.',
    precio: 'Listo: empezó la búsqueda que borra los que quedan fuera del rango.' }[mode], 6000);
}

async function saveSchedule() {
  const enabled = $('#schOn').checked, hora = $('#schTime').value || '09:00';
  const j = await attempt(async () => ({ sched: await J().guardarPrograma(enabled, hora) }));
  if (j.ok) S.sched = j.sched;
  toast(j.ok ? (enabled ? `Listo: busca novedades sola todos los días a las ${hora}` : 'Listo: la búsqueda automática quedó apagada') : (j.error || 'No se pudo guardar'), 4500);
}

function setFavView(on) {
  S.favView = on;
  S.simView = null;
  if (on) irA('favoritos'); else salirDe('favoritos');
  refresh();
  if (on && !S.favN) toast('Todavía no tenés favoritos: tocá el ♡ de un departamento para guardarlo');
}

function wireExtras() {
  $('#favBtn').addEventListener('click', () => setFavView(!S.favView));
  $('#statusText').addEventListener('click', openEstado);
  $('#wizardBtn').addEventListener('click', () => openWizard(false));
  $('#themeBtn').addEventListener('click', () => setTheme(isDark() ? 'light' : 'dark'));
  applyTheme();
  $('#activeFilters').addEventListener('click', e => {
    if (e.target.closest('[data-simexit]')) { S.simView = null; refresh(); return; }
    if (e.target.closest('[data-favexit]')) setFavView(false);
    else if (e.target.closest('[data-zpread]')) zpAction('leer', e.target.closest('[data-zpread]'));
    else if (e.target.closest('[data-zpset]')) openSettings('zonaprop');
  });
  // Tocar un filtro mientras se ven los favoritos vuelve a la búsqueda (si no, el cambio no se vería)
  const leaveFav = e => { if ((S.favView || S.simView) && e.target.closest('button, input, select, label')) { S.favView = false; S.simView = null; } };
  $('#filters').addEventListener('click', leaveFav, true);
  $('#filters').addEventListener('input', leaveFav, true);
  const pm = $('#presetMenu');
  pm.addEventListener('toggle', () => { if (pm.open) renderPresetMenu(true); });
  pm.addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (!b || b.disabled) return;
    const row = b.closest('[data-pid]'), id = row?.dataset.pid;
    if (b.dataset.preset === 'load') { pm.open = false; loadPreset(id); }
    else if (b.dataset.preset === 'rename') startRename(row);
    else if (b.dataset.preset === 'update') {
      const p = S.state.presets.find(x => x.id === id);
      if (p && confirm(`¿Guardar en “${p.name}” los filtros de ahora? Se pierden los que tenía.`)) savePreset(p.name);
    } else if (b.dataset.preset === 'del') deletePreset(id);
  });
  pm.addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#presetName').value.trim(), old = S.state.presets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (old && !confirm(`Ya hay uno que se llama “${old.name}”. ¿Guardar ahí los filtros de ahora?`)) return;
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
  $('#settingsBtn').addEventListener('click', () => openSettings());
  $('#whoBtn').addEventListener('click', () => openSettings('cuenta'));
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalBg').addEventListener('click', e => { if (e.target.id === 'modalBg') closeModal(); });
  $('#modalBody').addEventListener('click', async e => {
    const o = e.target.closest('[data-open]');
    if (o) { closeModal(); openDetail(o.dataset.open); return; }
    if (e.target.closest('#capSave')) { saveCap(); return; }
    if (e.target.closest('#fullSearch')) { closeModal(); startUpdate(true); return; }
    if (e.target.closest('#clearSeen')) {
      const n = seenCount();
      if (!confirm(`¿Marcar ${n === 1 ? 'el departamento que abriste' : `los ${fmt(n)} departamentos que abriste`} como no vistos?`)) return;
      S.seen.clear();
      store('vistos:' + S.profile, '[]');
      closeModal();
      resetMarkers();
      refresh();
      toast('Listo: ningún departamento figura como visto');
      return;
    }
    const zb = e.target.closest('[data-zp]');
    if (zb) { zpAction(zb.dataset.zp, zb); return; }
    if (e.target.closest('#diagCopy')) { copyDiag(e.target.closest('#diagCopy')); return; }
    if (e.target.closest('[data-estado-diag]')) { openSettings('diag'); return; }
    const del = e.target.closest('#redoDetails, #dropRange, #wipeAll');
    if (del) clearData({ wipeAll: 'todo', dropRange: 'precio', redoDetails: 'fichas' }[del.id], del);
  });
  $('#modalBody').addEventListener('submit', e => {
    if (e.target.id !== 'zpForm') return;
    e.preventDefault();
    zpConnect(e.target);
  });
  $('#modalBody').addEventListener('change', e => {
    if (e.target.id === 'schOn' || e.target.id === 'schTime') saveSchedule();
    if (e.target.name === 'tema') setTheme(e.target.value);
    else if (e.target.id === 'capVal' || e.target.id === 'capMin') { const d = e.target.value.replace(/\D/g, ''); e.target.value = d ? fmt(Number(d)) : ''; }
  });
  $('#modalBody').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.id === 'capVal' || e.target.id === 'capMin')) saveCap(); });
  document.addEventListener('click', e => {
    // (un botón que se redibujó al tocarlo, o que dice data-keep, deja el menú abierto: renombrar, borrar en Mis filtros)
    if (e.target.isConnected) {
      for (const m of $$('details.menu[open]')) if (!m.contains(e.target) || e.target.closest('.menu-pop button:not([data-keep])')) m.open = false;
    }
  });
}

// Arranca después de entrar con usuario y contraseña (js/principal.js)
window.Jacaranda.listo.then(boot);
