'use strict';
// Ayuda (contenido y tabla de precios por barrio) y recorrido de bienvenida.
// Usa las utilidades y el estado de app/*.js ($, esc, fmt, S, openModal…), que se cargan después pero antes de usarse.

// ----------------------------------------------------------------------------
// Ayuda
// ----------------------------------------------------------------------------
// Pestañas, agrupadas por tema: [título del grupo, [[id, título], …]]
const HELP_GROUPS = [
  ['Usar Jacarandá', [['uso', 'Los filtros'], ['orden', 'El orden de la lista'], ['lista', 'La lista y el mapa'], ['marcas', 'Favoritos y perfiles'], ['novedades', 'Buscar novedades']]],
  ['Precios', [['m2', 'Precio del m²'], ['evol', 'El m² en el tiempo']]],
  ['Comprar y vender', [['gastos', 'Gastos de compra'], ['venta', 'Gastos de venta'], ['credito', 'Crédito hipotecario'], ['visita', 'Antes de comprar']]],
  ['La zona', [['comunas', 'Barrios y comunas'], ['luz', 'Luz, orientación y ruido'], ['entorno', 'El entorno']]],
  ['Referencia', [['glosario', 'Palabras de los avisos']]],
];

// Fechas de los datos que se cargan a mano: "noviembre de 2026", "1 de noviembre de 2026" o "2026-12-20"
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function dataDate(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(?:(\d{1,2}) de )?([a-zá-ú]+) de (\d{4})$/.exec(t);
  const mes = m ? MESES.indexOf(m[2].replace('setiembre', 'septiembre')) : -1;
  // sin día: el último del mes (el dato vale para todo ese mes)
  return mes < 0 ? null : m[1] ? new Date(Number(m[3]), mes, Number(m[1])) : new Date(Number(m[3]), mes + 1, 0);
}
// Si un dato cargado a mano ya tiene más de tantos días, un aviso para revisarlo ('' si está al día)
function staleHTML(text, dias = 45, now = new Date()) {
  const d = dataDate(text);
  if (!d || (now - d) / 86400000 <= dias) return '';
  return ` <span class="stale">Tiene más de ${dias} días: puede haber cambiado.</span>`;
}
// Cuándo se revisaron por última vez los valores de los gastos de compra y de venta
const GASTOS_REVISADO = '2026-12-20';

