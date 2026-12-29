'use strict';
// Lo que comparten las páginas que se usan con la sesión (el buscador, Ajustes y Estado): el estado, los datos y cómo
// va la búsqueda.

const S = {
  meta: null, items: [], byId: new Map(), marks: {}, profile: null, state: null,
  searchIds: null, filtered: [], evals: new Map(), desde: 0, shown: 0, selected: null,
  hoverId: null, counts: {}, version: null, running: false, seen: new Set(),
};

// Los datos están en GitHub (js/datos.js): se usan después de entrar con usuario y contraseña.
const J = () => window.Jacaranda.datos;

// Hace algo que puede fallar sin tirar error: devuelve { ok, error } (y lo que devuelva la tarea)
async function attempt(task) {
  try {
    return { ...(await task()), ok: true };
  } catch (e) {
    keepError(e?.message || 'sin conexión', 'pedido');  // (queda en el diagnóstico de Ajustes)
    return { ok: false, error: e?.message || 'No hay conexión con GitHub' };
  }
}

// Copia un texto largo; si el navegador no deja, lo muestra debajo del botón para copiarlo a mano
async function copiarTexto(texto, btn, aviso) {
  try {
    await navigator.clipboard.writeText(texto);
    toast(aviso, 5000);
  } catch (e) {
    const caja = $('.diag-text', btn.parentElement) || Object.assign(document.createElement('textarea'), { className: 'diag-text', readOnly: true });
    btn.after(caja);
    caja.value = texto;
    caja.select();
  }
}

// Las marcas de un departamento: las de todos sus avisos, juntas
// (encanta: los que más le gustaron, entre los favoritos; motivo: por qué lo descartó)
const SIN_MARCAS = Object.freeze({ fav: 0, encanta: 0, discard: 0, visited: 0, contacted: 0, note: null, motivo: null, uid: null });
function markFor(x) {
  let out = SIN_MARCAS;
  for (const u of x.u) {
    const m = S.marks[u];
    if (!m) continue;
    if (out === SIN_MARCAS) out = { ...SIN_MARCAS, uid: x.u[0] };
    for (const k of ['fav', 'encanta', 'discard', 'visited', 'contacted']) if (m[k]) out[k] = 1;
    if (m.note) { out.note = m.note; out.uid = u; }
    if (m.discard && m.motivo) out.motivo = m.motivo;
  }
  return out;
}

// Los departamentos con alguna marca: son pocos. Para lo que recorre los 30.000, es mucho más rápido que preguntar por cada uno
const conMarcas = () => new Set(Object.keys(S.marks).map(uid => S.byUid?.get(uid)).filter(Boolean));

// Los que abriste. Se guardan todos los avisos del departamento y no solo el identificador del grupo, que cambia cuando
// el mismo departamento aparece en otro portal.
const isSeen = x => S.seen.has(x.id) || x.u.some(u => S.seen.has(u));

// El rango de precios que se busca en los portales, en palabras
const capRange = (min, max) => (min ? `de USD ${fmt(min)} a USD ${fmt(max)}` : `de hasta USD ${fmt(max)}`);
