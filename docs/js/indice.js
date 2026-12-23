// El índice para buscar por texto (buscar.bin.gz): de cada palabra, qué departamentos la dicen. Cómo está armado, en
// jacaranda/palabras.py.

const PALABRA = /[a-z0-9]+(?:[.,]\d+)*/g;  // (la misma que en palabras.py)

/** Las palabras que tienen que estar y las que no (van con "-"). */
export function pedido(texto) {
  const incluir = [], excluir = [];
  for (const t of texto.split(/\s+/)) (t.startsWith("-") ? excluir : incluir).push(...(t.match(PALABRA) ?? []));
  return { incluir, excluir };
}

export class Indice {
  #ids;
  #palabras; // en orden alfabético
  #listas; // los números de los departamentos de cada una, seguidos
  #desde; // dónde empieza la lista de cada palabra

  constructor(bytes) {
    const fin = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    const { ids, palabras } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, fin)));
    this.#ids = ids;
    this.#palabras = palabras ? palabras.split(" ") : [];
    this.#listas = bytes.subarray(fin);
    this.#desde = new Uint32Array(this.#palabras.length + 1);
    for (let i = 0, n = 0; i < this.#listas.length; i++) if (!this.#listas[i]) this.#desde[++n] = i + 1; // (0: fin de una lista)
  }

  /** La primera palabra que va después de `t` (o es `t`). */
  #lugar(t) {
    let a = 0, b = this.#palabras.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (this.#palabras[m] < t) a = m + 1; else b = m;
    }
    return a;
  }

  /** Un 1 en cada departamento con alguna palabra que empieza así. */
  #dicen(t) {
    const hay = new Uint8Array(this.#ids.length);
    for (let p = this.#lugar(t); this.#palabras[p]?.startsWith(t); p++) {
      let id = -1, n = 0, corre = 0;
      for (let i = this.#desde[p]; this.#listas[i]; i++) {
        const b = this.#listas[i];
        n |= (b & 127) << corre;
        corre += 7;
        if (b < 128) { hay[id += n] = 1; n = corre = 0; }
      }
    }
    return hay;
  }

  /** Los departamentos con todas las palabras de `incluir` y ninguna de `excluir`. */
  buscar({ incluir, excluir }) {
    const si = incluir.map((t) => this.#dicen(t)), no = excluir.map((t) => this.#dicen(t));
    return this.#ids.filter((_, i) => si.every((x) => x[i]) && !no.some((x) => x[i]));
  }
}
