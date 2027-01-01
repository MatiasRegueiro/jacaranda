# Jacarandá: guía para trabajar en este proyecto

Buscador de departamentos en venta en la Ciudad, Vicente López y San Isidro, en `jacaranda.dev.ar`. Junta los avisos de Zonaprop, Argenprop, Cabaprop y Mercado Libre y une los repetidos.
Este archivo es público: no puede tener filtros, favoritos, notas, presupuestos ni otros datos de las personas que lo usan. Cómo funciona cada parte está en `README.md`; acá van las reglas.

## Reglas que no se negocian

1. **De los portales, solo leer.** Nada que escriba a una inmobiliaria, publique o cambie algo en una cuenta. Los favoritos de Zonaprop se traen; allá no se toca nada.
2. **Ninguna clave a la vista.** El token y las contraseñas los escribe cada persona en la página. Nunca en el código, en los registros, en una dirección ni en el chat.
3. **Datos personales, solo en `jacaranda-datos`** (privado). Si se baja algo para probar, se borra al terminar.
4. **No perder lo que cargó cada uno.** Un cambio no puede borrar ni mezclar favoritos, notas, descartes o filtros guardados. Lo guardado por una versión vieja tiene que seguir abriendo.
5. **Nada se presenta como listo sin probarlo.** Lo que no se pudo probar se dice, y queda en README, «Qué está probado».
6. **Se publica solo con el sí de Matías**, cada vez.
7. **Todo gratis y sin servidor propio.** Si algo se vuelve pago, se avisa antes de reemplazarlo.
8. **Todo en GitHub**, lo mínimo en la PC de casa. Lo que corre ahí no se cambia, ni se borra nada, sin que lo pida.
9. **Si un portal pide confirmar que no sos un robot, se deja para la próxima.** No se intenta pasar.
10. **Solo este proyecto.** Los otros repositorios y tareas de Matías no se tocan desde acá.

## Cómo trabajar con Matías

- Responder en español rioplatense, breve y concreto. Si algo no se puede, decirlo directo y proponer la alternativa más cercana.
- Preguntar lo que no se entienda, con una recomendación en cada pregunta. Lo que se pueda averiguar, averiguarlo.
- Hacer todo lo posible sin él, sobre todo en GitHub. Lo que solo puede hacer él va en pasos cortos.
- Ante una duda, investigar. Para impuestos, créditos y trámites, la fuente oficial y su fecha.
- Mirar cada captura o archivo que manda antes de contestar. Si es un error, reproducirlo y encontrar la causa antes de tocar el código.
- Si pide algo para más adelante, anotarlo en `NOTAS.md`, en `jacaranda-datos` (se crea con la primera nota).
- No crear tareas programadas de Claude. La búsqueda del día arranca sola al abrir la página.
- Mejorar antes que agregar: soluciones más simples y confiables, no más líneas. Sacar lo roto, repetido o sin uso.
- Qué departamento conviene lo decide él. Se le dan datos y comparaciones, no recomendaciones de compra.

## Cada cambio, paso a paso

1. Traer lo último de `main`, la única rama, y revisar los issues abiertos.
2. Cambiar y agregar la prueba. Después, `npm run armar` si se tocó la página.
3. Correr **todas** las pruebas antes de subir: GitHub Pages publica `docs/` apenas llega a `main`, aunque los controles fallen después.
4. Anotarlo en `CHANGELOG.md`, con la fecha, en Corregido o Agregado. Si cambia cómo funciona algo, también en `README.md` y en la Ayuda.
5. Contarle qué pasaba, qué cambia y cómo se probó. Si se ve distinto, con captura. Pedirle el OK.
6. Con el sí, subir a `main`, con el mensaje en castellano. Esperar los controles de `revisar.yml`, también los de Safari y Firefox, que avisan pero no frenan.
7. Mirar el sitio publicado y comprobar el cambio ahí.
8. Si cambió `jacaranda/` o `requirements.txt`, la PC sigue con la versión anterior. Para que la use, poner el commit nuevo en `JACARANDA_VERSION`, en `buscar.yml` y `zonaprop.yml` de `jacaranda-datos`. También con su OK.

