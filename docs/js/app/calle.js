'use strict';

// Street View: ver la calle como si estuvieras ahí. Lo abre Google en otra pestaña (adentro de la página pide una clave
// con una cuenta de facturación). Muestra la foto más cercana al lugar que se le pasa.

const calleUrl = (la, lo) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${Number(la).toFixed(6)},${Number(lo).toFixed(6)}`;
const linkCalle = x => (hasSpot(x) ? `<a class="link" href="${esc(calleUrl(x.la, x.lo))}" target="_blank" rel="noopener noreferrer">Ver la calle</a>` : '');

// El muñequito, arriba de los botones para acercar: se toca y después se elige un lugar del mapa
class BotonCalle {
  constructor(mapa) { this.mapa = mapa; }

  onAdd() {
    this.caja = Object.assign(document.createElement('div'), { className: 'maplibregl-ctrl maplibregl-ctrl-group' });
    this.caja.innerHTML = `<button type="button" class="ver-calle" title="Ver la calle en Street View" aria-label="Ver la calle en Street View" aria-pressed="false">${icono('persona')}</button>`;
    $('button', this.caja).addEventListener('click', () => (this.aviso ? this.terminar() : this.empezar()));
    return this.caja;
  }

  onRemove() { this.terminar(); this.caja.remove(); }

  empezar() {
    if ($('#zonaAviso')) return;  // (está dibujando una zona)
    this.aviso = Object.assign(document.createElement('div'), { id: 'zonaAviso', className: 'zona-aviso' });
    this.aviso.setAttribute('role', 'status');
    this.aviso.innerHTML = 'Tocá un lugar y lo ves en Street View <button type="button" class="link">Cancelar</button>';
    $('.mapwrap').append(this.aviso);
    $('button', this.aviso).addEventListener('click', () => this.terminar());
    this.tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); this.terminar(); } };
    document.addEventListener('keydown', this.tecla, true);
    $('button', this.caja).setAttribute('aria-pressed', 'true');
    this.mapa.ventana(null);
    this.mapa.map.getCanvas().style.cursor = 'crosshair';
    this.mapa.eligiendo = ({ lng, lat }) => {
      this.terminar();
      Object.assign(document.createElement('a'), { href: calleUrl(lat, lng), target: '_blank', rel: 'noopener noreferrer' }).click();
    };
  }

  terminar() {
    if (!this.aviso) return;
    this.aviso.remove();
    this.aviso = this.mapa.eligiendo = null;
    document.removeEventListener('keydown', this.tecla, true);
    $('button', this.caja).setAttribute('aria-pressed', 'false');
    this.mapa.map.getCanvas().style.cursor = '';
  }
}
