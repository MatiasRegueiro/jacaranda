'use strict';

// Las fotos que no cargan: el aviso la cambió, el portal la borró o no la quiere dar (Mercado Libre, de a ratos, rechaza
// las suyas). En las tarjetas se pasa sola a la siguiente y, si no anda ninguna, a las de los otros portales donde está el
// mismo departamento. Recién si no queda ninguna dice "Foto no disponible".

const FOTOS = { mal: new Set(), servidores: new Map(), pedidas: new WeakSet() };  // pedidas: de qué departamentos ya se buscaron en los otros portales

function contarFoto(img, anda) {
  const url = safeImg(img.src);
  if (!url) return;
  const host = new URL(url).host, c = FOTOS.servidores.get(host) || { bien: 0, mal: 0 };
  c[anda ? 'bien' : 'mal']++;
  FOTOS.servidores.set(host, c);
  if (anda) FOTOS.mal.delete(url); else FOTOS.mal.add(url);
}

// ¿Vale la pena mostrarla? No si ya falló, ni si es de un servidor que falla más de lo que anda
function fotoAnda(p) {
  const url = safeImg(p);
  if (!url || FOTOS.mal.has(url)) return false;
  const c = FOTOS.servidores.get(new URL(url).host);
  return !c || c.mal < 3 || c.mal <= c.bien;
}
const lasQueAndan = fotos => { const andan = fotos.filter(fotoAnda); return andan.length ? andan : fotos; };

// Deja en x.ph las fotos que se pueden mostrar (false si no queda ninguna)
async function otrasFotos(x) {
  const quedan = () => (x.ph || []).filter(p => !FOTOS.mal.has(safeImg(p)));
  let fotos = quedan();
  if (!fotos.some(fotoAnda) && x.s.length > 1 && !FOTOS.pedidas.has(x)) {
    FOTOS.pedidas.add(x);
    const otras = fotosDe(x, await J().ficha(x.id).catch(() => [])).filter(fotoAnda);
    fotos = otras.length ? otras.slice(0, 4) : quedan();
  }
  if (fotos.length) x.ph = fotos;
  return fotos.length > 0;
}

async function alFallarFoto(img) {
  contarFoto(img, false);
  if (img.closest('.d-fotos')) { img.classList.add('broken'); arreglarGaleria(); return; }
  const tarjeta = img.closest('.card'), x = S.byId?.get(img.dataset.de || tarjeta?.dataset.id);
  if (!x) { img.classList.add('broken'); return; }
  img.classList.add('buscando');
  const url = img.src, hay = await otrasFotos(x);
  if (!img.isConnected || img.src !== url) return;  // (mientras tanto se pasó a otra)
  if (!hay) { img.classList.replace('buscando', 'broken'); return; }
  if (tarjeta) redibujarTarjeta(tarjeta, x); else img.src = safeImg(x.ph[0]);
}

function alCargarFoto(img) {
  contarFoto(img, true);
  img.classList.remove('broken', 'buscando');
}

// En la ficha, las que no cargan se sacan (con las fotos en grande abiertas, al cerrarlas)
const arreglarGaleria = debounce(() => {
  const galeria = $('#ficha .d-gallery'), antes = detailHTML.photos || [], andan = lasQueAndan(antes);
  if (!galeria || $('.lightbox') || andan.length === antes.length) return;
  detailHTML.photos = andan;
  actualizarEste(galeria, galeriaHTML(andan));
}, 60);

// Los eventos de error y de carga de las imágenes no suben: se escuchan en la captura
document.addEventListener('error', e => { if (e.target instanceof HTMLImageElement) alFallarFoto(e.target); }, true);
document.addEventListener('load', e => { if (e.target instanceof HTMLImageElement) alCargarFoto(e.target); }, true);
