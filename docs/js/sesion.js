// Sesión de esta compu y archivo de acceso (docs/acceso.json).

import { validarRepo } from "./github.js?v=34ca1b917a";
import { guardarPreferencia, leerPreferencia } from "./preferencias.js?v=a65c13b9ad";

const RUTA_ACCESO = "docs/acceso.json";

/** Lee acceso.json publicado en la página. Devuelve null si no existe. */
export async function leerAccesoPublicado() {
  // El parámetro evita la copia guardada por GitHub Pages (hasta 10 minutos).
  const url = new URL("../acceso.json", import.meta.url); // (en la raíz del sitio, se abra desde donde se abra)
  url.searchParams.set("v", Date.now());
  const respuesta = await fetch(url, { cache: "no-store", credentials: "omit" });
  if (respuesta.status === 404) return null;
  if (!respuesta.ok) throw new Error(`No se pudo leer acceso.json (${respuesta.status}).`);
  return respuesta.json();
}

/** Lee acceso.json desde GitHub (versión al día, con su sha para guardarlo). */
export async function leerAcceso(github, repoSitio) {
  const { contenido, sha } = await github.leer(repoSitio, RUTA_ACCESO);
  return { acceso: contenido, sha };
}

export function guardarAcceso(github, repoSitio, acceso, sha, mensaje) {
  return github.guardar(repoSitio, RUTA_ACCESO, acceso, sha, mensaje);
}

// La sesión (con el token de GitHub) no queda a la vista en esta compu: se guarda cifrada con AES-GCM, con una
// clave que el navegador guarda aparte (en IndexedDB) y no deja exportar. Quien lea los datos del navegador, o un
// programa que busque tokens en el disco, encuentra solo texto cifrado.
const BASE_DE_CLAVES = "jacaranda";
const ALMACEN = "claves";
const deBytes = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const aBytes = (texto) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));

/** La sesión cifrada con esa clave: { v: 2, iv, c }. */
export async function cifrarSesion(clave, sesion) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, new TextEncoder().encode(JSON.stringify(sesion)));
  return { v: 2, iv: deBytes(iv), c: deBytes(new Uint8Array(c)) };
}

/** La sesión guardada, abierta con esa clave (o null si no se puede). */
export async function abrirSesion(clave, guardada) {
  try {
    const datos = await crypto.subtle.decrypt({ name: "AES-GCM", iv: aBytes(guardada.iv) }, clave, aBytes(guardada.c));
    return JSON.parse(new TextDecoder().decode(datos));
  } catch {
    return null;
  }
}

function pedido(req) {
  return new Promise((resolver, rechazar) => {
    req.onsuccess = () => resolver(req.result);
    req.onerror = () => rechazar(req.error);
  });
}

// La clave de esta compu (la crea la primera vez, si se pide). null si el navegador no tiene IndexedDB.
async function claveLocal(crear) {
  try {
    const abrir = indexedDB.open(BASE_DE_CLAVES, 1);
    abrir.onupgradeneeded = () => abrir.result.createObjectStore(ALMACEN);
    const db = await pedido(abrir);
    try {
      let clave = await pedido(db.transaction(ALMACEN).objectStore(ALMACEN).get("sesion"));
      if (!clave && crear) {
        clave = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        await pedido(db.transaction(ALMACEN, "readwrite").objectStore(ALMACEN).put(clave, "sesion"));
      }
      return clave || null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function valida(sesion) {
  try {
    return (
      typeof sesion?.token === "string" &&
      typeof sesion?.nombre === "string" &&
      typeof sesion?.clave === "string" &&
      typeof sesion?.perfil === "string" &&
      !!validarRepo(sesion.repoDatos) &&
      !!validarRepo(sesion.repoSitio)
    );
  } catch {
    return false; // Sesión de una versión vieja o dañada: se vuelve a entrar.
  }
}

export async function leerSesion() {
  const guardada = leerPreferencia("sesion", null);
  if (guardada?.v === 2) {
    const clave = await claveLocal(false);
    const sesion = clave ? await abrirSesion(clave, guardada) : null;
    return valida(sesion) ? sesion : null;
  }
  if (!valida(guardada)) return null;
  await guardarSesion(guardada); // de una versión anterior, sin cifrar: se cifra ahora
  return guardada;
}

/** Guarda la sesión cifrada (si el navegador no tiene dónde guardar la clave, como antes). */
export async function guardarSesion(sesion) {
  const clave = await claveLocal(true);
  guardarPreferencia("sesion", clave ? await cifrarSesion(clave, sesion) : sesion);
  guardarPreferencia("nombre", sesion.nombre); // para el menú (encabezado.js)
}

/** Cierra la sesión y borra de esta compu lo que se bajó con ella (encabezado.js: olvidar). */
export function cerrarSesion(aviso = "") {
  globalThis.olvidar();
  guardarPreferencia("aviso", aviso || undefined);
}

/** Mensaje para mostrar al entrar (por ejemplo, "tu usuario fue borrado"); se lee una vez. */
export function leerAviso() {
  const aviso = leerPreferencia("aviso", "");
  guardarPreferencia("aviso", undefined);
  return typeof aviso === "string" ? aviso : "";
}
