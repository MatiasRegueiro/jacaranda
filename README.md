# Jacarandá

Buscador de departamentos en venta en la Ciudad de Buenos Aires, Vicente López
y San Isidro, en **https://jacaranda.dev.ar**. Junta los avisos de Zonaprop,
Argenprop, Cabaprop y Mercado Libre, une los repetidos y permite filtrar,
ordenar, marcar favoritos y comparar. Se abre desde cualquier compu o celular
(aunque la PC de casa esté apagada) y solo entran las personas que tienen
usuario y contraseña.

## Cómo funciona

```
jacaranda.dev.ar ──(CNAME)──► GitHub Pages: la página (este repositorio, carpeta docs/)
                                   │ lee y guarda con el token de GitHub
                                   ▼
                     repositorio privado «jacaranda-datos»
                       ├─ datos/perfiles/*.json   filtros, favoritos y notas (los escribe la página)
                       ├─ datos/ajustes.json      rango de precios y si busca sola cada día
                       ├─ rama «publicado»        la lista, las fichas y el mapa (los escribe la búsqueda)
                       └─ GitHub Actions          la búsqueda (buscar.yml) y las cuentas de
                                                  Zonaprop (zonaprop.yml); GitHub se las pasa a…
                                   │
                                   ▼
                     la PC de casa (runner de GitHub): abre Chrome, recorre los portales,
                     guarda la base en %LOCALAPPDATA%\Jacaranda y publica para la página
```

- **Sin servidor propio y gratis**: GitHub guarda la página y los datos y
  organiza las búsquedas (la primera vez que alguien abre la página en el día,
  o cuando tocás «Buscar novedades»).
- **La búsqueda corre en la PC de casa**: Zonaprop, Argenprop y Mercado Libre
  no dejan buscar desde los servidores de GitHub (se probó: solo anda
  Cabaprop). Si la PC está apagada, la búsqueda espera hasta 24 horas y arranca
  sola cuando se prende. Una vez por semana se guarda una copia de la base en
  GitHub (Releases → «estado»), sin lo que se puede calcular de nuevo: después
  de traerla, la primera búsqueda tarda unos minutos más.
- **La base no crece sin fin** (`jacaranda/db.py` y `retirados.py`): lo que se
  baja de cada aviso va comprimido, y los que ya no están publicados quedan con
  lo mínimo a los 7 días y se borran a los 45 (hasta ahí, si la inmobiliaria lo
  vuelve a cargar, se lo reconoce). Los que alguien marcó no se borran nunca.
- **Los datos son privados**: están en un repositorio privado. La página es
  pública, pero sin usuario y contraseña no puede leer ni cambiar nada.
- **Direcciones**: `/` es la portada (entrar y las herramientas; si ya entraste
  en esa compu, va directo al buscador, salvo con `/?inicio`). El buscador está
  en `/buscar/` y lleva los filtros en la dirección
  (`/buscar/?barrio=Palermo&barrio-deseable=Belgrano&con=balcon&sin=cochera&precio=-120000`:
  cada lista con `-deseable` o `-excluida` detrás; las características, `con`,
  `prefiero` y `sin`), así una búsqueda se guarda o se manda con un link. Cada
  ficha tiene la suya (`/depto/?id=…`), igual que `/favoritos/`: son la misma
  página que `/buscar/`, y Atrás las cierra. `/ajustes/` y `/estado/` (todo lo
  que corrió en la PC, con su resultado) son páginas aparte; al volver al
  buscador, la lista sigue donde estaba. El menú, igual en todas, lleva a cada
  una. Los links viejos o parecidos (`/credito`, `/gastos`…) llevan al lugar
  nuevo (`docs/404.html`).
- **La caja de buscar entiende frases** («3 ambientes en Palermo hasta 120 mil
  con balcón») y las pasa a filtros, con reglas que corren en el navegador
  (`docs/js/app/frases.js`). Lo que no reconoce lo busca en los avisos.