const median = arr => {
  const a = arr.filter(v => v != null && isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const usd = v => (v == null ? '<span class="dim">—</span>' : 'USD ' + fmt(v));
const dec = v => String(v).replace('.', ',');
const checklist = items => `<ul class="check">${items.map(t => `<li><label><input type="checkbox"><span>${t}</span></label></li>`).join('')}</ul>`;
const helpLink = (id, text) => `<button class="link" data-help="${id}">${text}</button>`;

const helpUso = () => `
    <h3>Marcar lo que buscás</h3>
    <p>Cada opción de los filtros se toca varias veces y va cambiando:</p>
    <ul class="steps">
      <li><span class="chip s2 demo">obligatoria</span> 1 toque: solo aparecen los que la tienen.</li>
      <li><span class="chip s1 demo">deseable</span> 2 toques: no saca a ninguno, pero los que la tienen suben en la lista.</li>
      <li><span class="chip s-1 demo">excluida</span> 3 toques: saca a los que la tienen.</li>
      <li>4 toques (o clic derecho): vuelve a como estaba.</li>
    </ul>
    <p>Las opciones obligatorias del mismo tipo se suman: con Palermo y Colegiales ves los de cualquiera de los dos. Las de tipos distintos se combinan: Palermo y Balcón muestra los de Palermo que tienen balcón.</p>
    <p>En <b>Ubicación</b>, barrios, zonas y comunas se suman entre sí, y los deseables también: con Palermo obligatorio y Barrio Norte deseable ves los de los dos, y los de Barrio Norte van más arriba.</p>
    <p>Cada sección de los filtros se pliega y se despliega tocando su título. Arriba de la lista aparece todo lo que filtraste; con la × sacás cada cosa. “Limpiar” saca todos los filtros, pero mantiene tu precio máximo y lo que guardaste en Mis filtros.</p>
    <h3>Asistente y Mis filtros</h3>
    <p><b>✦ Asistente</b> (arriba de los filtros) arma la búsqueda paso a paso, en el mismo orden que el panel: precio, ubicación, tamaño, antigüedad, características, entorno, publicación y portales, y tus marcas. Podés saltear los pasos que no te importen. Arranca con los filtros que tenés puestos y, si salís sin terminar, no cambia nada.</p>
    <p><b>Mis filtros</b> (al lado) guarda los filtros de ahora con un nombre, para volver a ellos con un clic después de probar otras cosas. Podés tener varios (por ejemplo, uno por zona) y, en el mismo menú, cambiarles el nombre (✎), guardar en uno los filtros de ahora (↻) o borrarlo (×). Cuando estás usando uno, el botón muestra su nombre.</p>
    <h3>Cuando un aviso no informa un dato</h3>
    <p>Si marcás algo como obligatorio (por ejemplo, “A estrenar”) y el aviso no dice nada sobre eso, <b>no aparece</b>: no se sabe si cumple. Si preferís verlos igual, activalo en <b>Filtros → Mis marcas y otras opciones</b>. En el detalle de cada departamento, lo que falta figura como “Sin dato”.</p>
    <p><button class="ghost small" data-tour>Ver el recorrido de bienvenida</button></p>`;

const helpLista = () => `
    <h3>Colores de la lista y el mapa</h3>
    <ul class="legend-list">
      <li><i class="dot d-base"></i><b>Departamento</b> sin ninguna de las marcas de abajo.</li>
      <li><i class="dot d-new"></i><b>Nuevo:</b> apareció en los últimos 3 días, se publicó hace poco (cuando el portal dice la fecha) y todavía no lo abriste. Que otro portal publique un departamento que ya estaba no lo hace nuevo. El atajo “Nuevos”, arriba de la lista, muestra solo estos.</li>
      <li><i class="dot d-drop"></i><b>Bajó de precio</b> desde que Jacarandá lo vio por primera vez.</li>
      <li><i class="dot d-fav"></i><b>Favorito.</b></li>
      <li><i class="dot d-seen"></i><b>Ya lo viste:</b> abriste su detalle alguna vez.</li>
      <li><i class="dot d-hot"></i><b>El que estás mirando:</b> el que tenés abierto o sobre el que pasás el mouse, en la lista o en el mapa.</li>
      <li><i class="dot d-stack"></i><b>Varios en el mismo lugar</b> (un punto con un aro): un edificio con varias unidades publicadas. Al tocarlo se listan todas, de la más barata a la más cara.</li>
      <li><span class="fl"><span class="desc">Borde punteado</span></span> la característica solo aparece mencionada en la descripción, así que puede no ser exacta.</li>
    </ul>
    <h3>Avisos para mirar con cuidado</h3>
    <ul class="steps">
      <li><span class="flag odd demo">Revisar datos</span> algo del aviso no cierra: un precio por m² muy lejos del de otros parecidos, más dormitorios que ambientes, expensas imposibles o un título que dice “alquiler”. Pasá el mouse por encima o abrí el detalle para ver qué es. Se pueden ocultar en <b>Filtros → Mis marcas y otras opciones</b>.</li>
      <li><b>Reservado o vendido:</b> el aviso lo dice en el título o en la descripción, pero sigue publicado. Conviene preguntar antes de ir. Se pueden ocultar (o ver solo esos) en <b>Filtros → Publicación y portales</b>.</li>
      <li><b>“Es solo el anticipo”:</b> algunos avisos (sobre todo de pozos o con financiación en cuotas) publican el anticipo como si fuera el precio (por ejemplo, “u$s 110.000 + 24 cuotas de u$s 5.400”, aunque no diga “anticipo”). Si la descripción dice el total, o el precio de esa unidad en una lista de unidades (“UF 7 - u$s 220.000 - 74 m²”), Jacarandá muestra ese; si dice el porcentaje o las cuotas, lo calcula (con “≈” adelante y la opción más barata). Abajo del precio aclara el anticipo y las cuotas. Si no dice nada, para los filtros y el orden cuenta como “precio a consultar”. Y si un pozo pide menos de la mitad por m² de lo común en su barrio, se marca como “puede ser solo el anticipo” (entre los datos para revisar).</li>
      <li><b>“¿En pozo?”:</b> el aviso dice “a estrenar”, pero la descripción habla de pozo, preventa, una entrega o un inicio de obra futuros, o cuotas que se ajustan por el costo de la construcción (CAC). Para sacarlos, en <b>Filtros → Antigüedad</b> marcá “A estrenar, pero parece pozo” como excluida.</li>
      <li><b>Precios en pesos:</b> se pasan a dólares con el dólar MEP del día de la búsqueda.</li>
    </ul>
    <h3>El mapa</h3>
    <p>El botón <b>Capas</b> (arriba a la derecha del mapa) cambia el mapa de fondo (calles, gris o satélite) y muestra los límites de barrios, partidos y comunas, las zonas inundables, el ruido y los boliches. Si el mapa de calles de OpenStreetMap no responde, Jacarandá pasa solo al de Esri. “Solo lo que se ve en el mapa” deja en la lista únicamente lo que entra en la parte del mapa que estás mirando.</p>
    <p>Cada departamento va donde lo ubica el portal. Si el portal no trae el punto, o cae fuera de la zona (en el río, en otra ciudad), o es un punto genérico que usa para muchos avisos, o queda lejos del barrio que dice el mismo aviso, Jacarandá lo ubica por la dirección (con el mapa oficial de la Ciudad o el servicio nacional de direcciones). Esos dicen “ubicación aproximada”; si la dirección no se encuentra, “sin ubicación en el mapa”.</p>
    <p>En el detalle de cada departamento hay un mapa chico de la zona y el botón “Ver en el mapa grande”.</p>
    <h3>Paneles</h3>
    <p>Arrastrá los bordes entre los filtros, la lista y el mapa para cambiar su ancho; con doble clic sobre un borde vuelve al ancho original. La flecha junto a “Filtros” oculta ese panel: para volver a verlo, tocá “Filtros” arriba de la lista (o arriba del mapa, si estás viendo solo el mapa). En la vista de solo mapa, los botones de arriba del mapa te devuelven a la lista.</p>`;

function helpMarcas() {
  return `
    <h3>Favoritos</h3>
    <p>El corazón en la foto guarda el departamento en <b>Favoritos</b>. El botón <b>♥ Favoritos</b> de arriba muestra solo tus favoritos, sin aplicar los filtros (los que no los cumplen dicen “Fuera de tus filtros”); para volver a la lista, tocalo de nuevo. Los favoritos que dejan de publicarse siguen ahí, marcados como “Ya no está publicado”.</p>
    <p>Desde ahí se pueden <b>descargar para comparar</b>: <b>Excel</b> arma una planilla con todos los datos de cada uno (precio, expensas, superficie, características, equipamiento, entorno, tus notas y el enlace al aviso), con las columnas agrupadas por tema y filtros para ordenar; <b>PDF</b> arma una tabla y una ficha con foto de cada uno, para imprimir o guardar como PDF (en la ventana de impresión, “Guardar como PDF”).</p>
    <h3>Favoritos de Zonaprop</h3>
    <p>Los departamentos que guardás en tu cuenta de Zonaprop pueden pasar solos a tus favoritos de Jacarandá. Cada perfil conecta su propia cuenta, una vez, en <b>Ajustes → Favoritos de Zonaprop</b>: escribís tu email y tu contraseña de Zonaprop y tocás <b>Conectar</b>. Se cifran en tu navegador con una clave que solo tiene la PC de casa, y la PC los guarda en el Administrador de credenciales de Windows (ni GitHub ni Jacarandá pueden leerlos); así, cuando la sesión de Zonaprop vence, la PC vuelve a entrar sola. Si entrás a Zonaprop con Google o Facebook, tocá <b>Conectá desde la PC de casa</b>: se abre Chrome en esa PC y entrás ahí (de esa forma, cuando la sesión vence hay que volver a entrar).</p>
    <p>Desde entonces, la PC lee tus favoritos cada hora, al empezar cada búsqueda y cuando abrís Jacarandá (si hace más de media hora que no se leen; tarda unos 30 segundos). Los nuevos se marcan con ♥ y, si sacás uno en Zonaprop, se saca de Jacarandá (el departamento entero, también si estaba en otro portal). Los que Jacarandá no tenía (de otro barrio o fuera del rango de precios) se suman en la próxima búsqueda. En <b>Favoritos</b> se ve de cuándo es la última lectura, con <b>Leer ahora</b>.</p>
    <p>Es en un solo sentido: lo que marcás o desmarcás en Jacarandá no cambia Zonaprop, y si sacás acá uno que sigue guardado allá, no vuelve. Los emprendimientos enteros no pasan (en Jacarandá están sus unidades: guardá en Zonaprop la que te interesa). Mientras la PC trabaja, en Ajustes se ve en qué paso va. Si la sesión vence y la PC no puede volver a entrar (por ejemplo, porque cambiaste la contraseña), no se cambia nada y se avisa para volver a conectar. <b>Desconectar</b> borra de la PC la sesión, el email y la contraseña.</p>
    <h3>Notas, visitas y descartados</h3>
    <p>En el detalle de cada departamento podés anotar cosas, marcar si ya lo contactaste o lo visitaste y descartarlo. Los descartados dejan de aparecer; para volver a verlos, andá a <b>Filtros → Mis marcas y otras opciones</b>.</p>
    <p>“Comparar” junta hasta 4 departamentos en una tabla.</p>
    <h3>Ya lo viste</h3>
    <p>Los departamentos que abrís quedan marcados como “Ya lo viste” (se recuerda en cada navegador). Para sacar la marca, tocá la × de “Ya lo viste” en la foto o “Marcar como no visto” en el detalle. En <b>Ajustes</b> podés desmarcarlos todos.</p>
    <h3>Personas</h3>
    <p>Cada persona entra con su nombre y su contraseña y tiene sus propios filtros, favoritos, notas y marcas. Los cambios se guardan solos en unos segundos y se ven desde cualquier compu o celular donde entres.</p>
    <p>Quien administra Jacarandá suma o borra personas (y sus perfiles) en <b>Ajustes → Personas</b>. Para cambiar tu contraseña o salir: <b>Ajustes → Tu cuenta</b>.</p>`;
}

const helpNovedades = () => `
    <h3>Cómo busca</h3>
    <p>“Buscar novedades” revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre en los 48 barrios de la Ciudad${S.meta.partidos?.length ? ` y en ${esc(listY(S.meta.partidos))} (Cabaprop es solo de la Ciudad)` : ''}, en el rango de precios que elegiste en <b>Ajustes</b> (por ejemplo, de USD 55.000 a USD 115.000; el mínimo es opcional). Busca la PC de casa, con Chrome y sin mostrar la ventana (los portales no dejan buscar desde los servidores de GitHub): tiene que estar prendida y, si no lo está, la búsqueda espera hasta 24 horas y arranca sola cuando se prende. Mientras busca podés seguir usando la página, desde cualquier compu o celular.</p>
    <p>Si un portal pide confirmar que no sos un robot, en la PC de casa aparece la ventana de Chrome para tildar la casilla; si nadie la tilda, ese portal queda para la próxima búsqueda.</p>
    <p>Para ir rápido y que los portales no frenen las consultas, en Zonaprop y Argenprop lee cada listado solo hasta donde empiezan los avisos que ya conoce. Primero baja las fichas de los avisos nuevos; las de los departamentos que ya tienen ficha en otro portal las completa de a poco, en cada búsqueda.</p>
    <p>Al terminar dice cuántos departamentos nuevos hay y cuántos bajaron de precio. Cada departamento se cuenta una vez, aunque esté en varios portales o se haya publicado varias veces en el mismo (abajo de la tarjeta figura, por ejemplo, “Zonaprop 1” y “Zonaprop 2”).</p>
    <h3>Cuándo dos avisos son el mismo departamento</h3>
    <ul class="steps">
      <li>Están en la misma cuadra o a menos de 150 m, y piden casi lo mismo (menos de 6 % de diferencia).</li>
      <li>No se contradicen: mismos ambientes y dormitorios, superficie parecida, y la dirección no dice otra unidad (otra UF u otro piso). Un dato distinto suele ser un error de carga (también un dormitorio de diferencia con los mismos ambientes: 4 ambientes con 2 o con 3); varios a la vez, no.</li>
      <li>En el mismo portal, solo si coinciden en todo lo que dicen los dos: es el mismo aviso vuelto a publicar, o una unidad igual del mismo edificio, que para elegir da lo mismo. Si son dos inmobiliarias con precios distintos, se juntan cuando una de ellas publica la misma unidad en otro portal que la une.</li>
      <li>Los emprendimientos de Zonaprop (un aviso con varias unidades: “1, 2 y 3 ambientes”, “desde USD …”) no son un departamento: cada unidad que entra en tu rango de precios aparece aparte, con su precio, sus ambientes, su superficie y sus fotos.</li>
    </ul>
    <h3>Qué cuenta como nuevo</h3>
    <p>Un departamento nuevo apareció en los últimos 3 días, no estaba antes en ningún portal y todavía no lo abriste. No se marcan como nuevos los que ya estaban publicados: los que aparecen la primera vez que se busca en un barrio, los que entran porque ampliaste el rango de precios ni lo que se baja después de “Borrar todo”.</p>
    <h3>Búsqueda completa</h3>
    <p>La primera búsqueda de cada día es completa: lee los listados enteros, así detecta los cambios de precio de los avisos viejos y saca los que ya no están publicados. Si un aviso no aparece pero el barrio casi se leyó entero, abre su ficha para confirmar que se finalizó. Si un barrio no se pudo leer entero, sus avisos quedan como estaban hasta la próxima.</p>
    <h3>En Ajustes</h3>
    <ul class="steps">
      <li>El rango de precios de lo que se busca: desde (opcional) y hasta cuántos dólares.</li>
      <li>La búsqueda automática: que busque sola todos los días a la hora que elijas, sin tener la página abierta (la PC de casa tiene que estar prendida).</li>
      <li>Hacer una búsqueda completa cuando quieras.</li>
      <li><b>Volver a bajar las fichas</b>, si ves fotos o datos viejos; <b>Borrar los que quedan fuera del rango</b>, después de achicarlo (por ejemplo, para quedarte solo con los de USD 55.000 a 115.000), o <b>Borrar todo</b> y bajarlo de nuevo. Los favoritos, los que tienen nota y los perfiles se mantienen.</li>
      <li>Conectar tu cuenta de Zonaprop (cada perfil la suya), para que pasen tus favoritos de allá (ver arriba).</li>
      <li><b>Si algo no anda</b>: un resumen para copiar y mandar a quien te ayuda (qué versión de la página y de los datos ves y los últimos errores; sin contraseñas ni el token).</li>
    </ul>`;

const helpOrden = () => `
    <h3>“Más deseables primero”</h3>
    <p>Las opciones <b>obligatorias</b> y <b>excluidas</b> deciden qué departamentos aparecen. Las <b>deseables</b> no sacan a ninguno: deciden el orden.</p>
    <ol class="steps">
      <li>Primero van los que cumplen una mayor parte de tus deseables. Si marcaste 5 y un departamento tiene 4, está más arriba que uno que tiene 2. Cada tarjeta dice “Tiene 4 de 5 deseables” y muestra cuáles tiene (en violeta) y cuáles no (tachadas).</li>
      <li>Si empatan, va primero el publicado más recientemente (o lo que elijas en “y después”, ver abajo).</li>
      <li>Si siguen empatados, el más barato.</li>
    </ol>
    <p>Si no marcaste ninguna deseable, este orden es igual a “Más nuevos”.</p>
    <h3>Los otros órdenes</h3>
    <ul class="steps">
      <li><b>Más nuevos:</b> los publicados más recientemente.</li>
      <li><b>Menor precio</b> y <b>Mayor precio.</b></li>
      <li><b>Menor precio por m²:</b> útil para encontrar oportunidades; compará con el m² del barrio en ${helpLink('m2', 'Precio del m²')}.</li>
      <li><b>Más grandes (superficie total)</b> o <b>(superficie cubierta)</b>: la total suma balcones, patios y terrazas; la cubierta, solo lo techado. Si un aviso no dice una, se usa la otra.</li>
      <li><b>Mayor baja de precio:</b> los que más bajaron desde que Jacarandá los vio por primera vez.</li>
      <li><b>Más baratos que parecidos:</b> compara el precio por m² de cada departamento con el de otros parecidos: mismo barrio, misma cantidad de ambientes y antigüedad parecida (si no hay al menos 8 así, compara solo por barrio y ambientes, y si tampoco, con todo el barrio). Se usa el valor del medio: la mitad pide menos y la mitad, más. La tarjeta dice “15 % más barato que parecidos” cuando pide al menos un 15 % menos. No cuenta los avisos con datos para revisar ni los anticipos de pozos. Más barato no siempre es una oportunidad: puede necesitar arreglos, ser interno o estar en una cuadra peor.</li>
      <li><b>Más cerca de la dirección:</b> funciona cuando elegiste una dirección en “Cerca de una dirección o lugar”.</li>
    </ul>
    <h3>Combinar dos órdenes</h3>
    <p>Al lado del orden hay un segundo selector, “y después”: ordena los que empatan en el primero. Por ejemplo, “Más deseables primero” y “y después, más grandes (superficie cubierta)” pone arriba los que tienen más deseables y, entre los que tienen la misma cantidad, los más grandes primero. Con órdenes como el precio casi no hay empates, así que el segundo cambia poco.</p>`;

// --- Precio del m² por barrio: informe de mercado (precios-m2.json) + avisos de Jacarandá ---
const M2 = { ref: null, scope: 'mine', sort: 'm2', dir: -1 };

async function loadM2Ref() {
  if (!M2.ref) M2.ref = await fetch('datos/precios-m2.json').then(r => r.json()).catch(() => ({ barrios: [] }));
  return M2.ref;
}

function m2Rows() {
  const mine = new Set([...myBarrios(), ...(S.meta.partidos || [])]);
  const mineStats = {};
  for (const x of S.items) {
    if (!x.b) continue;
    const s = (mineStats[x.b] ||= { m2: [], n: 0 });
    s.n++;
    if (x.m2) s.m2.push(x.m2);
  }
  const rows = new Map();
  for (const r of M2.ref.barrios || []) rows.set(r.barrio, { ...r });
  for (const b of mine) if (!rows.has(b)) rows.set(b, { barrio: b });
  const out = [];
  for (const r of rows.values()) {
    const s = mineStats[r.barrio];
    r.jm2 = s ? median(s.m2) : null;
    r.jn = s ? s.n : 0;
    r.mine = mine.has(r.barrio);
    if (M2.scope === 'mine' && !r.mine) continue;
    out.push(r);
  }
  const k = M2.sort, dir = M2.dir;
  out.sort((a, b) => {
    if (k === 'barrio') return a.barrio.localeCompare(b.barrio, 'es') * dir;
    const va = a[k] ?? null, vb = b[k] ?? null;
    if (va == null || vb == null) return (va == null) - (vb == null);  // sin dato, al final
    return (va - vb) * dir;
  });
  return out;
}

function helpM2() {
  const R = M2.ref, c = R.caba || {};
  const cols = [['barrio', 'Barrio'], ['m2', 'm²', 'USD, mercado'], ['precio', 'Precio típico', 'USD, mercado'], ['p25', 'La mitad entre', 'USD, mercado'],
    ['avisos', 'Avisos', 'mercado'], ['anios2', 'Años de alquiler', '2 amb., mercado'], ['jm2', 'm²', 'USD, tu búsqueda'], ['jn', 'Avisos', 'tu búsqueda']];
  const n = v => (v == null ? '<span class="dim">—</span>' : fmt(v));
  const th = ([k, t, s]) => `<th${M2.sort === k ? ` aria-sort="${M2.dir < 0 ? 'descending' : 'ascending'}"` : ''}${k === 'barrio' ? '' : ' class="num"'}><button data-m2sort="${k}">${t}</button>${s ? `<br><small>${s}</small>` : ''}</th>`;
  const rows = m2Rows().map(r => `<tr class="${r.mine && M2.scope === 'all' ? 'mine' : ''}">
      <th>${esc(r.barrio)}${r.avisos != null && r.avisos < 100 ? ' <small class="dim" title="Menos de 100 avisos: el valor es menos representativo">(pocos datos)</small>' : ''}</th>
      <td class="num">${r.m2 ? fmt(r.m2) : '<span class="dim">no informado</span>'}</td>
      <td class="num">${n(r.precio)}</td>
      <td class="num">${r.p25 ? `${fmt(r.p25)} – ${fmt(r.p75)}` : '<span class="dim">—</span>'}</td>
      <td class="num dim">${n(r.avisos)}</td>
      <td class="num">${r.anios2 ? dec(r.anios2) : '<span class="dim">—</span>'}</td>
      <td class="num">${n(r.jm2)}</td>
      <td class="num dim">${r.jn ? fmt(r.jn) : '—'}</td></tr>`).join('');
  return `
    <p>Cuánto se pide por metro cuadrado en cada barrio, según el informe de mercado de ${esc(R.fuente)} (datos al ${esc(R.fecha)}${staleHTML(R.fecha)}), junto con lo que juntó Jacarandá en tu búsqueda. Para ver cómo cambió con los años, mirá ${helpLink('evol', 'El m² en el tiempo')}.</p>
    <div class="facts">
      <div><b>USD ${fmt(c.m2)}</b><span>el m² en toda la Ciudad (mediana de ${fmt(c.avisos)} avisos)</span></div>
      <div><b>USD ${fmt(c.venta2)}</b><span>precio típico de un 2 ambientes</span></div>
      <div><b>${dec(c.anios2)} años</b><span>de alquiler para pagar un 2 ambientes (rinde ${dec(c.renta2)} % por año)</span></div>
      <div><b>${c.cierre} %</b><span>diferencia típica entre el precio publicado y el de venta</span></div>
    </div>
    <div class="m2-tools">
      <div class="radios">${[['mine', 'Tus barrios'], ['all', 'Toda la Ciudad']].map(([v, l]) => `<label><input type="radio" name="m2scope" value="${v}"${M2.scope === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>
      <span class="hint">Tocá el título de una columna para ordenar.</span>
    </div>
    <div class="cmp-wrap"><table class="ref m2t">
      <thead><tr>${cols.map(th).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <h3>Toda la Ciudad, según los ambientes</h3>
    <table class="ref narrow"><thead><tr><th>Ambientes</th><th class="num">Precio típico</th><th class="num">m²</th></tr></thead>
      <tbody>${(R.por_ambientes || []).map(a => `<tr><th>${a.amb === 1 ? '1 (monoambiente)' : a.amb}</th><td class="num">${usd(a.precio)}</td><td class="num">${usd(a.m2)}</td></tr>`).join('')}</tbody></table>
    <h3>Cómo leer la tabla</h3>
    <ul class="steps">
      <li><b>Mediana:</b> el valor del medio. La mitad de los avisos está por encima y la mitad por debajo; no se distorsiona con avisos muy caros o muy baratos.</li>
      <li><b>La mitad entre:</b> la mitad de los departamentos del barrio se publica entre esos dos precios (en dólares).</li>
      <li><b>Años de alquiler:</b> cuántos años de alquiler de un 2 ambientes hacen falta para pagar lo que cuesta comprarlo. Menos años quiere decir que comprar para alquilar rinde más.</li>
      <li><b>m² en Jacarandá:</b> puede dar distinto que el del mercado porque tu búsqueda tiene un rango de precios. Con un máximo suele dar más bajo: entran más departamentos chicos, usados o en zonas más baratas del barrio.</li>
      <li>Son precios <b>publicados</b>: las ventas se cierran, en mediana, alrededor de un ${c.cierre} % por debajo.</li>
      ${S.meta.partidos?.length ? `<li>El informe es de la Ciudad: de ${esc(listY(S.meta.partidos))} solo está lo de tu búsqueda.</li>` : ''}
      <li>Si un departamento está muy por debajo del m² de su barrio, vale la pena preguntar por qué: estado, piso, ruido, contrafrente interno, deudas o algún problema legal.</li>
    </ul>
    <p class="src">Fuente: <a href="${esc(safeUrl(R.url))}" target="_blank" rel="noopener">${esc(R.fuente)}, ${esc(R.titulo)}</a>.</p>`;
}

function helpComunas() {
  const byC = {};
  for (const [b, c] of Object.entries(S.meta.comunas || {})) (byC[c] ||= []).push(b);
  return `
    <p>La Ciudad se divide en 15 comunas, y cada una agrupa varios barrios oficiales. Jacarandá busca en todos.</p>
    <table class="ref comunas"><tbody>${Object.keys(byC).sort((a, b) => a - b).map(c => `<tr><th>Comuna ${c}</th><td>${byC[c].sort((a, b) => a.localeCompare(b, 'es')).map(esc).join(', ')}</td></tr>`).join('')}</tbody></table>
    <ul class="steps">
      <li><b>Barrio Norte</b> no es un barrio oficial: es una zona conocida, casi toda dentro de Recoleta. Lo mismo pasa con Palermo Soho, Palermo Hollywood, Las Cañitas o Almagro Norte, que figuran en “Zona según el aviso”.</li>
      <li>Jacarandá ubica cada departamento en su barrio oficial según el punto del mapa, aunque el aviso diga otra cosa. Por eso un aviso que dice “Palermo” puede figurar en Colegiales o Villa Crespo.</li>
      <li>Si el aviso escribe el barrio de otra forma (“Boca”, “Pompeya”, “San Cristobal” sin tilde), cuenta como el barrio oficial. Una misma zona escrita de varias formas (con o sin tilde, “Palermo Las Cañitas” o “Las Cañitas”) aparece una sola vez.</li>
      <li>Cada comuna tiene su sede comunal, donde se hacen trámites del barrio.</li>
      ${S.meta.partidos?.length ? `<li>Jacarandá también busca en ${esc(listY(S.meta.partidos))}, partidos de la Provincia de Buenos Aires (en Filtros, “Gran Buenos Aires”). Ahí no hay comunas: cada departamento va en su partido, y la localidad (Olivos, Florida, Martínez, Béccar…) figura al lado del partido y, en Filtros, en “Zona según el aviso”.</li>` : ''}
    </ul>
    <p class="src">Fuente: <a href="https://buenosaires.gob.ar/gcaba_historico/gobierno/gestion-comunal/comunas" target="_blank" rel="noopener">Gobierno de la Ciudad, comunas</a>.</p>`;
}

const helpLuz = () => `
    <h3>Orientación (hacia dónde dan las ventanas)</h3>
    <p>En Buenos Aires el sol del mediodía viene del norte. Por eso:</p>
    <table class="ref"><tbody>
      <tr><th>Norte</th><td><b>La mejor.</b> Sol casi todo el día. En invierno entra hondo y calienta; en verano el sol está alto y entra menos.</td></tr>
      <tr><th>Noreste</th><td>Muy buena: sol a la mañana y parte del mediodía, sin el calor fuerte de la tarde.</td></tr>
      <tr><th>Este</th><td>Sol de mañana, tardes frescas. Buena para dormitorios.</td></tr>
      <tr><th>Noroeste</th><td>Buena en invierno; en verano, mucho sol y calor a la tarde.</td></tr>
      <tr><th>Oeste</th><td>Sol fuerte de tarde: luminosa pero calurosa en verano. Conviene que tenga cortinas o persianas.</td></tr>
      <tr><th>Sudeste, Sudoeste</th><td>Poco sol directo.</td></tr>
      <tr><th>Sur</th><td><b>La menos favorable:</b> casi no recibe sol directo, es más fría y tiende a juntar humedad.</td></tr>
    </tbody></table>
    <h3>Disposición y ruido</h3>
    <table class="ref"><tbody>
      <tr><th>Frente</th><td>Da a la calle: más luz y vista, pero más ruido (colectivos, tránsito, bares). Mucho más ruidoso sobre avenidas.</td></tr>
      <tr><th>Contrafrente</th><td>Da al pulmón de manzana: más silencioso. Puede ser muy luminoso si el piso es alto y el pulmón es amplio, u oscuro si está encajonado.</td></tr>
      <tr><th>Interno</th><td>Da a un patio interno o “aire y luz”: lo más silencioso, pero con poca luz y ventilación. Suele ser más barato.</td></tr>
      <tr><th>Lateral</th><td>Da a un costado del edificio; depende de qué haya al lado (y de si se puede construir pegado).</td></tr>
    </tbody></table>
    <h3>Otras cosas que cambian la luz y el ruido</h3>
    <ul class="steps">
      <li><b>Piso:</b> los pisos altos tienen más luz y menos ruido de calle. En pisos bajos, mirá si hay árboles o edificios enfrente que tapen.</li>
      <li><b>Calle o avenida:</b> una cuadra de calle tranquila cambia mucho frente a una avenida o un corredor de colectivos.</li>
      <li><b>Vecinos ruidosos:</b> bares, boliches y restaurantes (Palermo Soho y Hollywood, por ejemplo), colegios, hospitales con sirenas, vías del tren o salidas de subte.</li>
      <li><b>Lotes vacíos o casas bajas al lado:</b> pueden convertirse en un edificio y tapar la vista o la luz.</li>
      <li>Para confirmarlo, visitá el departamento a distintas horas: de mañana (luz) y un día de semana a la hora pico o un viernes a la noche (ruido).</li>
      <li>El ruido estimado de cada cuadra, las zonas inundables, los boliches y lo que hay cerca están en ${helpLink('entorno', 'El entorno')}.</li>
    </ul>`;

const helpVisita = () => `
    <p>Una lista para llevar a la visita y para revisar antes de reservar. Tildá lo que vayas viendo.</p>
    <h3>En la visita</h3>
    ${checklist([
      'Humedad o filtraciones: manchas en techos y paredes, pintura nueva sospechosa, olor a encierro. Mejor si podés ir después de una lluvia.',
      'Luz real y ruido: abrí las ventanas y mirá hacia dónde dan (ver “Luz, orientación y ruido”).',
      'Gas: calefón o termotanque en un lugar ventilado, con rejillas y conducto de salida. Preguntá por la última inspección.',
      'Electricidad: tablero con disyuntor y térmicas, enchufes con descarga a tierra.',
      'Agua: presión y tiempo que tarda en salir el agua caliente.',
      'Lavarropas: si hay conexión de agua y desagüe, y dónde iría.',
      'Aberturas: que las ventanas cierren bien (ruido y frío).',
      'Metros reales: medí o pedí el plano. A veces lo publicado incluye balcones o partes comunes.',
      'Edificio: estado del palier, ascensor, terraza y cocheras. Preguntá si hay obras previstas.',
      'Visitalo 2 o 3 veces, a distintas horas y días.'])}
    <h3>Papeles para pedir antes de reservar</h3>
    ${checklist([
      'Reglamento de copropiedad: si permite mascotas, alquiler temporario o uso profesional.',
      'Últimas liquidaciones de expensas: cuánto se paga de verdad y si hay <b>expensas extraordinarias</b> (obras, juicios).',
      'Certificado de deuda de expensas: las deudas de expensas siguen a la unidad, es decir, pasan al nuevo dueño.',
      'Actas de las últimas asambleas: conflictos, juicios, obras aprobadas.',
      'Deudas de ABL (en la Provincia, de la tasa municipal y del impuesto inmobiliario de ARBA), AySA y otros servicios.',
      'Si lo vas a comprar con crédito: que sea “apto crédito” (planos y escritura en regla). El banco lo tasa y lo confirma.',
      'El escribano revisa títulos, inhibiciones y embargos. Conviene elegirlo antes de firmar la reserva.'])}
    <p class="hint">Esta lista es orientativa. Para la compra, consultá con un escribano o un profesional de confianza.</p>`;

// Se muestran en orden alfabético (ver helpGlosario)
const GLOSARIO = [
  ['A estrenar', 'Nadie vivió antes. Jacarandá solo lo marca si el portal o el aviso lo dicen.'],
  ['A estrenar, pero parece pozo', 'El aviso dice “a estrenar”, pero la descripción habla de preventa, pozo, construcción o una fecha de entrega que todavía no llegó. Se marca con “¿en pozo?” y se puede filtrar en Antigüedad.'],
  ['ABL', 'Impuesto de la Ciudad sobre cada propiedad (alumbrado, barrido y limpieza). Lo paga el dueño, aparte de las expensas. En la Provincia se pagan una tasa municipal parecida y el impuesto inmobiliario de ARBA.'],
  ['Agua caliente central', 'La calienta una caldera del edificio y se paga en las expensas. La alternativa es un termotanque o un calefón propio.'],
  ['Aire y luz', 'Patio o pozo interno del edificio que da ventilación a cocinas, baños o ambientes internos.'],
  ['Al costo / fideicomiso', 'Forma de comprar en pozo en la que los compradores pagan la obra a medida que avanza. El precio final puede cambiar con los costos de construcción.'],
  ['Ambiente', 'Cada espacio principal: el living y cada dormitorio. Un 2 ambientes es living más un dormitorio. La cocina y el baño no cuentan.'],
  ['Amenities', 'Espacios comunes del edificio: pileta, gimnasio, SUM, parrilla, laundry, solárium. Suben las expensas.'],
  ['Amoblado', 'Se vende con los muebles.'],
  ['Anticipo', 'En un pozo, lo que se paga al firmar; el resto va en cuotas hasta la entrega. Algunos avisos publican solo el anticipo como precio.'],
  ['Apto crédito', 'La propiedad cumple lo que piden los bancos para dar un crédito hipotecario: papeles en regla, final de obra y escritura posible. El banco lo confirma al tasar.'],
  ['Apto profesional', 'El reglamento del edificio permite usarlo como consultorio u oficina.'],
  ['Balcón aterrazado', 'Balcón amplio, casi una terraza chica.'],
  ['Baulera', 'Depósito chico, generalmente en el subsuelo o en la terraza.'],
  ['Calefón / termotanque', 'Calientan el agua del departamento. El calefón la calienta al pasar; el termotanque la guarda caliente en un tanque. Tienen que estar en un lugar ventilado.'],
  ['Cochera fija / móvil', 'Fija: un lugar asignado. Móvil: se estaciona donde haya lugar. Puede venir incluida o venderse aparte, como una unidad complementaria.'],
  ['Cocina integrada / separada', 'Integrada (o “americana”): abierta al living, a veces con barra. Separada: en un ambiente propio, con puerta.'],
  ['Comedor diario', 'Espacio para comer en la cocina o pegado a ella, aparte del living comedor.'],
  ['Comisión inmobiliaria', 'Lo que cobra la inmobiliaria. En la Ciudad, al comprador hasta un 4 % más IVA; muchas veces se negocia.'],
  ['Conexión para lavarropas', 'Toma de agua y desagüe preparados para instalar un lavarropas.'],
  ['Crédito UVA', 'Préstamo hipotecario en pesos que se ajusta por inflación: la cuota está fija en UVA y sube en pesos con la UVA. Ver la pestaña “Crédito hipotecario”.'],
  ['Dependencia de servicio', 'Cuarto chico, a veces con baño, pensado para personal doméstico. Hoy se usa como escritorio, cuarto de huéspedes o depósito.'],
  ['Dormitorio en suite', 'Dormitorio con baño propio.'],
  ['Dueño directo', 'Lo vende el propietario, sin inmobiliaria: no hay comisión, pero conviene que un escribano revise todo.'],
  ['Dúplex / tríplex', 'Departamento de dos (o tres) plantas unidas por una escalera interna.'],
  ['En pozo / en construcción', 'El edificio no está terminado; se paga en cuotas hasta la entrega.'],
  ['Encargado', 'Persona que cuida y limpia el edificio. Es uno de los gastos más grandes de las expensas.'],
  ['Escritura', 'La firma ante escribano que te hace dueño.'],
  ['Expensas', 'Lo que se paga por mes para los gastos del edificio (limpieza, encargado, ascensor, luz de los espacios comunes). Las extraordinarias son pagos aparte para obras o arreglos.'],
  ['Final de obra', 'Certificado de la Ciudad (o del municipio, en la Provincia) de que el edificio se terminó según los planos. Sin él no se puede escriturar ni pedir un crédito.'],
  ['Frente / contrafrente / interno / lateral', 'Hacia dónde dan las ventanas: a la calle, al pulmón de manzana, a un patio interno o a un costado del edificio. Ver “Luz, orientación y ruido”.'],
  ['Horno / Solo anafe', 'Muchos departamentos nuevos traen solo anafe (las hornallas, sin horno). Ningún portal lo carga como dato: Jacarandá lo saca de la descripción. “Horno” es que la descripción lo nombra; “Solo anafe” es que nombra el anafe y no el horno. Para sacar los de solo anafe sin perder los que no dicen nada, marcá “Solo anafe” como excluida.'],
  ['Laundry', 'Lavadero común del edificio, con lavarropas y secarropas para todos.'],
  ['Lavadero', 'Espacio para lavar y tender la ropa dentro del departamento. Puede ser independiente o estar integrado a la cocina.'],
  ['Living comedor', 'Un solo ambiente que es living y comedor a la vez.'],
  ['Losa radiante', 'Calefacción por cañerías de agua caliente en el piso o el techo. Es pareja y silenciosa; si es central, se paga en las expensas.'],
  ['Monoambiente', 'Un solo ambiente que es living y dormitorio a la vez, más cocina y baño.'],
  ['Palier', 'El hall de cada piso, frente al ascensor. Con palier privado, el ascensor llega directo a la puerta del departamento.'],
  ['Partido', 'Cada municipio de la Provincia de Buenos Aires, como Vicente López o San Isidro. Se divide en localidades: Olivos, Florida o Munro en Vicente López; Martínez, Béccar o Boulogne en San Isidro.'],
  ['PH', 'Propiedad horizontal: unidades en casas antiguas, generalmente sin ascensor y con pocos vecinos. Suelen tener patio o terraza y expensas bajas o nulas.'],
  ['Posesión', 'Cuándo te entregan las llaves (inmediata, a convenir o en una fecha).'],
  ['Pulmón de manzana', 'El espacio libre en el centro de la manzana. Los contrafrentes dan a él: son más silenciosos.'],
  ['Quincho', 'Espacio común con parrilla, cerrado o semicubierto, para reuniones.'],
  ['Reciclado / a reciclar', 'Reciclado: renovado (cocina, baños, instalaciones). A reciclar: necesita obra.'],
  ['Reglamento de copropiedad', 'Las reglas del edificio: si permite mascotas, uso profesional o alquiler temporario, y cómo se reparten las expensas.'],
  ['Reserva / seña / boleto', 'Pasos de la compra: la reserva bloquea la propiedad unos días; con el boleto, el contrato previo a la escritura, se paga una parte del precio.'],
  ['Retasado', 'Bajó de precio. Jacarandá además marca solo los que bajaron desde que los vio por primera vez.'],
  ['Semicubierta / descubierta', 'Balcones, galerías, patios y terrazas. Forman parte de la superficie total, no de la cubierta.'],
  ['Semipiso / piso', 'Departamento que ocupa medio piso o un piso entero del edificio. Suelen tener palier privado.'],
  ['Solárium', 'Terraza común para tomar sol, a veces junto a la pileta.'],
  ['Sucesión', 'Lo venden los herederos. Para escriturar, el trámite judicial tiene que estar avanzado: conviene que el escribano lo revise antes de reservar.'],
  ['SUM', 'Salón de usos múltiples del edificio, para reuniones o cumpleaños.'],
  ['Superficie cubierta', 'Metros bajo techo y cerrados. Es la que más importa para comparar precios.'],
  ['Superficie total', 'La cubierta más la semicubierta y la descubierta (balcones, patios, terrazas).'],
  ['Tasación', 'El valor que estima un tasador o el banco. Para un crédito, el banco presta un porcentaje del menor valor entre el precio y su tasación.'],
  ['TNA / CFT', 'TNA: la tasa nominal anual de un crédito. CFT (costo financiero total): suma además seguros, comisiones e impuestos; es la que sirve para comparar bancos.'],
  ['Tiro balanceado', 'Estufa a gas que toma y saca el aire por un conducto al exterior: es la más segura.'],
  ['Toilette', 'Baño chico sin ducha, para visitas.'],
  ['Unidad funcional', 'Cada departamento según el plano de propiedad horizontal. Las cocheras y bauleras que se venden aparte son unidades complementarias.'],
  ['UVA', 'Unidad de Valor Adquisitivo: la publica el Banco Central todos los días y sigue a la inflación.'],
  ['Valuación fiscal', 'El valor que la Ciudad (o ARBA, en la Provincia) le asigna a la propiedad para cobrar impuestos. El impuesto de sellos se calcula sobre el mayor entre ese valor y el precio.'],
  ['Vestidor', 'Ambiente chico para la ropa, junto al dormitorio.'],
  ['Vivienda única', 'La única propiedad del comprador, donde va a vivir. Da derecho a la exención del impuesto de sellos (hasta un tope) y a las mejores tasas de los créditos.'],
];
const helpGlosario = () => {
  const items = [...GLOSARIO].sort((a, b) => a[0].localeCompare(b[0], 'es', { sensitivity: 'base' }));
  const letters = [...new Set(items.map(([t]) => t[0].toUpperCase()))];
  return `<p>Las palabras que más aparecen en los avisos, en orden alfabético.</p>
    <nav class="gloss-az" aria-label="Ir a la letra">${letters.map(l => `<button data-gl="${l}">${l}</button>`).join('')}</nav>
    <dl class="gloss">${items.map(([t, d], i) => {
      const l = t[0].toUpperCase(), first = !i || items[i - 1][0][0].toUpperCase() !== l;
      return `<div${first ? ` id="gl-${l}"` : ''}><dt>${t}</dt><dd>${d}</dd></div>`;
    }).join('')}</dl>`;
};

// Fuentes de las capas del entorno (ver capas.py)
const ENV_SOURCES = [
  ['riesgo', 'Áreas de prevención de riesgo hídrico', 'Plano 7.2.8.3.1 del Código Urbanístico. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/riesgo-hidrico'],
  ['anegamiento', 'Sitios pasibles de anegamiento por precipitación (2019)', 'Ministerio de Justicia y Seguridad.', 'https://data.buenosaires.gob.ar/dataset/sitios-posibles-anegamiento'],
  ['arroyos', 'Arroyos', 'Trazado de los arroyos entubados. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/arroyos'],
  ['ruido_diurno', 'Mapa de Ruido 2025 (día y noche)', 'Agencia de Protección Ambiental.', 'https://data.buenosaires.gob.ar/dataset/mapa-ruido'],
  ['boliches', 'Boliches (locales bailables)', 'Registro Público de Lugares Bailables. Agencia Gubernamental de Control.', 'https://data.buenosaires.gob.ar/dataset/locales-bailables'],
  ['estaciones', 'Estaciones de subte, premetro, Metrobús y tren', 'SBASE y Secretaría de Transporte.', 'https://data.buenosaires.gob.ar/dataset/subte-estaciones'],
  ['escuelas', 'Padrón de establecimientos educativos', 'Ministerio de Educación de la Ciudad (los de Vicente López y San Isidro, de Datos Abiertos de la Provincia).', 'https://data.buenosaires.gob.ar/dataset/establecimientos-educativos'],
  ['verdes', 'Espacios verdes públicos', 'Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/espacios-verdes'],
  ['delitos', 'Mapa del Delito', 'Ministerio de Seguridad.', 'https://data.buenosaires.gob.ar/dataset/delitos'],
  ['jacarandas', 'Arbolado público', 'Censo del arbolado de veredas y espacios verdes. Ministerio de Espacio Público.', 'https://data.buenosaires.gob.ar/dataset/arbolado-publico-lineal'],
];

const helpEntorno = () => {
  const f = S.envInfo?.fechas || {};
  const when = k => (f[k] ? `descargado el ${dmy(f[k])}` : 'todavía no se descargó');
  return `
    <p>Jacarandá cruza la ubicación de cada departamento con datos oficiales, que se descargan solos y se renuevan cada tanto.
      Los ves en el detalle de cada aviso (sección “Entorno”), como etiquetas en la lista, en <b>Filtros → Entorno</b> y como capas del mapa
      (botón <b>Capas</b>, arriba a la derecha del mapa). El tren y las escuelas cubren también Vicente López y San Isidro; lo demás son mapas
      de la Ciudad: esos departamentos no tienen esos datos y esos filtros no los sacan.</p>
    <p class="hint">Son una ayuda para preguntar mejor, no un veredicto: la ubicación de algunos avisos es aproximada y los mapas tienen límites.
      Confirmalo siempre en la visita.</p>

    <h3>Cerca: transporte, escuelas y plazas</h3>
    <ul class="steps">
      <li>En <b>Filtros → Entorno → Cerca</b> elegís la distancia (300, 500 u 800 m: unas 3, 5 u 8 cuadras) y marcás lo que querés tener cerca, con los toques de siempre (obligatoria, deseable, excluida).
        Subte y tren se suman entre sí (cualquiera de los dos); el transporte, la escuela y la plaza se combinan.</li>
      <li><span class="env tr demo"><i class="ln" style="background:${LINE_COLORS.D}"></i>Subte D · 300 m</span> la estación de subte, premetro o tren más cercana, si está a menos de 500 m (si no hay, la del Metrobús). Las distancias son en línea recta: caminando es un poco más.
        En el detalle está la más cercana de cada línea, hasta 1 km.</li>
      <li><b>Transporte:</b> estaciones de subte, premetro y Metrobús de la Ciudad, y de tren de todo el Gran Buenos Aires.</li>
      <li><b>Escuelas:</b> jardín, primaria y secundaria comunes (sin las de adultos ni las especiales), públicas y privadas. Que haya una cerca no asegura vacante.</li>
      <li><b>Plaza o parque:</b> plazas, parques y plazoletas de más de 1.000 m² (sin canteros). La distancia es hasta el borde.</li>
    </ul>

    <h3>Robos y hurtos</h3>
    <ul class="steps">
      <li>Salen del <b>Mapa del Delito</b> de la Ciudad: los robos (con violencia) y los hurtos (sin violencia) denunciados${S.meta.delitos_anio ? ` en ${S.meta.delitos_anio}` : ''}, con el lugar donde pasaron.
        Jacarandá cuenta los que ocurrieron a menos de 300 m de cada departamento y los compara con el resto de la Ciudad: “más que en el 80 %” quiere decir que 8 de cada 10 lugares tienen menos.</li>
      <li>Son solo los denunciados, y se juntan donde circula más gente: avenidas, estaciones y zonas comerciales tienen más aunque a dos cuadras se viva tranquilo. Sirve para comparar zonas, no cuadras.</li>
      <li>En el mapa, la capa <b>Robos y hurtos</b> pinta la Ciudad de claro (menos) a oscuro (más).</li>
    </ul>

    <h3>Inundación</h3>
    <ul class="steps">
      <li><span class="env flood demo">Zona inundable</span> el departamento cae en un <b>área de prevención de riesgo hídrico</b> del Código Urbanístico
        o en un <b>sitio pasible de anegamiento por lluvias</b> que relevó la Ciudad en 2019 (marcado como crítico o a monitorear).</li>
      <li>Si queda a menos de 200 m de un <b>arroyo entubado</b> (Maldonado, Vega, Medrano, White…), el detalle lo dice. Estar cerca de un arroyo no significa por sí solo que se inunde.</li>
      <li>Las obras del Plan Hidráulico bajaron el riesgo en algunas cuencas y los mapas pueden no reflejar las más nuevas.</li>
      <li>Qué preguntar: si el edificio tuvo agua en la cochera, el sótano o la planta baja; si tiene bombas de desagote. Es más importante en planta baja, cocheras y bauleras.</li>
    </ul>

    <h3>Ruido</h3>
    <ul class="steps">
      <li>Sale del <b>Mapa de Ruido 2025</b>: una estimación del ruido del <b>tránsito y los trenes</b>, de día (7 a 22 h) y de noche (22 a 7 h), en rangos de 5 decibeles (dBA).</li>
      <li>El mapa calcula el ruido <b>sobre la calle</b>, así que en Buenos Aires casi todo da alto: una calle con tránsito tiene 70 a 75 dBA de día y una avenida, 75 a 80.
        Adentro del departamento se escucha bastante menos, sobre todo en un contrafrente, un interno o un piso alto.</li>
      <li>Jacarandá toma la calle más cercana al punto del aviso; en una esquina, la más ruidosa de las dos. Sirve para comparar una cuadra con otra.</li>
      <li>No incluye bares, boliches, obras ni vecinos.</li>
      <li>El mapa de día que publicó la Ciudad está incompleto en la Comuna 1 (San Nicolás, Monserrat, Retiro, San Telmo…). Ahí Jacarandá usa el de noche más 5 dBA, que es la diferencia habitual entre los dos.</li>
      <li>Como referencia, la Organización Mundial de la Salud recomienda que el ruido del tránsito promedie menos de 53 dB, y menos de 45 dB de noche.
        Se miden distinto (promedios de todo el día, frente a la ventana), así que sirven solo para orientarse.</li>
    </ul>
    <table class="ref"><thead><tr><th>De día</th><th>De noche</th><th></th></tr></thead><tbody>
      <tr><td>menos de 70 dBA</td><td>menos de 65 dBA</td><td><span class="env quiet demo">Calle tranquila</span> para lo que es la Ciudad</td></tr>
      <tr><td>70 a 75 dBA</td><td>65 a 70 dBA</td><td>lo común en una calle con tránsito</td></tr>
      <tr><td>75 dBA o más</td><td>70 dBA o más</td><td><span class="env loud demo">Calle muy ruidosa</span> nivel de avenida</td></tr>
    </tbody></table>

    <h3>Boliches</h3>
    <ul class="steps">
      <li><span class="env bol demo">Boliche a 120 m</span> hay un local bailable a menos de 300 m. Se cuentan los que tienen la inscripción renovada este año o el anterior en el registro de la Ciudad.</li>
      <li>El registro solo tiene locales bailables: no incluye bares con música, peñas ni clubes. Además, una auditoría advirtió que el padrón no está del todo depurado.</li>
      <li>Los locales se ubican por su dirección, así que la distancia es aproximada. Lo mejor es pasar un viernes o sábado a la noche.</li>
    </ul>

    <h3>Fuentes</h3>
    <ul class="sources">
      ${ENV_SOURCES.map(([k, t, who, url]) => `<li><a href="${url}" target="_blank" rel="noopener">${t}</a>. ${who} Buenos Aires Data, licencia CC-BY 2.5 AR. <span class="dim">(${when(k)})</span></li>`).join('')}
      <li><a href="https://buenosaires.gob.ar/impacto-acustico/mapa-de-ruido" target="_blank" rel="noopener">Mapa de Ruido de la Ciudad: cómo se hizo</a>. Agencia de Protección Ambiental.</li>
      <li><a href="https://www.isglobal.org/en/-/isglobal-colabora-en-la-elaboracion-de-la-nuevas-guias-europeas-sobre-ruido-ambiental-de-la-oms" target="_blank" rel="noopener">Guías de ruido ambiental de la OMS (2018)</a>. ISGlobal.</li>
    </ul>
    ${Object.keys(S.envInfo?.errores || {}).length ? `<p class="hint">Algunas capas no se pudieron actualizar la última vez (se reintenta solo): ${Object.keys(S.envInfo.errores).map(k => esc(k)).join(', ')}.</p>` : ''}`;
};

const HELP = {
  uso: helpUso, lista: helpLista, marcas: helpMarcas, orden: helpOrden, novedades: helpNovedades,
  m2: helpM2, evol: () => helpEvol(), gastos: () => calcHTML(CR.precio || 100000), venta: () => ventaHTML(CR.precio || 100000),
  credito: () => creditoHTML(), visita: helpVisita,
  comunas: helpComunas, luz: helpLuz, entorno: helpEntorno, glosario: helpGlosario,
};
const HELP_WIDE = ['m2', 'evol', 'gastos', 'venta', 'credito'];  // pestañas con tablas: usan todo el ancho

async function showHelpTab(id) {
  const body = $('#helpBody');
  if (!body) return;
  if (id === 'm2') await loadM2Ref();
  if (id === 'evol') await loadEvol();
  if (id === 'credito') await loadCreditos();
  if (id === 'entorno' && !S.envInfo) { try { S.envInfo = await envData(); } catch (e) { S.envInfo = null; } }
  if (!HELP[id]) id = 'uso';
  $$('.help-nav [data-help]').forEach(b => b.setAttribute('aria-selected', b.dataset.help === id));
  $(`.help-nav [data-help="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  body.classList.toggle('wide', HELP_WIDE.includes(id));
  body.innerHTML = HELP[id]();
  body.dataset.tab = id;
  body.scrollTop = 0;
  if (id === 'gastos') updateCalc();
  if (id === 'venta') updateVenta();
  if (id === 'evol') evDraw();
  if (id === 'credito') updateCredito();
}

function openHelp(tab = 'uso') {
  const nav = HELP_GROUPS.map(([g, tabs]) => `<div class="help-group" role="group" aria-label="${g}"><span class="help-gt">${g}</span>${tabs.map(([id, t]) => `<button role="tab" data-help="${id}">${t}</button>`).join('')}</div>`).join('');
  openModal(`<h2 class="m-title">Ayuda</h2>
    <div class="help">
      <nav class="help-nav" role="tablist" aria-label="Temas de la ayuda">${nav}</nav>
      <div class="help-body" id="helpBody" tabindex="-1"></div>
    </div>`, 'wide help-modal');
  showHelpTab(tab);
}

function wireHelp() {
  document.addEventListener('click', e => {
    const h = e.target.closest('[data-helpopen]');
    if (h) { openHelp(h.dataset.helpopen); return; }
    if (e.target.closest('[data-tour]')) { closeModal(); startTour(); return; }
    const gl = e.target.closest('[data-gl]');
    if (gl) { $(`#gl-${gl.dataset.gl}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    const t = e.target.closest('[data-help]');
    if (t) { showHelpTab(t.dataset.help); return; }
    const s = e.target.closest('[data-m2sort]');
    if (s) {
      const k = s.dataset.m2sort;
      M2.dir = M2.sort === k ? -M2.dir : (k === 'barrio' ? 1 : -1);
      M2.sort = k;
      showHelpTab('m2');
    }
  });
  document.addEventListener('change', e => {
    if (e.target.name === 'm2scope') { M2.scope = e.target.value; showHelpTab('m2'); }
  });
  $('#helpBtn').addEventListener('click', () => openHelp());
  wireCalc();
  wireVenta();
  wireEvol();
  wireCredito();
}

// ----------------------------------------------------------------------------
// Calculadora de gastos de compra (Ciudad o Provincia). Valores por defecto con fuente; todos se pueden cambiar.
// ----------------------------------------------------------------------------
// Dónde está el departamento: "caba" o "pba" (Vicente López, San Isidro). Cambia el impuesto de sellos y la línea de
// primera vivienda del Banco Ciudad. Lo fija el aviso desde el que se abre la calculadora o el crédito.
const LUGAR = { where: 'caba' };
const WHERE_OPTS = [['caba', 'En la Ciudad'], ['pba', 'En la Provincia (Vicente López, San Isidro…)']];
const whereSelect = () => `<label class="f">Dónde está<select data-where>${WHERE_OPTS.map(([v, l]) => `<option value="${v}"${LUGAR.where === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
const GASTOS_DEF = {
  escribano: 2,        // % honorarios (arancel del Colegio de Escribanos de la Ciudad, 2026)
  ivaEsc: 21,          // % IVA sobre los honorarios
  gastos: 1,           // % estudio de títulos, inscripción en el Registro y otros gastos de la escritura
  comision: 4,         // % comisión inmobiliaria del comprador (tope de la Ley 2340)
  ivaCom: 21,          // % IVA sobre la comisión
  parte: 50,           // % del impuesto de sellos que paga el comprador (costumbre)
  tope: 226100000,     // $ tope de la exención por vivienda única (Ley Tarifaria 2026)
  reducida: 2.7,       // % sellos hasta el tope si no es vivienda única
  general: 3.5,        // % sellos por encima del tope
  pbaGeneral: 2,       // % sellos en la Provincia (Ley Impositiva 2026, 15.558)
  pbaTope: 1154400,    // $ valuación fiscal sin índice corrector hasta la que la vivienda única está exenta (Provincia)
  pbaExenta: false,    // la valuación fiscal está por debajo de ese tope (no se sabe por el aviso)
  dolar: 1740,         // $ por USD (dólar MEP); se reemplaza por la cotización que trae cada búsqueda
  unica: true,         // es la única vivienda y se va a vivir ahí
  inmo: true,          // se compra con inmobiliaria
};
const CALC_SOURCES = [
  ['Honorarios del escribano: 2 % del valor (con un mínimo de $ 1.980.000); estudio de títulos, $ 740.000 más 0,2 %', 'Colegio de Escribanos de la Ciudad, arancel vigente desde el 1/10/2026', 'https://www.colegio-escribanos.org.ar/noticias/Arancel-web.pdf'],
  ['Impuesto de sellos en la Ciudad: la vivienda única está exenta hasta $ 226.100.000 (sobre lo que pasa, 3,5 %); si no es vivienda única, 2,7 % hasta ese monto y 3,5 % por encima; la hipoteca de vivienda está exenta', 'Colegio de Escribanos, cuadro de magnitudes tributarias 2026 (Ley Tarifaria 6.926)', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Impuesto de sellos en la Provincia: 2 % sobre el mayor entre el precio y la valuación fiscal; la vivienda única está exenta si la valuación fiscal sin índice corrector es de hasta $ 1.154.400', 'el mismo cuadro, sección Provincia de Buenos Aires (Ley Impositiva 15.558)', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Comisión inmobiliaria (hasta 4 % + IVA para el comprador en la Ciudad) e inscripción y otros gastos (alrededor de 1 %)', 'Mudafy, qué saber antes de comprar un departamento (noviembre de 2026)', 'https://mudafy.com.ar/guias/post/que-saber-antes-de-comprar-un-departamento'],
  ['Dólar MEP: se actualiza solo en cada búsqueda', 'DolarApi (dólar bolsa)', 'https://dolarapi.com/v1/dolares/bolsa'],
];

// Valores por defecto: los de arriba, con el dólar de la última búsqueda.
const gastosDefaults = () => Object.assign({}, GASTOS_DEF, S.meta?.dolar?.venta ? { dolar: Math.round(S.meta.dolar.venta) } : {});

// Solo se guardan los valores que la persona cambió (así el dólar se sigue actualizando solo).
function ownGastos() {
  let own;
  try { own = JSON.parse(store('gastos') || '{}') || {}; } catch (e) { own = {}; }
  for (const k of Object.keys(own)) if (own[k] === GASTOS_DEF[k] || (k === 'dolar' && own[k] === 1570)) delete own[k];  // versiones anteriores guardaban todo
  return own;
}
function gastosParams() { return Object.assign(gastosDefaults(), ownGastos()); }

const pctOf = (base, p) => base * (Number(p) || 0) / 100;

// El impuesto de sellos de toda la operación (en USD), que por costumbre pagan por mitades quien compra y quien vende.
// unica: quien compra la va a usar como vivienda única (en la Ciudad, exenta hasta el tope).
function sellosTodo(price, P, where, unica) {
  if (where === 'pba') {  // Provincia: la exención depende de la valuación fiscal, que el aviso no trae
    const exenta = unica && P.pbaExenta;
    return { total: exenta ? 0 : pctOf(price, P.pbaGeneral), nota: exenta ? 'Exento: vivienda única con valuación fiscal debajo del tope' : `${dec(P.pbaGeneral)} % del precio` };
  }
  const ars = price * P.dolar;
  if (unica) {  // exenta hasta el tope; por encima, alícuota general sobre el excedente
    const exc = Math.max(0, ars - P.tope);
    return { total: pctOf(exc, P.general) / P.dolar, nota: exc ? `${dec(P.general)} % sobre lo que pasa el tope` : 'Exento: vivienda única debajo del tope' };
  }
  const rate = ars <= P.tope ? P.reducida : P.general;
  return { total: pctOf(price, rate), nota: `${dec(rate)} % del precio` };
}

function calcGastos(price, P = gastosParams(), where = LUGAR.where) {
  const pct = pctOf;
  const escr = pct(price, P.escribano), ivaEsc = pct(escr, P.ivaEsc), gastos = pct(price, P.gastos);
  const { total: sellosTotal, nota: sellosNota } = sellosTodo(price, P, where, P.unica);
  const sellos = pct(sellosTotal, P.parte);
  const com = P.inmo ? pct(price, P.comision) : 0, ivaCom = pct(com, P.ivaCom);
  const total = escr + ivaEsc + gastos + sellos + com + ivaCom;
  return { esc: escr, ivaEsc, gastos, sellos, sellosNota, com, ivaCom, total, pct: price ? (total / price) * 100 : 0 };
}

const GP_LABEL = { escribano: 'Honorarios del escribano (%)', ivaEsc: 'IVA sobre los honorarios (%)', gastos: 'Estudio de títulos e inscripción (%)',
  parte: 'Parte del impuesto de sellos que pagás (%)', comision: 'Comisión inmobiliaria (%)', ivaCom: 'IVA sobre la comisión (%)',
  dolar: 'Dólar (pesos por USD)', tope: 'Tope de la exención ($)', reducida: 'Alícuota hasta el tope (%)', general: 'Alícuota general (%)',
  pbaGeneral: 'Alícuota (%)', pbaTope: 'Tope de la valuación fiscal ($)' };
const num = (id, v, step = 'any') => `<input type="number" min="0" step="${step}" data-gp="${id}" value="${v}"${GP_LABEL[id] ? ` aria-label="${GP_LABEL[id]}"` : ''}>`;

function calcHTML(price) {
  const P = gastosParams(), pba = LUGAR.where === 'pba';
  return `<div class="calc" id="calc">
    <p class="m-lead">Cuánta plata hace falta además del precio al comprar un departamento. Los porcentajes son los habituales: cambialos si el escribano o la inmobiliaria te pasan otros. Quedan guardados.</p>
    <div class="calc-in">
      <label class="f">Precio del departamento (USD)<input type="number" min="0" step="1000" id="calcPrice" value="${Math.round(price || 100000)}"></label>
      ${whereSelect()}
      <div class="calc-opts">
        <label class="toggle"><input type="checkbox" data-gp="unica"${P.unica ? ' checked' : ''}> Va a ser mi única vivienda y voy a vivir ahí</label>
        ${pba ? `<label class="toggle"><input type="checkbox" data-gp="pbaExenta"${P.pbaExenta ? ' checked' : ''}> Su valuación fiscal sin índice corrector es de hasta $ ${fmt(P.pbaTope)} (la consulta el escribano en ARBA)</label>` : ''}
        <label class="toggle"><input type="checkbox" data-gp="inmo"${P.inmo ? ' checked' : ''}> Lo compro a través de una inmobiliaria</label>
      </div>
    </div>
    <table class="ref calc-t">
      <thead><tr><th>Concepto</th><th class="num">%</th><th class="num">USD</th></tr></thead>
      <tbody>
        <tr><th>Honorarios del escribano</th><td class="num">${num('escribano', P.escribano)}</td><td class="num" data-out="esc"></td></tr>
        <tr><th>IVA sobre los honorarios<small>Porcentaje de los honorarios. No va si el escribano es monotributista.</small></th><td class="num">${num('ivaEsc', P.ivaEsc)}</td><td class="num" data-out="ivaEsc"></td></tr>
        <tr><th>Estudio de títulos, inscripción y otros gastos<small>Los certificados de dominio, inhibición y deudas, por costumbre, los paga quien vende.</small></th><td class="num">${num('gastos', P.gastos)}</td><td class="num" data-out="gastos"></td></tr>
        <tr><th>Impuesto de sellos<small><span data-out="sellosNota"></span>. En la columna %, la parte que pagás vos (por costumbre, la mitad).</small></th><td class="num">${num('parte', P.parte)}</td><td class="num" data-out="sellos"></td></tr>
        <tr data-row="inmo"><th>Comisión inmobiliaria<small>${pba ? 'Muchas veces se negocia.' : 'Es un tope: muchas veces se negocia 3 %.'}</small></th><td class="num">${num('comision', P.comision)}</td><td class="num" data-out="com"></td></tr>
        <tr data-row="inmo"><th>IVA sobre la comisión</th><td class="num">${num('ivaCom', P.ivaCom)}</td><td class="num" data-out="ivaCom"></td></tr>
      </tbody>
      <tfoot>
        <tr><th>Gastos de compra</th><td class="num" data-out="pct"></td><td class="num" data-out="total"></td></tr>
        <tr class="grand"><th>Total que necesitás</th><td></td><td class="num" data-out="grand"></td></tr>
      </tfoot>
    </table>
    <details class="calc-sellos"><summary>Ajustar el impuesto de sellos y el dólar</summary>
      <div class="row-fields">
        <label>${GP_LABEL.dolar}${num('dolar', P.dolar, 1)}</label>
        ${pba ? `<label>${GP_LABEL.pbaGeneral}${num('pbaGeneral', P.pbaGeneral)}</label>
        <label>${GP_LABEL.pbaTope}${num('pbaTope', P.pbaTope, 1000)}</label>`
    : `<label>${GP_LABEL.tope}${num('tope', P.tope, 100000)}</label>
        <label>${GP_LABEL.reducida}${num('reducida', P.reducida)}</label>
        <label>${GP_LABEL.general}${num('general', P.general)}</label>`}
      </div>
      <p class="hint">El impuesto se calcula sobre el mayor entre el precio y la valuación fiscal; acá se usa el precio. ${pba
    ? 'En la Provincia, la vivienda única está exenta solo si su valuación fiscal (sin el índice corrector) no pasa el tope: el escribano la consulta en ARBA.'
    : 'Si el tope de la exención cambia, actualizalo acá.'}</p>
    </details>
    <p class="hint">Si sacás un crédito hipotecario: ${pba ? 'preguntale al escribano si la hipoteca paga sellos y sumá' : 'la hipoteca para vivienda única no paga sellos, pero hay que sumar'} los honorarios del escribano por la hipoteca, la tasación y los seguros del banco. <button class="link" data-credito="${Math.round(price || 100000)}||${LUGAR.where}">Simular un crédito</button></p>
    <p><button class="link" id="calcReset">Volver a los valores por defecto</button></p>
    <h3>De dónde salen los valores</h3>
    <p class="hint">Revisados el ${dmy(GASTOS_REVISADO)}.${staleHTML(GASTOS_REVISADO, 120)}</p>
    <ul class="steps src-list">${CALC_SOURCES.map(([what, who, url]) => `<li>${what}: <a href="${url}" target="_blank" rel="noopener">${who}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una estimación. Pedile al escribano un presupuesto cerrado antes de reservar.</p>
  </div>`;
}

function updateCalc() {
  const box = $('#calc');
  if (!box) return;
  const price = Number($('#calcPrice').value) || 0;
  const P = gastosParams();
  const r = calcGastos(price, P);
  const out = { ...r, pct: `${dec(r.pct.toFixed(1))} %`, grand: price + r.total };
  for (const el of $$('[data-out]', box)) {
    const k = el.dataset.out, v = out[k];
    el.textContent = typeof v === 'number' ? 'USD ' + fmt(v) : v;
  }
  $$('[data-row=inmo]', box).forEach(tr => tr.classList.toggle('off', !P.inmo));
}

function openCalc(price, where) {
  if (where) LUGAR.where = where;
  openModal(`<h2 class="m-title">Gastos de compra</h2>${calcHTML(price)}`, '');
  updateCalc();
}

function wireCalc() {
  document.addEventListener('input', e => {
    if (!e.target.closest('#calc')) return;
    if (e.target.matches('[data-where]')) {  // cambian las filas del impuesto: se vuelve a armar
      LUGAR.where = e.target.value;
      const price = Number($('#calcPrice').value) || 0;
      $('#calc').outerHTML = calcHTML(price);
      updateCalc();
      $('#calc [data-where]')?.focus();
      return;
    }
    const k = e.target.dataset.gp;
    if (k) {
      const own = ownGastos();
      const v = e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value);
      if (v === gastosDefaults()[k]) delete own[k]; else own[k] = v;
      store('gastos', JSON.stringify(own));
    }
    updateCalc();
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#calcReset')) {
      store('gastos', '{}');
      const price = Number($('#calcPrice').value) || 0;
      const box = $('#calc');
      box.outerHTML = calcHTML(price);
      updateCalc();
      return;
    }
    const c = e.target.closest('[data-calc]');
    if (c) {
      const [p, where] = c.dataset.calc.split('|');
      openCalc(Number(p), where);
    }
  });
}

// ----------------------------------------------------------------------------
// Calculadora de gastos de venta: lo que paga quien vende. Comparte con la de compra el lugar, el dólar y el impuesto
// de sellos (que por costumbre se reparte por mitades).
// ----------------------------------------------------------------------------
const VENTA_DEF = {
  comision: 3,         // % comisión inmobiliaria de quien vende (lo habitual; se negocia)
  ivaCom: 21,          // % IVA sobre la comisión
  parte: 50,           // % del impuesto de sellos que paga quien vende (costumbre)
  cert: 0.2,           // % certificados de dominio, inhibición y deudas (arancel del Colegio de Escribanos, art. 17)
  certFijo: 275000,    // $ que se suman a ese porcentaje
  certTope: 4125000,   // $ tope de esos honorarios
  canc: 0.3,           // % cancelación de la hipoteca (art. 6)
  cancFijo: 275000,    // $
  cancTope: 6875000,   // $
  ivaEsc: 21,          // % IVA sobre los honorarios del escribano
  inmo: true,          // vende con inmobiliaria
  unica: true,         // quien compra la va a usar como vivienda única (la operación no paga sellos hasta el tope)
  hipoteca: false,     // tiene una hipoteca que hay que cancelar
};
const VENTA_SOURCES = [
  ['Comisión inmobiliaria de quien vende: en la Ciudad, lo habitual es 3 % + IVA; en la Provincia, entre 3 % y 4 %', 'iProfesional, cuánto cuesta escriturar (2025) y escriturar en la Provincia (2026)', 'https://www.iprofesional.com/realestate/455280-escriturar-en-provincia-de-buenos-aires-cuanto-cuesta-y-que-cambia-respecto-a-caba-mayo-2026'],
  ['Certificados ($ 275.000 más 0,2 %, con un tope de $ 4.125.000) y cancelación de hipoteca ($ 275.000 más 0,3 %, con un tope de $ 6.875.000)', 'Colegio de Escribanos de la Ciudad, arancel vigente desde el 1/10/2026', 'https://www.colegio-escribanos.org.ar/noticias/Arancel-web.pdf'],
  ['Impuesto de sellos (la mitad de quien vende)', 'Colegio de Escribanos, cuadro de magnitudes tributarias 2026', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Ganancias: desde el 1/1/2026 están exentas las ventas de inmuebles de personas humanas que no se dedican a eso (Ley 27.802 y Decreto 406/2026)', 'Colegio de Escribanos, Ley 27.802: modificaciones al impuesto cedular', 'https://www.colegio-escribanos.org.ar/2026/03/06/ley-27-802-de-modernizacion-laboral-modificaciones-al-regimen'],
  ['Decreto 406/2026, que reglamenta esa exención', 'Boletín Oficial, 1/6/2026', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/342624/20260601'],
  ['El impuesto a la transferencia de inmuebles (ITI, 1,5 %) se derogó el 8/7/2024 (Ley 27.743)', 'ARCA (ex AFIP)', 'https://servicioscf.afip.gob.ar/publico/sitio/contenido/novedad/ver.aspx?id=3808'],
];

// Solo se guardan los valores que la persona cambió
function ownVenta() {
  let own;
  try { own = JSON.parse(store('gastosVenta') || '{}') || {}; } catch (e) { own = {}; }
  for (const k of Object.keys(own)) if (own[k] === VENTA_DEF[k]) delete own[k];
  return own;
}
const ventaParams = () => Object.assign({}, VENTA_DEF, ownVenta());

// Lo que paga quien vende (en USD). P: los valores de la de compra (dólar, alícuotas y topes de sellos).
function calcVenta(price, V = ventaParams(), P = gastosParams(), where = LUGAR.where) {
  const pesos = v => v / P.dolar;
  // honorarios del escribano: un fijo en pesos más un porcentaje, con tope
  const fee = (p, fijo, tope) => Math.min(pesos(fijo) + pctOf(price, p), pesos(tope));
  const s = sellosTodo(price, P, where, V.unica);
  const sellos = pctOf(s.total, V.parte);
  const com = V.inmo ? pctOf(price, V.comision) : 0, ivaCom = pctOf(com, V.ivaCom);
  const cert = fee(V.cert, V.certFijo, V.certTope);
  const canc = V.hipoteca ? fee(V.canc, V.cancFijo, V.cancTope) : 0;
  const ivaEsc = pctOf(cert + canc, V.ivaEsc);
  const total = com + ivaCom + sellos + cert + canc + ivaEsc;
  return { com, ivaCom, sellos, sellosNota: s.nota, cert, canc, ivaEsc, total, pct: price ? (total / price) * 100 : 0, neto: price - total };
}

const VP_LABEL = { comision: 'Comisión inmobiliaria (%)', ivaCom: 'IVA sobre la comisión (%)', parte: 'Parte del impuesto de sellos que pagás (%)',
  cert: 'Certificados (%)', canc: 'Cancelación de la hipoteca (%)', ivaEsc: 'IVA sobre los honorarios del escribano (%)' };
const vnum = (id, v) => `<input type="number" min="0" step="any" data-vp="${id}" value="${v}" aria-label="${VP_LABEL[id]}">`;

function ventaHTML(price) {
  const V = ventaParams(), P = gastosParams(), pba = LUGAR.where === 'pba';
  return `<div class="calc" id="venta">
    <p class="m-lead">Cuánto te queda al vender un departamento, después de los gastos. Los porcentajes son los habituales: cambialos si la inmobiliaria o el escribano te pasan otros. Quedan guardados.</p>
    <div class="calc-in">
      <label class="f">Precio de venta (USD)<input type="number" min="0" step="1000" id="ventaPrice" value="${Math.round(price || 100000)}"></label>
      ${whereSelect()}
      <div class="calc-opts">
        <label class="toggle"><input type="checkbox" data-vp="inmo"${V.inmo ? ' checked' : ''}> Lo vendo a través de una inmobiliaria</label>
        <label class="toggle"><input type="checkbox" data-vp="unica"${V.unica ? ' checked' : ''}> Quien compra lo va a usar como su única vivienda${pba ? '' : ` (la operación no paga sellos hasta $ ${fmt(P.tope)})`}</label>
        ${pba ? `<label class="toggle"><input type="checkbox" data-gp="pbaExenta"${P.pbaExenta ? ' checked' : ''}> Su valuación fiscal sin índice corrector es de hasta $ ${fmt(P.pbaTope)}</label>` : ''}
        <label class="toggle"><input type="checkbox" data-vp="hipoteca"${V.hipoteca ? ' checked' : ''}> Tiene una hipoteca que hay que cancelar</label>
      </div>
    </div>
    <table class="ref calc-t">
      <thead><tr><th>Concepto</th><th class="num">%</th><th class="num">USD</th></tr></thead>
      <tbody>
        <tr data-row="inmo"><th>Comisión inmobiliaria<small>${pba ? 'Suele ser entre 3 % y 4 %, y se negocia.' : 'Lo habitual es 3 %, y se negocia.'}</small></th><td class="num">${vnum('comision', V.comision)}</td><td class="num" data-vout="com"></td></tr>
        <tr data-row="inmo"><th>IVA sobre la comisión</th><td class="num">${vnum('ivaCom', V.ivaCom)}</td><td class="num" data-vout="ivaCom"></td></tr>
        <tr><th>Impuesto de sellos<small><span data-vout="sellosNota"></span>. En la columna %, la parte que pagás vos (por costumbre, la mitad).</small></th><td class="num">${vnum('parte', V.parte)}</td><td class="num" data-vout="sellos"></td></tr>
        <tr><th>Certificados de dominio, inhibición y deudas<small>Los pide el escribano; a ese porcentaje se suman $ ${fmt(V.certFijo)} (tope: $ ${fmt(V.certTope)}).${pba ? ' En la Provincia el arancel es otro: tomalo como referencia.' : ''}</small></th><td class="num">${vnum('cert', V.cert)}</td><td class="num" data-vout="cert"></td></tr>
        <tr data-row="hipoteca"><th>Cancelación de la hipoteca<small>Honorarios del escribano: a ese porcentaje se suman $ ${fmt(V.cancFijo)} (tope: $ ${fmt(V.cancTope)}).</small></th><td class="num">${vnum('canc', V.canc)}</td><td class="num" data-vout="canc"></td></tr>
        <tr><th>IVA sobre los honorarios del escribano<small>No va si el escribano es monotributista.</small></th><td class="num">${vnum('ivaEsc', V.ivaEsc)}</td><td class="num" data-vout="ivaEsc"></td></tr>
        <tr><th>Impuesto a las ganancias<small>Desde 2026, una persona que vende un inmueble de forma ocasional no lo paga (antes era 15 % de la ganancia, si se compró desde 2018). El impuesto a la transferencia (ITI) ya no existe.</small></th><td class="num"></td><td class="num">USD 0</td></tr>
      </tbody>
      <tfoot>
        <tr><th>Gastos de venta</th><td class="num" data-vout="pct"></td><td class="num" data-vout="total"></td></tr>
        <tr class="grand"><th>Te queda</th><td></td><td class="num" data-vout="neto"></td></tr>
      </tfoot>
    </table>
    <p class="hint">Antes de escriturar, las expensas, el ABL, la AySA y los demás servicios tienen que estar al día: el escribano pide los certificados de libre deuda. Si comprás otra vivienda con lo que cobrás, mirá también los <button class="link" data-help="gastos">gastos de compra</button>.</p>
    <p><button class="link" id="ventaReset">Volver a los valores por defecto</button></p>
    <h3>De dónde salen los valores</h3>
    <p class="hint">Revisados el ${dmy(GASTOS_REVISADO)}.${staleHTML(GASTOS_REVISADO, 120)}</p>
    <ul class="steps src-list">${VENTA_SOURCES.map(([what, who, url]) => `<li>${what}: <a href="${url}" target="_blank" rel="noopener">${who}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una estimación, no un consejo impositivo: si vendés como empresa o te dedicás a comprar y vender, la cuenta es otra. Pedile al escribano un presupuesto antes de firmar.</p>
  </div>`;
}

function updateVenta() {
  const box = $('#venta');
  if (!box) return;
  const price = Number($('#ventaPrice').value) || 0;
  const V = ventaParams(), r = calcVenta(price, V);
  const out = { ...r, pct: `${dec(r.pct.toFixed(1))} %` };
  for (const el of $$('[data-vout]', box)) {
    const v = out[el.dataset.vout];
    el.textContent = typeof v === 'number' ? 'USD ' + fmt(v) : v;
  }
  $$('[data-row=inmo]', box).forEach(tr => tr.classList.toggle('off', !V.inmo));
  $$('[data-row=hipoteca]', box).forEach(tr => tr.classList.toggle('off', !V.hipoteca));
}

function wireVenta() {
  const redraw = () => {
    const price = Number($('#ventaPrice').value) || 0;
    $('#venta').outerHTML = ventaHTML(price);
    updateVenta();
  };
  document.addEventListener('input', e => {
    if (!e.target.closest('#venta')) return;
    if (e.target.matches('[data-where]')) {  // cambian las filas: se vuelve a armar
      LUGAR.where = e.target.value;
      redraw();
      $('#venta [data-where]')?.focus();
      return;
    }
    const k = e.target.dataset.vp, g = e.target.dataset.gp;
    if (k) {
      const own = ownVenta();
      const v = e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value);
      if (v === VENTA_DEF[k]) delete own[k]; else own[k] = v;
      store('gastosVenta', JSON.stringify(own));
    } else if (g) {  // (lo de la Provincia es del departamento: lo comparte con la de compra)
      const own = ownGastos();
      if (e.target.checked === gastosDefaults()[g]) delete own[g]; else own[g] = e.target.checked;
      store('gastos', JSON.stringify(own));
    }
    updateVenta();
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#ventaReset')) return;
    store('gastosVenta', '{}');
    redraw();
  });
}

// ----------------------------------------------------------------------------
// Recorrido de bienvenida
// ----------------------------------------------------------------------------
const TOUR = [
  { title: 'Bienvenida a Jacarandá', text: 'En un minuto te muestro dónde está cada cosa. Podés salir cuando quieras con “Saltar” y volver a verlo desde Ayuda.' },
  { sel: '.filters-tools', title: 'Asistente y Mis filtros', text: '“Asistente” arma la búsqueda con unas pocas preguntas. “Mis filtros” guarda los filtros de ahora con un nombre (podés tener varios) para volver a ellos con un clic.' },
  { sel: '.fgroup[data-g=precio]', title: 'Precio y gastos', text: 'Hasta cuánto podés pagar, en dólares. También podés poner un tope de expensas o de precio por m².' },
  { sel: '.fgroup[data-g=barrios]', title: 'Ubicación', text: 'Tocá un barrio para marcarlo. Cada toque lo cambia: 1 = obligatoria (solo muestra ese), 2 = deseable (los que la tienen suben en la lista), 3 = excluida. Así funcionan todas las opciones de los filtros. Abajo están el resto de los barrios, las comunas y la búsqueda “cerca de una dirección”.' },
  { sel: '.fgroup[data-g=tamano]', title: 'Tamaño', text: 'Ambientes, dormitorios, baños y metros. Un 2 ambientes es living más un dormitorio.' },
  { sel: '.fgroup[data-g=caract]', title: 'Características', text: 'Las más buscadas están a la vista; el resto, en “Más características”. Marcá como deseable lo que te gustaría tener: los que tengan más aparecen primero.' },
  { sel: '#quick', title: 'Atajos', text: 'Lo más usado, a un toque: nuevos, bajaron de precio, más baratos que parecidos, apto crédito y con balcón.' },
  { sel: '.results-tools', title: 'Orden y vista', text: 'Elegí el orden de la lista y si querés ver la lista, el mapa o los dos. El signo de pregunta explica cómo se ordena.' },
  { sel: '.card', title: 'Cada departamento', text: 'El corazón lo guarda en favoritos y “Comparar” lo pone al lado de otros. Tocá la tarjeta para ver todas las fotos, anotar cosas y ver el historial de precio.' },
  { sel: '#favBtn', title: 'Favoritos', text: 'Muestra solo los que guardaste con el corazón, sin aplicar los filtros. Tocalo de nuevo para volver a la búsqueda.' },
  { sel: '.gutter[data-gutter=map]', alt: '.gutter[data-gutter=filters]', title: 'Paneles a tu medida', text: 'Arrastrá los bordes entre los filtros, la lista y el mapa para hacerlos más anchos o más angostos. La flecha junto a “Filtros” los oculta para ganar lugar.' },
  { sel: '#updateBtn', title: 'Buscar novedades', text: 'Revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre y trae lo nuevo. En Ajustes podés dejarlo programado para todos los días y cambiar el rango de precios que busca.' },
  { sel: '#helpBtn', title: 'Ayuda', text: 'Acá está todo esto y más: precio del m² por barrio, las calculadoras de gastos de compra y de venta, orientación y luz, y qué revisar antes de comprar. La luna de al lado pasa a modo oscuro.' },
];

const T = { i: 0, el: null, opened: [] };  // opened: secciones que abrió el recorrido (se vuelven a cerrar)
const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

function tourTarget(step) {
  for (const sel of [step.sel, step.alt].filter(Boolean)) {
    const el = $(sel);
    if (visible(el)) return el;
  }
  return null;
}

function startTour(i = 0) {
  if (!T.el) {
    T.el = document.createElement('div');
    T.el.className = 'tour';
    T.el.setAttribute('role', 'dialog');
    T.el.setAttribute('aria-modal', 'true');
    T.el.innerHTML = '<div class="tour-hole"></div><div class="tour-pop" aria-live="polite"></div>';
    document.body.appendChild(T.el);
    T.el.addEventListener('click', e => {
      if (e.target.closest('[data-tnext]')) tourGo(T.i + 1, 1);
      else if (e.target.closest('[data-tprev]')) tourGo(T.i - 1, -1);
      else if (e.target.closest('[data-tend]')) endTour();
    });
    T.onKey = e => {
      if (!['Escape', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      e.stopPropagation();  // el Escape no cierra además el detalle o la ventana de atrás
      if (e.key === 'Escape') endTour();
      else tourGo(T.i + (e.key === 'ArrowRight' ? 1 : -1), e.key === 'ArrowRight' ? 1 : -1);
    };
    T.onResize = debounce(() => tourGo(T.i, 1), 120);
    document.addEventListener('keydown', T.onKey, true);
    window.addEventListener('resize', T.onResize);
  }
  tourGo(i, 1);
}

function tourGo(i, dir) {
  if (i >= TOUR.length) { endTour(); return; }
  if (i < 0) i = 0;
  const step = TOUR[i];
  let target = null;
  if (step.sel) {
    const d = $(step.sel);
    if (d && d.tagName === 'DETAILS' && !d.open) { d.open = true; T.opened.push(d); }
    target = tourTarget(step);
    if (!target) { tourGo(i + dir, dir); return; }  // no está a la vista (por ejemplo, el mapa en pantallas chicas)
    target.scrollIntoView({ block: 'nearest' });
  }
  T.i = i;
  const pop = $('.tour-pop', T.el), hole = $('.tour-hole', T.el);
  const last = i === TOUR.length - 1;
  pop.innerHTML = `<h3>${esc(step.title)}</h3><p>${esc(step.text)}</p>
    <div class="tour-foot">
      <button class="link" data-tend>${last ? 'Cerrar' : 'Saltar'}</button>
      <span class="tour-step">${i + 1} de ${TOUR.length}</span>
      <span class="tour-btns">${i ? '<button class="ghost small" data-tprev>Anterior</button>' : ''}<button class="primary small" data-tnext>${last ? 'Terminar' : i ? 'Siguiente' : 'Empezar'}</button></span>
    </div>`;
  requestAnimationFrame(() => {
    const W = innerWidth, H = innerHeight, pw = pop.offsetWidth, ph = pop.offsetHeight, gap = 14;
    if (!target) {
      hole.className = 'tour-hole none';
      Object.assign(hole.style, { top: '50%', left: '50%', width: '0px', height: '0px' });
      Object.assign(pop.style, { top: `${(H - ph) / 2}px`, left: `${(W - pw) / 2}px` });
    } else {
      const r = target.getBoundingClientRect(), pad = 6;
      const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
      const bottom = Math.min(H - 4, r.bottom + pad), right = Math.min(W - 4, r.right + pad);
      hole.className = 'tour-hole';
      Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      let x, y;
      if (right + gap + pw < W) { x = right + gap; y = top; }
      else if (left - gap - pw > 0) { x = left - gap - pw; y = top; }
      else if (bottom + gap + ph < H) { x = left; y = bottom + gap; }
      else { x = left; y = top - gap - ph; }
      x = Math.min(Math.max(12, x), W - pw - 12);
      y = Math.min(Math.max(12, y), H - ph - 12);
      Object.assign(pop.style, { top: `${y}px`, left: `${x}px` });
    }
    $('[data-tnext]', pop)?.focus();
  });
}

function endTour() {
  if (!T.el) return;
  document.removeEventListener('keydown', T.onKey, true);
  window.removeEventListener('resize', T.onResize);
  T.el.remove();
  T.el = null;
  T.opened.forEach(d => { d.open = false; });
  T.opened = [];
  store('recorridoVisto', '1');
}

function maybeStartTour() {
  if (!store('recorridoVisto') && S.items.length) setTimeout(() => startTour(), 500);
}
