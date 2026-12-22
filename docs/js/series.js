'use strict';
// El precio del m² por barrio a lo largo del tiempo: las series trimestrales del IDECBA y, con la sesión, el promedio de
// cada día de los avisos de Jacarandá. Lo usan la página /precios/evolucion/ y el detalle de un departamento.

// seg: qué departamentos ("2u": 2 ambientes usados; "1e": 1 ambiente a estrenar); mios: los barrios de tu búsqueda
const EV = { data: null, seg: '2u', mios: [] };

// "usados de 1 ambiente", "a estrenar de 2 ambientes": siempre después de "departamentos"
const evSegName = seg => `${seg[1] === 'e' ? 'a estrenar' : 'usados'} de ${seg[0]} ${seg[0] === '1' ? 'ambiente' : 'ambientes'}`;
const qName = q => { const [y, n] = q.split('-'); return `${n}º trimestre de ${y}`; };
const evPct = (v, w) => (v == null || !w ? null : (v / w - 1) * 100);

// Con la sesión, los de la última búsqueda; si no, los publicados con la página (los del instituto)
function loadEvol() {
  EV.pedido ||= (async () => {
    const propios = await window.Jacaranda?.datos?.evolucion().catch(() => null);
    const publicos = propios?.oficial?.series ? null : await fetch(`${SITIO}datos/m2-historia.json`).then(r => r.json()).catch(() => ({}));
    EV.data = { oficial: publicos ?? propios.oficial, propio: propios?.propio || {} };
    return EV.data;
  })();
  return EV.pedido;
}

const evSeries = (seg = EV.seg) => EV.data?.oficial?.series?.[seg] || null;
const evOwn = (seg = EV.seg) => EV.data?.propio?.[seg] || {};

// Último valor de una serie y los cambios a 1, 5 y 10 años (sobre el mismo trimestre).
function evStats(vals) {
  if (!vals) return null;
  let i = vals.length - 1;
  while (i >= 0 && vals[i] == null) i--;
  if (i < 0) return null;
  const back = k => evPct(vals[i], vals[i - k]);
  return { i, v: vals[i], y1: back(4), y5: back(20), y10: back(40) };
}
