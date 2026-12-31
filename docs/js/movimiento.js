'use strict';
// El movimiento de la interfaz: corto, solo como respuesta a algo que se tocó y nada si en el sistema se pidió menos
// movimiento. También, cómo redibujar algo sin rehacerlo entero, para que lo que se está moviendo no vuelva a empezar.

const MENOS_MOVIMIENTO = matchMedia('(prefers-reduced-motion: reduce)');
const desplazar = () => (MENOS_MOVIMIENTO.matches ? 'auto' : 'smooth');  // para scrollIntoView
const pausa = ms => new Promise(r => setTimeout(r, ms));

// Mueve un elemento (cuadros: los de Element.animate) y avisa cuando terminó
function animar(el, cuadros, ms = 200) {
  if (!el || MENOS_MOVIMIENTO.matches) return Promise.resolve();
  return el.animate(cuadros, { duration: ms, easing: 'cubic-bezier(.2, 0, 0, 1)' }).finished.catch(() => {});
}

// Un número que pasa de a poco del que se ve al nuevo, así se nota que cambió. texto(n): cómo se escribe
function contar(el, n, texto = fmt) {
  const de = el._n ?? n, inicio = performance.now(), dura = 280;
  cancelAnimationFrame(el._paso);
  el._n = n;
  if (de === n || MENOS_MOVIMIENTO.matches || document.hidden) { el.textContent = texto(n); return; }
  const paso = ahora => {
    const t = Math.min(1, Math.max(0, (ahora - inicio) / dura));
    el.textContent = texto(Math.round(de + (n - de) * (1 - (1 - t) ** 3)));
    if (t < 1) el._paso = requestAnimationFrame(paso);
  };
  el._paso = requestAnimationFrame(paso);
  setTimeout(() => { if (el._n === n) el.textContent = texto(n); }, 2 * dura);  // (con la ventana tapada, los cuadros no llegan)
}

// Se apaga y se saca
function irse(el) {
  el.inert = true;
  return animar(el, [{ opacity: 1 }, { opacity: 0 }], 150).then(() => el.remove());
}

// Cambia la pantalla con un fundido entre cómo estaba y cómo queda (en los navegadores que pueden; si no, de una vez).
// listo: cuando ya cambió; fin: cuando terminó el fundido
function transicion(cambiar) {
  if (MENOS_MOVIMIENTO.matches || !document.startViewTransition) {
    const listo = Promise.resolve(cambiar());
    return { listo, fin: listo };
  }
  const t = document.startViewTransition(cambiar);
  t.ready.catch(() => {});  // (otro cambio la cortó: no es un error)
  const fin = t.finished.catch(() => {});
  transicion.actual = t;
  fin.then(() => { if (transicion.actual === t) transicion.actual = null; });
  return { listo: t.updateCallbackDone, fin };
}

// Mientras dura el fundido, un clic no le llega a nada de la página: se termina ahí y se le pasa a lo que quedó en ese lugar
// (salvo que sea el segundo de un doble clic)
let apretado = false;  // se apretó durante el fundido (y quizá se suelte cuando ya terminó)
addEventListener('pointerdown', e => { apretado = !!transicion.actual && e.target === document.documentElement; }, { capture: true });
addEventListener('click', e => {
  const t = transicion.actual, durante = t || apretado;
  apretado = false;
  if (!durante || e.target !== document.documentElement || e.detail > 1) return;
  const pasar = () => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    el?.closest('input, select, textarea')?.focus();
    el?.click();
  };
  if (!t) { pasar(); return; }
  t.skipTransition();
  t.finished.catch(() => {}).then(pasar);
});

// ----------------------------------------------------------------------------
// Redibujar cambiando solo lo distinto: una foto que sigue no parpadea, un círculo que gira no vuelve a empezar y una
// barra pasa de a poco de un ancho al otro
// ----------------------------------------------------------------------------
function deHTML(html) {
  const t = document.createElement('template');  // (lo que hay adentro no se carga ni se ejecuta)
  t.innerHTML = html;
  return t.content;
}

// Lo de adentro de `el` pasa a ser ese HTML
const actualizar = (el, html) => igualarHijos(el, deHTML(html));
// `el` pasa a ser ese HTML (un solo elemento, de la misma etiqueta)
const actualizarEste = (el, html) => igualar(el, deHTML(html).firstElementChild);

function igualar(el, nuevo) {
  if (el.nodeType !== Node.ELEMENT_NODE) { if (el.data !== nuevo.data) el.data = nuevo.data; return; }
  if (el.nodeName === 'IMG' && el.getAttribute('src') === nuevo.getAttribute('src')) return;
  for (const { name } of [...el.attributes]) if (!nuevo.hasAttribute(name)) el.removeAttribute(name);
  for (const { name, value } of nuevo.attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  if (el.nodeName === 'INPUT') el.checked = nuevo.checked;  // (lo que se tildó a mano no sigue al atributo)
  igualarHijos(el, nuevo);
}

function igualarHijos(el, nuevo) {
  const hay = [...el.childNodes], van = [...nuevo.childNodes];
  van.forEach((n, i) => {
    if (!hay[i]) el.append(n);
    else if (hay[i].nodeName !== n.nodeName) hay[i].replaceWith(n);
    else igualar(hay[i], n);
  });
  for (const sobra of hay.slice(van.length)) sobra.remove();
}
