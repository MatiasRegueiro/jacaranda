// Los datos de Jacarandá, guardados en el repositorio privado de GitHub.
//
//   rama «publicado»   lo que arma cada búsqueda: la lista, las fichas, el
//                      índice para buscar, las capas del mapa (solo lectura)
//   rama «progreso»    el avance de la búsqueda en curso
//   rama main          datos/perfiles/*.json (filtros y marcas de cada
//                      perfil, los escribe la página) y datos/ajustes.json
//                      (rango de precios y si busca sola)
//
// Lo publicado se guarda en esta compu por su sha: solo se baja lo que cambió
// desde la última vez. La lista, las palabras y las fichas se publican enteras
// una vez por día; en el resto de las búsquedas, lo que cambió va en archivos
// aparte (lista-cambios, buscar-cambios y fichas-cambios: ver cambios.py).

import { cifrarParaLaPC, validarCuentaZonaprop } from "./cifrado.js";
import { Indice, pedido } from "./indice.js";
import { leerPreferencia, guardarPreferencia } from "./preferencias.js";
import { claveDeArchivo } from "./texto.js";
import { ErrorDeConflicto, ErrorDeGitHub, NoEncontrado, aGzip, bytesDeGzip, deGzip, esperar } from "./github.js";

const RAMA_PUBLICADA = "publicado";
const AJUSTES = "datos/ajustes.json";
const FLUJO_ZONAPROP = "zonaprop.yml";
const FLUJO_BUSCAR = ".github/workflows/buscar.yml"; // dice qué versión del programa corre en la PC
const CARPETA_PERFILES = "datos/perfiles";
const ESPERA_GUARDADO = 4000; // ms sin cambios antes de guardar un perfil
const SIN_SUBIR = "sin-subir:"; // preferencia (por perfil): los cambios que quedaron sin subir al salir de la página
const MARCAS = ["fav", "encanta", "discard", "visited", "contacted"];
const FICHAS_EN_MEMORIA = 10; // archivos (cada uno, unos 3 MB ya abierto)
const SHA = /^[0-9a-f]{40}$/;

// La última versión publicada que se leyó (commit y { ruta: sha }) queda anotada en esta compu: al abrir la
// página se arranca con ella, sin esperar a GitHub, y enseguida se revisa si hay una más nueva.
function versionAnotada(repo) {
  const v = leerPreferencia(`publicado:${repo}`, null);
  const ok = SHA.test(v?.commit) && v.archivos && Object.values(v.archivos).every((s) => SHA.test(s));
  return ok ? v : null;
}

/** Archivo de fichas de un departamento: igual que ficha_bucket en publicar.py. */
export function grupoDeFicha(id) {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(String(id))) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % 64).toString(16).padStart(2, "0");
}

const ahoraISO = () => {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 19);
};

/** Una marca vacía (sin nada tildado ni nota) no cuenta. */
const marcaVacia = (m) => !m || (!MARCAS.some((k) => m[k]) && !m.note);

/** Combina las marcas de dos copias: gana la cambiada más tarde. */
export function combinarMarcas(propias, ajenas) {
  const res = { ...(ajenas || {}) };
  for (const [uid, m] of Object.entries(propias || {})) {
    if (!res[uid] || String(m?.updated || "") >= String(res[uid]?.updated || "")) res[uid] = m;
  }
  return res;
}

/** Si busca sola la primera vez que se abre la página en el día, según los ajustes: { supported, enabled }. */
export function leerPrograma(ajustes) {
  return { supported: true, enabled: ajustes?.programa?.activo !== false };
}

/** Cuándo empezó el día en Buenos Aires (UTC−3, sin horario de verano), en milisegundos. */
export function inicioDelDia(ahora = Date.now()) {
  const local = new Date(ahora - 3 * 3600_000); // la hora de Buenos Aires en los campos UTC
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 3);
}

/** Las búsquedas que no llegaron a hacerse, y hasta cuántas en el día se vuelven a pedir solas. */
const FALLIDA = new Set(["failure", "timed_out", "startup_failure"]);
const INTENTOS_POR_DIA = 3;

/** De { id: "sus palabras" }, los que dicen todas las de `incluir` y ninguna de `excluir`. */
export function queDicen(palabras, { incluir, excluir }) {
  const dice = (p, t) => p.startsWith(t) || p.includes(` ${t}`);
  return Object.keys(palabras).filter((id) => incluir.every((t) => dice(palabras[id], t)) && !excluir.some((t) => dice(palabras[id], t)));
}

export class Datos {
  #gh;
  #repo;
  #commit = null; // última versión publicada que se leyó
  #archivos = null; // { ruta: sha } de esa versión
  #leyendo = null; // la lectura de la versión publicada, en curso o terminada
  #revisado = 0; // cuándo se revisó por última vez si hay una versión nueva
  #anotada = false; // se está usando la versión anotada en esta compu, todavía sin revisar
  #fichas = new Map(); // archivo de fichas → { id: ficha }
  #adelantadas = new Set(); // sha de los archivos de fichas que ya se bajaron por las dudas
  #conCambios = null; // los departamentos con la ficha en fichas-cambios
  #paraBuscar = null; // [el índice, { id: palabras } de los que cambiaron]
  #colectivos = null; // las paradas de colectivo, cuando se piden
  #obras = null; // los edificios en construcción, cuando se piden
  #imagenes = new Map(); // sha → dirección (blob:) de una capa del mapa
  #perfiles = new Map(); // nombre → { clave, sha, datos }
  #pendientes = new Map(); // nombre → temporizador de guardado
  #sinSubir = new Set(); // nombres con cambios que todavía no llegaron a GitHub
  #guardando = Promise.resolve();
  #ultimaCorrida = null;
  #vistos = null; // los ajustes, si se leyeron recién