## Dónde va cada cosa

| Lugar | Qué tiene |
|---|---|
| `jacaranda` (público) | la página (`docs/`), la búsqueda (`jacaranda/`), `herramientas/`, `instalar/`, `tests/` |
| `jacaranda-datos` (privado) | perfiles y ajustes, los flujos que corren en la PC y, en la rama `publicado`, lo que lee la página |
| PC de casa | la base de avisos y las cuentas de Zonaprop, en `%LOCALAPPDATA%\Jacaranda` |
| `README.md` | cómo funciona, cómo se instala y qué hacer si algo falla |
| `CHANGELOG.md` | qué cambió, por fecha |
| `CLAUDE.md` | reglas que valen siempre |

No se editan a mano, porque los arma otra cosa:

| Qué | Quién lo arma |
|---|---|
| los `.html` de `docs/`, `docs/juntos/` y `docs/descargas/` | `npm run armar` |
| `requirements.txt` y `requirements-dev.txt` | `uv pip compile`, desde `pyproject.toml` |
| `docs/acceso.json` y `datos/` de `jacaranda-datos` | la página |
| ramas `publicado` y `progreso` | cada búsqueda |

Algunos cambios necesitan algo más:

| Si cambia… | También |
|---|---|
| cómo se lee un aviso (`jacaranda/normalizar/`) | subir `NORM_VERSION` en `rebuild.py`, para que se recalcule todo |
| una característica | su ícono en `iconos.js` y cómo se la nombra en `frases.js` |
| un filtro | el Asistente, los filtros puestos (`activos.js`), la dirección (`rutas.js`), las frases y la Ayuda |
| el nombre o la forma de un botón | `botones.js`, que lo dibuja en los textos |
| una página | `herramientas/paginas.mjs`, con sus permisos y su lugar en el menú |

## Cuidados con los datos

- **Ante la duda, no inventar.** Lo que el aviso no dice se muestra como que no lo dice. «No tiene» es solo cuando lo aclara.
- **Que aparezca la palabra no alcanza.** Puede estar negada, ser opcional, ser del edificio o del barrio, o ser otra cosa. Eso va en `menciones.py`, con un caso real recortado en las pruebas.
- **Repetidos:** sin pruebas de que es el mismo departamento, no se juntan. Es peor esconder uno que mostrar dos. Para revisar un par, `python -m jacaranda comparar`.
- **Monedas:** el precio en pesos pasa a dólares con el MEP. Se guarda el original. Un anticipo, una cuota o una reserva no es el precio.
- **Obra:** pozo, en construcción y a estrenar son tres cosas distintas. La entrega es solo de los que están en obra.
- **Un portal que falla no borra nada.** Si la lectura queda cortada, los avisos que faltan siguen como estaban, y se avisa en Estado.
- **Si baja de golpe la cantidad de avisos**, encontrar la causa antes de darlo por bueno.
- **Lo que alguien marcó no se borra nunca**, aunque ya no esté publicado.
- **Datos que se cargan a mano** (créditos, m² de referencia, gastos): con fuente y fecha. Cuando quedan viejos se marcan en amarillo y `recordatorio.yml` abre un issue.

## Interfaz

Limpia, clara, ordenada y rápida. Tiene que andar igual de bien en la compu y en el celular.

**Textos**
- Español rioplatense, de vos. Frases cortas. Pocos dos puntos y guiones largos.
- Sin comentarios innecesarios. Lo que haga falta aclarar va al pasar el mouse (`data-que`) o en la Ayuda.
- En la Ayuda y en Ajustes, los textos largos van justificados.
- Texto de 15 px; lo secundario, 13 px como mínimo.
- Los botones que nombra un texto se dibujan como son, con `boton('Capas')`.
- Números con formato `es-AR`. Horas de 24 h, salvo que en Ajustes se elija otra cosa.

