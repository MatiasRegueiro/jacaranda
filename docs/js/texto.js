// Textos: limpieza y validación de lo que se escribe en los formularios, y bytes escritos como texto (base64).

export const LARGO = Object.freeze({ usuario: 30 });

export class ErrorDeValidacion extends Error {
  name = "ErrorDeValidacion";
}

const ESPACIOS = /\s+/gu;
const CARACTER_DE_CONTROL = /\p{C}/u;
const MARCAS_DIACRITICAS = /\p{M}/gu;

/** Unifica la forma Unicode, colapsa espacios y recorta los extremos. */
export function limpiar(valor) {
  return String(valor ?? "").normalize("NFC").replace(ESPACIOS, " ").trim();
}

function mayuscula(texto) {
  return texto ? texto[0].toUpperCase() + texto.slice(1) : texto;
}

/**
 * Devuelve el texto limpio o lanza ErrorDeValidacion.
 * `campo` es cómo se nombra en los mensajes, con artículo: "el nombre".
 */
export function validarTexto(valor, { campo, largo, obligatorio = true }) {
  const texto = limpiar(valor);
  if (!texto) {
    if (obligatorio) throw new ErrorDeValidacion(`Completá ${campo}.`);
    return "";
  }
  if ([...texto].length > largo) {
    throw new ErrorDeValidacion(`${mayuscula(campo)} puede tener hasta ${largo} caracteres.`);
  }
  if (CARACTER_DE_CONTROL.test(texto)) {
    throw new ErrorDeValidacion(`${mayuscula(campo)} tiene caracteres no permitidos.`);
  }
  return texto;
}

/** "Matías Pérez" → "matias perez" (para comparar sin tildes ni mayúsculas). */
export function sinTildes(texto) {
  return limpiar(texto).normalize("NFD").replace(MARCAS_DIACRITICAS, "").toLowerCase();
}

/** "Matías Pérez" → "matias-perez" (nombre de archivo de un perfil). */
export function claveDeArchivo(texto) {
  return sinTildes(texto).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Unos bytes, en base64. */
export function aBase64(bytes) {
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); // (de a partes: enteros no entran como argumentos)
  return btoa(binario);
}

/** Los bytes de un texto en base64 (GitHub lo manda en renglones). */
export function deBase64(texto) {
  return Uint8Array.from(atob(String(texto).replace(/\s/g, "")), (caracter) => caracter.charCodeAt(0));
}
