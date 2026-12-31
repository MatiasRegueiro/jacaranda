'use strict';
// Las guías de /ayuda/: cómo se usa Jacarandá, qué mirar antes de comprar, cómo es la zona y las palabras de los avisos.
// Los temas con cuentas (crédito, gastos, precios) tienen su página, en la barra de arriba: no se repiten acá.

const helpLink = (url, text) => `<a href="${url}">${text}</a>`;

const checklist = items => `<ul class="check">${items.map(t => `<li><label><input type="checkbox"><span>${t}</span></label></li>`).join('')}</ul>`;

const helpUso = () => `
    <h3>Buscar con una frase</h3>
    <p>En la caja de arriba escribí lo que buscás, como lo dirías: <b>“3 ambientes en Palermo hasta 120 mil con balcón”</b>. Abajo aparece lo que se entendió; con ${boton('Aplicar')} (o Enter) pasa a los filtros. Entiende precios, ambientes, metros, barrios y zonas, características (“con”, “sin”, “si se puede”) y lo que querés tener cerca.</p>
    <p>También busca palabras y direcciones en los avisos, como “parquet” o “Gurruchaga 1500”. Alcanza con el principio: “balc” encuentra “balcón”.</p>
    <h3>Obligatorio, deseable o excluido</h3>
    <p>Cada opción de los filtros cambia cada vez que la tocás:</p>
    <ul class="steps">
      <li>${opcion('obligatoria', 2)} 1 toque: solo aparecen los que la tienen.</li>
      <li>${opcion('deseable', 1)} 2 toques: no saca a ninguno, pero los que la tienen suben en la lista.</li>
      <li>${opcion('excluida', -1)} 3 toques: saca a los que la tienen.</li>
      <li>${opcion('sin marcar')} 4 toques (o clic derecho): vuelve a como estaba.</li>
    </ul>
    <p>Las obligatorias del mismo tipo se suman: con Palermo y Colegiales ves los de cualquiera de los dos. Las de tipos distintos se combinan: Palermo y Balcón muestra los de Palermo que tienen balcón. En <b>Ubicación</b> también se suman las deseables: con Palermo obligatorio y Barrio Norte deseable ves los de los dos, y los de Barrio Norte van más arriba.</p>
    <h3>La ventana de filtros</h3>
    <ul class="steps">
      <li>Cada cambio se aplica en el momento, y el botón de abajo dice cuántos departamentos quedan.</li>
      <li><b>Tamaño:</b> se pueden marcar varios seguidos. Tocar el 2 y el 4 es de 2 a 4 ambientes.</li>
      <li><b>Antigüedad:</b> los terminados y los que están en obra van por separado y se suman. La fecha de entrega es de los que están en obra: al elegirla quedan solo los que dicen para cuándo son.</li>
      <li>Lo que elegiste queda en un renglón, arriba de la lista: tocalo para cambiarlo, o la × para sacarlo. ${boton('Limpiar filtros')} saca todo, menos tu precio máximo y lo guardado en ${boton('Mis filtros')}.</li>
    </ul>
    <h3>Los atajos de arriba de la lista</h3>
    <ul class="steps">
      <li>${boton('Nuevos')}: los que aparecieron en los últimos 3 días y todavía no los abriste.</li>
      <li>${boton('Bajaron')}: los que bajaron de precio desde que Jacarandá los sigue.</li>
      <li>${boton('Buen precio')}: los que piden al menos un 15 % menos por m² que otros parecidos del mismo barrio.</li>
    </ul>
    <h3>Asistente y Mis filtros</h3>
    <p>${boton('Asistente')}, arriba en la ventana de filtros, arma la búsqueda paso a paso. Arranca con los filtros que tenés puestos, podés saltear lo que no te importe y, si salís sin terminar, no cambia nada.</p>
    <p>${boton('Mis filtros')}, al lado, guarda los filtros de ahora con un nombre, para volver a ellos con un clic. Podés tener varios (por ejemplo, uno por zona) y desde ahí mismo cambiarles el nombre, actualizarlos o borrarlos.</p>
    <h3>Si un aviso no dice algo</h3>
    <p>Si marcás algo como obligatorio y el aviso no lo informa, <b>no aparece</b>: no se sabe si cumple. Para verlos igual, activalo en ${enFiltros('Mis marcas y otras opciones')}.</p>
    <p><a class="ghost small" href="/buscar/?recorrido">Ver el recorrido de bienvenida</a></p>`;

