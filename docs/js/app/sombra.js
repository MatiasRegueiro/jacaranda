'use strict';

// Sol y sombra en el mapa de la ficha: la sombra que hacen los edificios en el piso, a la hora y en la época que se
// elija. Se calcula acá, con la posición del sol y la altura de cada edificio de la Ciudad (Tejido Urbano, datos hasta
// 2021; la búsqueda lo pasa a una grilla de 2 m por lado: ver alturas.py).

const SOMBRA = {
  metros: 2,     // por celda
  radio: 90,     // celdas a la redonda que se ven (180 m)
  alcance: 160,  // y celdas más allá donde se buscan edificios altos (otros 320 m)
};
const EPOCAS = [['hoy', 'Hoy'], ['invierno', 'Invierno'], ['verano', 'Verano']];
const diaDelAnio = d => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);
const DIA_EPOCA = { hoy: () => diaDelAnio(new Date()), invierno: () => 172, verano: () => 355 };  // 21 de junio y 21 de diciembre

// Dónde está el sol: { altura, azimut } en radianes (azimut desde el norte, hacia el este). hora: la del reloj acá (UTC−3)
function sol(lat, lng, dia, hora) {
  const rad = Math.PI / 180, b = 2 * Math.PI * (dia - 81) / 364;
  const corrige = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);  // ecuación del tiempo, en minutos
  const decl = 23.45 * rad * Math.sin(2 * Math.PI * (284 + dia) / 365), h = 15 * rad * (hora + (4 * (lng + 45) + corrige) / 60 - 12), f = lat * rad;
  return {
    altura: Math.asin(Math.sin(f) * Math.sin(decl) + Math.cos(f) * Math.cos(decl) * Math.cos(h)),
    azimut: Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(f) - Math.tan(decl) * Math.cos(f)) + Math.PI,
  };
}

// Qué celdas del piso están a la sombra: 0 sol, 1 sombra, 2 edificio. alturas: grilla de n × n (fila 0 = norte), en
// metros; se miran las del medio (radio a cada lado). Desde cada una se camina hacia el sol hasta que un edificio lo tapa.
function sombras(alturas, n, radio, { altura, azimut }, metros = SOMBRA.metros) {
  const lado = 2 * radio + 1, medio = (n - 1) / 2, out = new Uint8Array(lado * lado);
  const dx = Math.sin(azimut), dy = -Math.cos(azimut), sube = Math.tan(altura) * metros;
  let techo = 0;
  for (const a of alturas) if (a > techo) techo = a;
  const pasos = Math.min(medio - radio, Math.ceil(techo / sube));
  for (let f = 0; f < lado; f++) {
    for (let c = 0; c < lado; c++) {
      const x = medio - radio + c, y = medio - radio + f, i = f * lado + c;
      if (alturas[y * n + x]) { out[i] = 2; continue; }
      for (let p = 1; p <= pasos; p++) {
        if (alturas[Math.round(y + dy * p) * n + Math.round(x + dx * p)] > p * sube) { out[i] = 1; break; }
      }
    }
  }
  return out;
}

// Las alturas alrededor de un punto: una grilla de n × n armada con las celdas publicadas, o null si no hay datos
async function alturasDe(x) {
  const g = (await envData()).alturas;
  if (!g?.celdas?.length) return null;
  const medio = SOMBRA.radio + SOMBRA.alcance, n = 2 * medio + 1, c0 = Math.floor((x.lo - g.lon0) / g.dlon) - medio, f0 = Math.floor((g.lat1 - x.la) / g.dlat) - medio;
  const hay = new Set(g.celdas), alturas = new Uint8Array(n * n), pedidos = [];
  for (let cx = Math.floor(c0 / g.lado); cx * g.lado < c0 + n; cx++) {
    for (let cy = Math.floor(f0 / g.lado); cy * g.lado < f0 + n; cy++) {
      if (!hay.has(`${cx}_${cy}`)) continue;
      pedidos.push(J().alturas(`${cx}_${cy}`).then(datos => {
        for (let f = Math.max(0, cy * g.lado - f0); f < Math.min(n, (cy + 1) * g.lado - f0); f++) {
          const desde = Math.max(0, cx * g.lado - c0), hasta = Math.min(n, (cx + 1) * g.lado - c0), fila = (f + f0 - cy * g.lado) * g.lado;
          alturas.set(datos.subarray(fila + desde + c0 - cx * g.lado, fila + hasta + c0 - cx * g.lado), f * n + desde);
        }
      }));
    }
  }
  if (!pedidos.length) return null;
  await Promise.all(pedidos);
  const r = SOMBRA.radio, o = g.lon0 + (c0 + medio - r) * g.dlon, e = o + (2 * r + 1) * g.dlon, no = g.lat1 - (f0 + medio - r) * g.dlat, s = no - (2 * r + 1) * g.dlat;
  return { alturas, n, esquinas: [[o, no], [e, no], [e, s], [o, s]] };
}

