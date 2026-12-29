"use strict";const SITIO=(()=>{try{return new URL("..",document.currentScript.src).href}catch{return`${location.origin}/`}})(),DIA={dolar:null,uva:null,fuente:""};addEventListener("load",()=>{navigator.serviceWorker?.register(`${SITIO}sw.js`).catch(()=>{})});const $=(a,e=document)=>e.querySelector(a),$$=(a,e=document)=>[...e.querySelectorAll(a)],esc=a=>String(a??"").replace(/[&<>"']/g,e=>({"&":"&amp;","<":"&lt\
;",">":"&gt;",'"':"&quot;","'":"&#39;"})[e]),safeUrl=a=>/^https?:\/\//i.test(a||"")?a:"#",NUM=new Intl.NumberFormat("es-AR",{maximumFractionDigits:0}),fmt=a=>a==null||isNaN(a)?"":NUM.format(Math.round(a)),enteroHTML=(a,e,o="")=>`<input type="text" inputmode="numeric" autocomplete="off" ${a} value="${fmt(e)}"${o?` placeholder="${esc(o)}"`:""}>`,enteroDe=a=>{const e=a.value.replace(/\D/g,"").slice(0,
12);return e===""?null:Number(e)},valorDe=a=>a.type==="checkbox"?a.checked:(a.inputMode==="numeric"?enteroDe(a):Number(a.value))||0;document.addEventListener("input",a=>{const e=a.target;if(e.inputMode!=="numeric"||!e.setSelectionRange)return;let o=e.value.slice(e.selectionEnd).replace(/\D/g,"").length;e.value=fmt(enteroDe(e));let s=e.value.length;for(;s&&(o||e.value[s-1]===".");)/\d/.test(e.value[--s])&&
o--;e.setSelectionRange(s,s)},!0);const dmy=a=>a.slice(0,10).split("-").reverse().join("/");function store(a,e){try{if(e===void 0)return localStorage.getItem(a);localStorage.setItem(a,e)}catch{return null}}const MESES=["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];function dataDate(a){const e=String(a||"").trim().toLowerCase();let o=/^(\d{4})-(\d{2})-(\d{2})/.
exec(e);if(o)return new Date(Number(o[1]),Number(o[2])-1,Number(o[3]));o=/^(?:(\d{1,2}) de )?([a-zá-ú]+) de (\d{4})$/.exec(e);const s=o?MESES.indexOf(o[2].replace("setiembre","septiembre")):-1;return s<0?null:o[1]?new Date(Number(o[3]),s,Number(o[1])):new Date(Number(o[3]),s+1,0)}function staleHTML(a,e=45,o=new Date){const s=dataDate(a);return!s||(o-s)/864e5<=e?"":` <span class="stale">Tiene más\
 de ${e} días: puede haber cambiado.</span>`}const median=a=>{const e=a.filter(s=>s!=null&&isFinite(s)).sort((s,n)=>s-n);if(!e.length)return null;const o=e.length>>1;return e.length%2?e[o]:(e[o-1]+e[o])/2},dec=a=>String(a).replace(".",","),listY=(a,e="y")=>a.length>1?`${a.slice(0,-1).join(", ")} ${e} ${a[a.length-1]}`:a[0]||"",debounce=(a,e)=>{let o;return(...s)=>{clearTimeout(o),o=setTimeout(()=>a(
...s),e)}},isoDate=a=>`${a.getFullYear()}-${String(a.getMonth()+1).padStart(2,"0")}-${String(a.getDate()).padStart(2,"0")}`,todayISO=()=>isoDate(new Date),daysAgoISO=a=>{const e=new Date;return e.setDate(e.getDate()-a),isoDate(e)},daysSince=a=>{if(!a)return 9999;const[e,o,s]=a.slice(0,10).split("-").map(Number),n=new Date;return Math.round((new Date(n.getFullYear(),n.getMonth(),n.getDate())-new Date(
e,o-1,s))/864e5)},daysText=a=>{const e=daysSince(a);return e<=0?"hoy":e===1?"ayer":`hace ${e} días`};function toast(a,e=3200,o=null){let s=$("#toast");s||(s=Object.assign(document.createElement("div"),{id:"toast",className:"toast"}),s.setAttribute("role","status"),document.body.append(s)),s.textContent=a;const n=()=>{s.classList.remove("show"),$("button",s)?.remove()};if(o){const r=Object.assign(
document.createElement("button"),{type:"button",textContent:o.texto});r.addEventListener("click",()=>{n(),o.hacer()}),s.append(r)}s.classList.add("show"),clearTimeout(toast._t),toast._t=setTimeout(n,e)}function preguntar(a,{si:e="Aceptar",peligro:o=!1,escribir:s=""}={}){const n=document.createElement("dialog");n.className="pregunta",n.innerHTML=`<form method="dialog">
      <p></p>
      ${s?`<label>Para confirmar, escribí ${s}<input type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`:""}
      <div class="row-btns"><button class="ghost" value="no" formnovalidate>Cancelar</button><button class="${o?"danger lleno":"primary"}" value="si"${s?" disabled":""}></button></div>
    </form>`,$("p",n).textContent=a;const r=$("[value=si]",n),t=$("input",n);return r.textContent=e,t?.addEventListener("input",()=>{r.disabled=t.value.trim().toUpperCase()!==s}),t?.addEventListener("keydown",i=>{i.key==="Enter"&&(i.preventDefault(),r.disabled||n.close("si"))}),n.addEventListener("click",i=>{i.target===n&&n.close("no")}),document.body.append(n),n.showModal(),(t||(o?$("[value=no]",
n):r)).focus(),new Promise(i=>n.addEventListener("close",()=>{setTimeout(()=>n.remove(),200),i(n.returnValue==="si")},{once:!0}))}const ERRORES="jacaranda:errores",leerErrores=()=>{try{return JSON.parse(store(ERRORES)||"[]")}catch{return[]}};function keepError(a,e=""){const o={at:new Date().toISOString().slice(0,19),en:location.pathname,msg:String(a).slice(0,300),where:e};store(ERRORES,JSON.stringify(
[...leerErrores(),o].slice(-10)))}addEventListener("error",a=>{a.message&&keepError(a.message,`${(a.filename||"").split("/").pop().split("?")[0]}:${a.lineno||""}:${a.colno||""}`)}),addEventListener("unhandledrejection",a=>{const e=a.reason?.message||a.reason||"promesa rechazada";/^Transition was /.test(e)||keepError(e)});const MENOS_MOVIMIENTO=matchMedia("(prefers-reduced-motion: reduce)"),desplazar=()=>MENOS_MOVIMIENTO.
matches?"auto":"smooth",pausa=a=>new Promise(e=>setTimeout(e,a));function animar(a,e,o=200){return!a||MENOS_MOVIMIENTO.matches?Promise.resolve():a.animate(e,{duration:o,easing:"cubic-bezier(.2, 0, 0, 1)"}).finished.catch(()=>{})}function contar(a,e,o=fmt){const s=a._n??e,n=performance.now(),r=280;if(cancelAnimationFrame(a._paso),a._n=e,s===e||MENOS_MOVIMIENTO.matches||document.hidden){a.textContent=
o(e);return}const t=i=>{const l=Math.min(1,Math.max(0,(i-n)/r));a.textContent=o(Math.round(s+(e-s)*(1-(1-l)**3))),l<1&&(a._paso=requestAnimationFrame(t))};a._paso=requestAnimationFrame(t)}function irse(a){return a.inert=!0,animar(a,[{opacity:1},{opacity:0}],150).then(()=>a.remove())}function transicion(a){if(MENOS_MOVIMIENTO.matches||!document.startViewTransition){const s=Promise.resolve(a());return{
listo:s,fin:s}}const e=document.startViewTransition(a);e.ready.catch(()=>{});const o=e.finished.catch(()=>{});return transicion.actual=e,o.then(()=>{transicion.actual===e&&(transicion.actual=null)}),{listo:e.updateCallbackDone,fin:o}}addEventListener("click",a=>{const e=transicion.actual;!e||a.target!==document.documentElement||a.detail>1||(e.skipTransition(),e.finished.catch(()=>{}).then(()=>{const o=document.
elementFromPoint(a.clientX,a.clientY);o?.closest("input, select, textarea")?.focus(),o?.click()}))});function deHTML(a){const e=document.createElement("template");return e.innerHTML=a,e.content}const actualizar=(a,e)=>igualarHijos(a,deHTML(e)),actualizarEste=(a,e)=>igualar(a,deHTML(e).firstElementChild);function igualar(a,e){if(a.nodeType!==Node.ELEMENT_NODE){a.data!==e.data&&(a.data=e.data);return}
if(!(a.nodeName==="IMG"&&a.getAttribute("src")===e.getAttribute("src"))){for(const{name:o}of[...a.attributes])e.hasAttribute(o)||a.removeAttribute(o);for(const{name:o,value:s}of e.attributes)a.getAttribute(o)!==s&&a.setAttribute(o,s);a.nodeName==="INPUT"&&(a.checked=e.checked),igualarHijos(a,e)}}function igualarHijos(a,e){const o=[...a.childNodes],s=[...e.childNodes];s.forEach((n,r)=>{o[r]?o[r].nodeName!==
n.nodeName?o[r].replaceWith(n):igualar(o[r],n):a.append(n)});for(const n of o.slice(s.length))n.remove()}const THEMES=[["auto","Automático (como el equipo)"],["light","Claro"],["dark","Oscuro"]],darkMQ=matchMedia("(prefers-color-scheme: dark)"),themePref=()=>store("tema")||"auto",isDark=()=>document.documentElement.dataset.theme==="dark";function applyTheme(a=themePref()){const e=a==="dark"||a===
"auto"&&darkMQ.matches;document.documentElement.dataset.theme=e?"dark":"light",$("#temaBtn").textContent=e?"Modo claro":"Modo oscuro",dispatchEvent(new CustomEvent("jacaranda:tema"))}function setTheme(a){store("tema",a),applyTheme(a)}function marcarMenu(a=location.pathname){for(const e of $$("#menu a, .pub-nav a")){const o=e.origin===location.origin&&!e.hash;o&&e.pathname===a?e.setAttribute("aria-\
current","page"):o&&e.closest(".pub-nav")&&a.startsWith(e.pathname)?e.setAttribute("aria-current","true"):e.removeAttribute("aria-current")}$(".pub-nav [aria-current]")?.scrollIntoView({block:"nearest",inline:"center"})}function mostrarFavoritos(){const a=Number(guardado("favoritos"));for(const e of $$(".fav-n"))e.textContent=a?fmt(a):""}const guardado=a=>{try{return JSON.parse(store(`jacaranda:${a}`))}catch{
return null}},guardar=(a,e)=>store(`jacaranda:${a}`,JSON.stringify(e)),DE_ESTA_COMPU=new Set(["tema","horas","anchoMapa","filtrosOcultos","recorridoVisto"]);function olvidar(){try{for(const a of Object.keys(localStorage))DE_ESTA_COMPU.has(a)||localStorage.removeItem(a);sessionStorage.clear()}catch{}return delete document.documentElement.dataset.conSesion,globalThis.caches?.delete("jacaranda-datos").
catch(()=>{})}async function salir(){await window.Jacaranda?.datos?.guardarPendientes().catch(()=>{}),await olvidar(),location.assign("/")}function initEncabezado(){applyTheme(),darkMQ.addEventListener("change",()=>{themePref()==="auto"&&applyTheme()}),marcarMenu(),mostrarFavoritos(),$("#menuNombre").textContent=guardado("nombre")||"",$("#temaBtn").addEventListener("click",()=>transicion(()=>setTheme(
isDark()?"light":"dark"))),$("#salirBtn").addEventListener("click",salir);const a=$("#menu");a.addEventListener("click",e=>{e.target.closest("a")&&a.hidePopover()}),addEventListener("storage",e=>{e.key==="tema"?applyTheme():e.key==="jacaranda:sesion"&&!e.newValue&&location.reload()}),addEventListener("pageshow",e=>{if(!e.persisted)return;!!store("jacaranda:sesion")!=="conSesion"in document.documentElement.
dataset?location.reload():applyTheme()})}initEncabezado();const consulta=new URLSearchParams(location.search);async function abrirPagina(a){const e=$("#herramienta");try{await a(e)}catch(o){keepError(o.message,"abrirPagina"),e.innerHTML=`<div class="empty"><h2>No se pudo armar la página</h2><p>${esc(o.message)}. Probá recargarla.</p></div>`}}const helpLink=(a,e)=>`<a href="${a}">${e}</a>`,checklist=a=>`\
<ul class="check">${a.map(e=>`<li><label><input type="checkbox"><span>${e}</span></label></li>`).join("")}</ul>`,helpUso=()=>`
    <h3>Buscar con una frase</h3>
    <p>En la caja de arriba escribí lo que buscás, como lo dirías: <b>“3 ambientes en Palermo hasta 120 mil con balcón”</b>. Abajo aparece lo que se entendió: con “Aplicar” (o Enter) queda puesto en los filtros. Entiende precios, ambientes, metros, barrios y zonas, características (con, sin, “si se puede”) y lo que querés tener cerca.</p>
    <p>También busca palabras y direcciones en los avisos, como “parquet” o “Gurruchaga 1500”. Alcanza con el principio: “balc” encuentra “balcón”.</p>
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
    <p>El botón <b>Filtros</b>, arriba de la lista, abre la ventana con todo. Cada cambio se aplica en el momento, y el botón de abajo dice cuántos departamentos quedan. En <b>Tamaño</b> podés marcar varios seguidos: tocar el 2 y el 4 es de 2 a 4 ambientes. En <b>Antigüedad</b>, los terminados y los que están en obra van por separado y se suman: con “A estrenar” y “En construcción” ves los dos gru\
pos. La fecha de entrega (mes y año) es de los que están en obra: al elegirla se marcan sus opciones, y quedan solo los que dicen para cuándo son. Si querés, por ejemplo, solo los que ya se están construyendo, desmarcá las otras.</p>
    <p>Los atajos de arriba de la lista son <b>Nuevos</b> (aparecieron en los últimos 3 días y no los abriste), <b>Bajaron</b> (de precio, desde que Jacarandá los sigue) y <b>Buen precio</b> (piden al menos un 15 % menos por m² que otros parecidos del mismo barrio). El resto está en los filtros: por ejemplo, <b>Apto crédito</b>, en Precio y gastos.</p>
    <p>Arriba de la lista queda, en un renglón, lo que elegiste en cada sección: tocalo para cambiarlo, o la × para sacarlo. “Limpiar filtros” saca todos, pero mantiene tu precio máximo y lo que guardaste en Mis filtros.</p>
    <h3>Asistente y Mis filtros</h3>
    <p><b>✦ Asistente</b> (arriba, en la ventana de filtros) arma la búsqueda paso a paso, con todo lo que tiene la ventana: precio, ubicación, tamaño, antigüedad, características, entorno, publicación y portales, y tus marcas. Podés saltear los pasos que no te importen. Arranca con los filtros que tenés puestos y, si salís sin terminar, no cambia nada.</p>
    <p><b>Mis filtros</b> (al lado) guarda los filtros de ahora con un nombre, para volver a ellos con un clic después de probar otras cosas. Podés tener varios (por ejemplo, uno por zona) y, en el mismo menú, cambiarles el nombre (✎), guardar en uno los filtros de ahora (↻) o borrarlo (×). Cuando estás usando uno, el botón muestra su nombre.</p>
    <h3>Cuando un aviso no informa un dato</h3>
    <p>Si marcás algo como obligatorio (por ejemplo, “A estrenar”) y el aviso no dice nada sobre eso, <b>no aparece</b>: no se sabe si cumple. Si preferís verlos igual, activalo en <b>Filtros → Mis marcas y otras opciones</b>. </p>
    <p><a class="ghost small" href="/buscar/?recorrido">Ver el recorrido de bienvenida</a></p>`,helpLista=()=>`
    <h3>Colores de la lista y el mapa</h3>
    <ul class="legend-list">
      <li><i class="dot d-base"></i><b>Departamento</b> sin ninguna de las marcas de abajo.</li>
      <li><i class="dot d-new"></i><b>Nuevo:</b> apareció en los últimos 3 días, se publicó hace poco (cuando el portal dice la fecha) y todavía no lo abriste. Que otro portal publique un departamento que ya estaba no lo hace nuevo. El atajo “Nuevos”, arriba de la lista, muestra solo estos.</li>
      <li><i class="dot d-drop"></i><b>Bajó de precio</b> desde que Jacarandá lo vio por primera vez.</li>
      <li><i class="dot d-fav"></i><b>Favorito.</b></li>
      <li><i class="dot d-fav d-encanta"></i><b>Me encanta:</b> un favorito con el corazón dorado.</li>
      <li><i class="dot d-seen"></i><b>Ya lo viste:</b> abriste su ficha alguna vez.</li>
      <li><i class="dot d-hot"></i><b>El que estás mirando:</b> el que tenés abierto o sobre el que pasás el mouse, en la lista o en el mapa.</li>
      <li><i class="dot d-stack"></i><b>Varios en el mismo lugar</b> (un punto con un aro): un edificio con varias unidades publicadas. Al tocarlo se listan todas, de la más barata a la más cara.</li>
      <li><i class="d-grupo">9</i> <b>Un círculo con un número:</b> cuántos hay en esa parte del mapa. Aparecen cuando la lista es larga y el mapa está lejos; tocá uno para acercarlo hasta que se separan. Tus favoritos se ven siempre, cada uno con su punto.</li>
      <li><span class="fl"><span class="desc">Borde punteado</span></span> la característica solo aparece mencionada en la descripción, así que puede no ser exacta. No cuentan las que se niegan (“sin encargado”), las que se pagan aparte (“cochera opcional”) ni la preinstalación del aire acondicionado.</li>
    </ul>
    <p>Al tocar un punto del mapa, la lista baja hasta su tarjeta. Para volver arriba está el botón <b>Volver al principio</b>.</p>
    <h3>Avisos para mirar con cuidado</h3>
    <ul class="steps">
      <li><span class="flag odd demo">Revisar datos</span> algo del aviso no cierra: un precio por m² muy lejos del de otros parecidos, más dormitorios que ambientes, expensas imposibles o un título que dice “alquiler”. Pasá el mouse por encima o abrí la ficha para ver qué es. Se pueden ocultar en <b>Filtros → Mis marcas y otras opciones</b>.</li>
      <li><b>Reservado o vendido:</b> el aviso lo dice en el título o en la descripción, pero sigue publicado. Conviene preguntar antes de ir. Se pueden ocultar (o ver solo esos) en <b>Filtros → Publicación y portales</b>.</li>
      <li><b>“Es solo el anticipo”:</b> algunos avisos (sobre todo de pozos o con financiación en cuotas) publican el anticipo como si fuera el precio (por ejemplo, “u$s 110.000 + 24 cuotas de u$s 5.400”, aunque no diga “anticipo”). Si la descripción dice el total, o el precio de esa unidad en una lista de unidades (“UF 7 - u$s 220.000 - 74 m²”), Jacarandá muestra ese; si dice el porcentaje o las \
cuotas, lo calcula (con “≈” adelante y la opción más barata). Abajo del precio aclara el anticipo y las cuotas. Si no dice nada, para los filtros y el orden cuenta como “precio a consultar”. Y si un pozo pide menos de la mitad por m² de lo común en su barrio, se marca como “puede ser solo el anticipo” (entre los datos para revisar).</li>
      <li><b>“¿En pozo?”:</b> el aviso dice “a estrenar”, pero la descripción habla de pozo, preventa, una entrega o un inicio de obra futuros, o cuotas que se ajustan por el costo de la construcción (CAC). Para sacarlos, en <b>Filtros → Antigüedad</b> marcá “A estrenar, pero parece pozo” como excluida.</li>
      <li><b>Precios en pesos:</b> se pasan a dólares con el dólar MEP del día de la búsqueda.</li>
    </ul>
    <h3>El mapa</h3>
    <p>Cada punto es un departamento; de cerca, con su precio. El botón <b>Capas</b> muestra lo que hay en la zona: transporte, escuelas, espacios verdes, comercios, salud, agua, ruido, robos y hurtos, obras en construcción y los límites de los barrios. Las que prendés quedan debajo del botón: tocalas para sacarlas. En <b>Referencias</b> está qué es cada color. Abajo se cambia entre el mapa y la f\
oto satelital.</p>
    <ul class="steps">
      <li><b>Dibujar una zona:</b> tocá el botón y marcá el contorno con el mouse o el dedo. Quedan solo los departamentos de adentro, y se guarda con Mis filtros y en el link.</li>
      <li><b>Ver la calle:</b> tocá el muñequito, arriba del + y el −, y después un lugar del mapa: se abre Street View en otra pestaña, con la foto más cercana. También está en el cartelito de cada punto y en su ficha.</li>
      <li><b>Solo lo que se ve:</b> deja en la lista lo que entra en la parte del mapa que estás mirando.</li>
      <li>Los barrios que marcás como obligatorios se ven con su contorno.</li>
    </ul>
    <p>Cada departamento va donde lo ubica el portal. Si el portal no trae el punto, o cae fuera de la zona (en el río, en otra ciudad), o es un punto genérico que usa para muchos avisos, o queda lejos del barrio que dice el mismo aviso, Jacarandá lo ubica por la dirección (con el mapa oficial de la Ciudad o el servicio nacional de direcciones). Esos dicen “ubicación aproximada”; si la dirección n\
o se encuentra, “sin ubicación en el mapa”.</p>
    <h3>La ficha de cada departamento</h3>
    <p>Tocá una tarjeta para abrirla. Tiene las fotos, lo principal de un vistazo, lo que conviene revisar, la descripción, cómo se compara el precio y cómo es la zona. Al costado (en el celular, debajo de los datos) quedan los links a cada portal, tus marcas y tu nota.</p>
    <ul class="steps">
      <li><b>Volver a la lista</b> (o Atrás, o Escape) te deja donde estabas. <b>Anterior</b> y <b>Siguiente</b>, o las flechas del teclado, pasan de una a otra en el orden de la lista; en el medio dice por cuál vas (“15 de 30”).</li>
      <li>Para abrirla en otra pestaña: Ctrl + clic en la tarjeta (⌘ en Mac) o el botón del medio del mouse. Lo que marcás en una pestaña se ve en las demás.</li>
      <li><b>La zona</b> tiene su propio mapa: tocá un renglón de la lista de al lado para marcarlo. En “Capas del mapa” están las mismas que en el grande. En el celular ese mapa se mueve con dos dedos, así con uno seguís bajando la página.</li>
    </ul>
    <h3>La lista y el mapa</h3>
    <p>En la computadora, la lista ocupa dos tercios de la pantalla y el mapa el resto. Arrastrá el borde entre los dos para cambiarlo; con doble clic vuelve a como estaba. Con los tres botones de al lado del orden ves solo la lista, las dos cosas o solo el mapa.</p>`;function helpMarcas(){return`
    <h3>Favoritos</h3>
    <p>El corazón en la foto guarda el departamento en <b>Favoritos</b>. El botón <b>♥ Favoritos</b> de arriba muestra solo tus favoritos, sin aplicar los filtros (los que no los cumplen dicen “Fuera de tus filtros”; si no los cumple ninguno, se avisa arriba); para volver a la lista, tocalo de nuevo. Los favoritos que dejan de publicarse siguen ahí, marcados como “Ya no está publicado”.</p>
    <p>¿Hay alguno que te gustó más que los otros? Tocá <b>otra vez el corazón</b> y pasa a <b>Me encanta</b>: queda dorado. Con un toque más, lo sacás de favoritos. Los que te encantan tienen un borde dorado y van primero en Favoritos, donde también podés ver <b>solo los que te encantan</b>.</p>
    <p>Desde ahí se pueden <b>descargar para comparar</b>:</p>
    <ul class="steps">
      <li><b>Excel</b>: una planilla con todos los datos de cada uno (precio, expensas, superficie, características, equipamiento, entorno, tus notas y el enlace al aviso), con las columnas agrupadas por tema y filtros para ordenar. Los que te encantan van en negrita, con fondo y borde dorados, y siguen así aunque la ordenes; si en la columna “Me encanta” escribís “Sí” en otro, también se destaca.\
</li>
      <li><b>PDF</b>: una hoja por departamento, con seis fotos, los mismos datos que el Excel, los enlaces a cada portal, el mapa de la cuadra y un recuadro para tus notas. La dirección y el mapa llevan a Google Maps. La hoja de los que te encantan tiene un marco dorado. En el recuadro se puede escribir, y tildar “Contactado” y “Visitado”, abriendo el PDF con Chrome, Edge, Acrobat o el lector del\
 celular; guardalo para no perderlo. Lo que escribas ahí queda en ese archivo y no pasa a Jacarandá.</li>
    </ul>
    <p>En los dos hay datos en color: verde, a favor; rojo, en contra. El precio por m² se compara con los parecidos (mismo barrio, ambientes y antigüedad); el ruido es verde con menos de 70 dBA, naranja de 70 a 75 y rojo de ahí para arriba; estar en zona inundable va en rojo. En <b>Aire acondicionado</b>, “Sí” es un equipo instalado y “Preinstalación” son solo los caños y la conexión.</p>
    <p>Las fotos del PDF las baja la PC de casa cuando lee tus favoritos de Zonaprop y al terminar cada búsqueda. Si recién marcaste uno, puede salir con menos fotos: descargalo de nuevo en unos minutos.</p>
    <h3>Favoritos de Zonaprop</h3>
    <p>Los departamentos que guardás en tu cuenta de Zonaprop pueden pasar solos a tus favoritos de Jacarandá. Cada perfil conecta su propia cuenta, una vez, en ${helpLink("/ajustes/#zonaprop","Ajustes → Favoritos de Zonaprop")}: escribís tu email y tu contraseña de Zonaprop y tocás <b>Conectar</b>. Se cifran en tu navegador con una clave que solo tiene la PC de casa, y la PC los guarda en el \
Administrador de credenciales de Windows (ni GitHub ni Jacarandá pueden leerlos); así, cuando la sesión de Zonaprop vence, la PC vuelve a entrar sola. Si entrás a Zonaprop con Google o Facebook, tocá <b>Conectá desde la PC de casa</b>: se abre Chrome en esa PC y entrás ahí (de esa forma, cuando la sesión vence hay que volver a entrar).</p>
    <p>Desde entonces, la PC lee tus favoritos al empezar cada búsqueda y cuando abrís Jacarandá (si hace más de media hora que no se leen; tarda unos 30 segundos). Los nuevos se marcan con ♥ y, si sacás uno en Zonaprop, se saca de Jacarandá (el departamento entero, también si estaba en otro portal). Los que Jacarandá no tenía (de otro barrio o fuera del rango de precios) se suman en la próxima bú\
squeda. En <b>Favoritos</b> se ve de cuándo es la última lectura, con <b>Leer ahora</b>.</p>
    <p>Es en un solo sentido: lo que marcás o desmarcás en Jacarandá no cambia Zonaprop, y si sacás acá uno que sigue guardado allá, no vuelve. Los emprendimientos enteros no pasan (en Jacarandá están sus unidades: guardá en Zonaprop la que te interesa). Mientras la PC trabaja, en Ajustes se ve en qué paso va. Si la sesión vence y la PC no puede volver a entrar (por ejemplo, porque cambiaste la co\
ntraseña), no se cambia nada y se avisa para volver a conectar. <b>Desconectar</b> borra de la PC la sesión, el email y la contraseña.</p>
    <h3>Notas, visitas y descartados</h3>
    <p>Arriba de cada ficha dice hace cuánto está publicado, según Zonaprop. Si no está ahí, según otro portal: Mercado Libre dice algo aproximado (“hace 4 meses”) y Argenprop no lo dice. Si en otro portal está desde bastante antes, también se avisa: a veces un aviso viejo se vuelve a cargar y parece nuevo.</p>
    <p>En la ficha de cada departamento podés anotar cosas, marcar si ya lo contactaste o lo visitaste y descartarlo.</p>
    <p>Al descartar uno podés decir <b>por qué</b> (caro, poca luz, lo que quieras escribir); si no, se cierra solo. Los descartados dejan de aparecer. Para volver a verlos, andá a <b>Filtros → Mis marcas y otras opciones</b> y elegí “Los descartados”: cada uno dice el motivo, que se cambia en su ficha.</p>
    <p>“Comparar” junta hasta 4 departamentos en una tabla.</p>
    <h3>Ya lo viste</h3>
    <p>Los departamentos que abrís quedan marcados como “Ya lo viste” (se recuerda en cada navegador). Para sacar la marca, tocá la × de “Ya lo viste” en la foto o “Marcar como no visto” en la ficha (en “Más datos del aviso”). En ${helpLink("/ajustes/#vistos","Ajustes")} podés desmarcarlos todos.</p>
    <h3>Como una aplicación</h3>
    <p>Jacarandá se puede instalar: queda con su ícono y se abre en su propia ventana. En un celular con Android, en Chrome: menú ⋮, <b>Agregar a la pantalla principal</b>. En un iPhone, en Safari: Compartir, <b>Agregar a inicio</b>. En la compu, en Chrome o Edge: el ícono de instalar, a la derecha de la dirección.</p>
    <p>La página queda guardada en cada aparato para abrir más rápido. Cuando hay una versión nueva, aparece abajo un aviso para recargar.</p>
    <h3>Personas</h3>
    <p>Cada persona entra con su nombre y su contraseña y tiene sus propios filtros, favoritos, notas y marcas. Los cambios se guardan solos en unos segundos y se ven desde cualquier compu o celular donde entres.</p>
    <p>Quien administra Jacarandá suma o borra personas (y sus perfiles) en ${helpLink("/ajustes/#cuenta","Ajustes → Tu cuenta")}. Ahí también se cambia la contraseña. Para salir: el menú. Al salir se borra de ese navegador todo lo tuyo: qué departamentos abriste, los gastos que cargaste y el ingreso de Créditos. Tus filtros y favoritos quedan guardados en tu cuenta.</p>`}const helpNovedades=()=>`\

    <h3>Cuándo busca</h3>
    <p>La primera vez que alguien abre Jacarandá en el día, y cada vez que tocás “Buscar novedades”. Si la del día falla, la vuelve a intentar cuando se abre la página otra vez. Que busque sola se puede apagar en ${helpLink("/ajustes/#busqueda","Ajustes")}.</p>
    <h3>Cómo busca</h3>
    <p>“Buscar novedades” revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre en los 48 barrios de la Ciudad, en Vicente López y en San Isidro (Cabaprop es solo de la Ciudad), en el rango de precios que elegiste en ${helpLink("/ajustes/#busqueda","Ajustes")} (por ejemplo, de USD 55.000 a USD 115.000; el mínimo es opcional). Busca la PC de casa, con Chrome y sin mostrar la ventana (los portal\
es no dejan buscar desde los servidores de GitHub): tiene que estar prendida y, si no lo está, la búsqueda espera hasta 24 horas y arranca sola cuando se prende. Mientras busca podés seguir usando la página, desde cualquier compu o celular.</p>
    <p>Si un portal pide confirmar que no sos un robot, espera un minuto y medio; si no pasa sola, ese portal queda para la próxima búsqueda.</p>
    <p>Para ir rápido y que los portales no frenen las consultas, lee lo último que se publicó en cada portal, hasta donde empiezan los avisos que ya conoce, y baja las fichas de esos. En unos minutos lo nuevo está en la lista.</p>
    <p>Al terminar dice cuántos departamentos nuevos hay y cuántos bajaron de precio. Cada departamento se cuenta una vez, aunque esté en varios portales o se haya publicado varias veces en el mismo (abajo de la tarjeta figura, por ejemplo, “Zonaprop 1” y “Zonaprop 2”).</p>
    <h3>Cuándo dos avisos son el mismo departamento</h3>
    <ul class="steps">
      <li>Están en la misma cuadra o a menos de 150 m, y piden casi lo mismo (menos de 6 % de diferencia).</li>
      <li>Hay algo más que los une: la misma inmobiliaria, el mismo texto o los mismos metros; en la misma cuadra también vale que coincida casi todo lo demás (precio, antigüedad, orientación, expensas). Si dicen calles distintas, tienen que tener además el mismo precio.</li>
      <li>No se contradicen: mismos ambientes y dormitorios, superficie parecida, y ninguno dice otra unidad (otra UF, otro piso u otra letra). Si los dos dicen el mismo piso y la misma letra, se juntan aunque un dato no coincida. Un dato distinto suele ser un error de carga (también un dormitorio de diferencia con los mismos ambientes: 4 ambientes con 2 o con 3); varios a la vez, no.</li>
      <li>En el mismo portal, solo si coinciden en todo lo que dicen los dos: es el mismo aviso vuelto a publicar, o una unidad igual del mismo edificio, que para elegir da lo mismo. Si son dos inmobiliarias con precios distintos, se juntan cuando una de ellas publica la misma unidad en otro portal que la une.</li>
      <li>Los emprendimientos de Zonaprop (un aviso con varias unidades: “1, 2 y 3 ambientes”, “desde USD …”) no son un departamento: cada unidad que entra en tu rango de precios aparece aparte, con su precio, sus ambientes, su superficie y sus fotos.</li>
    </ul>
    <h3>Qué cuenta como nuevo</h3>
    <p>Un departamento nuevo apareció en los últimos 3 días, no estaba antes en ningún portal y todavía no lo abriste. No se marcan como nuevos los que ya estaban publicados: los que aparecen la primera vez que se busca en un barrio, los que entran porque ampliaste el rango de precios ni lo que se baja después de “Borrar todo”. Tampoco un aviso que la inmobiliaria borró y volvió a cargar con otro \
número (mismo texto, lugar y tamaño): conserva desde cuándo está y sus precios anteriores, así que si vuelve más barato figura que bajó.</p>
    <h3>Búsqueda completa</h3>
    <p>La primera búsqueda de cada día es completa: lee los listados enteros, así detecta los cambios de precio de los avisos viejos y saca los que ya no están publicados. Primero deja en la lista lo nuevo. Después abre de nuevo las fichas de tus favoritos, las de los avisos que cambiaron en el listado y las que tienen entre 15 y 30 días, hasta 12 minutos por portal; si termina antes de los 3, usa\
 lo que queda para completar las de departamentos que ya tienen una en otro portal. Si un aviso no aparece pero el barrio casi se leyó entero, abre su ficha para confirmar que se finalizó. Si un barrio no se pudo leer entero, sus avisos quedan como estaban hasta la próxima.</p>
    <h3>En Ajustes</h3>
    <ul class="steps">
      <li>El rango de precios de lo que se busca: desde (opcional) y hasta cuántos dólares.</li>
      <li>Si busca sola la primera vez que se abre Jacarandá en el día, o solo cuando tocás “Buscar novedades”.</li>
      <li>Hacer una búsqueda completa cuando quieras.</li>
      <li><b>Volver a bajar las fichas</b>, si ves fotos o datos viejos; <b>Borrar los que quedan fuera del rango</b>, después de achicarlo (por ejemplo, para quedarte solo con los de USD 55.000 a 115.000), o <b>Borrar todo</b> y bajarlo de nuevo. Los favoritos, los que tienen nota y los perfiles se mantienen.</li>
      <li>Conectar tu cuenta de Zonaprop (cada perfil la suya), para que pasen tus favoritos de allá (ver ${helpLink("#marcas","Favoritos y perfiles")}).</li>
      <li><b>La PC que busca</b>: el instalador para una PC nueva o recién formateada, con los pasos, y de cuándo es la copia de los datos.</li>
      <li><b>Si algo no anda</b>: un resumen para copiar y mandar a quien te ayuda (qué versión de la página y de los datos ves y los últimos errores; sin contraseñas ni el token).</li>
    </ul>`,helpOrden=()=>`
    <h3>“Más deseables primero”</h3>
    <p>Las opciones <b>obligatorias</b> y <b>excluidas</b> deciden qué departamentos aparecen. Las <b>deseables</b> no sacan a ninguno: deciden el orden.</p>
    <ol class="steps">
      <li>Primero van los que cumplen una mayor parte de tus deseables. Si marcaste 5 y un departamento tiene 4, está más arriba que uno que tiene 2. Cada tarjeta dice “Tiene 4 de 5 deseables” y, de las que faltan, cuáles no tiene y cuáles el aviso no dice.</li>
      <li>Si empatan, va primero el publicado más recientemente (o lo que elijas en “y después”, ver abajo).</li>
      <li>Si siguen empatados, el más barato.</li>
    </ol>
    <p>Si no marcaste ninguna deseable, este orden es igual a “Más nuevos”.</p>
    <h3>Los otros órdenes</h3>
    <ul class="steps">
      <li><b>Más nuevos:</b> los publicados más recientemente.</li>
      <li><b>Menor precio</b> y <b>Mayor precio.</b></li>
      <li><b>Menor precio por m²:</b> útil para encontrar oportunidades; compará con el m² del barrio en ${helpLink("/precios/","Precio del m²")}, que tiene una página para cada uno.</li>
      <li><b>Más grandes (superficie total)</b> o <b>(superficie cubierta)</b>: la total suma balcones, patios y terrazas; la cubierta, solo lo techado. Si un aviso no dice una, se usa la otra.</li>
      <li><b>Mayor baja de precio:</b> los que más bajaron desde que Jacarandá los vio por primera vez.</li>
      <li><b>Más baratos que parecidos:</b> compara el precio por m² de cada departamento con el de otros parecidos: mismo barrio, misma cantidad de ambientes y antigüedad parecida (si no hay al menos 8 así, compara solo por barrio y ambientes, y si tampoco, con todo el barrio). Se usa el valor del medio: la mitad pide menos y la mitad, más. La tarjeta dice “15 % más barato que parecidos” cuando p\
ide al menos un 15 % menos. No cuenta los avisos con datos para revisar ni los anticipos de pozos. Más barato no siempre es una oportunidad: puede necesitar arreglos, ser interno o estar en una cuadra peor.</li>
      <li><b>Más cerca de la dirección:</b> funciona cuando elegiste una dirección en “Cerca de una dirección o lugar”.</li>
    </ul>
    <h3>Combinar dos órdenes</h3>
    <p>En el menú del orden hay un segundo selector, “Si empatan, por”: ordena los que empatan en el primero. Por ejemplo, “Más deseables primero” y “Más grandes (superficie cubierta)” pone arriba los que tienen más deseables y, entre los que tienen la misma cantidad, los más grandes primero. Con órdenes como el precio casi no hay empates, así que el segundo cambia poco.</p>`,helpLuz=()=>`\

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
      <li>El ruido estimado de cada cuadra, las zonas inundables, los boliches y lo que hay cerca están en ${helpLink("#entorno","El entorno")}.</li>
    </ul>`,helpVisita=()=>`
    <p>Una lista para llevar a la visita y para revisar antes de reservar. Tildá lo que vayas viendo.</p>
    <h3>En la visita</h3>
    ${checklist(["Humedad o filtraciones: manchas en techos y paredes, pintura nueva sospechosa, olor a encierro. Mejor si podés ir después de una lluvia.","Luz real y ruido: abrí las ventanas y mirá hacia dónde dan (ver “Luz, orientación y ruido”).","Gas: calefón o termotanque en un lugar ventilado, con rejillas y conducto de salida. Preguntá por la última inspección.","Electricidad\
: tablero con disyuntor y térmicas, enchufes con descarga a tierra.","Agua: presión y tiempo que tarda en salir el agua caliente.","Lavarropas: si hay conexión de agua y desagüe, y dónde iría.","Aberturas: que las ventanas cierren bien (ruido y frío).","Metros reales: medí o pedí el plano. A veces lo publicado incluye balcones o partes comunes.","Edificio: estado del palier, ascensor, ter\
raza y cocheras. Preguntá si hay obras previstas.","Visitalo 2 o 3 veces, a distintas horas y días."])}
    <h3>Papeles para pedir antes de reservar</h3>
    ${checklist(["Reglamento de copropiedad: si permite mascotas, alquiler temporario o uso profesional.","Últimas liquidaciones de expensas: cuánto se paga de verdad y si hay <b>expensas extraordinarias</b> (obras, juicios).","Certificado de deuda de expensas: las deudas de expensas siguen a la unidad, es decir, pasan al nuevo dueño.","Actas de las últimas asambleas: conflictos, juicios, obras\
 aprobadas.","Deudas de ABL (en la Provincia, de la tasa municipal y del impuesto inmobiliario de ARBA), AySA y otros servicios.","Si lo vas a comprar con crédito: que sea “apto crédito” (planos y escritura en regla). El banco lo tasa y lo confirma.","El escribano revisa títulos, inhibiciones y embargos. Conviene elegirlo antes de firmar la reserva."])}
    <p class="hint">Esta lista es orientativa. Para la compra, consultá con un escribano o un profesional de confianza.</p>`,COMUNAS=["Constitución, Monserrat, Puerto Madero, Retiro, San Nicolás, San Telmo","Recoleta","Balvanera, San Cristóbal","Barracas, La Boca, Nueva Pompeya, Parque Patricios","Almagro, Boedo","Caballito","Flores, Parque Chacabuco","Villa Lugano, Villa Riachuelo, Villa Sold\
ati","Liniers, Mataderos, Parque Avellaneda","Floresta, Monte Castro, Vélez Sársfield, Versalles, Villa Luro, Villa Real","Villa del Parque, Villa Devoto, Villa General Mitre, Villa Santa Rita","Coghlan, Saavedra, Villa Pueyrredón, Villa Urquiza","Belgrano, Colegiales, Núñez","Palermo","Agronomía, Chacarita, La Paternal, Parque Chas, Villa Crespo, Villa Ortúzar"],helpComunas=()=>`
    <p>La Ciudad se divide en 15 comunas, y cada una agrupa varios barrios oficiales. Jacarandá busca en todos.</p>
    <table class="ref comunas"><tbody>${COMUNAS.map((a,e)=>`<tr><th>Comuna ${e+1}</th><td>${a}</td></tr>`).join("")}</tbody></table>
    <ul class="steps">
      <li><b>Barrio Norte</b> no es un barrio oficial: es una zona conocida, casi toda dentro de Recoleta. Lo mismo pasa con Palermo Soho, Palermo Hollywood, Las Cañitas o Almagro Norte, que figuran en “Zona según el aviso”.</li>
      <li>Jacarandá ubica cada departamento en su barrio oficial según el punto del mapa, aunque el aviso diga otra cosa. Por eso un aviso que dice “Palermo” puede figurar en Colegiales o Villa Crespo.</li>
      <li>Si el aviso escribe el barrio de otra forma (“Boca”, “Pompeya”, “San Cristobal” sin tilde), cuenta como el barrio oficial. Una misma zona escrita de varias formas (con o sin tilde, “Palermo Las Cañitas” o “Las Cañitas”) aparece una sola vez.</li>
      <li>Cada comuna tiene su sede comunal, donde se hacen trámites del barrio.</li>
      <li>Jacarandá también busca en Vicente López y San Isidro, partidos de la Provincia de Buenos Aires (en Filtros, “Gran Buenos Aires”). Ahí no hay comunas: cada departamento va en su partido, y la localidad (Olivos, Florida, Martínez, Béccar…) figura al lado del partido y, en Filtros, en “Zona según el aviso”.</li>
    </ul>
    <p class="src">Fuente: <a href="https://buenosaires.gob.ar/gcaba_historico/gobierno/gestion-comunal/comunas" target="_blank" rel="noopener">Gobierno de la Ciudad, comunas</a>.</p>`,ENV_SOURCES=[["Áreas de prevención de riesgo hídrico","Plano 7.2.8.3.1 del Código Urbanístico. Secretaría de Desarrollo Urbano.","https://data.buenosaires.gob.ar/dataset/riesgo-hidrico"],["Sitios pasibles de a\
negamiento por precipitación (2019)","Ministerio de Justicia y Seguridad.","https://data.buenosaires.gob.ar/dataset/sitios-posibles-anegamiento"],["Arroyos","Trazado de los arroyos entubados. Secretaría de Desarrollo Urbano.","https://data.buenosaires.gob.ar/dataset/arroyos"],["Mapa de Ruido 2025 (día y noche)","Agencia de Protección Ambiental.","https://data.buenosaires.gob.ar/dataset/mapa-ru\
ido"],["Boliches (locales bailables)","Registro Público de Lugares Bailables. Agencia Gubernamental de Control.","https://data.buenosaires.gob.ar/dataset/locales-bailables"],["Estaciones de subte, premetro, Metrobús y tren","SBASE y Secretaría de Transporte.","https://data.buenosaires.gob.ar/dataset/subte-estaciones"],["Padrón de establecimientos educativos","Ministerio de Educación de la Ciud\
ad (los de Vicente López y San Isidro, de Datos Abiertos de la Provincia).","https://data.buenosaires.gob.ar/dataset/establecimientos-educativos"],["Espacios verdes públicos","Secretaría de Desarrollo Urbano.","https://data.buenosaires.gob.ar/dataset/espacios-verdes"],["Mapa del Delito","Ministerio de Seguridad.","https://data.buenosaires.gob.ar/dataset/delitos"],["Obras iniciadas","Agencia Gub\
ernamental de Control.","https://data.buenosaires.gob.ar/dataset/obras-iniciadas"],["Arbolado público","Censo del arbolado de veredas y espacios verdes. Ministerio de Espacio Público.","https://data.buenosaires.gob.ar/dataset/arbolado-publico-lineal"],["Paradas de colectivo (2019)","Secretaría de Transporte.","https://data.buenosaires.gob.ar/dataset/colectivos-paradas"],["Tejido urbano (altura \
de los edificios, hasta 2021)","Secretaría de Desarrollo Urbano.","https://data.buenosaires.gob.ar/dataset/tejido-urbano"]],helpEntorno=()=>`
    <p>Jacarandá cruza la ubicación de cada departamento con datos oficiales, que se descargan solos y se renuevan cada tanto.
      Los ves en la ficha de cada departamento (<b>La zona</b>), en <b>Filtros → Entorno</b> y en las <b>Capas</b> del mapa. En la
      lista, la tarjeta solo avisa lo que conviene mirar con cuidado: zona inundable, calle muy ruidosa o un boliche cerca. El tren, las escuelas y los comercios cubren también Vicente López y San Isidro; lo demás son mapas de la Ciudad:
      los departamentos de esos partidos no tienen esos datos y esos filtros no los sacan.</p>
    <p class="hint">Son una ayuda para preguntar mejor, no un veredicto: la ubicación de algunos avisos es aproximada y los mapas tienen límites.
      Confirmalo siempre en la visita.</p>

    <h3>Cerca: transporte, escuelas y plazas</h3>
    <ul class="steps">
      <li>En <b>Filtros → Entorno → Que tenga cerca</b> elegís la distancia (300, 500 u 800 m: unas 3, 5 u 8 cuadras) y marcás lo que querés tener cerca, con los toques de siempre (obligatoria, deseable, excluida).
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
      <li>Se ven con el mapa de cerca: si está lejos, aparece un aviso con el botón <b>Acercar</b>. Por ahora sirven para mirar, no para filtrar.</li>
    </ul>

    <h3>Sol y sombra</h3>
    <ul class="steps">
      <li>En la ficha de los departamentos de la Ciudad, <b>Sol y sombra</b> (en “Capas del mapa”) dibuja la sombra que hacen los edificios a la hora que elijas, hoy, en invierno o en verano. Sirve para ver si uno de enfrente tapa el sol.</li>
      <li>Es la sombra <b>en el piso</b>, no en tu ventana: en un piso alto da más sol. Las alturas son las que midió la Ciudad hasta 2021, así que los edificios más nuevos no están.</li>
    </ul>

    <h3>Robos y hurtos</h3>
    <ul class="steps">
      <li>Salen del <b>Mapa del Delito</b> de la Ciudad: los robos (con violencia) y los hurtos (sin violencia) denunciados en el último año publicado, con el lugar donde pasaron.
        Jacarandá cuenta los que ocurrieron a menos de 300 m de cada departamento y los compara con el resto de la Ciudad: “más que en el 80 %” quiere decir que 8 de cada 10 lugares tienen menos.</li>
      <li>Son solo los denunciados, y se juntan donde circula más gente: avenidas, estaciones y zonas comerciales tienen más aunque a dos cuadras se viva tranquilo. Sirve para comparar zonas, no cuadras.</li>
      <li>En el mapa, la capa <b>Robos y hurtos</b> pinta cada lugar según cómo se compara con el resto de la Ciudad: de azul, los que tienen menos que la mitad; de amarillo a rojo, los que tienen más. Tocá un lugar y te lo dice.</li>
    </ul>

    <h3>Obras en construcción</h3>
    <ul class="steps">
      <li>La capa <b>Obras</b> marca los edificios nuevos que se están haciendo, las demoliciones y los terrenos donde ya se demolió. En la ficha, “Qué hay cerca” dice si hay alguna a menos de 150 m: sirve para saber si vas a tener ruido o si te pueden tapar la vista o el sol.</li>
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
      ${ENV_SOURCES.map(([a,e,o])=>`<li><a href="${o}" target="_blank" rel="noopener">${a}</a>. ${e} Buenos Aires Data, licencia CC-BY 2.5 AR.</li>`).join("")}
      <li><a href="https://buenosaires.gob.ar/impacto-acustico/mapa-de-ruido" target="_blank" rel="noopener">Mapa de Ruido de la Ciudad: cómo se hizo</a>. Agencia de Protección Ambiental.</li>
      <li><a href="https://www.isglobal.org/en/-/isglobal-colabora-en-la-elaboracion-de-la-nuevas-guias-europeas-sobre-ruido-ambiental-de-la-oms" target="_blank" rel="noopener">Guías de ruido ambiental de la OMS (2018)</a>. ISGlobal.</li>
      <li>El mapa, los comercios y la salud: © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, servido por <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>. Las fotos satelitales son de Esri.</li>
    </ul>
    <p class="hint">De cuándo es cada mapa se ve en ${helpLink("/estado/","Estado de la búsqueda")} (después de entrar).</p>`,GLOSARIO=[["A estrenar","Nadie vivió antes. Jacarandá solo lo marca si el portal o el aviso lo dicen."],["A estrenar, pero parece pozo","El aviso dice “a estrenar”, pero la descripción habla de preventa, pozo, construcción o una fecha de entrega que todavía no llegó. S\
e marca con “¿en pozo?” y se puede filtrar en Antigüedad."],["ABL","Impuesto de la Ciudad sobre cada propiedad (alumbrado, barrido y limpieza). Lo paga el dueño, aparte de las expensas. En la Provincia se pagan una tasa municipal parecida y el impuesto inmobiliario de ARBA."],["Agua caliente central","La calienta una caldera del edificio y se paga en las expensas. La alternativa es un termo\
tanque o un calefón propio."],["Aire y luz","Patio o pozo interno del edificio que da ventilación a cocinas, baños o ambientes internos."],["Al costo / fideicomiso","Forma de comprar en pozo en la que los compradores pagan la obra a medida que avanza. El precio final puede cambiar con los costos de construcción."],["Ambiente","Cada espacio principal: el living y cada dormitorio. Un 2 ambientes\
 es living más un dormitorio. La cocina y el baño no cuentan."],["Amenities","Espacios comunes del edificio: pileta, gimnasio, SUM, parrilla, laundry, solárium. Suben las expensas."],["Amoblado","Se vende con los muebles."],["Anticipo","En un pozo, lo que se paga al firmar; el resto va en cuotas hasta la entrega. Algunos avisos publican solo el anticipo como precio."],["Apto crédito","La propi\
edad cumple lo que piden los bancos para dar un crédito hipotecario: papeles en regla, final de obra y escritura posible. El banco lo confirma al tasar."],["Apto profesional","El reglamento del edificio permite usarlo como consultorio u oficina."],["Balcón aterrazado","Balcón amplio, casi una terraza chica."],["Baulera","Depósito chico, generalmente en el subsuelo o en la terraza."],["Calefón \
/ termotanque","Calientan el agua del departamento. El calefón la calienta al pasar; el termotanque la guarda caliente en un tanque. Tienen que estar en un lugar ventilado."],["Cochera fija / móvil","Fija: un lugar asignado. Móvil: se estaciona donde haya lugar. Puede venir incluida o venderse aparte, como una unidad complementaria."],["Cocina integrada / separada","Integrada (o “americana”): a\
bierta al living, a veces con barra. Separada: en un ambiente propio, con puerta."],["Comedor diario","Espacio para comer en la cocina o pegado a ella, aparte del living comedor."],["Comisión inmobiliaria","Lo que cobra la inmobiliaria. En la Ciudad, al comprador hasta un 4 % más IVA; muchas veces se negocia."],["Conexión para lavarropas","Toma de agua y desagüe preparados para instalar un lava\
rropas."],["Crédito UVA",'Préstamo hipotecario en pesos que se ajusta por inflación: la cuota está fija en UVA y sube en pesos con la UVA. Ver <a href="/creditos-hipotecarios/">Crédito hipotecario</a>.'],["Dependencia de servicio","Cuarto chico, a veces con baño, pensado para personal doméstico. Hoy se usa como escritorio, cuarto de huéspedes o depósito."],["Dormitorio en suite","Dormitor\
io con baño propio."],["Dueño directo","Lo vende el propietario, sin inmobiliaria: no hay comisión, pero conviene que un escribano revise todo."],["Dúplex / tríplex","Departamento de dos (o tres) plantas unidas por una escalera interna."],["En pozo / en construcción","El edificio no está terminado; se suele pagar en cuotas hasta la entrega. En pozo se vende antes de que empiece la obra, o cu\
ando recién empieza (también le dicen preventa); en construcción, ya se está levantando. Jacarandá usa lo que dice cada aviso."],["Encargado","Persona que cuida y limpia el edificio. Es uno de los gastos más grandes de las expensas."],["Escritura","La firma ante escribano que te hace dueño."],["Expensas","Lo que se paga por mes para los gastos del edificio (limpieza, encargado, ascensor, lu\
z de los espacios comunes). Las extraordinarias son pagos aparte para obras o arreglos."],["Final de obra","Certificado de la Ciudad (o del municipio, en la Provincia) de que el edificio se terminó según los planos. Sin él no se puede escriturar ni pedir un crédito."],["Frente / contrafrente / interno / lateral",'Hacia dónde dan las ventanas: a la calle, al pulmón de manzana, a un patio intern\
o o a un costado del edificio. Ver <a href="#luz">Luz, orientación y ruido</a>.'],["Horno / Solo anafe","Muchos departamentos nuevos traen solo anafe (las hornallas, sin horno). Ningún portal lo carga como dato: Jacarandá lo saca de la descripción. “Horno” es que la descripción lo nombra; “Solo anafe” es que nombra el anafe y no el horno. Para sacar los de solo anafe sin perder los que no dicen n\
ada, marcá “Solo anafe” como excluida."],["Laundry","Lavadero común del edificio, con lavarropas y secarropas para todos."],["Lavadero","Espacio para lavar y tender la ropa dentro del departamento. Puede ser independiente o estar integrado a la cocina."],["Living comedor","Un solo ambiente que es living y comedor a la vez."],["Losa radiante","Calefacción por cañerías de agua caliente en el p\
iso o el techo. Es pareja y silenciosa; si es central, se paga en las expensas."],["Monoambiente","Un solo ambiente que es living y dormitorio a la vez, más cocina y baño."],["Palier","El hall de cada piso, frente al ascensor. Con palier privado, el ascensor llega directo a la puerta del departamento."],["Partido","Cada municipio de la Provincia de Buenos Aires, como Vicente López o San Isidro. \
Se divide en localidades: Olivos, Florida o Munro en Vicente López; Martínez, Béccar o Boulogne en San Isidro."],["PH","Propiedad horizontal: unidades en casas antiguas, generalmente sin ascensor y con pocos vecinos. Suelen tener patio o terraza y expensas bajas o nulas."],["Posesión","Cuándo te entregan las llaves (inmediata, a convenir o en una fecha)."],["Pulmón de manzana","El espacio li\
bre en el centro de la manzana. Los contrafrentes dan a él: son más silenciosos."],["Quincho","Espacio común con parrilla, cerrado o semicubierto, para reuniones."],["Reciclado / a reciclar","Reciclado: renovado (cocina, baños, instalaciones). A reciclar: necesita obra."],["Reglamento de copropiedad","Las reglas del edificio: si permite mascotas, uso profesional o alquiler temporario, y cómo s\
e reparten las expensas."],["Reserva / seña / boleto","Pasos de la compra: la reserva bloquea la propiedad unos días; con el boleto, el contrato previo a la escritura, se paga una parte del precio."],["Retasado","Bajó de precio. Jacarandá además marca solo los que bajaron desde que los vio por primera vez."],["Semicubierta / descubierta","Balcones, galerías, patios y terrazas. Forman parte de\
 la superficie total, no de la cubierta."],["Semipiso / piso","Departamento que ocupa medio piso o un piso entero del edificio. Suelen tener palier privado."],["Solárium","Terraza común para tomar sol, a veces junto a la pileta."],["Sucesión","Lo venden los herederos. Para escriturar, el trámite judicial tiene que estar avanzado: conviene que el escribano lo revise antes de reservar."],["SUM",
"Salón de usos múltiples del edificio, para reuniones o cumpleaños."],["Superficie cubierta","Metros bajo techo y cerrados. Es la que más importa para comparar precios."],["Superficie total","La cubierta más la semicubierta y la descubierta (balcones, patios, terrazas)."],["Tasación","El valor que estima un tasador o el banco. Para un crédito, el banco presta un porcentaje del menor valor en\
tre el precio y su tasación."],["TNA / CFT","TNA: la tasa nominal anual de un crédito. CFT (costo financiero total): suma además seguros, comisiones e impuestos; es la que sirve para comparar bancos."],["Tiro balanceado","Estufa a gas que toma y saca el aire por un conducto al exterior: es la más segura."],["Toilette","Baño chico sin ducha, para visitas."],["Unidad funcional","Cada departamen\
to según el plano de propiedad horizontal. Las cocheras y bauleras que se venden aparte son unidades complementarias."],["UVA","Unidad de Valor Adquisitivo: la publica el Banco Central todos los días y sigue a la inflación."],["Valuación fiscal","El valor que la Ciudad (o ARBA, en la Provincia) le asigna a la propiedad para cobrar impuestos. El impuesto de sellos se calcula sobre el mayor entr\
e ese valor y el precio."],["Vestidor","Ambiente chico para la ropa, junto al dormitorio."],["Vivienda única","La única propiedad del comprador, donde va a vivir. Da derecho a la exención del impuesto de sellos (hasta un tope) y a las mejores tasas de los créditos."]],helpGlosario=()=>{const a=[...GLOSARIO].sort((o,s)=>o[0].localeCompare(s[0],"es",{sensitivity:"base"}));return`<p>Las palabras \
que más aparecen en los avisos, en orden alfabético.</p>
    <nav class="gloss-az" aria-label="Ir a la letra">${[...new Set(a.map(([o])=>o[0].toUpperCase()))].map(o=>`<button data-gl="${o}">${o}</button>`).join("")}</nav>
    <dl class="gloss">${a.map(([o,s],n)=>{const r=o[0].toUpperCase();return`<div${!n||a[n-1][0][0].toUpperCase()!==r?` id="gl-${r}"`:""}><dt>${o}</dt><dd>${s}</dd></div>`}).join("")}</dl>`},HELP_GROUPS=[["Usar Jacarandá",[["uso","Los filtros"],["orden","El orden de la lista"],["lista","La lista y el mapa"],["marcas","Favoritos y perfiles"],["novedades","Buscar novedades"]]],["Precios",[["donde","\
¿Dónde me alcanza?"],["m2","Precio del m²"],["evol","El m² en el tiempo"]]],["Comprar y vender",[["credito","Crédito hipotecario"],["gastos","Gastos de compra"],["venta","Gastos de venta"],["visita","Antes de comprar"]]],["La zona",[["comunas","Barrios y comunas"],["luz","Luz, orientación y ruido"],["entorno","El entorno"]]],["Referencia",[["glosario","Palabras de los avisos"]]]],PAGINAS_ABIERTAS={
donde:"/donde-me-alcanza/",gastos:"/gastos/compra/",venta:"/gastos/venta/",credito:"/creditos-hipotecarios/",m2:"/precios/",evol:"/precios/evolucion/"},GUIAS={uso:helpUso,orden:helpOrden,lista:helpLista,marcas:helpMarcas,novedades:helpNovedades,visita:helpVisita,comunas:helpComunas,luz:helpLuz,entorno:helpEntorno,glosario:helpGlosario};abrirPagina(async a=>{const e=HELP_GROUPS.flatMap(([,n])=>n),o=HELP_GROUPS.
map(([n,r])=>`<div class="help-group"><span class="help-gt">${esc(n)}</span>${r.map(([t,i])=>`<a href="${PAGINAS_ABIERTAS[t]||`#${t}`}">${esc(i)}</a>`).join("")}</div>`).join("");a.innerHTML=`<div class="help">
    <nav class="help-nav" aria-label="Temas de la ayuda">${o}</nav>
    <article class="help-body" id="helpBody" tabindex="-1"></article>
  </div>`;const s=()=>{const n=location.hash.slice(1),r=GUIAS[n]?n:"uso";for(const i of $$(".help-nav a"))i.hash===`#${r}`?i.setAttribute("aria-current","page"):i.removeAttribute("aria-current");const t=e.find(([i])=>i===r)[1];document.title=`${t} · Ayuda · Jacarandá`,$("#helpBody").innerHTML=`<h2 class="pub-tema">${esc(t)}</h2>${GUIAS[r]()}`,$(".help-nav [aria-current]")?.scrollIntoView({block:"\
nearest",inline:"center"})};a.addEventListener("click",n=>{const r=n.target.closest("[data-gl]");r&&$(`#gl-${r.dataset.gl}`)?.scrollIntoView({block:"start",behavior:desplazar()})}),addEventListener("hashchange",()=>transicion(()=>{s(),scrollTo(0,0),$("#helpBody").focus({preventScroll:!0})})),s()});