const helpLista = () => `
    <h3>Los colores</h3>
    <ul class="legend-list">
      <li><i class="dot d-base"></i><b>Departamento</b> sin ninguna de las marcas de abajo.</li>
      <li><i class="dot d-new"></i><b>Nuevo:</b> apareció en los últimos 3 días y todavía no lo abriste. Que otro portal publique uno que ya estaba no lo hace nuevo.</li>
      <li><i class="dot d-drop"></i><b>Bajó de precio</b> desde que Jacarandá lo vio por primera vez.</li>
      <li><i class="dot d-fav"></i><b>Favorito.</b></li>
      <li><i class="dot d-fav d-encanta"></i><b>Me encanta:</b> un favorito con el corazón dorado.</li>
      <li><i class="dot d-seen"></i><b>Ya lo viste:</b> abriste su ficha alguna vez.</li>
      <li><i class="dot d-hot"></i><b>El que estás mirando,</b> en la lista o en el mapa.</li>
      <li><i class="dot d-stack"></i><b>Varios en el mismo lugar</b> (un punto con un aro): un edificio con varias unidades publicadas. Al tocarlo se listan todas, de la más barata a la más cara.</li>
      <li><i class="d-grupo">9</i> <b>Un círculo con un número:</b> cuántos hay en esa parte del mapa. Tocalo para acercarlo hasta que se separan. Tus favoritos se ven siempre, cada uno con su punto.</li>
      <li><span class="fl"><span class="desc">Borde punteado</span></span> la característica sale solo de la descripción, así que puede no ser exacta. No cuentan las que se niegan (“sin encargado”), las que se pagan aparte (“cochera opcional”) ni lo que es de todo el edificio, como el horno del SUM o la terraza común.</li>
    </ul>
    <h3>Avisos para mirar con cuidado</h3>
    <ul class="steps">
      <li><span class="flag odd demo">Revisar datos</span> algo no cierra: un precio por m² muy lejos del de otros parecidos, más dormitorios que ambientes, expensas imposibles. La ficha dice qué es.</li>
      <li><b>Reservado o vendido:</b> lo dice el título o la descripción, pero sigue publicado. Conviene preguntar antes de ir.</li>
      <li><b>“Es solo el anticipo”:</b> algunos avisos de pozo publican el anticipo como si fuera el precio. Si la descripción dice el total, Jacarandá muestra ese; si dice el porcentaje o las cuotas, lo calcula (con “≈” adelante). Si no dice nada, cuenta como “precio a consultar”.</li>
      <li><b>“¿En pozo?”:</b> dice “a estrenar”, pero la descripción habla de preventa, de una entrega futura o de cuotas que se ajustan por el costo de la construcción. Para sacarlos, en ${enFiltros('Antigüedad')} marcá ${opcion('A estrenar, pero parece pozo', -1)} (excluida).</li>
      <li><b>Precios en pesos:</b> se pasan a dólares con el MEP del día de la búsqueda.</li>
    </ul>
    <p>Los que tienen datos para revisar se pueden ocultar en ${enFiltros('Mis marcas y otras opciones')}; los reservados y vendidos, en ${enFiltros('Publicación y portales')}.</p>
    <h3>El mapa</h3>
    <p>Cada punto es un departamento; de cerca, con su precio. Al tocarlo, la lista baja hasta su tarjeta.</p>
    <ul class="steps">
      <li>${boton('Capas')}: lo que hay en la zona, como transporte, escuelas, espacios verdes, comercios, ruido u obras. En ${boton('Referencias')} está qué es cada color. Qué mide cada una se explica en ${helpLink('#entorno', 'El entorno')}.</li>
      <li>${boton('Dibujar una zona')}: marcá el contorno con el mouse o el dedo y quedan solo los de adentro.</li>
      <li>${boton('Solo lo que se ve')}: deja en la lista lo que entra en la parte del mapa que estás mirando.</li>
      <li><b>Ver la calle:</b> tocá el muñequito, arriba del + y el −, y después un lugar del mapa. Se abre Street View en otra pestaña.</li>
    </ul>
    <p>Cada departamento va donde lo ubica el portal. Si el portal no trae el punto, o cae lejos del barrio que dice el aviso, Jacarandá lo ubica por la dirección y lo aclara: “ubicación aproximada”.</p>
    <h3>La lista y el mapa en la computadora</h3>
    <p>Arrastrá el borde entre los dos para cambiar cuánto ocupa cada uno; con doble clic vuelve a como estaba. Los tres botones de al lado del orden muestran ${boton('solo la lista')} ${boton('las dos cosas')} o ${boton('solo el mapa')}.</p>`;