// ----------------------------------------------------------------------------
// En la ficha
// ----------------------------------------------------------------------------
const horaTxt = h => { const min = Math.round(h * 60); return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`; };
const UN_DIA = 7000;  // lo que tarda «Ver pasar el día», en milisegundos

async function iniciarSombra(x, mapa) {
  const datos = await alturasDe(x).catch(() => null), caja = $('#sombraCaja');
  if (!datos || !caja || S.fichaMapa !== mapa) return;
  const ahora = new Date(), estado = { epoca: 'hoy', hora: Math.min(18, Math.max(8, ahora.getHours() + Math.round(ahora.getMinutes() / 15) / 4)) };
  caja.hidden = false;
  caja.innerHTML = `<button type="button" class="capa" id="sombraBtn" aria-pressed="false">${icono('sol')}Sol y sombra</button>
    <div class="sombra-ctrl" hidden>
      <div class="radios" role="radiogroup" aria-label="Época del año">${EPOCAS.map(([v, t]) => `<label><input type="radio" name="epoca" value="${v}"${v === estado.epoca ? ' checked' : ''}><span class="chip">${t}</span></label>`).join('')}</div>
      <label class="sombra-hora"><span>A las <b></b></span><input type="range" min="7" max="20" step="0.25" value="${estado.hora}" aria-label="Hora"></label>
      ${MENOS_MOVIMIENTO.matches ? '' : '<button type="button" class="ghost small" id="sombraDia">Ver pasar el día</button>'}
      <p class="hint">La sombra de los edificios en el piso (no en tu ventana), con las alturas que midió la Ciudad hasta 2021: los más nuevos no están.</p>
    </div>`;
  const boton = $('#sombraBtn'), ctrl = $('.sombra-ctrl', caja), rango = $('input[type=range]', caja), letrero = $('.sombra-hora b', caja);
  const dibujar = () => {
    const s = sol(x.la, x.lo, DIA_EPOCA[estado.epoca](), estado.hora), deNoche = s.altura < 0.05;
    letrero.textContent = `${horaTxt(estado.hora)}${deNoche ? ' (sin sol)' : ''}`;
    rango.setAttribute('aria-valuetext', letrero.textContent);
    const lado = 2 * SOMBRA.radio + 1, celdas = sombras(datos.alturas, datos.n, SOMBRA.radio, deNoche ? { altura: 0.05, azimut: s.azimut } : s), img = new ImageData(lado, lado);
    celdas.forEach((v, i) => { const [r, g, b, a] = v === 2 ? [110, 118, 114, 130] : v || deNoche ? [20, 28, 60, 130] : [255, 205, 60, 40]; img.data.set([r, g, b, a], 4 * i); });
    mapa.poner({ sombra: { type: 'image', coordinates: datos.esquinas } }, [{ id: 'sombra', source: 'sombra', type: 'raster', debajo: true, paint: { 'raster-fade-duration': 0 } }]);
    mapa.map.getSource('sombra').updateImage({ image: img });
  };
  // De que sale a que se pone el sol (dentro de las horas que se pueden elegir), unas veces por segundo
  const pasar = $('#sombraDia', caja);
  let corre = 0;
  const parar = () => { corre++; rango.step = 0.25; if (pasar) pasar.textContent = 'Ver pasar el día'; };
  pasar?.addEventListener('click', () => {
    if (pasar.textContent === 'Pausa') { parar(); return; }
    const deDia = h => sol(x.la, x.lo, DIA_EPOCA[estado.epoca](), h).altura >= 0.05, turno = ++corre;
    let sale = 7, pone = 20;
    while (!deDia(sale)) sale += 0.05;
    while (!deDia(pone)) pone -= 0.05;
    const desde = estado.hora >= pone - 0.1 || estado.hora < sale ? sale : estado.hora;  // (si estaba a mitad del día, sigue de ahí)
    const inicio = performance.now() - (desde - sale) / (pone - sale) * UN_DIA;
    rango.step = 'any';
    pasar.textContent = 'Pausa';
    const cuadro = ahora => {
      if (turno !== corre) return;
      if (!pasar.isConnected || S.fichaMapa !== mapa) { parar(); return; }  // (se cerró la ficha)
      estado.hora = Math.min(pone, sale + (pone - sale) * Math.max(0, ahora - inicio) / UN_DIA);
      rango.value = estado.hora;
      dibujar();
      if (estado.hora >= pone) parar(); else requestAnimationFrame(cuadro);
    };
    requestAnimationFrame(cuadro);
  });
  boton.addEventListener('click', () => {
    parar();
    const on = ctrl.hidden;
    ctrl.hidden = !on;
    boton.setAttribute('aria-pressed', on);
    if (on) { dibujar(); mapa.ir([x.lo, x.la], 16.6); } else mapa.sacar(['sombra'], ['sombra']);
  });
  caja.addEventListener('input', e => {
    if (e.target === rango) { parar(); estado.hora = Number(rango.value); } else estado.epoca = e.target.value;
    dibujar();
  });
}
