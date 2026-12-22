'use strict';

// Varias pestañas a la vez (por ejemplo, una ficha en otra pestaña): lo que se marca, se abre o se compara en una se ve
// en las demás, y ninguna pisa los filtros que guardó otra. A GitHub lo sube la pestaña donde se hizo el cambio.
// guardado: cada parte del estado como quedó la última vez; otra: el estado que guardó después otra pestaña.
const PESTANIAS = { canal: null, guardado: {}, otra: null };

function avisar(cambio) { PESTANIAS.canal?.postMessage({ perfil: S.profile, ...cambio }); }

const recordarEstado = () => { PESTANIAS.guardado = Object.fromEntries(Object.entries(S.state).map(([k, v]) => [k, JSON.stringify(v)])); };

// Guarda los filtros y cómo está la pantalla (js/datos.js lo sube a GitHub unos segundos después). Si otra pestaña guardó después, sobre lo de ella va solo lo que cambió acá.
function saveState() {
  const cambio = Object.entries(S.state).filter(([k, v]) => JSON.stringify(v) !== PESTANIAS.guardado[k]);
  const estado = JSON.parse(JSON.stringify(PESTANIAS.otra ? { ...PESTANIAS.otra, ...Object.fromEntries(cambio) } : S.state));
  recordarEstado();
  if (PESTANIAS.otra) PESTANIAS.otra = estado;
  J().guardarEstado(S.profile, estado);
  avisar({ estado });
}

function recibir({ perfil, estado, marcas, vistos, visto }) {
  if (perfil !== S.profile) return;
  const ids = new Set();
  if (estado) {
    PESTANIAS.otra = estado;
    for (const id of new Set([...S.state.compare, ...estado.compare])) if (S.state.compare.includes(id) !== estado.compare.includes(id)) ids.add(id);
    S.state.compare = [...estado.compare];
    PESTANIAS.guardado.compare = JSON.stringify(estado.compare);
    renderCompareBar();
  }
  if (marcas) {
    Object.assign(S.marks, marcas);
    for (const uid in marcas) ids.add(S.byUid.get(uid)?.id);
    S.favN = null;
    renderQuick();
    if (S.favView) refresh(true);
  }
  if (vistos) {
    for (const u of vistos) { if (visto) S.seen.add(u); else S.seen.delete(u); }
    ids.add(vistos[0]);
  }
  for (const id of ids) if (id) rerenderCard(id);
  if (ids.has(S.selected) && $('#drawerBody .d-actions')) $('#drawerBody .d-actions').outerHTML = detailActions(S.byId.get(S.selected));
  if (marcas || vistos) redrawPoints();
}

function initPestanias() {
  if (!('BroadcastChannel' in window)) return;
  PESTANIAS.canal = new BroadcastChannel('jacaranda');
  PESTANIAS.canal.onmessage = e => recibir(e.data);
}