const helpFicha = () => `
    <p>Tocá una tarjeta para abrirla. Tiene las fotos, lo principal de un vistazo, lo que conviene revisar, la descripción, cómo se compara el precio y cómo es la zona. Al costado (en el celular, debajo de los datos) quedan los links a cada portal, tus marcas y tu nota.</p>
    <h3>Pasar de una a otra</h3>
    <ul class="steps">
      <li>${boton('Volver a la lista')} (o Atrás, o Escape) te deja donde estabas.</li>
      <li>${boton('Anterior')} y ${boton('Siguiente')}, o las flechas del teclado, siguen el orden de la lista. En el medio dice por cuál vas: “15 de 30”.</li>
      <li>Para abrirla en otra pestaña, Ctrl + clic en la tarjeta (⌘ en Mac). Lo que marcás en una pestaña se ve en las demás.</li>
    </ul>
    <h3>Hace cuánto está publicado</h3>
    <p>Es lo que dice Zonaprop. Si no está ahí, se usa otro portal: Mercado Libre da algo aproximado (“hace 4 meses”) y Argenprop no lo dice. Si en otro portal está desde bastante antes, también se avisa: a veces un aviso viejo se vuelve a cargar y parece nuevo.</p>
    <h3>Notas, visitas y descartados</h3>
    <p>En la ficha podés anotar cosas, marcar si ya lo contactaste o lo visitaste y descartarlo con ${boton('Descartar')}. Al hacerlo podés decir <b>por qué</b> (caro, poca luz, lo que quieras escribir).</p>
    <p>Los descartados dejan de aparecer. Para volver a verlos, andá a ${enFiltros('Mis marcas y otras opciones')} y elegí ${opcion('Los descartados', 2)}: cada uno dice el motivo, que se cambia en su ficha.</p>
    <h3>Ya lo viste</h3>
    <p>Los que abrís quedan marcados. Para sacar la marca, tocá la × de ${boton('Ya lo viste')} en la foto, o ${boton('Marcar como no visto')} en ${boton('Más datos del aviso')}, al final de la ficha. Para sacarlas todas, en ${helpLink('/ajustes/#vistos', 'Ajustes')}.</p>`;

const helpMarcas = () => `
    <h3>Favoritos y Me encanta</h3>
    <p>El corazón de la foto guarda el departamento en favoritos <span class="cz" aria-hidden="true">♥</span>. Tocalo <b>otra vez</b> y pasa a <b>Me encanta</b> <span class="cz oro" aria-hidden="true">♥</span>: queda dorado, con un borde dorado, y va primero. Con un toque más, lo sacás de favoritos.</p>
    <p>${boton('Favoritos')}, arriba, muestra los tuyos sin aplicar los filtros; los que no los cumplen lo aclaran. Los que dejan de publicarse siguen ahí, marcados: <span class="flag gone demo">Ya no está publicado</span>.</p>
    <h3>Compararlos</h3>
    <ul class="steps">
      <li>${boton('Comparar')}, en cada tarjeta, junta hasta 4 departamentos en una tabla.</li>
      <li>${boton('Excel')}: una planilla con todos los datos de cada favorito, tus notas y el enlace al aviso. Los que te encantan van con fondo y borde dorados; si en la columna “Me encanta” escribís “Sí” en otro, también se destaca.</li>
      <li>${boton('PDF')}: una hoja por departamento, con sus fotos, los datos, los enlaces a cada portal, el mapa de la cuadra y un recuadro para escribir. Lo que escribas queda en ese archivo y no pasa a Jacarandá: guardalo para no perderlo.</li>
    </ul>
    <p>En los dos, el <b>verde</b> es a favor y el <b>rojo</b>, en contra. El precio por m² se compara con los parecidos (mismo barrio, ambientes y antigüedad). En “Aire acondicionado”, “Sí” es un equipo instalado y “Preinstalación”, solo los caños y la conexión. Un renglón que ninguno informa no aparece.</p>
    <p>Las fotos del PDF las baja la PC de casa. Si recién marcaste uno, puede salir con menos: descargalo de nuevo en unos minutos.</p>
    <h3>Favoritos de Zonaprop</h3>
    <p>Lo que guardás en tu cuenta de Zonaprop puede pasar solo a tus favoritos de Jacarandá. Se conecta una vez, en ${helpLink('/ajustes/#zonaprop', 'Ajustes')}. Desde entonces se lee al empezar cada búsqueda y cuando abrís Jacarandá.</p>
    <ul class="steps">
      <li>Es en un solo sentido: lo que marcás o sacás en Jacarandá no cambia Zonaprop.</li>
      <li>Si sacás uno en Zonaprop, se saca también acá. Si lo sacás acá y sigue guardado allá, no vuelve.</li>
      <li>Los que Jacarandá no tenía (de otro barrio o fuera del rango de precios) se suman en la próxima búsqueda.</li>
      <li>Los emprendimientos enteros no pasan: guardá en Zonaprop la unidad que te interesa.</li>
      <li>Si la sesión vence y la PC no puede volver a entrar, se avisa y no se cambia nada.</li>
    </ul>`;