- **Herramientas sin entrar**: en qué barrios alcanza un presupuesto
  (`/donde-me-alcanza/`), el simulador de crédito (`/creditos-hipotecarios/`),
  los gastos de compra y de venta (`/gastos/compra/` y `/gastos/venta/`), el
  precio del m² por barrio (`/precios/`, con una página para cada uno, como
  `/precios/palermo/`), su evolución (`/precios/evolucion/`) y las guías
  (`/ayuda/`) se usan sin cuenta; solo piden el dólar y la UVA del día
  (dolarapi.com y el Banco Central). Las de precios, si entraste en esa compu,
  suman los barrios y los avisos de tu búsqueda; las demás ni siquiera cargan
  la sesión. Quedan fuera de los buscadores (`noindex`; `robots.txt` deja
  entrar a Google y a Bing para que lo lean). Los datos que se cargan a mano
  (créditos de cada banco, m² de referencia y gastos) se marcan en amarillo
  cuando están viejos, y dos veces por mes `recordatorio.yml` abre un aviso
  (issue) si hay que actualizarlos.
- **El mapa** (`docs/js/mapa.js`) se dibuja con MapLibre sobre las calles y los
  comercios de OpenStreetMap, que sirve OpenFreeMap (gratis y sin clave; si no
  responde, se usa el de Esri). Encima van las capas oficiales que arma la
  búsqueda (`jacaranda/capas.py`, `cerca.py`, `obras.py` y, para la sombra,
  `alturas.py`). Street View se abre en otra pestaña con un link de Google
  Maps, que no pide clave (`docs/js/app/calle.js`). Para actualizar MapLibre:
  `npm pack maplibre-gl`, los tres archivos de `dist/` en una carpeta nueva de
  `docs/vendor/` y su nombre en `VENDOR` (`docs/js/mapa.js`).
- **Lo que se mueve** (`docs/js/movimiento.js`): entre 0,15 y 0,25 segundos,
  solo como respuesta a algo que se tocó y nada si el sistema pide menos
  movimiento. Lo que se redibuja seguido usa `actualizar`, que cambia solo lo
  distinto: con `innerHTML`, una barra salta y un círculo que gira vuelve a
  empezar.
- **Abre rápido** (`docs/sw.js`): la página queda guardada en el aparato y abre
  sin esperar a la red; mientras, se fija si hay una versión nueva, la baja
  entera, ofrece recargar y pone al día las otras páginas guardadas. Los datos se piden a la vez que el código
  (`docs/js/principal.js`). También se puede instalar como una aplicación
  (`docs/manifest.webmanifest`).
- **La lista** (`docs/js/app/lista.js`) dibuja solo un tramo, el que se está
  mirando: así se llega a cualquiera de los 30.000 (desde el mapa, por ejemplo)
  sin dibujar los de antes.
