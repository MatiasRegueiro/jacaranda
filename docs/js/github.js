// Cliente mínimo de la API de GitHub: leer y guardar archivos, leer los
// datos publicados y manejar las búsquedas (GitHub Actions).

const API = "https://api.github.com";
const VERSION_API = "2026-03-10";
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
// Archivos que la página puede leer o escribir (cualquier otro se rechaza).
const RUTAS = [
  /^docs\/acceso\.json$/,
  /^datos\/ajustes\.json$/,
  /^datos\/perfiles(?:\/[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?\.json)?$/,
  /^progreso\.json$/,
];
const RAMA = /^[a-z]{1,30}$/;
// Si la conexión se cuelga, un pedido no queda esperando para siempre (ms); un archivo grande tiene más tiempo
const LIMITE = 25_000;
const LIMITE_ARCHIVO = 180_000;
const FLUJO = "buscar.yml";
// Los flujos que lanza la página: la búsqueda y la cuenta de Zonaprop
const FLUJOS = new Set([FLUJO, "zonaprop.yml"]);

export class ErrorDeGitHub extends Error {
  name = "ErrorDeGitHub";

  constructor(mensaje, estado = 0) {
    super(mensaje);
    this.estado = estado;
  }
}

/** Otra persona guardó el archivo antes: hay que releerlo y reintentar. */
export class ErrorDeConflicto extends ErrorDeGitHub {
  name = "ErrorDeConflicto";
}

/** El token venció, se borró o no tiene permiso. */
export class ErrorDeToken extends ErrorDeGitHub {
  name = "ErrorDeToken";
}

class ErrorDeRed extends ErrorDeGitHub {
  name = "ErrorDeRed";
}

export class NoEncontrado extends ErrorDeGitHub {
  name = "NoEncontrado";
}

export function validarRepo(repo) {
  if (!REPO.test(String(repo ?? ""))) throw new ErrorDeGitHub(`Repositorio inválido: ${repo}`);
  return repo;
}

function validarFlujo(flujo) {
  if (!FLUJOS.has(flujo)) throw new ErrorDeGitHub(`Flujo no permitido: ${flujo}`);
  return flujo;
}

function validarRuta(ruta) {
  if (!RUTAS.some((patron) => patron.test(ruta))) throw new ErrorDeGitHub(`Archivo no permitido: ${ruta}`);
  return ruta;
}

function validarRama(rama) {
  if (!RAMA.test(rama)) throw new ErrorDeGitHub(`Rama inválida: ${rama}`);
  return rama;
}

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

function textoABase64(texto) {
  const bytes = codificador.encode(texto);
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binario);
}

function base64ATexto(base64) {
  const binario = atob(String(base64).replace(/\s/g, ""));
  return decodificador.decode(Uint8Array.from(binario, (caracter) => caracter.charCodeAt(0)));
}

export function json(datos) {
  return `${JSON.stringify(datos, null, 1)}\n`;
}

const descomprimir = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));

/** Lo que dice un .json.gz. */
export async function deGzip(bytes) {
  return JSON.parse(await descomprimir(bytes).text());
}

/** Los bytes de un .gz que no es JSON. */
export async function bytesDeGzip(bytes) {
  return new Uint8Array(await descomprimir(bytes).arrayBuffer());
}

