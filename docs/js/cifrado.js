// Acceso con usuario y contraseña, sin servidor propio.
//
// Jacarandá guarda los datos en un repositorio privado de GitHub y necesita un
// token para leerlo. Ese token se publica en acceso.json, pero cifrado:
//
//   token  --AES-GCM con la clave de datos-->  acceso.token
//   clave de datos  --AES-GCM con la contraseña de cada persona-->  acceso.usuarios[i]
//
// La contraseña nunca se guarda: de ella se deriva una clave con PBKDF2-SHA256
// (600.000 iteraciones, lo que recomienda OWASP) que solo sirve para abrir la
// clave de datos. Así, cambiar el token o sumar una persona no obliga a las
// demás a cambiar su contraseña.
//
// Una persona es la administradora (la que hizo la configuración inicial):
// solo ella ve las opciones para sumar o borrar personas y cambiar el token.
// Sin un servidor propio esto ordena la app pero no es una barrera: todas las
// personas usan el mismo token.

import { ErrorDeValidacion, LARGO, claveDeArchivo, limpiar, sinTildes, validarTexto } from "./texto.js";

const ITERACIONES = 600_000;
const ITERACIONES_MINIMAS = 100_000;
const ITERACIONES_MAXIMAS = 5_000_000;
// acceso.json es público: quien lo baje puede probar contraseñas sin límite. Con 14 caracteres (cuatro palabras al azar)
// no le alcanza la vida.
export const LARGO_MINIMO_CONTRASENIA = 14;
const LARGO_MAXIMO_CONTRASENIA = 200;
// Los tokens de GitHub son letras, números y guiones bajos ("github_pat_...").
const TOKEN = /^[A-Za-z0-9_]{30,255}$/;
const NOMBRE_USUARIO = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;

class ErrorDeAcceso extends Error {
  name = "ErrorDeAcceso";
}

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

function aBase64(bytes) {
  let binario = "";
  for (const byte of bytes) binario += String.fromCharCode(byte);
  return btoa(binario);
}

function deBase64(texto) {
  return Uint8Array.from(atob(String(texto)), (caracter) => caracter.charCodeAt(0));
}

/** Clave con la que se identifica a una persona: "Matías" → "matias". */
function claveUsuario(nombre) {
  return sinTildes(nombre);
}

export function validarNombreUsuario(nombre) {
  const limpio = validarTexto(nombre, { campo: "el nombre", largo: LARGO.usuario });
  if (!NOMBRE_USUARIO.test(limpio)) {
    throw new ErrorDeValidacion("El nombre solo puede tener letras, números, espacios, puntos y guiones.");
  }
  return limpio;
}

/** Si es más corta que lo que se pide ahora (las de antes siguen andando). */
export const esCorta = (contrasenia) => [...String(contrasenia ?? "")].length < LARGO_MINIMO_CONTRASENIA;

export function validarContrasenia(contrasenia, repetida = contrasenia) {
  const texto = String(contrasenia ?? "");
  if (esCorta(texto)) {
    throw new ErrorDeValidacion(
      `La contraseña tiene que tener al menos ${LARGO_MINIMO_CONTRASENIA} caracteres. ` +
        "Lo más fácil es juntar cuatro palabras que no tengan que ver entre sí.",
    );
  }
  if (texto.length > LARGO_MAXIMO_CONTRASENIA) {
    throw new ErrorDeValidacion("La contraseña es demasiado larga.");
  }
  if (texto !== repetida) throw new ErrorDeValidacion("Las contraseñas no coinciden.");
  return texto;
}

/**
 * La fecha en que vence el token ("AAAA-MM-DD"), NUNCA o "" si no se sabe. La dice GitHub, en la lista de tokens (la página
 * no la puede leer: GitHub no se la muestra a los navegadores); con ella se avisa dos semanas antes.
 */
export const NUNCA = "nunca";
export function validarVencimiento(fecha) {
  const limpio = String(fecha ?? "").trim();
  if (!limpio || limpio === NUNCA) return limpio;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(limpio);
  const d = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!d || d.toISOString().slice(0, 10) !== limpio) throw new ErrorDeValidacion("Revisá la fecha en que vence el token.");
  return limpio;
}

export function validarToken(token) {
  const limpio = String(token ?? "").trim();
  if (!TOKEN.test(limpio)) {
    throw new ErrorDeValidacion("Eso no parece un token de GitHub (empieza con github_pat_).");
  }
  return limpio;
}