  constructor({ github, repoDatos }) {
    this.#gh = github;
    this.#repo = repoDatos;
    // Al cerrar la pestaña o ir a otra página se guarda lo pendiente. Por si no llega a subirse, queda anotado en
    // esta compu y se sube al abrir la página siguiente (cargarPerfil).
    const alSalir = () => {
      for (const nombre of this.#sinSubir) {
        const perfil = this.#perfil(nombre);
        perfil.datos.actualizado = ahoraISO();
        guardarPreferencia(SIN_SUBIR + perfil.clave, perfil.datos);
      }
      this.guardarPendientes();
    };
    addEventListener("pagehide", alSalir);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") alSalir();
    });
  }

  // -- Datos publicados ------------------------------------------------

  /** Versión publicada (sha del último commit de la rama), o null si todavía no hay. */
  async version() {
    return this.#gh.ultimoCommit(this.#repo, RAMA_PUBLICADA);
  }

  /**
   * { ruta: sha } de la última versión publicada (se revisa como mucho una vez por minuto). La primera vez
   * devuelve la anotada en esta compu, si hay; la página después pregunta por la versión (estado()) y, si
   * hay una más nueva, vuelve a leer.
   */
  #publicados() {
    if (!this.#leyendo) {
      const anotada = versionAnotada(this.#repo);
      if (anotada) {
        this.#commit = anotada.commit;
        this.#archivos = anotada.archivos;
        this.#anotada = true;
        this.#revisado = Date.now();
        this.#leyendo = Promise.resolve(this.#archivos);
        return this.#leyendo;
      }
    }
    if (this.#leyendo && Date.now() - this.#revisado < 60_000) return this.#leyendo;
    this.#revisado = Date.now();
    this.#leyendo = (async () => {
      const commit = await this.version();
      if (commit && commit !== this.#commit) {
        const listaVieja = this.#archivos?.["lista.json.gz"]; // queda: con los cambios se arma la nueva
        this.#archivos = await this.#gh.arbol(this.#repo, commit);
        this.#commit = commit;
        this.#fichas.clear();
        this.#conCambios = null;
        this.#paraBuscar = null;
        guardarPreferencia(`publicado:${this.#repo}`, { commit, archivos: this.#archivos });
        this.#gh.limpiarCache([...Object.values(this.#archivos), listaVieja].filter(Boolean)).catch(() => {});
      }
      this.#anotada = false;
      return commit ? this.#archivos : null;
    })();
    this.#leyendo.catch(() => {
      this.#revisado = 0; // si falló, se reintenta en el próximo pedido
    });
    return this.#leyendo;
  }

  async #archivo(ruta, { gz = ruta.endsWith(".gz"), opcional = false } = {}) {
    const archivos = await this.#publicados();
    const sha = archivos?.[ruta];
    if (!sha) {
      if (opcional) return null;
      throw new NoEncontrado(archivos ? `Falta ${ruta} en los datos publicados.` : "Todavía no hay datos: falta la primera búsqueda.");
    }
    let bytes;
    try {
      bytes = await this.#gh.blob(this.#repo, sha);
    } catch (error) {
      // La versión anotada en esta compu ya no está en GitHub: se lee la de ahora.
      if (!this.#anotada) throw error;
      this.#anotada = false;
      this.#revisado = 0;
      return this.#archivo(ruta, { gz, opcional });
    }
    if (ruta.endsWith(".bin.gz")) return bytesDeGzip(bytes);
    return gz ? deGzip(bytes) : JSON.parse(new TextDecoder().decode(bytes));
  }

  /** Datos generales, con el tope de precio al día. */
  async meta() {
    const [meta, ajustes] = await Promise.all([this.#archivo("meta.json", { opcional: true }), this.#ajustesVistos()]);
    const base = meta || {
      features: [],
      nombre: "Jacarandá",
      comunas: {},
      barrios: [],
      barrios_resto: [],
      partidos: [],
      sources: { zonaprop: "Zonaprop", argenprop: "Argenprop", cabaprop: "Cabaprop", mercadolibre: "Mercado Libre" },
      last_ok: null,
      completa: { ultima: null, cada: 1 },
      vacio: true,
    };
    const { precio_max_usd: max, precio_min_usd: min } = ajustes.contenido;
    return { ...base, precio_max: max ?? base.precio_max ?? null, precio_min: min ?? base.precio_min ?? null };
  }

  async lista() {
    const datos = await this.#listaArmada();
    return { version: this.#commit, items: expandirDirecciones(datos?.items ?? [], datos?.prefijos), entorno: datos?.entorno ?? {} };
  }

  /** La lista entera con los cambios encima. Si en esta compu está la de otro día, se parte de esa, sin bajar la de hoy. */
  async #listaArmada() {
    const archivos = await this.#publicados();
    const sha = archivos?.["lista.json.gz"];
    if (!sha) return null;
    const guardados = await this.#gh.guardados();
    // la primera vez en esta compu hay que bajar la lista entera: se pide ya, a la vez que los cambios
    if (!guardados.size) this.#gh.blob(this.#repo, sha).catch(() => {});
    const cambios = await this.#archivo("lista-cambios.json.gz", { opcional: true }).catch(() => null);
    this.#conCambios = Promise.resolve(new Set(cambios?.fichas ?? []));
    if (!cambios) return this.#archivo("lista.json.gz");
    const shaViejo = guardados.has(sha) ? null : Object.keys(cambios.bases ?? {}).find((s) => guardados.has(s));
    if (shaViejo) {
      const vieja = await this.#gh.blob(this.#repo, shaViejo).then(deGzip).catch(() => null);
      const armada = aplicarCambios(vieja, vieja?.ver ?? cambios.bases[shaViejo], cambios);
      if (armada) {
        // Se guarda en lugar de la de hoy: dice de qué publicación es, así que sirve igual de base.
        const texto = JSON.stringify(armada); // ahora: la página después cambia los renglones
        aGzip(texto).then((bytes) => this.#gh.guardarComo(sha, bytes)).catch(() => {});
        return armada;
      }
    }
    for (const otraVez of [false, true]) {
      const entera = await this.#archivo("lista.json.gz");
      const ver = entera?.ver ?? cambios.bases?.[sha];
      if (ver === undefined || ver >= cambios.ver) return entera; // no hay nada más nuevo
      const armada = aplicarCambios(entera, ver, cambios);
      if (armada) return armada;
      if (!otraVez) await this.#gh.olvidar(sha); // la guardada no cierra con los cambios: se baja de nuevo
    }
    return this.#archivo("lista.json.gz");
  }

  /** Un archivo de fichas, { id: ficha } (los últimos quedan en la memoria). */
  #grupo(ruta) {
    const pedido =
      this.#fichas.get(ruta) ??
      this.#archivo(ruta, { opcional: true }).catch((error) => {
        this.#fichas.delete(ruta);
        throw error;
      });
    this.#fichas.delete(ruta); // (el que se acaba de usar pasa al final)
    this.#fichas.set(ruta, pedido);
    if (this.#fichas.size > FICHAS_EN_MEMORIA) this.#fichas.delete(this.#fichas.keys().next().value);
    return pedido;
  }

  /** Baja a esta compu el archivo con la ficha de un departamento, para cuando se la pida. */
  async adelantarFicha(id) {
    const sha = (await this.#publicados())?.[`fichas/${grupoDeFicha(id)}.json.gz`];
    if (!sha || this.#adelantadas.has(sha)) return;
    this.#adelantadas.add(sha);
    await this.#gh.blob(this.#repo, sha).catch(() => this.#adelantadas.delete(sha));
  }

  /** Todos los avisos de un departamento, con su historial de precios. */
  async ficha(id) {
    await this.#publicados(); // (si hay una versión nueva, se olvida lo de la anterior)
    this.#conCambios ||= this.#archivo("lista-cambios.json.gz", { opcional: true }).then((c) => new Set(c?.fichas ?? []), () => new Set());
    const grupo = grupoDeFicha(id);
    const nueva = (await this.#conCambios).has(id) ? (await this.#grupo(`fichas-cambios/${grupo[1]}.json.gz`))?.[id] : null;
    return nueva ?? (await this.#grupo(`fichas/${grupo}.json.gz`))?.[id] ?? [];
  }

  /**
   * Las fotos de un favorito, achicadas, para el PDF: { fotos: [{ w, h, jpg (base64) }] }. Las prepara la PC de casa
   * (jacaranda/fotos.py); null si todavía no lo hizo.
   */
  fotos(id) {
    return this.#archivo(`fotos/${id.replace(/[^\w.-]/g, "-")}.json.gz`, { opcional: true });
  }

  /**
   * Ids de los departamentos con todas las palabras (y ninguna de las que van con "-"). Alcanza con cómo empieza cada
   * una: "balc" encuentra "balcón" (y "sum" no encuentra "consumo").
   */
  async buscar(texto, fold) {
    this.#paraBuscar ||= Promise.all([this.#indice(), this.#archivo("buscar-cambios.json.gz", { opcional: true })]).catch((error) => {
      this.#paraBuscar = null;
      throw error;
    });
    const [indice, cambios] = await this.#paraBuscar;
    const que = pedido(fold(texto)), nuevas = cambios?.palabras ?? {};
    return [...indice.buscar(que).filter((id) => !(id in nuevas)), ...queDicen(nuevas, que)];
  }

  async #indice() {
    if ((await this.#publicados())?.["buscar.bin.gz"]) return new Indice(await this.#archivo("buscar.bin.gz"));
    // lo publicado por la versión anterior del buscador
    const { palabras } = await this.#archivo("buscar.json.gz");
    return { buscar: (que) => queDicen(palabras, que) };
  }

  evolucion() {
    return this.#archivo("evolucion.json.gz", { opcional: true }).then((d) => d || { oficial: {}, propio: {} });
  }

  async capas() {
    return (await this.#archivo("capas.json", { opcional: true })) || {};
  }

  /** Los jacarandás de la Ciudad: [[lng, lat], ...]. */
  async jacarandas() {
    return (await this.#archivo("jacarandas.json.gz", { opcional: true })) || [];
  }

  /** Las paradas de colectivo de la Ciudad: [[lat, lng, [líneas]], ...]. */
  colectivos() {
    this.#colectivos ||= this.#archivo("colectivos.json.gz", { opcional: true }).then((d) => d || []).catch((error) => {
      this.#colectivos = null;
      throw error;
    });
    return this.#colectivos;
  }

  /** Los edificios en construcción: [[lat, lng, por dónde va, m², empezó, última novedad, dirección, parada], ...] (ver obras.py). */
  obras() {
    this.#obras ||= this.#archivo("obras.json.gz", { opcional: true }).then((d) => d || []).catch((error) => {
      this.#obras = null;
      throw error;
    });
    return this.#obras;
  }

  /** La altura de los edificios de un cuadrado de la Ciudad ("5_7"), un byte por celda (ver alturas.py). */
  async alturas(celda) {
    return this.#archivo(`alturas/${celda}.bin.gz`);
  }

  /** Imagen de una capa (ruido o delitos), como dirección para el mapa (blob:). */
  async capaImagen(tipo) {
    const archivos = await this.#publicados();
    const sha = archivos?.[`capas/${tipo}.png`];
    if (!sha) return null;
    if (!this.#imagenes.has(sha)) {
      const bytes = await this.#gh.blob(this.#repo, sha);
      this.#imagenes.set(sha, URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
    }
    return this.#imagenes.get(sha);
  }

  /** Límites de barrios, comunas o partidos (GeoJSON), o null. */
  geo(tipo) {
    return this.#archivo(`geo/${tipo}.json`, { opcional: true });
  }

  // -- Perfiles ----------------------------------------------------------

  /** Perfiles guardados: [{ nombre, clave, orden }]. */
  async perfiles() {
    const archivos = await this.#gh.listar(this.#repo, CARPETA_PERFILES);
    const lista = await Promise.all(
      archivos
        .filter((a) => a.nombre.endsWith(".json"))
        .map(async (a) => {
          const clave = a.nombre.slice(0, -5);
          const perfil = await this.#leerPerfil(clave).catch(() => null);
          return perfil ? { nombre: perfil.datos.nombre, clave, orden: Number(perfil.datos.orden) || 0 } : null;
        }),
    );
    return lista.filter(Boolean).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, "es"));
  }

  async #leerPerfil(clave) {
    const { contenido, sha } = await this.#gh.leer(this.#repo, `${CARPETA_PERFILES}/${clave}.json`);
    if (typeof contenido?.nombre !== "string") throw new ErrorDeGitHub("Perfil dañado.");
    const perfil = { clave, sha, datos: contenido };
    this.#perfiles.set(contenido.nombre, perfil);
    return perfil;
  }

  #perfil(nombre) {
    const perfil = this.#perfiles.get(nombre);
    if (!perfil) throw new ErrorDeGitHub(`No encontré el perfil «${nombre}».`);
    return perfil;
  }

  /**
   * Nombre, filtros y marcas de un perfil. Si el archivo no existe (por
   * ejemplo, se borró), se crea vacío con el nombre de la persona.
   */
  async cargarPerfil(clave, nombre) {
    let perfil;
    try {
      perfil = await this.#leerPerfil(clave);
    } catch (error) {
      if (!(error instanceof NoEncontrado)) throw error;
      await this.crearPerfil(nombre, 99, clave);
      perfil = await this.#leerPerfil(clave);
    }
    this.#recuperar(perfil);
    const marcas = Object.fromEntries(Object.entries(perfil.datos.marcas || {}).filter(([, m]) => !marcaVacia(m)));
    const zonaprop = perfil.datos.zonaprop && typeof perfil.datos.zonaprop === "object" ? perfil.datos.zonaprop : null;
    return { nombre: perfil.datos.nombre, estado: perfil.datos.estado || {}, marcas, zonaprop };
  }

  /** Suma lo que no llegó a subirse la última vez, si GitHub todavía no lo tiene, y lo sube. */
  #recuperar({ clave, datos }) {
    const queda = leerPreferencia(SIN_SUBIR + clave, null);
    if (!queda) return;
    const cuando = (x) => String(x?.updated || "");
    const faltan = Object.entries(queda.marcas || {}).some(([uid, m]) => cuando(m) > cuando(datos.marcas?.[uid]));
    const masNuevo = queda.actualizado > (datos.actualizado || ""); // (si no, se guardó después desde otro lado)
    if (!faltan && !masNuevo) {
      guardarPreferencia(SIN_SUBIR + clave, undefined);
      return;
    }
    datos.marcas = combinarMarcas(queda.marcas, datos.marcas);
    if (masNuevo) Object.assign(datos, { estado: queda.estado, zonaprop: queda.zonaprop });
    this.#programarGuardado(datos.nombre);
  }

  /** Crea un perfil vacío (si no existe ya ese archivo). Devuelve su clave. */
  async crearPerfil(nombre, orden = 99, clave = claveDeArchivo(nombre)) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(clave)) throw new ErrorDeGitHub("Ese nombre no sirve para un perfil.");
    const ruta = `${CARPETA_PERFILES}/${clave}.json`;
    try {
      await this.#gh.leer(this.#repo, ruta);
      return clave; // ya existía: se usa ese
    } catch (error) {
      if (!(error instanceof NoEncontrado)) throw error;
    }
    const datos = { version: 1, nombre, orden, estado: {}, marcas: {}, actualizado: ahoraISO() };
    await this.#gh.guardar(this.#repo, ruta, datos, null, `Perfil nuevo: ${nombre}`);
    return clave;
  }

  /** Borra el archivo de un perfil (con sus filtros, favoritos y notas). */
  async borrarPerfil(clave) {
    const ruta = `${CARPETA_PERFILES}/${clave}.json`;
    try {
      const { sha, contenido } = await this.#gh.leer(this.#repo, ruta);
      await this.#gh.borrar(this.#repo, ruta, sha, `Perfil borrado: ${contenido?.nombre || clave}`);
      if (contenido?.nombre) this.#perfiles.delete(contenido.nombre);
    } catch (error) {
      if (!(error instanceof NoEncontrado)) throw error;
    }
  }

  guardarEstado(nombre, estado) {
    this.#perfil(nombre).datos.estado = estado;
    this.#programarGuardado(nombre);
  }

  /** Cambia las marcas de un aviso (favorito, me encanta, descartado, visitado, contactado, nota, motivo del descarte). */
  marcar(nombre, uid, cambios) {
    const perfil = this.#perfil(nombre);
    const marcas = (perfil.datos.marcas ||= {});
    const m = { ...(marcas[uid] || {}) };
    for (const k of MARCAS) if (k in cambios) m[k] = cambios[k] ? 1 : 0;
    // lo que encanta es favorito: marcarlo lo guarda, y al sacarlo de favoritos deja de estar
    if (cambios.encanta) m.fav = 1;
    if (!m.fav) m.encanta = 0;
    if ("note" in cambios) m.note = String(cambios.note || "").trim().slice(0, 2000) || null;
    if ("motivo" in cambios) m.motivo = String(cambios.motivo || "").trim().slice(0, 200) || null;
    for (const k of Object.keys(m)) if (!m[k]) delete m[k];
    m.updated = ahoraISO();
    marcas[uid] = m;
    this.#programarGuardado(nombre);
    return m;
  }

  /** Qué favoritos de Zonaprop ya se pasaron a este perfil: { aplicados: [uid], leidos }. */
  guardarZonaprop(nombre, info) {
    this.#perfil(nombre).datos.zonaprop = { aplicados: [...(info.aplicados || [])], leidos: String(info.leidos || "") };
    this.#programarGuardado(nombre);
  }

  #programarGuardado(nombre) {
    this.#sinSubir.add(nombre);
    clearTimeout(this.#pendientes.get(nombre));
    this.#pendientes.set(nombre, setTimeout(() => this.#guardar(nombre), ESPERA_GUARDADO));
  }

  /** Guarda ya lo que esté esperando. */
  guardarPendientes() {
    for (const [nombre, t] of this.#pendientes) {
      clearTimeout(t);
      this.#guardar(nombre);
    }
    return this.#guardando;
  }

  #guardar(nombre) {
    this.#pendientes.delete(nombre);
    // De a uno por vez: dos guardados del mismo archivo chocarían entre sí.
    this.#guardando = this.#guardando.then(() => this.#subir(nombre)).catch((error) => {
      dispatchEvent(new CustomEvent("jacaranda:error-guardado", { detail: error }));
    });
    return this.#guardando;
  }

  async #subir(nombre) {
    const perfil = this.#perfil(nombre);
    const ruta = `${CARPETA_PERFILES}/${perfil.clave}.json`;
    for (let intento = 0; intento < 4; intento += 1) {
      perfil.datos.actualizado = ahoraISO();
      try {
        perfil.sha = await this.#gh.guardar(this.#repo, ruta, perfil.datos, perfil.sha, `Cambios de ${nombre}`);
        if (!this.#pendientes.has(nombre)) {
          this.#sinSubir.delete(nombre);
          guardarPreferencia(SIN_SUBIR + perfil.clave, undefined);
        }
        return;
      } catch (error) {
        if (!(error instanceof ErrorDeConflicto)) throw error;
        // Se guardó desde otra compu: se combinan las marcas y se reintenta.
        const { contenido, sha } = await this.#gh.leer(this.#repo, ruta);
        perfil.datos.marcas = combinarMarcas(perfil.datos.marcas, contenido?.marcas);
        perfil.sha = sha;
        await esperar(500 * (intento + 1));
      }
    }
    throw new ErrorDeConflicto("No se pudo guardar: el perfil cambió varias veces seguidas.");
  }

  // -- Ajustes y búsquedas ---------------------------------------------------

  async #ajustes() {
    try {
      return await this.#gh.leer(this.#repo, AJUSTES);
    } catch (error) {
      if (error instanceof NoEncontrado) return { contenido: {}, sha: null };
      throw error;
    }
  }

  /** Los ajustes para mostrarlos: si se leyeron recién (al abrir los miran varias partes de la página), esos mismos. */
  #ajustesVistos() {
    if (!this.#vistos || Date.now() - this.#vistos.cuando > 10_000) this.#vistos = { cuando: Date.now(), pedido: this.#ajustes() };
    this.#vistos.pedido.catch(() => {
      this.#vistos = null;
    });
    return this.#vistos.pedido;
  }

  async #guardarAjustes(nuevo, sha, mensaje) {
    this.#vistos = null;
    await this.#gh.guardar(this.#repo, AJUSTES, nuevo, sha, mensaje);
    this.#vistos = null; // (por si algo los leyó en el medio)
  }

  /** Cambia el rango de precios de "Buscar novedades" (minimo: null o 0 para no tener piso). */
  async guardarRango(minimo, maximo) {
    const { contenido, sha } = await this.#ajustes();
    const nuevo = { ...contenido, precio_max_usd: maximo };
    if (minimo) nuevo.precio_min_usd = minimo;
    else delete nuevo.precio_min_usd;
    await this.#guardarAjustes(nuevo, sha, "Rango de precios");
  }

  /** Si busca sola la primera vez que se abre la página en el día: { supported, enabled }. */
  async programa() {
    return leerPrograma((await this.#ajustesVistos()).contenido);
  }

  /** Cambia si busca sola (es para todas las personas: se guarda en los ajustes). */
  async guardarPrograma(enabled) {
    const { contenido, sha } = await this.#ajustes();
    const nuevo = { ...contenido, programa: { activo: !!enabled } };
    await this.#guardarAjustes(nuevo, sha, enabled ? "Busca sola al abrir la página" : "No busca sola");
    return leerPrograma(nuevo);
  }

  /**
   * La copia de la base que trae una PC nueva: { ultima: { creada, bytes } o null, pedida }. pedida: si se pidió otra que
   * todavía no se hizo.
   */
  async copia() {
    const [[ultima = null], { contenido }] = await Promise.all([this.#gh.copias(this.#repo), this.#ajustes()]);
    return { ultima, pedida: Date.parse(contenido.copia) > (ultima ? Date.parse(ultima.creada) : 0) };
  }

  /** Pide otra copia: la hace la PC al terminar la próxima búsqueda (ver jacaranda/estado.py). */
  async pedirCopia() {
    const { contenido, sha } = await this.#ajustes();
    await this.#guardarAjustes({ ...contenido, copia: new Date().toISOString() }, sha, "Pedido de una copia de la base");
  }

  /**
   * Estado de la búsqueda: { running, progress, run, version }.
   * progress es el avance que publica la búsqueda (o el resumen de la última).
   */
  async estado() {
    const [[run], version] = await Promise.all([this.#gh.corridas(this.#repo, 1), this.version()]);
    if (version !== this.#commit) this.#revisado = 0; // hay datos nuevos: el próximo pedido los lee
    const enCurso = !!run && run.estado !== "completed";
    let progress = null;
    if (run && run.id === this.#ultimaCorrida?.id) {
      progress = this.#ultimaCorrida.progress; // ya terminó: no hace falta volver a leerlo
    } else if (run) {
      try {
        progress = (await this.#gh.leer(this.#repo, "progreso.json", { rama: "progreso" })).contenido;
      } catch {
        progress = null; // todavía no publicó nada
      }
      // El avance es de otra corrida (por ejemplo, recién empieza esta).
      if (progress && String(progress.corrida || "") !== String(run.id)) progress = null;
      // Terminó sin avisarlo (la detuvieron o falló): solo se avisa si no terminó bien.
      if (!enCurso && progress?.state !== "terminado") {
        progress = run.resultado === "success" ? null : resumenDeFalla(run.resultado);
      }
      // Ya terminó (aunque GitHub todavía esté guardando la copia de la base).
      if (!enCurso || progress?.state === "terminado") this.#ultimaCorrida = { id: run.id, progress };
    }
    const running = enCurso && progress?.state !== "terminado";
    // Todavía sin avance: en cola (la PC de casa está apagada o no la tomó) o arrancando.
    if (running && !progress) {
      progress = {
        state: "corriendo",
        mensaje:
          run.estado === "in_progress"
            ? "La PC de casa está preparando la búsqueda…"
            : "Esperando a la PC de casa: la búsqueda arranca sola cuando esté prendida (hasta 24 horas).",
        portals: {},
      };
    }
    if (progress) progress.run = run.id;
    return { running, progress, run, version };
  }

  /**
   * La búsqueda del día: si hoy todavía no hubo ninguna, la pide y devuelve true. Si las de hoy fallaron, la vuelve a
   * pedir (hasta INTENTOS_POR_DIA veces); si alguien la detuvo, no.
   */
  async buscarSiFalta(ahora = Date.now()) {
    if (!(await this.programa()).enabled) return false;
    const corridas = await this.#gh.corridas(this.#repo, 10);
    if (corridas.some((c) => c.estado !== "completed")) return false; // hay una andando o esperando a la PC
    const deHoy = corridas.filter((c) => Date.parse(c.creada) >= inicioDelDia(ahora));
    if (deHoy.length >= INTENTOS_POR_DIA || deHoy.some((c) => !FALLIDA.has(c.resultado))) return false;
    await this.#gh.lanzar(this.#repo, { completa: "false", borrar: "nada", sola: "true" });
    this.#ultimaCorrida = null;
    return true;
  }

  /** Lanza una búsqueda (completa, o borrando antes "fichas", "todo" o "precio": lo que quedó fuera del rango). */
  async buscarNovedades({ completa = false, borrar = "nada" } = {}) {
    if ((await this.estado()).running) return { ok: false, running: true };
    await this.#gh.lanzar(this.#repo, { completa: String(!!completa), borrar });
    this.#ultimaCorrida = null;
    return { ok: true, running: true };
  }

  /**
   * La cuenta de Zonaprop de un perfil, en la PC de la búsqueda (flujo zonaprop.yml): "entrar" abre Chrome en la PC
   * para que la persona entre a mano, "leer" lee los favoritos ya, "salir" desconecta la cuenta (y borra lo
   * guardado), "clave" le pide a la PC que prepare su clave. Devuelve el número de corrida, si GitHub lo informa.
   */
  async zonaprop(accion, perfil = "") {
    if (!["entrar", "leer", "salir", "clave"].includes(accion)) throw new ErrorDeGitHub("Acción desconocida.");
    return this.#gh.lanzar(this.#repo, { accion, perfil: String(perfil || "") }, FLUJO_ZONAPROP);
  }

  /**
   * Conecta la cuenta de Zonaprop de un perfil con su email y su contraseña: van cifrados con la clave pública de la
   * PC (clavePublica, de meta.json), que entra con ellos y los guarda en Windows (ver cifrado.js).
   */
  async conectarZonaprop(perfil, email, contrasenia, clavePublica) {
    validarCuentaZonaprop(email, contrasenia);
    if (!clavePublica) throw new ErrorDeGitHub("La PC de casa todavía no preparó su clave.");
    const cuenta = await cifrarParaLaPC(clavePublica, { perfil, email: String(email).trim(), password: contrasenia, t: Date.now() });
    return this.#gh.lanzar(this.#repo, { accion: "guardar", perfil, cuenta }, FLUJO_ZONAPROP);
  }

  /** Una página de todo lo que corrió en la PC, para la página de Estado (lo más nuevo primero). */
  corridas(pagina = 1) {
    return this.#gh.todas(this.#repo, pagina);
  }

  /** Los pasos de una corrida: cuánto tardó cada uno y cuál falló. */
  pasos(id) {
    return this.#gh.pasos(this.#repo, id);
  }

  /**
   * Lo que anotó la PC de cada corrida y su último diagnóstico: { eventos, diagnostico } (ver jacaranda/eventos.py).
   * GitHub solo sabe si el programa terminó sin errores; si un portal quedó incompleto, lo dice esto.
   */
  async registro() {
    const r = await this.#archivo("eventos.json.gz", { opcional: true });
    return { eventos: r?.eventos ?? [], diagnostico: r?.diagnostico ?? null };
  }

  /** Los cambios de ajustes y del programa de la PC: [{ tipo, sha, fecha, texto, url }]. */
  async cambios() {
    const leer = async (tipo, ruta) => (await this.#gh.cambios(this.#repo, ruta)).map((x) => ({ ...x, tipo }));
    return (await Promise.all([leer("ajustes", AJUSTES), leer("programa", FLUJO_BUSCAR)])).flat();
  }

  /**
   * La última corrida de Zonaprop lanzada desde la página para ese perfil (o sin perfil), o null; con sus pasos si se
   * piden.
   */
  async corridaZonaprop({ pasos = false, perfil = "" } = {}) {
    const deEse = (x) => !perfil || x.nombre.endsWith(`(${perfil})`) || !x.nombre.endsWith(")");
    const run = (await this.#gh.corridas(this.#repo, 6, FLUJO_ZONAPROP)).find((x) => x.evento === "workflow_dispatch" && deEse(x));
    if (!run) return null;
    return pasos ? { ...run, pasos: await this.#gh.pasos(this.#repo, run.id) } : run;
  }

  /** Direcciones o lugares para "Cerca de…": [{ label, lat, lng }]. */
  geocode(texto) {
    return buscarLugar(texto);
  }

  /** Detiene la búsqueda en curso (lo bajado queda guardado). */
  async detener() {
    const [run] = await this.#gh.corridas(this.#repo, 1);
    if (run && run.estado !== "completed") await this.#gh.cancelar(this.#repo, run.id);
  }
}

/** Direcciones enteras: "3/resto" es prefijos[3] + "resto" (ver cambios.py). Cambia los renglones. */
export function expandirDirecciones(items, prefijos) {
  if (!prefijos?.length) return items;
  const larga = (url) => {
    const m = typeof url === "string" ? /^(\d+)\//.exec(url) : null;
    return m && typeof prefijos[m[1]] === "string" ? prefijos[m[1]] + url.slice(m[0].length) : url;
  };
  for (const x of items) {
    if (Array.isArray(x.s)) for (const s of x.s) s[1] = larga(s[1]);
    const ph = x.ph;
    if (Array.isArray(ph) && ph.length) {
      // con parte común, solo esa (la primera) va acortada
      const primera = larga(ph[0]);
      if (ph.length > 1 && primera.endsWith("/")) ph[0] = primera;
      else for (let i = 0; i < ph.length; i++) ph[i] = larga(ph[i]);
    }
  }
  return items;
}

/**
 * La lista nueva: una entera (la de la publicación `verBase`) con lista-cambios.json.gz encima. null si no
 * alcanza o no cierra la cuenta.
 */
export function aplicarCambios(base, verBase, cambios) {
  if (!base || !Number.isInteger(verBase)) return null;
  const porId = new Map(expandirDirecciones(base?.items ?? [], base?.prefijos).map((x) => [x.id, x]));
  for (const [v, id] of cambios.quita ?? []) if (v > verBase) porId.delete(id);
  const nuevos = (cambios.pone ?? []).filter(([v]) => v > verBase).map(([, x]) => x);
  for (const x of expandirDirecciones(nuevos, cambios.prefijos)) porId.set(x.id, x);
  if (porId.size !== cambios.n) return null;
  const [verEntorno, entorno] = cambios.entorno ?? [];
  return { version: cambios.version, ver: cambios.ver, items: [...porId.values()], entorno: verEntorno > verBase ? entorno : (base?.entorno ?? {}) };
}

/** Aviso para una búsqueda que terminó sin publicar su resumen. */
function resumenDeFalla(resultado) {
  const detenida = resultado === "cancelled";
  return {
    state: "terminado",
    status: detenida ? "detenida" : "error",
    mensaje: detenida ? "Búsqueda detenida" : "La búsqueda terminó con un error",
    error: detenida ? "" : "El detalle está en GitHub: repositorio de datos → Actions.",
    portals: {},
  };
}

// -- Direcciones y lugares ---------------------------------------------------
// La Ciudad (USIG); si no, el servicio nacional (Georef) en la Ciudad y en
// los partidos que se buscan; para lugares con nombre (plazas, estaciones),
// OpenStreetMap. Los tres permiten consultas desde la página.

const PARTIDOS = { "Vicente López": "06861", "San Isidro": "06756" };

async function pedirJSON(url) {
  const respuesta = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!respuesta.ok) throw new Error(`Error ${respuesta.status}`);
  return respuesta.json();
}

const titulo = (s) => s.toLowerCase().replace(/(^|[\s(])([a-záéíóúñü])/g, (_, a, b) => a + b.toUpperCase());

async function buscarLugar(texto) {
  const q = String(texto || "").trim().slice(0, 120);
  if (!q) return [];
  let res = [];
  try {
    const p = new URLSearchParams({ direccion: q, geocodificar: "true", srid: "4326", maxOptions: "8" });
    const d = await pedirJSON(`https://servicios.usig.buenosaires.gob.ar/normalizar/?${p}`);
    for (const x of d.direccionesNormalizadas || []) {
      const c = x.coordenadas || {};
      if (x.cod_partido === "caba" && Number.isFinite(+c.y) && Number.isFinite(+c.x)) {
        res.push({ label: String(x.direccion || q).replace(", CABA", ""), lat: +c.y, lng: +c.x });
      }
    }
  } catch {
    // La Ciudad no respondió: siguen los otros servicios.
  }
  if (!res.length && /\d/.test(q)) {
    for (const [provincia, departamento] of [["02", null], ...Object.values(PARTIDOS).map((c) => ["06", c])]) {
      try {
        const p = new URLSearchParams({ direccion: q, provincia, max: "5", ...(departamento ? { departamento } : {}) });
        const d = await pedirJSON(`https://apis.datos.gob.ar/georef/api/direcciones?${p}`);
        for (const x of d.direcciones || []) {
          const u = x.ubicacion || {};
          if (u.lat != null) {
            const label = titulo(String(x.nomenclatura || q).split(", Comuna")[0].replace(", Buenos Aires", ""));
            res.push({ label, lat: +u.lat, lng: +u.lon });
          }
        }
      } catch {
        break;
      }
      if (res.length) break;
    }
  }
  if (!res.length) {
    for (const [sufijo, caja] of [
      [", Ciudad Autónoma de Buenos Aires", "-58.535,-34.525,-58.33,-34.71"],
      [", Buenos Aires", "-58.61,-34.43,-58.45,-34.58"],
    ]) {
      try {
        const p = new URLSearchParams({ q: q + sufijo, format: "json", limit: "6", viewbox: caja, bounded: "1", "accept-language": "es" });
        for (const x of await pedirJSON(`https://nominatim.openstreetmap.org/search?${p}`)) {
          res.push({ label: String(x.display_name || q).split(", ").slice(0, 3).join(", "), lat: +x.lat, lng: +x.lon });
        }
      } catch {
        break;
      }
      if (res.length) break;
    }
  }
  const vistos = new Set();
  res = res.filter((x) => {
    const k = `${x.lat.toFixed(4)},${x.lng.toFixed(4)}`;
    return Number.isFinite(x.lat) && Number.isFinite(x.lng) && !vistos.has(k) && vistos.add(k);
  });
  return res.slice(0, 8);
}
