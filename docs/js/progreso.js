'use strict';
// Cómo va una búsqueda (y cómo salió): lo muestran el buscador, arriba de la lista, y la página de Estado.

const FASE = {
  esperando: 'En espera', listados: 'Leyendo avisos', fichas: 'Bajando fichas', pausa: 'En pausa', verificacion: 'Pide verificación',
  repaso: 'Renovando', listo: 'Listo', incompleto: 'Incompleto', error: 'No se pudo', detenido: 'Detenido',
};
const TERMINADA = new Set(['listo', 'incompleto', 'error', 'detenido']);
const NO_ENTERO = new Set(['incompleto', 'error']);  // el portal no se leyó entero
const minsTxt = s => (s == null ? '' : s < 60 ? 'menos de un minuto' : `~${Math.round(s / 60)} min`);
// Las horas van de 0 a 24 (15:30) o, si se elige en Ajustes, con a. m. y p. m. (3:30 p. m.). Se recuerda en este navegador
const horaCorta = (d, de12 = store('horas') === '12') => d.toLocaleTimeString('es-AR', de12 ? { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const nombreDelPortal = s => S.meta?.sources?.[s] || s;

// "hoy 09:12", "ayer 21:30" o la fecha (en la hora de acá, aunque venga en la de Greenwich, como las de GitHub)
function whenText(iso) {
  if (!iso) return 'nunca';
  const d = new Date(iso), days = daysSince(isoDate(d));
  return `${days <= 0 ? 'hoy' : days === 1 ? 'ayer' : d.toLocaleDateString('es-AR')} ${horaCorta(d)}`;
}

// Todos los portales terminaron: queda ordenar los avisos y ubicarlos en el mapa
function cerrando(p) {
  const portales = Object.values(p?.portals || {});
  return portales.length > 0 && portales.every(x => TERMINADA.has(x.fase));
}

// "12 departamentos nuevos y 3 bajaron de precio" ('' si no hubo nada)
function novedadesHTML(p) {
  const plural = (n, uno, varios) => `<b>${fmt(n)}</b> ${n === 1 ? uno : varios}`;
  return [p.nuevos && plural(p.nuevos, 'departamento nuevo', 'departamentos nuevos'), p.bajas_precio && `${plural(p.bajas_precio, 'bajó', 'bajaron')} de precio`].filter(Boolean).join(' y ');
}

// La búsqueda en curso: { clase, html }. acciones: los botones de la derecha. En la completa (la primera del día), lo
// nuevo se publica apenas está (lo_nuevo) y después se renuevan fichas viejas.
function avanceHTML(p, acciones = '') {
  const portales = Object.entries(p.portals || {});
  const etas = portales.map(([, x]) => x.eta).filter(e => e != null);
  const listando = portales.some(([, x]) => x.fase === 'listados' || x.fase === 'esperando');
  const falta = etas.length && !listando ? Math.max(...etas) : null;
  const hora = falta != null ? `aprox. a las ${horaCorta(new Date(Date.now() + falta * 1000))}` : '';
  const titulo = p.lo_nuevo ? `Lo nuevo ya está en la lista <span class="run-eta">sigue renovando fichas viejas${hora && !cerrando(p) ? `, hasta ${hora}` : ''}</span>`
    : cerrando(p) ? `Terminando <span class="run-eta">${esc(p.mensaje || 'ordenando los avisos…')}</span>`
    : `Buscando novedades <span class="run-eta">${hora ? `termina ${hora}` : 'calculando cuánto falta…'}</span>`;
  const filas = portales.map(([s, x]) => {
    const pct = x.fase === 'listo' || x.fase === 'incompleto' ? 100 : x.total ? Math.min(100, (x.hechas / x.total) * 100) : 0;
    const resto = x.fase === 'fichas' && x.eta != null && x.hechas < x.total ? ` · faltan ${minsTxt(x.eta)}` : '';
    return `<div class="run-row f-${esc(x.fase)}">
        <span class="run-name">${esc(nombreDelPortal(s))}</span>
        <span class="run-fase">${esc(FASE[x.fase] || x.fase)}</span>
        <div class="run-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <span class="run-msg">${esc(x.mensaje || '')}${resto}</span>
      </div>`;
  }).join('') || `<div class="run-row solo"><span class="run-msg">${esc(p.mensaje || 'Abriendo el navegador…')}</span></div>`;
  return {
    clase: '',
    html: `<div class="run-head"><div class="run-title">${titulo}</div><div class="run-actions">${acciones}</div></div>
    ${p.lo_nuevo ? `<p class="run-sum">${loQueTrajo(p)}</p>` : ''}
    <div class="run-rows">${filas}</div>
    <p class="run-note">Busca la PC de casa: podés seguir usando la página o cerrarla. La lista se actualiza sola.</p>`,
  };
}

// Qué trajo la búsqueda. Después de "Borrar todo" (o la primera vez) no hay con qué comparar: se bajó todo y nada es
// nuevo. Lo mismo pasa con los barrios que se buscan por primera vez.
function loQueTrajo(p) {
  const novedades = novedadesHTML(p), sumados = p.sumados && `<b>${fmt(p.sumados)}</b> ${p.sumados === 1 ? 'departamento' : 'departamentos'}`;
  if (p.desde_cero) return `Se bajó todo de nuevo${sumados ? `: ${sumados}` : ''}. Desde la próxima búsqueda, los que aparezcan se marcan como nuevos.`;
  if (!sumados) return `${novedades || 'No hay departamentos nuevos desde la búsqueda anterior'}.`;
  return `${novedades || 'En los barrios de siempre no hay departamentos nuevos'}. De los barrios que se buscaron por primera vez se ${p.sumados === 1 ? 'sumó' : 'sumaron'} ${sumados}, que no se ${p.sumados === 1 ? 'marca como nuevo' : 'marcan como nuevos'}.`;
}

// La búsqueda que terminó: { clase, html }
function resumenHTML(p, acciones = '') {
  const fallas = Object.entries(p.portals || {}).filter(([, x]) => NO_ENTERO.has(x.fase)).map(([s, x]) => `<b>${esc(nombreDelPortal(s))}:</b> ${esc(x.mensaje)}`);
  if (p.error) fallas.push(esc(p.error));
  const ok = p.status === 'ok';
  return {
    clase: ok ? 'done' : 'done warn',
    html: `<div class="run-head">
        <div class="run-title">${ok ? 'Listo' : esc(p.mensaje || 'Terminó')}${p.minutos ? ` <span class="run-eta">en ${dec(p.minutos)} min</span>` : ''}</div>
        <div class="run-actions">${acciones}</div>
      </div>
      <p class="run-sum">${[loQueTrajo(p), ...fallas].join('<br>')}</p>`,
  };
}