- **Los íconos** de cada dato y cada característica están en
  `docs/js/app/iconos.js` (son de [Tabler Icons](https://tabler.io/icons),
  salvo los marcados como propios): una característica nueva en
  `jacaranda/normalizar/caracteristicas.py` necesita el suyo.
- **Los botones que nombra un texto** se dibujan como son
  (`docs/js/botones.js`): `boton('Capas')`, o entre comillas en un aviso.
- **Los avisos se leen igual** (`jacaranda/normalizar/`): lo que manda cada
  portal pasa a una misma ficha, con cada cosa en su archivo (los portales, las
  características, el precio, la obra, las medidas y la disposición). Cuándo
  vale que la descripción nombre algo está en `menciones.py` y, de quién es la
  terraza, el patio o el jardín, en `exterior.py`. Después se juntan los del mismo departamento (`jacaranda/dedup.py`).
- **Se publica por partes**: la lista y las palabras para buscar se suben
  enteras una vez por día, y las fichas (64 archivos) cuando cambió más de la
  quinta parte; si no, solo lo que cambió desde entonces
  (`jacaranda/cambios.py`). La página aplica esos cambios sobre lo que tiene
  guardado en vez de bajar todo.
- **Cómo busca** (`jacaranda/scrape.py`): la primera búsqueda del día es
  completa (lee todos los listados, publica lo nuevo y después renueva fichas);
  las demás leen solo lo último de cada portal. Una ficha se renueva si el
  aviso cambió en el listado o, si no, entre los 15 y los 30 días; las de tus
  favoritos, todos los días. Si un portal deja de traer un dato, lo dicen el
  registro y la página de Estado (`jacaranda/control.py`).
- **Tus favoritos de Zonaprop**: cada perfil conecta su cuenta de Zonaprop y la
  PC pasa sus favoritos a ese perfil: los nuevos se marcan y los que sacás allá
  se sacan acá (`jacaranda/zonaprop.py`). Se leen al empezar cada búsqueda y al
  abrir la página si hace más de media hora que no se leen. El email y la
  contraseña se cifran en el navegador con la clave pública de la PC y la PC
  los guarda en el Administrador de credenciales de Windows, para volver a
  entrar sola cuando vence la sesión (también se puede entrar a mano, en un
  Chrome que se abre en la PC).
- **Descargar los favoritos** (`docs/js/exportar.js`): los arma la página, sin
  bibliotecas. El PDF (`pdf.js` y `favoritos-pdf.js`) tiene una hoja por
  departamento, con seis fotos y un casillero para escribir las notas. Los
  portales dejan ver sus fotos pero no leerlas desde otra página: las baja la
  PC (`jacaranda/fotos.py`), achicadas, al leer los favoritos y al terminar
  cada búsqueda, y las publica con lo demás en el repositorio privado. Las
  letras que lleva el PDF las prepara `herramientas/fuentes_pdf.py`.
- **Usuario y contraseña**: el token de GitHub se publica *cifrado* en
  `docs/acceso.json`; solo se abre con la contraseña de alguna de las personas
  (PBKDF2-SHA256 con 600.000 iteraciones + AES-GCM). Conviene un token que
  venza a los 90 días: con la fecha cargada (al configurar o en Ajustes → Token
  de GitHub), la página avisa dos semanas antes.

| Carpeta | Qué hay |
|---|---|
| `docs/` | la página (HTML, CSS y JavaScript, sin dependencias externas; la interfaz, por tema, en `docs/js/app/`). `docs/juntos/` no se edita: lo arma `npm run armar` |
| `jacaranda/` | el buscador en Python (lo corre GitHub Actions) |
| `herramientas/` | arma las páginas de `docs/`: el encabezado, el menú, los permisos y los scripts de cada una (`paginas.mjs`), y junta y achica su código (`armar.mjs`) |
| `tests/` | pruebas del buscador (`test_*.py`), de la página (`*.test.js`) y de la página en un navegador (`test_navegador_*.py`) |
| `instalar/` | instala el buscador en la PC de casa (una sola vez) |

## Instalación (una sola vez)

Los repositorios `jacaranda` (público) y `jacaranda-datos` (privado) ya están
creados, con sus archivos; GitHub Pages está activado y `jacaranda.dev.ar`
apunta a `matiasregueiro.github.io` (pasos 2 y 3, por si hay que repetirlos).

### 1. Crear el token

(Para renovarlo es más corto: **Ajustes → Token de GitHub → Cambiar el token**
tiene un link que abre GitHub con el nombre, los permisos y el vencimiento ya
puestos.)

1. Foto de perfil (arriba a la derecha) → **Settings** → abajo a la izquierda
   **Developer settings** → **Personal access tokens** → **Fine-grained
   tokens** → **Generate new token**.
2. Completá:
   - **Token name**: `Jacarandá`
   - **Expiration**: `90 days` (Jacarandá avisa dos semanas antes de que venza,
     si anotás la fecha; ahí hay que repetir este paso). Con `No expiration` no
     hay que renovarlo, pero si se filtra sirve para siempre.
   - **Repository access**: **Only select repositories** → `jacaranda` y
     `jacaranda-datos`.
   - **Permissions** → **Repository permissions**:
     - **Actions**: `Read and write` (lanzar y detener búsquedas)
     - **Contents**: `Read and write` (leer y guardar los datos)
     - **Metadata**: `Read-only` (se marca solo)
3. **Generate token** y copiá el token (empieza con `github_pat_`). GitHub no
   lo vuelve a mostrar: no lo compartas.

### 2. Publicar la página

En este repositorio: **Settings** → **Pages** → **Source**: `Deploy from a
branch`, **Branch**: `main` y carpeta `/docs` → **Save**. Después, **Custom
domain**: `jacaranda.dev.ar` → **Save**.

### 3. Apuntar jacaranda.dev.ar a GitHub

En https://home.dev.ar/dashboard, en el espacio `jacaranda.dev.ar`, **DNS
directo**: `matiasregueiro.github.io` (sin `https://` ni barras) → **Actualizar
DNS**. Cuando GitHub diga que el DNS está bien (puede tardar de minutos a 48
horas), en **Settings → Pages** marcá **Enforce HTTPS**.

### 4. Que la PC de casa busque

En la PC (Windows, con Chrome o Edge), abrí **Instalar en esta PC.bat** con
doble clic. Está en la carpeta `instalar`, y para una PC nueva se baja de
**Ajustes → La PC que busca** (`npm run armar` arma ese .zip con lo de la
carpeta). Instala el *runner* de GitHub: en un momento abre una página de
GitHub y pide pegar el código que aparece después de `--token`. Desde ahí
arranca solo al prender la compu, sin ventana, y guarda la base de avisos en
`%LOCALAPPDATA%\Jacaranda` (en una PC nueva, la primera búsqueda trae la última
copia guardada en GitHub: una por semana, o cuando se pide desde Ajustes). Lo
único que no se recupera son las cuentas de Zonaprop: se conectan de nuevo.
Python no hace falta instalarlo: antes de cada búsqueda, `instalar/python.ps1`
prepara con [uv](https://docs.astral.sh/uv/) el Python que usa Jacarandá (3.15)
en la carpeta del runner, sin tocar Windows; para pasar a otra versión, se
cambia ahí.

Opcional: **Agregar un segundo runner.bat** instala otro en la misma PC (pide
otro código de GitHub, igual que el primero). Así lo que se pide desde la
página mientras busca, como conectar la cuenta de Zonaprop o leer los
favoritos, no espera a que termine la búsqueda (la primera del día, unos 20
minutos). Los dos usan la misma base; un candado por cuenta y otro para
publicar (`jacaranda/candado.py`) evitan que se pisen.

### 5. Configuración inicial

Abrí https://jacaranda.dev.ar. Como todavía no hay personas cargadas, aparece
**Configurar Jacarandá**: tu usuario de GitHub (`MatiasRegueiro`), el token del
paso 1 y, para cada persona, nombre, contraseña (al menos 14 caracteres: lo más
fácil es juntar cuatro palabras) y su perfil (los que ya existen aparecen en la
lista).

La primera persona **administra**: es la única que ve, en **Ajustes**, la lista
de personas (para sumar o borrar personas y perfiles) y el cambio de token. Las
demás solo pueden cambiar su contraseña.

## Uso

- **Buscar novedades** (arriba a la derecha): la hace la PC de casa y tarda
  unos minutos. Se puede cerrar la página.
- **Búsqueda del día**: arranca sola la primera vez que alguien abre la página
  en el día. Se apaga en **Ajustes**.
- **Perfiles**: cada persona entra en el suyo. Filtros, favoritos y notas se
  guardan solos en unos segundos y se ven desde cualquier compu. Si dos
  personas cambian algo a la vez, se combinan.
- Todo lo demás está en **Ayuda**, en el menú de la página.

## Si algo falla

- **«GitHub rechazó el token»**: venció o lo borraron. Quien administra crea
  otro (paso 1) y lo carga en **Ajustes → Token de GitHub**.
- **La búsqueda falló o quedó incompleta**: en **Estado de la búsqueda →
  Eventos**, **Detalle** dice qué portal y por qué (ver [Para encontrar un
  error](#para-encontrar-un-error)). Si un portal pide confirmar que no sos un
  robot, queda para la próxima (la ventana de Chrome no se muestra nunca).
- **La búsqueda queda «esperando a la PC»**: la PC está apagada o el runner no
  arrancó. En `jacaranda-datos` → **Settings → Actions → Runners** se ve si
  está conectado. Para arrancarlo a mano: **Win + R**, pegá
  `%LOCALAPPDATA%\Jacaranda\runner\iniciar-oculto.vbs` y **Enter** (no aparece
  ninguna ventana). Si se cierra, vuelve a arrancar solo.
- **Alguien se olvidó la contraseña**: quien administra la borra en **Ajustes →
  Personas** y la vuelve a sumar (eligiendo su mismo perfil para no perder sus
  favoritos). Si se la olvidó quien administra: en GitHub editá
  `docs/acceso.json` para que quede `{"version": 1, "usuarios": []}` y repetí
  el paso 5.
- **Borrar a alguien** también le corta el acceso la próxima vez que abra la
  página; como todos usan el mismo token, para cortarlo del todo cambiá también
  el token. Lo mismo si alguien supo tu contraseña: en la historia de este
  repositorio quedan los `acceso.json` anteriores, que se abren con ella.

## Seguridad

- Los datos están en un repositorio privado; el token solo tiene acceso a los
  dos repositorios de Jacarandá y solo los permisos necesarios. A propósito
  **no** tiene permiso para cambiar los flujos de GitHub Actions: lo que corre
  en la PC de casa no se puede cambiar desde la página.
- La PC corre una versión fija del programa: los flujos de `jacaranda-datos`
  bajan este repositorio en un commit determinado (`ref:` en `buscar.yml` y
  `zonaprop.yml`). Un cambio en el código no llega a la PC hasta que se
  actualiza ese commit (ver «Para programar»).
- Las búsquedas solo se pueden lanzar desde la página o a mano (nunca desde
  pedidos de cambios de otras personas), en un repositorio privado, y las
  opciones llegan como variables, no como código.
- Las cuentas de Zonaprop quedan solo en la PC de casa: cada una con su perfil
  de Chrome (que no va en la copia de la base) y, si se guardaron, su email y
  su contraseña en el Administrador de credenciales de Windows («Jacarandá/
  Zonaprop/…», cifrados con la cuenta de Windows). Viajan desde la página
  cifrados con la clave pública de la PC (RSA-OAEP + AES-GCM; la privada está
  en la PC, también en el Administrador de credenciales): GitHub, por donde
  pasan, no los puede leer. «Desconectar» borra todo eso.
- El token se guarda cifrado con cada contraseña; las contraseñas no se guardan
  en ningún lado. Quien no tiene usuario puede ver la página vacía, pero no los
  datos. En cada compu, la sesión (con el token) queda cifrada con AES-GCM, con
  una clave que el navegador guarda aparte y no deja exportar
  (`docs/js/sesion.js`): el token no queda a la vista en el disco. «Salir»
  borra la sesión, los datos que se habían guardado en esa compu y lo personal:
  qué departamentos se abrieron, los gastos y el ingreso.
- La página no carga código de otros sitios (las fuentes y MapLibre están en
  `docs/`) y una política de seguridad (CSP) solo le deja conectarse con
  GitHub, con los buscadores de direcciones de la Ciudad, de la Nación y de
  OpenStreetMap, y con los mapas (OpenFreeMap y, para las fotos satelitales,
  Esri). Todo lo que viene de los portales se muestra como texto (y los
  enlaces, solo si son http o https). No se puede abrir dentro de otra página.
- La búsqueda usa versiones fijas de sus dependencias (con su hash,
  `requirements.txt`) y de las acciones de GitHub (por su commit).
- «Administrar» ordena quién ve qué opciones, pero no es una barrera: todas las
  personas usan el mismo token.

## Para programar

Con [uv](https://docs.astral.sh/uv/) (en lugar de pip):

```sh
uv venv && source .venv/bin/activate   # en Windows: .venv\Scripts\activate
uv pip sync --require-hashes requirements.txt requirements-dev.txt
ruff format . && ruff check .   # PEP 8 y PEP 257
bandit -c pyproject.toml -r jacaranda
pip-audit --disable-pip -r requirements.txt -r requirements-dev.txt
zizmor --offline .   # los flujos de GitHub Actions
python -m unittest discover -s tests
npm ci && npm run lint && npm test
```

Las páginas de `docs/` (los `.html`) no se editan: las arma `npm run armar` con
`herramientas/paginas.mjs` (qué páginas hay, con qué scripts y permisos, y el
menú) y `herramientas/plantillas/`. Hay que correrlo después de cambiar eso, un
`.js` o un `.css`: además junta y achica (con esbuild) los archivos de cada
página en `docs/juntos/`, y pone la huella de cada uno en su dirección
(`juntos/buscador.js?v=…`), para que el navegador no mezcle un archivo nuevo
con uno viejo que tenía guardado (`npm test` falla si quedó alguno sin
actualizar).

La página de punta a punta, con datos inventados (`tests/test_navegador_*.py`;
lo que comparten, en `tests/navegador.py`):

```sh
python -m patchright install chromium
JACARANDA_NAVEGADOR=1 python -m unittest discover -s tests -p "test_navegador_*.py"
# en el motor de Safari (o firefox)
python -m playwright install webkit
JACARANDA_MOTOR=webkit JACARANDA_NAVEGADOR=1 python -m unittest discover -s tests -p "test_navegador_*.py"
```

Los paquetes de Python se eligen en `pyproject.toml` (PEP 621 y PEP 735). Las
versiones de todo, con su hash, están en `requirements.txt` (lo que usa la PC
de la búsqueda) y `requirements-dev.txt` (las herramientas para revisar), que
se arman con `uv pip compile` (los comandos, al principio de `pyproject.toml`).

El flujo `revisar.yml` corre todo eso en cada cambio y una vez por semana (por
si aparece una falla de seguridad en algún paquete); Dependabot avisa una vez
por mes si hay versiones nuevas de las acciones de GitHub y de las herramientas
de la página.

Las pruebas van por tema, un archivo cada uno, y no usan internet: los
portales, GitHub y Chrome son de mentira (`tests/apoyo.py`). La búsqueda entera
está en `tests/test_corrida.py`. Los datos son reales, recortados: avisos con
otro nombre de inmobiliaria (`tests/datos/avisos.json`), un emprendimiento de
Zonaprop con sus unidades (`emprendimiento.json` y `unidades.json`), la lista
de favoritos de una cuenta, con datos inventados (`favoritos.json`), y filas de
cada archivo del entorno (`entorno/`). Las de la página (`tests/*.test.js`)
prueban la lógica de la interfaz sin dibujarla, los extractores de los
portales, y que en cada página no falte ni sobre código ni estilos. Para ver
qué partes cubren: `python -m coverage run -m unittest discover -s tests &&
python -m coverage report` y `node --test --experimental-test-coverage
tests/*.test.js`.

El buscador también se puede probar a mano: `python -m jacaranda buscar` (en
Linux, dentro de `xvfb-run`) y `python -m jacaranda publicar CARPETA` para ver
los archivos que lee la página. Para entender por qué dos avisos aparecen
juntos (o separados), con la base a mano (`JACARANDA_DATA` = su carpeta):

```sh
python -m jacaranda comparar zo:60147074 https://departamento.mercadolibre.com.ar/MLA-2090591021-...
```

muestra los datos de cada uno, con quién está agrupado y, para cada par, qué
coincide, qué no y la decisión («NO pueden ser el mismo: otra superficie»,
«portales distintos: pueden ser el mismo (puntaje 4.7)»…).

### Qué está probado

| | Cómo se prueba |
|---|---|
| La página en Chrome y Edge (compu y pantalla de celular) | en cada cambio, con Chromium, su motor |
| La página en Safari | en cada cambio, con WebKit, su motor, en Linux (si falla avisa, no frena) |
| La página en Firefox | en cada cambio, con su motor (si falla avisa, no frena) |
| La búsqueda, los repetidos y lo que se lee de cada aviso | en cada cambio, en Linux y en Windows, con portales de mentira |
| El instalador de la PC | en cada cambio, en Windows, sin instalar nada |

**Lo que no se prueba solo:**

- Los portales de verdad: si uno cambia su página, se nota en la búsqueda
  siguiente (lo avisan **Estado** y el registro), no antes.
- Un iPhone, un iPad o un Android de verdad: se prueba el motor con el tamaño
  de la pantalla, no el aparato ni la aplicación instalada.
- Los mapas, las direcciones, el dólar y la UVA salen de servicios ajenos y
  gratuitos, que pueden no responder; en las pruebas son de mentira.

**Límites conocidos:**

- Sin la PC de casa prendida no hay búsqueda ni favoritos de Zonaprop.
- Unos pocos cientos de departamentos pueden aparecer dos veces, cuando dos
  inmobiliarias los publican con datos distintos: ante la duda, no se juntan.
- Todas las personas usan el mismo token de GitHub, y `acceso.json` es
  público: lo protege una contraseña larga.

### De terceros

| Qué | De quién | Licencia |
|---|---|---|
| MapLibre GL JS (`docs/vendor/maplibre-*`) | MapLibre contributors | BSD de 3 cláusulas |
| Los íconos (`docs/js/app/iconos.js`) | Tabler Icons | MIT (`docs/vendor/tabler-icons-*`) |
| Instrument Sans y Young Serif (`docs/fuentes/`) | sus autores | SIL OFL 1.1 (`docs/fuentes/OFL.txt`) |
| El mapa y los comercios | OpenStreetMap, OpenMapTiles y OpenFreeMap | ODbL; se nombran en el mapa |
| La foto satelital | Esri | se nombra en el mapa |
| Barrios, comunas, transporte, escuelas, ruido, delitos, obras… | Buenos Aires Data | CC-BY 2.5 AR; se nombran en la Ayuda |

El código de Jacarandá no tiene una licencia elegida: se puede leer, pero no
usarlo en otro lado sin permiso.

### Para encontrar un error

1. **Estado de la búsqueda → Eventos** (`/estado/`): todo lo que corrió en la
   PC (búsquedas y tareas de Zonaprop) y los cambios de ajustes o del programa,
   con el filtro «Con problemas». **Detalle** muestra cómo quedó cada portal,
   lo que salió mal según el registro, los pasos y la versión del programa;
   **Copiar el detalle** lo deja listo para mandar. El resultado lo anota la PC
   (`jacaranda/eventos.py`): GitHub da por buena cualquier búsqueda que no se
   haya caído, aunque un portal haya quedado por la mitad. Arriba, **Cómo viene
   cada portal** dice desde cuándo falla.
2. **Ajustes → Si algo no anda → Copiar el diagnóstico**: las versiones de la
   página y de los datos, los últimos errores de la página en ese navegador,
   las últimas corridas y el diagnóstico de la PC (sin contraseñas ni el
   token). Los errores dicen un lugar del código achicado
   (`buscador.js:12:345`): qué archivo y renglón es, lo dice `node
   herramientas/armar.mjs --donde` con ese lugar, en la misma versión.
3. El **diagnóstico de la PC** (`python -m jacaranda diagnostico`) dice si la
   base está sana, los avisos por portal, qué errores dan las fichas, el ritmo
   que aguanta cada portal, las últimas búsquedas, las marcas, las cuentas de
   Zonaprop, las versiones, los tamaños y el lugar en el disco. Corre al final
   de cada búsqueda y se publica con los eventos.
4. El **registro entero** está en GitHub («Ver en GitHub») y en la PC, en
   `%LOCALAPPDATA%\Jacaranda\datos\logs` (90 días, un archivo por día y por
   comando).

**Para que la PC use una versión nueva del buscador** (carpeta `jacaranda/` o
`requirements.txt`): después de subir el cambio acá, en `jacaranda-datos`
reemplazá el commit de `JACARANDA_VERSION` (en `.github/workflows/buscar.yml` y
`zonaprop.yml`) por el del cambio. Los cambios de la página (`docs/`) se
publican solos.