**Distribución**
- Nada cortado, encimado ni que se salga de la pantalla, desde 360 px de ancho.
- En el celular, lo que se toca mide 24 px o más; en el buscador, 40.
- Al filtrar, ordenar o descartar, no se pierde el lugar en la lista.
- El menú y el encabezado son los mismos en todas las páginas.

**Color y movimiento**
- Modo claro y oscuro con las mismas funciones. Contraste de 4,5 a 1 en textos y 3 a 1 en formas.
- Los colores salen de las variables de `estilos.css`. Violeta es lo elegido y los favoritos; dorado, los que encantan.
- Nada se entiende solo por el color.
- Animaciones de 0,15 a 0,25 segundos, solo como respuesta a algo que se tocó. Ninguna si el sistema pide menos movimiento.

## Código

- **Página:** HTML, CSS y JavaScript, sin framework y sin nada de otros sitios. Todo texto que viene de un portal pasa por `esc()`. Lo que se redibuja seguido usa `actualizar`, no `innerHTML`.
- **Nada espera en silencio.** Lo que se pide a la red puede tardar, fallar o llegar en otro orden. Se reintenta, y si no se puede, se dice.
- **Rendimiento:** la lista tiene más de 30.000 avisos. Se dibuja solo lo que se mira.
- **Dependencias:** las mínimas, con versión fija y su hash. Python siempre con `uv`, nunca `pip`.
- **Python:** PEP 8, docstrings PEP 257 y `ruff`. Comentarios y docstrings en castellano, hasta 72 caracteres por renglón.
- **Seguridad:** la política de cada página (CSP) solo permite los sitios que usa. Las acciones de GitHub van fijadas por su commit y con permisos mínimos.
- **Licencias:** respetarlas y listarlas en README, «De terceros».

## Pruebas

La instalación está en `README.md`, «Para programar». GitHub corre lo mismo en cada cambio, y la búsqueda también en Windows.

```sh
npm run armar && npm run lint && npm test
ruff format --check . && ruff check .
bandit -q -c pyproject.toml -r jacaranda && zizmor --offline .
JACARANDA_NAVEGADOR=1 python -m unittest discover -s tests   # sin la variable, saltea las del navegador
```

- Cada error que se encuentra lleva una prueba que falle sin el arreglo. Comprobarlo.
- Si algo falla «a veces», reproducirlo antes de corregir, y medir cuántas veces pasa con y sin el arreglo.
- Las pruebas no usan internet: portales, GitHub y Chrome son de mentira. Los datos, recortados y sin nombres reales.
- En cada cambio visual: capturas en claro y oscuro, en compu y celular, y mirarlas.
- Un cambio en un portal o en el mapa no se ve en las pruebas. Se comprueba en el sitio o en la búsqueda siguiente.

**Para mirar el sitio publicado.** Desde la nube, la consola no llega al sitio ni a los portales: se usa el navegador integrado, con la sesión de Matías.
- Antes de abrir `/buscar/`, `/depto/` o `/favoritos/`, poner `busquedaPedida` con la hora actual en `localStorage`, para no lanzar la búsqueda del día. Sacarlo al terminar.
- Anular `markSeen` y `saveState`: mirar no puede dejar avisos como vistos ni cambiar los filtros.
- No cerrar la sesión. «Buscar novedades» y «Detener» los toca él.

## Revisión completa, cuando la pida

1. Leer cada archivo de los dos repositorios y anotar errores, erratas, código repetido y lo que sobre.
2. Probar una por una las funciones, en los tres navegadores y en el celular. Revisar tiempos de carga, seguridad y Estado.
3. Leer una muestra de avisos al azar y comparar lo que dicen con lo que entendió la búsqueda.
4. Armar el plan con todo lo anotado y pedir la aprobación antes de cambiar nada.