async function derivarClave(contrasenia, sal, iteraciones) {
  const base = await crypto.subtle.importKey(
    "raw",
    codificador.encode(String(contrasenia).normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteraciones },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function importarClaveDeDatos(bytes) {
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function cifrar(clave, bytes, contexto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: codificador.encode(contexto) },
    clave,
    bytes,
  );
  return { iv: aBase64(iv), datos: aBase64(new Uint8Array(cifrado)) };
}

async function descifrar(clave, { iv, datos }, contexto) {
  const claro = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: deBase64(iv), additionalData: codificador.encode(contexto) },
    clave,
    deBase64(datos),
  );
  return new Uint8Array(claro);
}

const contextoDeUsuario = (clave) => `jacaranda:usuario:${clave}`;
const CONTEXTO_TOKEN = "jacaranda:token";

/** Crea acceso.json con el token y las personas indicadas. */
export async function crearAcceso({ token, repoDatos, repoSitio, usuarios, tokenVence = "" }) {
  const claveDeDatos = crypto.getRandomValues(new Uint8Array(32));
  const vence = validarVencimiento(tokenVence);
  const acceso = {
    version: 1,
    repo_datos: repoDatos,
    repo_sitio: repoSitio,
    ...(vence ? { token_vence: vence } : {}),
    token: await cifrar(
      await importarClaveDeDatos(claveDeDatos),
      codificador.encode(validarToken(token)),
      CONTEXTO_TOKEN,
    ),
    usuarios: [],
  };
  for (const [indice, { nombre, contrasenia, perfil }] of usuarios.entries()) {
    await agregarUsuario(acceso, claveDeDatos, nombre, contrasenia, { admin: indice === 0, perfil });
  }
  return acceso;
}

/**
 * Suma una persona. `perfil` es el archivo de su perfil de búsqueda
 * (datos/perfiles/<perfil>.json); si no se indica, uno con su nombre.
 */
export async function agregarUsuario(acceso, claveDeDatos, nombre, contrasenia, { admin = false, perfil = "" } = {}) {
  const limpio = validarNombreUsuario(nombre);
  const clave = claveUsuario(limpio);
  if (acceso.usuarios.some((usuario) => usuario.clave === clave)) {
    throw new ErrorDeValidacion(`Ya hay una persona que se llama «${limpio}».`);
  }
  acceso.usuarios.push({
    clave,
    nombre: limpio,
    perfil: validarPerfil(perfil || claveDeArchivo(limpio)),
    ...(admin ? { admin: true } : {}),
    ...(await entradaDeContrasenia(clave, claveDeDatos, contrasenia)),
  });
}

async function entradaDeContrasenia(clave, claveDeDatos, contrasenia) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const claveDeContrasenia = await derivarClave(validarContrasenia(contrasenia), sal, ITERACIONES);
  return {
    sal: aBase64(sal),
    iteraciones: ITERACIONES,
    ...(await cifrar(claveDeContrasenia, claveDeDatos, contextoDeUsuario(clave))),
  };
}

/** Cambia la contraseña de una persona sin tocar su nombre ni su rol. */
export async function cambiarContrasenia(acceso, claveDeDatos, clave, contrasenia) {
  const usuario = usuariosDe(acceso).find((u) => u.clave === clave);
  if (!usuario) throw new ErrorDeAcceso("Esa persona ya no está en Jacarandá.");
  Object.assign(usuario, await entradaDeContrasenia(clave, claveDeDatos, contrasenia));
}

/** La persona administradora: la que hizo la configuración inicial. */
export function administrador(acceso) {
  return usuariosDe(acceso).find((u) => u.admin === true) ?? null;
}

export function esAdministrador(acceso, clave) {
  return administrador(acceso)?.clave === clave;
}

export function quitarUsuario(acceso, clave) {
  acceso.usuarios = acceso.usuarios.filter((usuario) => usuario.clave !== clave);
}

/**
 * Comprueba usuario y contraseña. Devuelve { usuario, token, claveDeDatos }.
 * Lanza ErrorDeAcceso si no coinciden.
 */
