# Jacarandá

Buscador de departamentos en venta en la Ciudad de Buenos Aires, Vicente López
y San Isidro, en **https://jacaranda.dev.ar**. Junta los avisos de Zonaprop,
Argenprop, Cabaprop y MercadoLibre, une los repetidos y permite filtrar,
ordenar, marcar favoritos y comparar. Se abre desde cualquier compu o celular
(aunque la tuya esté apagada) y solo entran las personas que tienen usuario y
contraseña.

## Cómo funciona

```
jacaranda.dev.ar ──(CNAME)──► GitHub Pages: la página (este repositorio, carpeta docs/)
                                   │ lee y guarda con el token de GitHub
                                   ▼
                     repositorio privado «jacaranda-datos»
                       ├─ datos/perfiles/*.json   filtros, favoritos y notas (los escribe la página)
                       ├─ datos/ajustes.json      tope de precio
                       ├─ rama «publicado»        la lista, las fichas y el mapa (los escribe la búsqueda)
                       └─ GitHub Actions          la búsqueda: abre Chrome, recorre los portales
                                                  y guarda la base en Releases → «estado»
```

- **Sin servidor propio y gratis**: GitHub guarda la página y los datos y corre
  la búsqueda (todos los días a la hora elegida, o cuando tocás «Buscar
  novedades»).
- **Los datos son privados**: están en un repositorio privado. La página es
  pública, pero sin usuario y contraseña no puede leer ni cambiar nada.
- **Usuario y contraseña**: el token de GitHub se publica *cifrado* en
  `docs/acceso.json`; solo se abre con la contraseña de alguna de las personas
  (PBKDF2-SHA256 con 600.000 iteraciones + AES-GCM).

| Carpeta | Qué hay |
|---|---|
| `docs/` | la página (HTML, CSS y JavaScript, sin dependencias externas) |
| `jacaranda/` | el buscador en Python (lo corre GitHub Actions) |
| `acciones/` | guardar y publicar la base entre una búsqueda y otra |
| `tests/` | pruebas del buscador y de la página |

## Instalación (una sola vez)

Los repositorios `jacaranda` (público) y `jacaranda-datos` (privado) ya están
creados, con sus archivos. Falta:

### 1. Crear el token

1. Foto de perfil (arriba a la derecha) → **Settings** → abajo a la izquierda
   **Developer settings** → **Personal access tokens** → **Fine-grained
   tokens** → **Generate new token**.
2. Completá:
   - **Token name**: `Jacarandá`
   - **Expiration**: `No expiration` (si no aparece, la fecha más lejana; ese
     día hay que repetir este paso).
   - **Repository access**: **Only select repositories** → `jacaranda` y
     `jacaranda-datos`.
   - **Permissions** → **Repository permissions**:
     - **Actions**: `Read and write` (lanzar y detener búsquedas)
     - **Contents**: `Read and write` (leer y guardar los datos)
     - **Workflows**: `Read and write` (cambiar la hora de la búsqueda automática)
     - **Metadata**: `Read-only` (se marca solo)
3. **Generate token** y copiá el token (empieza con `github_pat_`). GitHub no
   lo vuelve a mostrar: no lo compartas.

### 2. Publicar la página

En este repositorio: **Settings** → **Pages** → **Source**: `Deploy from a
branch`, **Branch**: `main` y carpeta `/docs` → **Save**. Después, **Custom
domain**: `jacaranda.dev.ar` → **Save**.

### 3. Apuntar jacaranda.dev.ar a GitHub

En https://home.dev.ar/dashboard, en el espacio `jacaranda.dev.ar`, **DNS
directo**: `matiasregueiro.github.io` (sin `https://` ni barras) →
**Actualizar DNS**. Cuando GitHub diga que el DNS está bien (puede tardar de
minutos a 48 horas), en **Settings → Pages** marcá **Enforce HTTPS**.

### 4. Configuración inicial

Abrí https://jacaranda.dev.ar. Como todavía no hay personas cargadas, aparece
**Configurar Jacarandá**: tu usuario de GitHub (`MatiasRegueiro`), el token del
paso 1 y, para cada persona, nombre, contraseña (al menos 10 caracteres: lo más
fácil es una frase de tres o cuatro palabras) y su perfil (los que ya existen
aparecen en la lista).

La primera persona **administra**: es la única que ve, en **Ajustes**, la
lista de personas (para sumar o borrar personas y perfiles) y el cambio de
token. Las demás solo pueden cambiar su contraseña.

## Uso

- **Buscar novedades** (arriba a la derecha): la búsqueda corre en GitHub y
  tarda unos minutos (un par en arrancar). Se puede cerrar la página.
- **Búsqueda automática**: en **Ajustes**, la hora de todos los días.
- **Perfiles**: cada persona entra en el suyo; con la lista de arriba puede
  mirar el de otra. Filtros, favoritos y notas se guardan solos en unos
  segundos y se ven desde cualquier compu. Si dos personas cambian algo a la
  vez, se combinan.
- Todo lo demás está en **Ayuda**, dentro de la página.

## Si algo falla

- **«GitHub rechazó el token»**: venció o lo borraron. Quien administra crea
  otro (paso 1) y lo carga en **Ajustes → Token de GitHub**.
- **La búsqueda terminó con un error**: en `jacaranda-datos` → **Actions** se
  ve el detalle de cada búsqueda. Si un portal pide una verificación
  anti-robots y no la pasa, ese portal queda para la próxima.
- **Alguien se olvidó la contraseña**: quien administra la borra en
  **Ajustes → Personas** y la vuelve a sumar (eligiendo su mismo perfil para
  no perder sus favoritos). Si se la olvidó quien administra: en GitHub editá
  `docs/acceso.json` para que quede `{"version": 1, "usuarios": []}` y repetí
  el paso 4.
- **Borrar a alguien** también le corta el acceso la próxima vez que abra la
  página; como todos usan el mismo token, para cortarlo del todo cambiá
  también el token.

## Seguridad

- Los datos están en un repositorio privado; el token solo tiene acceso a los
  dos repositorios de Jacarandá y solo los permisos necesarios.
- El token se guarda cifrado con cada contraseña; las contraseñas no se
  guardan en ningún lado. Quien no tiene usuario puede ver la página vacía,
  pero no los datos.
- La página no carga nada de otros sitios (fuentes y mapas base incluidos en
  `docs/`) y una política de seguridad (CSP) solo le deja conectarse con
  GitHub y con los buscadores de direcciones de la Ciudad, de la Nación y de
  OpenStreetMap. No se puede abrir dentro de otra página.
- La búsqueda usa versiones fijas de sus dependencias (con su hash,
  `requirements.txt`) y de las acciones de GitHub (por su commit).
- «Administrar» ordena quién ve qué opciones, pero no es una barrera: todas
  las personas usan el mismo token.

## Para programar

```sh
pip install --require-hashes -r requirements.txt
ruff format jacaranda tests && ruff check jacaranda tests   # PEP 8 y PEP 257
bandit -c pyproject.toml -r jacaranda && pip-audit -r requirements.txt
python -m unittest discover -s tests
npm ci && npm run lint && npm test
```

El flujo `revisar.yml` corre todo eso en cada cambio. El buscador también
corre en una compu (Linux, con Chrome): `xvfb-run python -m jacaranda buscar`
y `python -m jacaranda publicar CARPETA`.
