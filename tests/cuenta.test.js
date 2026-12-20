// La cuenta de Zonaprop: la página cifra el email y la contraseña con la clave pública de la PC
// (docs/js/cifrado.js) y la PC los abre y entra con ellos (jacaranda/cuenta.js, que corre en Chrome).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { cifrarParaLaPC, validarCuentaZonaprop } from "../docs/js/cifrado.js";

const CODIGO = readFileSync(new URL("../jacaranda/cuenta.js", import.meta.url), "utf8");

// cuenta.js como en una página de Zonaprop, con un fetch de mentira (anota lo pedido)
function pc(respuesta = {}) {
  const pedidos = [];
  const ctx = vm.createContext({
    crypto: globalThis.crypto, atob, btoa, TextEncoder, TextDecoder, URLSearchParams,
    location: { origin: "https://www.zonaprop.com.ar" },
    fetch: async (url, opciones) => {
      pedidos.push({ url, ...opciones, body: String(opciones.body) });
      if (respuesta instanceof Error) throw respuesta;
      return { json: async () => respuesta };
    },
  });
  vm.runInContext(CODIGO, ctx);
  return { jz: ctx.__JZ, pedidos };
}

test("lo que cifra la página solo lo abre la PC", async () => {
  const { jz } = pc();
  const { publica, privada } = await jz.clave();
  assert.equal(publica.kty, "RSA");
  assert.equal(publica.d, undefined); // (la pública no lleva la parte privada)
  const datos = { perfil: "Matías", email: "matias@gmail.com", password: "una contraseña ñ 🔑", t: 1 };
  const cifrado = await cifrarParaLaPC(publica, datos);
  assert.doesNotMatch(atob(cifrado), /matias|contraseña/);
  assert.deepEqual(JSON.parse(JSON.stringify(await jz.abrir(privada, cifrado))), datos);
  // cada vez sale distinto (otra clave AES y otro iv)
  assert.notEqual(await cifrarParaLaPC(publica, datos), cifrado);
  // con otra clave no se abre
  const otra = await jz.clave();
  await assert.rejects(jz.abrir(otra.privada, cifrado));
});

test("entra como el formulario de Zonaprop", async () => {
  const { jz, pedidos } = pc({ status: { status: 200 }, contenido: { result: true } });
  assert.equal((await jz.entrar("m@x.com", "a&b=c")).estado, "ok");
  const [p] = pedidos;
  assert.equal(p.url, "/login_login.ajax");
  assert.equal(p.method, "POST");
  assert.equal(p.headers["X-Requested-With"], "XMLHttpRequest");
  const cuerpo = new URLSearchParams(p.body);
  assert.equal(cuerpo.get("email"), "m@x.com");
  assert.equal(cuerpo.get("password"), "a&b=c");
  assert.equal(cuerpo.get("recordarme"), "true");
});

test("si Zonaprop no la acepta o no responde", async () => {
  const no = pc({ status: { status: 200 }, contenido: { result: false, validation: { errores: [{ mensaje: "Clave incorrecta" }] } } });
  assert.deepEqual({ ...(await no.jz.entrar("m@x.com", "x")) }, { estado: "rechazada", error: "Clave incorrecta" });
  const raro = pc({ status: { status: 500 } });
  assert.equal((await raro.jz.entrar("m@x.com", "x")).estado, "error");
  const caido = pc(new Error("Failed to fetch"));
  assert.deepEqual({ ...(await caido.jz.entrar("m@x.com", "x")) }, { estado: "error", error: "Failed to fetch" });
});

test("el email y la contraseña se revisan antes de mandarlos", () => {
  validarCuentaZonaprop("matias@gmail.com", "x");
  assert.throws(() => validarCuentaZonaprop("matias", "x"), /email/);
  assert.throws(() => validarCuentaZonaprop("matias@gmail.com", ""), /contraseña/);
});