const helpPerfil = () => `
    <h3>Cada persona, con lo suyo</h3>
    <p>Cada una entra con su nombre y su contraseña y tiene sus propios filtros, favoritos, notas y marcas. Los cambios se guardan solos en unos segundos y se ven en cualquier compu o celular donde entres.</p>
    <p>La contraseña se cambia en ${helpLink('/ajustes/#cuenta', 'Ajustes')}, donde quien administra Jacarandá también suma o borra personas. Al salir, desde el ${boton('Menú')}, se borra de ese navegador todo lo tuyo; tus filtros y favoritos quedan en tu cuenta.</p>
    <h3>Instalarla como una aplicación</h3>
    <p>Queda con su ícono y se abre en su propia ventana:</p>
    <ul class="steps">
      <li><b>Android</b>, en Chrome: menú ⋮ y <b>Agregar a la pantalla principal</b>.</li>
      <li><b>iPhone</b>, en Safari: Compartir y <b>Agregar a inicio</b>.</li>
      <li><b>Computadora</b>, en Chrome o Edge: el ícono de instalar, a la derecha de la dirección.</li>
    </ul>
    <p>La página queda guardada en cada aparato para abrir más rápido. Cuando hay una versión nueva, aparece arriba un aviso para recargar.</p>`;

const helpNovedades = () => `
    <h3>Cuándo y dónde busca</h3>
    <p>Busca sola la primera vez que alguien abre Jacarandá en el día (se puede apagar en Ajustes) y cada vez que tocás ${boton('Buscar novedades')}. Revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre en los 48 barrios de la Ciudad, en Vicente López y en San Isidro (Cabaprop, solo en la Ciudad), dentro del rango de precios que elegiste en ${helpLink('/ajustes/#busqueda', 'Ajustes')}.</p>
    <p>Lo hace la PC de casa, porque los portales no dejan buscar desde los servidores de GitHub. Si está apagada, la búsqueda espera hasta 24 horas y arranca cuando se prende. Mientras tanto podés seguir usando la página o cerrarla.</p>
    <h3>Qué lee</h3>
    <ul class="steps">
      <li><b>La primera del día es completa:</b> lee los listados enteros. Así ve los cambios de precio de los avisos viejos y saca los que ya no están.</li>
      <li><b>Las demás son rápidas:</b> leen lo último que se publicó en cada portal, hasta donde empiezan los avisos que ya conoce.</li>
      <li>Si un portal pide confirmar que no sos un robot y no pasa solo, queda para la próxima. Lo que no se pudo leer queda como estaba.</li>
    </ul>
    <h3>Qué cuenta como nuevo</h3>
    <p>Uno que apareció en los últimos 3 días, no estaba en ningún portal y todavía no abriste. No se marcan los que entran porque ampliaste el rango de precios, ni un aviso que la inmobiliaria borró y volvió a cargar: ese conserva desde cuándo está y sus precios anteriores, así que si vuelve más barato figura que bajó.</p>
    <h3>Cuándo dos avisos son el mismo departamento</h3>
    <p>Cada departamento aparece una sola vez, aunque esté en varios portales o repetido en el mismo. Se juntan cuando:</p>
    <ul class="steps">
      <li>Están en la misma cuadra o a menos de 150 m, y piden casi lo mismo.</li>
      <li>Algo más los une: la misma inmobiliaria, el mismo texto o los mismos metros.</li>
      <li>No se contradicen: mismos ambientes y dormitorios, superficie parecida, y ninguno dice otro piso u otra unidad. Un solo dato distinto suele ser un error de carga; varios a la vez, no.</li>
      <li>Si la misma inmobiliaria cambió el precio en un solo portal (hasta 15 %), también van juntos: el mismo texto, el mismo lugar y los mismos metros. En uno a estrenar o en obra no, porque ahí suele ser otra unidad.</li>
    </ul>
    <p>Un emprendimiento de Zonaprop (un aviso con varias unidades) no es un departamento: cada unidad que entra en tu rango de precios aparece aparte.</p>`;

