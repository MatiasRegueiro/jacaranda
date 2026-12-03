// Preferencias de esta compu (tema, filtro, sesión...). Si el navegador no
// permite guardarlas, la app funciona igual.

const PREFIJO = "jacaranda:";

export function leerPreferencia(clave, predeterminado) {
  try {
    const valor = localStorage.getItem(PREFIJO + clave);
    return valor === null ? predeterminado : JSON.parse(valor);
  } catch {
    return predeterminado;
  }
}

export function guardarPreferencia(clave, valor) {
  try {
    if (valor === undefined) localStorage.removeItem(PREFIJO + clave);
    else localStorage.setItem(PREFIJO + clave, JSON.stringify(valor));
  } catch {
    // Sin almacenamiento disponible: no pasa nada.
  }
}
