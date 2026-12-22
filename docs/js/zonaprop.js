'use strict';
// La cuenta de Zonaprop de cada perfil: conectarla (en Ajustes), pedirle a la PC de casa que lea los favoritos y mostrar
// cómo va. Lo usan Ajustes y el buscador.

// Qué hacer cuando cambia lo que se le pidió a la PC y cuando termina (cada página pone lo suyo)
const ZP = { alCambiar() {}, alTerminar() {} };

// La cuenta de Zonaprop de un perfil, como la publica la PC (meta.json, «zonaprop.cuentas»; antes había una sola,
// con el perfil al que iban sus favoritos)
function zpAccount(perfil = S.profile) {
  const z = S.meta?.zonaprop;
  if (!z) return null;
  return z.cuentas ? z.cuentas[perfil] || null : z.perfil === perfil ? z : null;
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
      : S.running ? `La PC está buscando novedades: sigue cuando termine${zpSearchEta()}. Podés cerrar esta página.`
        : t > ZP_ASLEEP ? `La PC de casa no responde: debe estar apagada o suspendida. Se hace sola cuando se prenda; podés cerrar esta página. <span class="zp-clock">${clock(t)}</span>`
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
  const head = '<h2>Favoritos de Zonaprop</h2>';
  const tried = zpTried(z) ? `<p class="hint zp-warn">${zpTried(z)}</p>` : '';
  if (st === 'off') {
    return `${head}<p class="hint">Pasá a Jacarandá los departamentos que guardás en Zonaprop: se marcan con ♥ en tus favoritos y, si sacás uno allá, se saca acá. Cada perfil conecta su propia cuenta; después se leen solos cada hora, al empezar cada búsqueda y al abrir Jacarandá.</p>
      ${tried}${zpFormHTML(busy)}${zpRunHTML()}`;
  }
  const favs = z.favoritos || [], missing = S.byUid ? favs.filter(f => !S.byUid.has(f.uid)) : [];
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
  const box = $('#zonaprop');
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
  if (changed) { renderZp(); ZP.alCambiar(); } else zpTick();  // (al cambiar, se habilitan o no los botones)
  clearInterval(zpPoll.tick);
  if (busy(r)) {
    zpPoll.tick = setInterval(zpTick, 1000);
    zpPoll.t = setTimeout(zpPoll, 4000);
  } else if (r && r.id === S.zpWatch && !zpPoll.done?.has(r.id)) {
    (zpPoll.done ||= new Set()).add(r.id);
    ZP.alTerminar();  // publicó para la página: hay datos nuevos
  }
}

function zpTick() {
  const el = $('#zpRun');
  if (el) el.outerHTML = zpRunHTML();
  ZP.alCambiar();
}

// Se le pidió algo a la PC: se muestra cómo va
function zpWatch(id, accion) {
  S.zpWatch = id;
  S.zpAsked = Date.now();
  S.zpWatchAccion = accion;
  S.zpRun = { id, estado: 'queued', nombre: '', creada: new Date().toISOString() };
  renderZp();
  ZP.alCambiar();
  clearInterval(zpPoll.tick);
  zpPoll.tick = setInterval(zpTick, 1000);
  clearTimeout(zpPoll.t);
  zpPoll.t = setTimeout(zpPoll, 3000);
}

async function zpAction(accion, btn) {
  if (accion === 'salir' && !(await preguntar('¿Desconectar tu cuenta de Zonaprop? La PC de casa cierra la sesión, borra el email y la contraseña guardados y deja de leer tus favoritos. Los que ya se pasaron a Jacarandá quedan como están.', { si: 'Desconectar', peligro: true }))) return;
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
