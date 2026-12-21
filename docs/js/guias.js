'use strict';

// Las guías de la ayuda que no dependen de tus datos: cómo se usa Jacarandá, antes de comprar, luz y ruido, y las

// palabras de los avisos. Las usan la ayuda del buscador y la página /ayuda/.

// Los partidos del Gran Buenos Aires de la búsqueda (en el buscador, los de la última; en /ayuda/, los de siempre)
const PARTIDOS = ['Vicente López', 'San Isidro'];

const helpLink = (id, text) => `<button class="link" data-help="${id}">${text}</button>`;

const checklist = items => `<ul class="check">${items.map(t => `<li><label><input type="checkbox"><span>${t}</span></label></li>`).join('')}</ul>`;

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
    <p>“Buscar novedades” revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre en los 48 barrios de la Ciudad${PARTIDOS.length ? ` y en ${esc(listY(PARTIDOS))} (Cabaprop es solo de la Ciudad)` : ''}, en el rango de precios que elegiste en <b>Ajustes</b> (por ejemplo, de USD 55.000 a USD 115.000; el mínimo es opcional). Busca la PC de casa, con Chrome y sin mostrar la ventana (los portales no dejan buscar desde los servidores de GitHub): tiene que estar prendida y, si no lo está, la búsqueda espera hasta 24 horas y arranca sola cuando se prende. Mientras busca podés seguir usando la página, desde cualquier compu o celular.</p>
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
// Los temas de la ayuda, agrupados: [título del grupo, [[id, título], …]]
const HELP_GROUPS = [
  ['Usar Jacarandá', [['uso', 'Los filtros'], ['orden', 'El orden de la lista'], ['lista', 'La lista y el mapa'], ['marcas', 'Favoritos y perfiles'], ['novedades', 'Buscar novedades']]],
  ['Precios', [['m2', 'Precio del m²'], ['evol', 'El m² en el tiempo']]],
  ['Comprar y vender', [['gastos', 'Gastos de compra'], ['venta', 'Gastos de venta'], ['credito', 'Crédito hipotecario'], ['visita', 'Antes de comprar']]],
  ['La zona', [['comunas', 'Barrios y comunas'], ['luz', 'Luz, orientación y ruido'], ['entorno', 'El entorno']]],
  ['Referencia', [['glosario', 'Palabras de los avisos']]],
];

// Los temas con página propia, que se abre sin entrar: tema → dirección (desde la raíz del sitio)
const PAGINAS_ABIERTAS = { gastos: 'gastos/compra/', venta: 'gastos/venta/', credito: 'creditos-hipotecarios/', m2: 'precios/' };
// Las guías que se leen en /ayuda/ (las demás necesitan tus datos y están solo en el buscador)
const GUIAS = {
  uso: helpUso, orden: helpOrden, lista: helpLista, marcas: helpMarcas, novedades: helpNovedades,
  visita: helpVisita, luz: helpLuz, glosario: helpGlosario,
};