export async function abrirAcceso(acceso, nombre, contrasenia) {
  const clave = claveUsuario(nombre);
  const usuario = usuariosDe(acceso).find((u) => u.clave === clave);
  if (!usuario || !contrasenia) throw new ErrorDeAcceso("Usuario o contraseña incorrectos.");
  const iteraciones = Number(usuario.iteraciones);
  if (!Number.isInteger(iteraciones) || iteraciones < ITERACIONES_MINIMAS || iteraciones > ITERACIONES_MAXIMAS) {
    throw new ErrorDeAcceso("El archivo de acceso está dañado.");
  }
  let claveDeDatos;
  try {
    const claveDeContrasenia = await derivarClave(contrasenia, deBase64(usuario.sal), iteraciones);
    claveDeDatos = await descifrar(claveDeContrasenia, usuario, contextoDeUsuario(clave));
  } catch {
    throw new ErrorDeAcceso("Usuario o contraseña incorrectos.");
  }
  try {
    const bytes = await descifrar(await importarClaveDeDatos(claveDeDatos), acceso.token, CONTEXTO_TOKEN);
    return {
      usuario: { clave, nombre: usuario.nombre, perfil: perfilDe(usuario) },
      token: validarToken(decodificador.decode(bytes)),
      claveDeDatos,
    };
  } catch {
    throw new ErrorDeAcceso("El archivo de acceso está dañado: hay que volver a cargar el token.");
  }
}

/** Anota cuándo vence el token (NUNCA o "" si no se sabe). */
export function anotarVencimiento(acceso, vence) {
  const fecha = validarVencimiento(vence);
  if (fecha) acceso.token_vence = fecha;
  else delete acceso.token_vence;
}

/** Reemplaza el token (por ejemplo, cuando vence), con la fecha en que vence el nuevo (NUNCA o "" si no se sabe). */
export async function cambiarToken(acceso, claveDeDatos, token, vence = "") {
  anotarVencimiento(acceso, vence);
  acceso.token = await cifrar(
    await importarClaveDeDatos(claveDeDatos),
    codificador.encode(validarToken(token)),
    CONTEXTO_TOKEN,
  );
}

/** Lista de personas de acceso.json (vacía si el archivo no es válido). */
export function usuariosDe(acceso) {
  return Array.isArray(acceso?.usuarios)
    ? acceso.usuarios.filter((u) => u && typeof u.clave === "string" && typeof u.sal === "string")
    : [];
}

const PERFIL = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** Nombre de archivo de un perfil (solo minúsculas, números y guiones). */
function validarPerfil(perfil) {
  if (!PERFIL.test(String(perfil ?? ""))) throw new ErrorDeValidacion("Ese perfil no es válido.");
  return perfil;
}

/** Perfil de una persona ("" si el archivo no lo dice bien). */
export function perfilDe(usuario) {
  const perfil = usuario?.perfil ?? "";
  return PERFIL.test(perfil) ? perfil : "";
}

export function nombreVisible(usuario) {
  return limpiar(usuario?.nombre) || usuario?.clave || "";
}

// ---------------------------------------------------------------------------
// El email y la contraseña de Zonaprop, para la PC de casa
//
// La PC arma un par de claves (jacaranda/cuenta.js) y publica la pública. La página cifra con ella: una clave
// AES-GCM al azar cifra los datos, y la clave pública (RSA-OAEP, SHA-256) cifra esa clave. Solo la PC, que tiene la
// privada, puede abrirlo; GitHub, por donde pasa, no.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Revisa el email y la contraseña de Zonaprop antes de mandarlos. */
export function validarCuentaZonaprop(email, contrasenia) {
  if (!EMAIL.test(String(email || "").trim()) || String(email).length > 200) throw new ErrorDeAcceso("Revisá el email.");
  if (!contrasenia || String(contrasenia).length > LARGO_MAXIMO_CONTRASENIA) throw new ErrorDeAcceso("Falta la contraseña.");
}

/** datos (un objeto) cifrados con la clave pública de la PC (JWK): un texto para mandarle por GitHub. */
export async function cifrarParaLaPC(clavePublica, datos) {
  const publica = await crypto.subtle.importKey("jwk", clavePublica, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, codificador.encode(JSON.stringify(datos)));
  const k = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publica, await crypto.subtle.exportKey("raw", aes));
  const sobre = { v: 1, k: aBase64(new Uint8Array(k)), iv: aBase64(iv), c: aBase64(new Uint8Array(c)) };
  return aBase64(codificador.encode(JSON.stringify(sobre)));
}
