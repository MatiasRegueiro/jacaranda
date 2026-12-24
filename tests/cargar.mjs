// Los scripts comunes de docs/js/ (los que no son módulos) no exportan nada: para probarlos se leen de su código solo las
// funciones que hacen falta y se corren aparte, con lo que usan (S, J, toast…) armado en cada prueba.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import * as espree from "espree";

// Los archivos de la interfaz (todos menos los módulos), ya leídos: { código, árbol }
const JS = new URL("../docs/js/", import.meta.url);
const ARCHIVOS = Object.fromEntries(readdirSync(JS, { recursive: true }).filter((f) => f.endsWith(".js")).flatMap((f) => {
  const codigo = readFileSync(new URL(f, JS), "utf8");
  if (/^\s*(import|export)\s/m.test(codigo)) return [];
  return [[f, { codigo, arbol: espree.parse(codigo, { ecmaVersion: 2024, range: true }) }]];
}));

// Las declaraciones de nivel superior con esos nombres (de cualquiera de esos archivos), corridas en un contexto con
// `globales`.
export function cargar(nombres, globales = {}) {
  const partes = [];
  for (const { codigo, arbol } of Object.values(ARCHIVOS)) {
    for (const n of arbol.body) {
      const nombre = n.type === "FunctionDeclaration" || n.type === "ClassDeclaration" ? n.id.name : n.type === "VariableDeclaration" ? n.declarations[0].id.name : null;
      if (nombres.includes(nombre)) partes.push(codigo.slice(...n.range));
    }
  }
  assert.equal(partes.length, nombres.length, `no están todas en la interfaz: ${nombres}`);
  const ctx = vm.createContext({ TextEncoder, ...globales });
  return vm.runInContext(`${partes.join("\n")};({${nombres.join(",")}})`, ctx);
}

// (pasado a JSON: los objetos de otro contexto no se comparan bien con assert)
export const plano = (x) => JSON.parse(JSON.stringify(x));