const helpOrden = () => `
    <h3>“Más deseables primero”</h3>
    <p>Las opciones ${opcion('obligatorias', 2)} y ${opcion('excluidas', -1)} deciden qué departamentos aparecen. Las ${opcion('deseables', 1)} no sacan a ninguno: deciden el orden.</p>
    <ol class="steps">
      <li>Primero van los que cumplen más de tus deseables. Cada tarjeta dice cuántas tiene (“Tiene 4 de 5 deseables”) y, de las que faltan, cuáles no tiene y cuáles el aviso no dice.</li>
      <li>Si empatan, el publicado más recientemente, o lo que elijas en “Si empatan, por”.</li>
      <li>Si siguen empatados, el más barato.</li>
    </ol>
    <p>Si no marcaste ninguna deseable, es igual a “Más nuevos”.</p>
    <h3>Los otros órdenes</h3>
    <ul class="steps">
      <li><b>Más nuevos:</b> los publicados más recientemente.</li>
      <li><b>Menor precio</b>, <b>Mayor precio</b> y <b>Menor precio por m².</b></li>
      <li><b>Más grandes</b>, por superficie <b>total</b> (suma balcones, patios y terrazas) o <b>cubierta</b> (solo lo techado). Si un aviso no dice una, se usa la otra.</li>
      <li><b>Mayor baja de precio</b>, desde que Jacarandá los vio por primera vez.</li>
      <li><b>Más baratos que parecidos:</b> compara el precio por m² con el de otros del mismo barrio, con los mismos ambientes y antigüedad parecida. Se usa el valor del medio: la mitad pide menos y la mitad, más. Más barato no siempre es una oportunidad: puede necesitar arreglos, ser interno o estar en una cuadra peor.</li>
      <li><b>Más cerca de la dirección:</b> cuando elegiste una en “Cerca de una dirección o lugar”.</li>
    </ul>
    <h3>Combinar dos órdenes</h3>
    <p>“Si empatan, por” ordena los que empatan en el primero. Por ejemplo, “Más deseables primero” y “Más grandes” pone arriba los que tienen más deseables y, entre los que tienen la misma cantidad, los más grandes. Con el precio casi no hay empates, así que cambia poco.</p>`;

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
      <li>El ruido estimado de cada cuadra, las zonas inundables, los boliches y lo que hay cerca están en ${helpLink('#entorno', 'El entorno')}.</li>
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
    <p>Cuánta plata hace falta además del precio está en ${helpLink('/gastos/compra/', 'Gastos de compra')}.</p>
    <p class="hint">Esta lista es orientativa. Para la compra, consultá con un escribano o un profesional de confianza.</p>`;

// Las 15 comunas y sus barrios (los mismos que geo.COMUNA_DE; los compara tests/test_pagina.py)
const COMUNAS = [
  'Constitución, Monserrat, Puerto Madero, Retiro, San Nicolás, San Telmo',
  'Recoleta',
  'Balvanera, San Cristóbal',
  'Barracas, La Boca, Nueva Pompeya, Parque Patricios',
  'Almagro, Boedo',
  'Caballito',
  'Flores, Parque Chacabuco',
  'Villa Lugano, Villa Riachuelo, Villa Soldati',
  'Liniers, Mataderos, Parque Avellaneda',
  'Floresta, Monte Castro, Vélez Sársfield, Versalles, Villa Luro, Villa Real',
  'Villa del Parque, Villa Devoto, Villa General Mitre, Villa Santa Rita',
  'Coghlan, Saavedra, Villa Pueyrredón, Villa Urquiza',
  'Belgrano, Colegiales, Núñez',
  'Palermo',
  'Agronomía, Chacarita, La Paternal, Parque Chas, Villa Crespo, Villa Ortúzar',
];

const helpComunas = () => `
    <p>La Ciudad se divide en 15 comunas, y cada una agrupa varios barrios oficiales. Jacarandá busca en todos.</p>
    <table class="ref comunas"><tbody>${COMUNAS.map((barrios, i) => `<tr><th>Comuna ${i + 1}</th><td>${barrios}</td></tr>`).join('')}</tbody></table>
    <ul class="steps">
      <li><b>Barrio Norte</b> no es un barrio oficial: es una zona conocida, casi toda dentro de Recoleta. Lo mismo pasa con Palermo Soho, Palermo Hollywood, Las Cañitas o Almagro Norte, que figuran en “Zona según el aviso”.</li>
      <li>Jacarandá ubica cada departamento en su barrio oficial según el punto del mapa, aunque el aviso diga otra cosa. Por eso un aviso que dice “Palermo” puede figurar en Colegiales o Villa Crespo.</li>
      <li>Si el aviso escribe el barrio de otra forma (“Boca”, “Pompeya”, “San Cristobal” sin tilde), cuenta como el barrio oficial.</li>
      <li>Jacarandá también busca en Vicente López y San Isidro, partidos de la Provincia de Buenos Aires (en ${enFiltros('Gran Buenos Aires')}). Ahí no hay comunas: cada departamento va en su partido, y la localidad (Olivos, Florida, Martínez, Béccar…) figura al lado del partido y en ${enFiltros('Zona según el aviso')}.</li>
    </ul>
    <p class="src">Fuente: <a href="https://buenosaires.gob.ar/gcaba_historico/gobierno/gestion-comunal/comunas" target="_blank" rel="noopener">Gobierno de la Ciudad, comunas</a>.</p>`;

// Fuentes de las capas del entorno (ver capas.py): [qué, quién, dirección]
const ENV_SOURCES = [
  ['Áreas de prevención de riesgo hídrico', 'Plano 7.2.8.3.1 del Código Urbanístico. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/riesgo-hidrico'],
  ['Sitios pasibles de anegamiento por precipitación (2019)', 'Ministerio de Justicia y Seguridad.', 'https://data.buenosaires.gob.ar/dataset/sitios-posibles-anegamiento'],
  ['Arroyos', 'Trazado de los arroyos entubados. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/arroyos'],
  ['Mapa de Ruido 2025 (día y noche)', 'Agencia de Protección Ambiental.', 'https://data.buenosaires.gob.ar/dataset/mapa-ruido'],
  ['Boliches (locales bailables)', 'Registro Público de Lugares Bailables. Agencia Gubernamental de Control.', 'https://data.buenosaires.gob.ar/dataset/locales-bailables'],
  ['Estaciones de subte, premetro, Metrobús y tren', 'SBASE y Secretaría de Transporte.', 'https://data.buenosaires.gob.ar/dataset/subte-estaciones'],
  ['Padrón de establecimientos educativos', 'Ministerio de Educación de la Ciudad (los de Vicente López y San Isidro, de Datos Abiertos de la Provincia).', 'https://data.buenosaires.gob.ar/dataset/establecimientos-educativos'],
  ['Espacios verdes públicos', 'Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/espacios-verdes'],
  ['Mapa del Delito', 'Ministerio de Seguridad.', 'https://data.buenosaires.gob.ar/dataset/delitos'],
  ['Obras iniciadas', 'Agencia Gubernamental de Control.', 'https://data.buenosaires.gob.ar/dataset/obras-iniciadas'],
  ['Arbolado público', 'Censo del arbolado de veredas y espacios verdes. Ministerio de Espacio Público.', 'https://data.buenosaires.gob.ar/dataset/arbolado-publico-lineal'],
  ['Paradas de colectivo (2019)', 'Secretaría de Transporte.', 'https://data.buenosaires.gob.ar/dataset/colectivos-paradas'],
  ['Tejido urbano (altura de los edificios, hasta 2021)', 'Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/tejido-urbano'],
];

const helpEntorno = () => `
    <p>Jacarandá cruza la ubicación de cada departamento con datos oficiales, que se descargan solos y se renuevan cada tanto.
      Los ves en la ficha de cada departamento (<b>La zona</b>), en ${enFiltros('Entorno')} y en las ${boton('Capas')} del mapa. En la
      lista, la tarjeta solo avisa lo que conviene mirar con cuidado: zona inundable, calle muy ruidosa o un boliche cerca. El tren, las escuelas y los comercios cubren también Vicente López y San Isidro; lo demás son mapas de la Ciudad:
      los departamentos de esos partidos no tienen esos datos y esos filtros no los sacan.</p>
    <p class="hint">Son una ayuda para preguntar mejor, no un veredicto: la ubicación de algunos avisos es aproximada y los mapas tienen límites.
      Confirmalo siempre en la visita.</p>

    <h3>Cerca: transporte, escuelas y plazas</h3>
    <ul class="steps">
      <li>En ${enFiltros('Entorno')}, “Que tenga cerca”, elegís la distancia (300, 500 u 800 m: unas 3, 5 u 8 cuadras) y marcás lo que querés tener cerca, con los toques de siempre (${opcion('obligatoria', 2)}, ${opcion('deseable', 1)} o ${opcion('excluida', -1)}).
        Subte y tren se suman entre sí (cualquiera de los dos); el transporte, la escuela y la plaza se combinan.</li>
      <li><span class="env tr demo"><i class="ln" style="background:#008067"></i>Subte D · 300 m</span> la estación de subte, premetro o tren más cercana, si está a menos de 500 m (si no hay, la del Metrobús). Se ve en la tarjeta si pedís algún transporte en los filtros. Las distancias son en línea recta: caminando es un poco más.
        En la ficha está la más cercana de cada línea, hasta 1 km.</li>
      <li><b>Transporte:</b> estaciones de subte, premetro y Metrobús de la Ciudad, y de tren de todo el Gran Buenos Aires.</li>
      <li><b>Colectivos:</b> en la Ciudad, las líneas que paran a menos de 400 m. La lista oficial es de 2019: alguna parada puede haberse mudado. En la Provincia se ve la parada más cercana, sin las líneas.</li>
      <li><b>Escuelas:</b> jardín, primaria y secundaria comunes (sin las de adultos ni las especiales), públicas y privadas. Que haya una cerca no asegura vacante.</li>
      <li><b>Plaza o parque:</b> plazas, parques y plazoletas de más de 1.000 m² (sin canteros). La distancia es hasta el borde.</li>
    </ul>

    <h3>Compras, comida y salud</h3>
    <ul class="steps">
      <li>Supermercados, panaderías, cafés, farmacias, hospitales y demás salen de <b>OpenStreetMap</b>, un mapa que cargan voluntarios: puede faltar un comercio o figurar uno que cerró.</li>
      <li>Se ven con el mapa de cerca: si está lejos, aparece un aviso con el botón ${boton('Acercar')}. Por ahora sirven para mirar, no para filtrar.</li>
    </ul>

    <h3>Sol y sombra</h3>
    <ul class="steps">
      <li>En la ficha de los departamentos de la Ciudad, ${boton('Sol y sombra')}, en las capas del mapa, dibuja la sombra que hacen los edificios a la hora que elijas, hoy, en invierno o en verano. Sirve para ver si uno de enfrente tapa el sol.</li>
      <li>Es la sombra <b>en el piso</b>, no en tu ventana: en un piso alto da más sol. Las alturas son las que midió la Ciudad hasta 2021, así que los edificios más nuevos no están.</li>
    </ul>

    <h3>Robos y hurtos</h3>
    <ul class="steps">
      <li>Salen del <b>Mapa del Delito</b> de la Ciudad: los robos (con violencia) y los hurtos (sin violencia) denunciados en el último año publicado, con el lugar donde pasaron.
        Jacarandá cuenta los que ocurrieron a menos de 300 m de cada departamento y los compara con el resto de la Ciudad: “más que en el 80 %” quiere decir que 8 de cada 10 lugares tienen menos.</li>
      <li>Son solo los denunciados, y se juntan donde circula más gente: avenidas, estaciones y zonas comerciales tienen más aunque a dos cuadras se viva tranquilo. Sirve para comparar zonas, no cuadras.</li>
      <li>En el mapa, la capa ${boton('Robos y hurtos')} pinta cada lugar según cómo se compara con el resto de la Ciudad: de azul, los que tienen menos que la mitad; de amarillo a rojo, los que tienen más. Tocá un lugar y te lo dice.</li>
    </ul>

    <h3>Obras en construcción</h3>
    <ul class="steps">
      <li>La capa ${boton('Obras')} marca los edificios nuevos que se están haciendo, las demoliciones y los terrenos donde ya se demolió. En la ficha, “Qué hay cerca” dice si hay alguna a menos de 150 m: sirve para saber si vas a tener ruido o si te pueden tapar la vista o el sol.</li>
      <li>Sale del registro de <b>obras iniciadas</b> de la Ciudad, que se actualiza todos los meses. Por dónde va cada una se sabe por las inspecciones obligatorias: la losa sobre la planta baja, la última losa, las paredes y los caños. No están las refacciones ni las ampliaciones.</li>
      <li>Muchas terminan y nunca piden la última inspección: si no hubo novedades en dos años (uno, si ya estaba en las terminaciones), no se muestra. Y un terreno demolido puede quedar vacío un buen tiempo.</li>
    </ul>

    <h3>Inundación</h3>
    <ul class="steps">
      <li><span class="env flood demo">Zona inundable</span> el departamento cae en un <b>área de prevención de riesgo hídrico</b> del Código Urbanístico
        o en un <b>sitio pasible de anegamiento por lluvias</b> que relevó la Ciudad en 2019 (marcado como crítico o a monitorear).</li>
      <li>Si queda a menos de 200 m de un <b>arroyo entubado</b> (Maldonado, Vega, Medrano, White…), la ficha lo dice. Estar cerca de un arroyo no significa por sí solo que se inunde.</li>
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
      ${ENV_SOURCES.map(([t, who, url]) => `<li><a href="${url}" target="_blank" rel="noopener">${t}</a>. ${who} Buenos Aires Data, licencia CC-BY 2.5 AR.</li>`).join('')}
      <li><a href="https://buenosaires.gob.ar/impacto-acustico/mapa-de-ruido" target="_blank" rel="noopener">Mapa de Ruido de la Ciudad: cómo se hizo</a>. Agencia de Protección Ambiental.</li>
      <li><a href="https://www.isglobal.org/en/-/isglobal-colabora-en-la-elaboracion-de-la-nuevas-guias-europeas-sobre-ruido-ambiental-de-la-oms" target="_blank" rel="noopener">Guías de ruido ambiental de la OMS (2018)</a>. ISGlobal.</li>
      <li>El mapa, los comercios y la salud: © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, servido por <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>. Las fotos satelitales son de Esri.</li>
    </ul>
    <p class="hint">De cuándo es cada mapa se ve en ${helpLink('/estado/', 'Estado de la búsqueda')} (después de entrar).</p>`;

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
  ['Crédito UVA', 'Préstamo hipotecario en pesos que se ajusta por inflación: la cuota está fija en UVA y sube en pesos con la UVA. Ver <a href="/creditos-hipotecarios/">Crédito hipotecario</a>.'],
  ['Dependencia de servicio', 'Cuarto chico, a veces con baño, pensado para personal doméstico. Hoy se usa como escritorio, cuarto de huéspedes o depósito.'],
  ['Dormitorio en suite', 'Dormitorio con baño propio.'],
  ['Dueño directo', 'Lo vende el propietario, sin inmobiliaria: no hay comisión, pero conviene que un escribano revise todo.'],
  ['Dúplex / tríplex', 'Departamento de dos (o tres) plantas unidas por una escalera interna.'],
  ['En pozo / en construcción', 'El edificio no está terminado; se suele pagar en cuotas hasta la entrega. En pozo se vende antes de que empiece la obra, o cuando recién empieza (también le dicen preventa); en construcción, ya se está levantando. Jacarandá usa lo que dice cada aviso.'],
  ['Encargado', 'Persona que cuida y limpia el edificio. Es uno de los gastos más grandes de las expensas.'],
  ['Escritura', 'La firma ante escribano que te hace dueño.'],
  ['Expensas', 'Lo que se paga por mes para los gastos del edificio (limpieza, encargado, ascensor, luz de los espacios comunes). Las extraordinarias son pagos aparte para obras o arreglos.'],
  ['Final de obra', 'Certificado de la Ciudad (o del municipio, en la Provincia) de que el edificio se terminó según los planos. Sin él no se puede escriturar ni pedir un crédito.'],
  ['Frente / contrafrente / interno / lateral', 'Hacia dónde dan las ventanas: a la calle, al pulmón de manzana, a un patio interno o a un costado del edificio. Ver <a href="#luz">Luz, orientación y ruido</a>.'],
  ['Horno / Solo anafe', 'Muchos departamentos nuevos traen solo anafe (las hornallas, sin horno). Ningún portal lo carga como dato: Jacarandá lo saca de la descripción, sin contar el del SUM. “Horno” es que la descripción lo nombra; “Solo anafe” es que nombra el anafe y no el horno. Para sacar los de solo anafe sin perder los que no dicen nada, marcá ' + opcion('Solo anafe', -1) + ' (excluida).'],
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
  ['Reciclado / a reciclar', 'Reciclado: renovado (cocina, baños, instalaciones). A reciclar: necesita obra. Jacarandá lo marca cuando el aviso lo dice del departamento entero, no si solo renovaron la cocina o el baño.'],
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

// Los temas de la ayuda, agrupados: [título del grupo, [[id, título, la guía], …]]
const HELP_GROUPS = [
  ['Usar Jacarandá', [
    ['uso', 'Los filtros', helpUso], ['orden', 'El orden de la lista', helpOrden], ['lista', 'La lista y el mapa', helpLista], ['ficha', 'La ficha', helpFicha],
    ['marcas', 'Favoritos', helpMarcas], ['novedades', 'Buscar novedades', helpNovedades], ['perfil', 'Tu perfil y la aplicación', helpPerfil],
  ]],
  ['Para comprar', [['visita', 'Antes de comprar', helpVisita], ['glosario', 'Palabras de los avisos', helpGlosario]]],
  ['La zona', [['comunas', 'Barrios y comunas', helpComunas], ['luz', 'Luz, orientación y ruido', helpLuz], ['entorno', 'El entorno', helpEntorno]]],
];

// La página: el índice a un lado y el tema de la dirección (/ayuda/#visita)
abrirPagina(async caja => {
  const temas = HELP_GROUPS.flatMap(([, ts]) => ts);
  const grupos = HELP_GROUPS.map(([g, ts]) => `<div class="help-group"><h2 class="help-gt">${esc(g)}</h2>${ts.map(([id, t]) => `<a href="#${id}">${esc(t)}</a>`).join('')}</div>`).join('');
  caja.innerHTML = `<div class="help">
    <nav class="help-nav" aria-label="Temas de la ayuda">${grupos}</nav>
    <article class="help-body" id="helpBody" tabindex="-1"></article>
  </div>`;
  const mostrar = () => {
    const [id, titulo, guia] = temas.find(([k]) => k === location.hash.slice(1)) || temas[0];
    for (const a of $$('.help-nav a')) { if (a.hash === `#${id}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    document.title = `${titulo} · Ayuda · Jacarandá`;
    $('#helpBody').innerHTML = `<h2 class="pub-tema">${esc(titulo)}</h2>${guia()}`;
    $('.help-nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  // las letras del glosario
  caja.addEventListener('click', e => {
    const gl = e.target.closest('[data-gl]');
    if (gl) $(`#gl-${gl.dataset.gl}`)?.scrollIntoView({ block: 'start', behavior: desplazar() });
  });
  addEventListener('hashchange', () => transicion(() => { mostrar(); scrollTo(0, 0); $('#helpBody').focus({ preventScroll: true }); }));
  mostrar();
});