export async function aGzip(texto) {
  const flujo = new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

// Copias de los archivos publicados, guardadas por su sha (no cambian
// nunca): así cada archivo se baja una sola vez.
const CACHE = "jacaranda-datos";
const claveDeCache = (sha) => `https://jacaranda.invalid/blob/${sha}`;

export class GitHub {
  #token;
  #fetch;
  #bajando = new Map();

  constructor(token, { fetch = globalThis.fetch.bind(globalThis) } = {}) {
    this.#token = token;
    this.#fetch = fetch;
  }

  /** Hace un pedido y lee la respuesta con `leer`. Si falla la red, lo que solo lee se pide una vez más. */
  async #respuesta(metodo, ruta, opciones, leer) {
    try {
      return await this.#intento(metodo, ruta, opciones, leer);
    } catch (error) {
      if (metodo !== "GET" || !(error instanceof ErrorDeRed)) throw error;
      return this.#intento(metodo, ruta, opciones, leer);
    }
  }

  async #intento(metodo, ruta, { cuerpo, encabezados = {}, limite = LIMITE } = {}, leer) {
    let respuesta;
    const body = cuerpo === undefined ? undefined : JSON.stringify(cuerpo);
    try {
      respuesta = await this.#fetch(`${API}${ruta}`, {
        method: metodo,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.#token}`,
          "X-GitHub-Api-Version": VERSION_API,
          ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }),
          ...encabezados,
        },
        body,
        keepalive: !!body && body.length < 60_000, // llega aunque se cierre la pestaña (el navegador admite hasta 64 KB)
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(limite),
      });
    } catch (error) {
      throw errorDeRed(error);
    }
    if (!respuesta.ok && respuesta.status !== 304) throw await errorDeRespuesta(respuesta);
    try {
      return await leer(respuesta);
    } catch (error) {
      if (error instanceof SyntaxError) throw error; // (llegó entera, pero no es JSON)
      throw errorDeRed(error);
    }
  }

  #pedir(metodo, ruta, opciones) {
    return this.#respuesta(metodo, ruta, opciones, async (respuesta) => {
      if (respuesta.status === 304) return { estado: 304, datos: null, etag: null };
      const datos = respuesta.status === 204 ? null : await respuesta.json();
      return { estado: respuesta.status, datos, etag: respuesta.headers.get("ETag") };
    });
  }

  /** Lee un archivo de texto. Con `etag`, si no cambió devuelve { sinCambios: true }. */
  async leerTexto(repo, ruta, { rama = "", etag = null } = {}) {
    const ref = rama ? `?ref=${validarRama(rama)}` : "";
    const { estado, datos, etag: nuevaEtag } = await this.#pedir(
      "GET",
      `/repos/${validarRepo(repo)}/contents/${validarRuta(ruta)}${ref}`,
      { encabezados: etag ? { "If-None-Match": etag } : {} },
    );
    if (estado === 304) return { sinCambios: true };
    if (datos?.encoding !== "base64" || typeof datos.content !== "string") {
      throw new ErrorDeGitHub(`No se pudo leer ${ruta}.`);
    }
    return { sinCambios: false, texto: base64ATexto(datos.content), sha: datos.sha, etag: nuevaEtag };
  }

  /** Lee un archivo JSON (lanza NoEncontrado si no existe). */
  async leer(repo, ruta, opciones = {}) {
    const leido = await this.leerTexto(repo, ruta, opciones);
    if (leido.sinCambios) return leido;
    try {
      return { ...leido, contenido: JSON.parse(leido.texto) };
    } catch {
      throw new ErrorDeGitHub(`${ruta} está dañado (no es JSON válido).`);
    }
  }

  /** Guarda un archivo de texto. `sha` es el de la versión que se leyó (null si es nuevo). */
  async guardarTexto(repo, ruta, texto, sha, mensaje) {
    const { datos } = await this.#pedir("PUT", `/repos/${validarRepo(repo)}/contents/${validarRuta(ruta)}`, {
      cuerpo: { message: mensaje, content: textoABase64(texto), ...(sha ? { sha } : {}) },
    });
    return datos?.content?.sha ?? null;
  }

  guardar(repo, ruta, contenido, sha, mensaje) {
    return this.guardarTexto(repo, ruta, json(contenido), sha, mensaje);
  }

  async borrar(repo, ruta, sha, mensaje) {
    await this.#pedir("DELETE", `/repos/${validarRepo(repo)}/contents/${validarRuta(ruta)}`, {
      cuerpo: { message: mensaje, sha },
    });
  }

  /** Archivos de una carpeta: [{ nombre, ruta, sha }] (vacío si no existe). */
  async listar(repo, carpeta) {
    try {
      const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/contents/${validarRuta(carpeta)}`);
      return (Array.isArray(datos) ? datos : [])
        .filter((x) => x?.type === "file")
        .map((x) => ({ nombre: String(x.name), ruta: String(x.path), sha: String(x.sha) }));
    } catch (error) {
      if (error instanceof NoEncontrado) return [];
      throw error;
    }
  }

  /** Las copias de la base guardadas (en la versión «estado»), la más nueva primero: [{ creada, bytes }]. */
  async copias(repo) {
    try {
      const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/releases/tags/estado`);
      return (datos?.assets ?? [])
        .filter((x) => String(x?.name).startsWith("estado-"))
        .map((x) => ({ creada: String(x.created_at), bytes: Number(x.size) || 0 }))
        .sort((a, b) => b.creada.localeCompare(a.creada));
    } catch (error) {
      if (error instanceof NoEncontrado) return [];
      throw error;
    }
  }

  /** Comprueba que el token puede usar el repositorio. */
  async comprobarRepo(repo) {
    const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}`);
    return { privado: datos?.private === true, permisos: datos?.permissions ?? {} };
  }

  /** sha del último commit de una rama (null si la rama no existe). */
  async ultimoCommit(repo, rama) {
    try {
      const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/git/ref/heads/${validarRama(rama)}`);
      const sha = datos?.object?.sha;
      return SHA.test(sha) ? sha : null;
    } catch (error) {
      if (error instanceof NoEncontrado) return null;
      throw error;
    }
  }

  /** { ruta: sha } de todos los archivos de un commit. */
  async arbol(repo, commit) {
    if (!SHA.test(commit)) throw new ErrorDeGitHub("Versión inválida.");
    const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/git/trees/${commit}?recursive=1`);
    const archivos = {};
    for (const x of datos?.tree ?? []) if (x?.type === "blob" && SHA.test(x.sha)) archivos[x.path] = x.sha;
    return archivos;
  }

  /** Contenido de un archivo publicado (bytes), por su sha; queda guardado en esta compu. */
  blob(repo, sha) {
    // si ya se está bajando (dos partes de la página lo piden a la vez), se espera esa misma bajada
    const clave = `${repo}/${sha}`;
    if (!this.#bajando.has(clave)) {
      this.#bajando.set(clave, this.#blob(repo, sha).finally(() => this.#bajando.delete(clave)));
    }
    return this.#bajando.get(clave);
  }

  async #blob(repo, sha) {
    if (!SHA.test(sha)) throw new ErrorDeGitHub("Archivo inválido.");
    const cache = await abrirCache();
    const guardada = await cache?.match(claveDeCache(sha));
    if (guardada) return new Uint8Array(await guardada.arrayBuffer());
    const pedido = { encabezados: { Accept: "application/vnd.github.raw+json" }, limite: LIMITE_ARCHIVO };
    const bytes = await this.#respuesta("GET", `/repos/${validarRepo(repo)}/git/blobs/${sha}`, pedido, async (r) => new Uint8Array(await r.arrayBuffer()));
    try {
      await cache?.put(claveDeCache(sha), new Response(bytes));
    } catch {
      // Sin lugar en el disco: se vuelve a bajar la próxima vez.
    }
    return bytes;
  }

  /** Los sha de los archivos guardados en esta compu. */
  async guardados() {
    const cache = await abrirCache();
    if (!cache) return new Set();
    return new Set((await cache.keys()).map((pedido) => pedido.url.split("/").pop()).filter((sha) => SHA.test(sha)));
  }

  /** Guarda bytes como el archivo `sha` (la lista armada con los cambios, que es la misma). */
  async guardarComo(sha, bytes) {
    if (!SHA.test(sha)) return;
    try {
      await (await abrirCache())?.put(claveDeCache(sha), new Response(bytes));
    } catch {
      // Sin lugar en el disco: la próxima vez se arma o se baja otra vez.
    }
  }

  /** Borra de esta compu un archivo guardado. */
  async olvidar(sha) {
    await (await abrirCache())?.delete(claveDeCache(sha));
  }

  /** Borra de esta compu los archivos publicados que ya no se usan. */
  async limpiarCache(shasVigentes) {
    const cache = await abrirCache();
    if (!cache) return;
    const vigentes = new Set([...shasVigentes].map(claveDeCache));
    for (const pedido of await cache.keys()) if (!vigentes.has(pedido.url)) await cache.delete(pedido);
  }

  /** Lanza una búsqueda (u otro flujo). Devuelve el número de corrida (o null si GitHub no lo informa). */
  async lanzar(repo, inputs = {}, flujo = FLUJO) {
    const { datos } = await this.#pedir("POST", `/repos/${validarRepo(repo)}/actions/workflows/${validarFlujo(flujo)}/dispatches`, {
      cuerpo: { ref: "main", inputs, return_run_details: true },
    });
    const id = Number(datos?.workflow_run_id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  /** Últimas corridas de la búsqueda, u otro flujo (la más nueva primero). */
  async corridas(repo, cantidad = 1, flujo = FLUJO) {
    const { datos } = await this.#pedir(
      "GET",
      `/repos/${validarRepo(repo)}/actions/workflows/${validarFlujo(flujo)}/runs?per_page=${Number(cantidad) || 1}`,
    );
    return (datos?.workflow_runs ?? []).map(corrida);
  }

  /** Una página de todas las corridas, de cualquier flujo (la más nueva primero). */
  async todas(repo, pagina = 1, cantidad = 40) {
    const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/actions/runs?per_page=${Number(cantidad) || 1}&page=${Number(pagina) || 1}`);
    return (datos?.workflow_runs ?? []).map(corrida);
  }

  /** Los últimos cambios de un archivo: [{ sha, fecha, texto, url }]. */
  async cambios(repo, ruta, cantidad = 20) {
    const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/commits?path=${encodeURIComponent(ruta)}&per_page=${Number(cantidad) || 1}`);
    return (Array.isArray(datos) ? datos : []).map((x) => ({
      sha: String(x.sha ?? ""),
      fecha: String(x.commit?.committer?.date ?? ""),
      texto: String(x.commit?.message ?? "").split("\n")[0].slice(0, 160),
      url: String(x.html_url ?? ""),
    }));
  }

  /** Los pasos de una corrida (los de su primer trabajo), para mostrar cómo va. */
  async pasos(repo, id) {
    if (!Number.isSafeInteger(Number(id))) return [];
    const { datos } = await this.#pedir("GET", `/repos/${validarRepo(repo)}/actions/runs/${Number(id)}/jobs?per_page=1`);
    return (datos?.jobs?.[0]?.steps ?? []).map((x) => ({
      nombre: String(x.name ?? ""),
      estado: String(x.status ?? ""), // queued, in_progress, completed
      resultado: x.conclusion ? String(x.conclusion) : null,
      inicio: x.started_at ? String(x.started_at) : null,
      fin: x.completed_at ? String(x.completed_at) : null,
    }));
  }

  async cancelar(repo, id) {
    if (!Number.isSafeInteger(Number(id))) return;
    await this.#pedir("POST", `/repos/${validarRepo(repo)}/actions/runs/${Number(id)}/cancel`);
  }
}

// Una corrida de GitHub Actions, con lo que usa la página
const corrida = (x) => ({
  id: Number(x.id),
  flujo: String(x.path ?? "").split("@")[0].split("/").pop(), // buscar.yml, programa.yml, zonaprop.yml
  estado: String(x.status ?? ""), // queued, in_progress, completed…
  resultado: x.conclusion ? String(x.conclusion) : null, // success, failure, cancelled…
  evento: String(x.event ?? ""),
  sola: x.event === "schedule" || x.triggering_actor?.login === "github-actions[bot]", // no la pidió una persona
  creada: String(x.created_at ?? ""),
  inicio: String(x.run_started_at ?? x.created_at ?? ""),
  fin: x.status === "completed" ? String(x.updated_at ?? "") : null,
  url: String(x.html_url ?? ""),
  nombre: String(x.display_title ?? x.name ?? ""),
});

async function abrirCache() {
  try {
    return await caches.open(CACHE);
  } catch {
    return null; // Sin almacenamiento: se baja cada vez.
  }
}

const errorDeRed = (error) =>
  new ErrorDeRed(
    error?.name === "TimeoutError"
      ? "GitHub no respondió a tiempo. Revisá Internet y probá de nuevo."
      : "No hay conexión con GitHub. Revisá Internet y probá de nuevo.",
  );

async function errorDeRespuesta(respuesta) {
  let mensaje = "";
  try {
    mensaje = String((await respuesta.json())?.message ?? "");
  } catch {
    // Sin cuerpo JSON.
  }
  const estado = respuesta.status;
  if (estado === 401) {
    return new ErrorDeToken("GitHub rechazó el token: venció o lo borraron.", estado);
  }
  if (estado === 403 || estado === 429) {
    if (respuesta.headers.get("x-ratelimit-remaining") === "0" || estado === 429) {
      return new ErrorDeGitHub("GitHub pide esperar un rato antes de seguir. Probá en unos minutos.", estado);
    }
    return new ErrorDeToken("El token no tiene permiso para esto (revisá sus permisos).", estado);
  }
  if (estado === 404) return new NoEncontrado("No se encontró en GitHub (o el token no tiene acceso).", estado);
  if (estado === 409 || (estado === 422 && /sha/i.test(mensaje))) {
    return new ErrorDeConflicto("El archivo cambió mientras se guardaba.", estado);
  }
  if (estado >= 500) return new ErrorDeGitHub("GitHub tuvo un problema. Probá de nuevo en un rato.", estado);
  return new ErrorDeGitHub(`GitHub respondió un error (${estado})${mensaje ? `: ${mensaje}` : ""}.`, estado);
}

export function esperar(milisegundos) {
  return new Promise((resolver) => setTimeout(resolver, milisegundos));
}
