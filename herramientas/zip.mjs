// Un .zip siempre igual para el mismo contenido: sin comprimir (son textos cortos) y con una fecha fija, así la revisión
// puede comparar el que está publicado con lo que hay en la carpeta.
import { crc32 } from "node:zlib";

const FECHA = ((2026 - 1980) << 9) | (1 << 5) | 1; // 1/1/2026
const UTF8 = 0x0800; // los nombres, en UTF-8

/** archivos: [[nombre, Buffer]] → Buffer */
export function zip(archivos) {
  const partes = [];
  const indice = [];
  let desde = 0;
  for (const [nombre, datos] of archivos) {
    const n = Buffer.from(nombre, "utf8");
    const comun = Buffer.alloc(26);
    comun.writeUInt16LE(20, 0);
    comun.writeUInt16LE(UTF8, 2);
    comun.writeUInt16LE(FECHA, 8);
    comun.writeUInt32LE(crc32(datos), 10);
    comun.writeUInt32LE(datos.length, 14);
    comun.writeUInt32LE(datos.length, 18);
    comun.writeUInt16LE(n.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), comun, n, datos]);
    const resto = Buffer.alloc(14);
    resto.writeUInt32LE(desde, 10);
    indice.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), comun, resto, n]));
    partes.push(local);
    desde += local.length;
  }
  const tabla = Buffer.concat(indice);
  const fin = Buffer.alloc(22);
  fin.write("PK\x05\x06", 0, "latin1");
  fin.writeUInt16LE(archivos.length, 8);
  fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(tabla.length, 12);
  fin.writeUInt32LE(desde, 16);
  return Buffer.concat([...partes, tabla, fin]);
}
