import assert from "node:assert/strict";
import { test } from "node:test";

import {
  abrirAcceso,
  administrador,
  agregarUsuario,
  anotarVencimiento,
  cambiarContrasenia,
  cambiarToken,
  esAdministrador,
  crearAcceso,
  quitarUsuario,
  usuariosDe,
  validarContrasenia,
  validarNombreUsuario,
  validarToken,
} from "../docs/js/cifrado.js";

// Tokens inventados, armados por partes para que no parezcan tokens reales.
const TOKEN = ["github", "pat", "A1b2C3d4E5".repeat(8)].join("_");
const OTRO_TOKEN = ["github", "pat", "Z9y8X7w6V5".repeat(8)].join("_");

const acceso = await crearAcceso({
  token: TOKEN,
  repoDatos: "matias/jacaranda-datos",
  repoSitio: "matias/jacaranda",
  usuarios: [
    { nombre: "Matías", contrasenia: "mate con tostadas" },
    { nombre: "Sofi", contrasenia: "otra frase larga" },
  ],
});

test("acceso.json no contiene el token ni las contraseñas", () => {
  const texto = JSON.stringify(acceso);
  assert.ok(!texto.includes(TOKEN));
  assert.ok(!texto.includes("github_pat_"));
  assert.ok(!texto.includes("tostadas"));
  assert.deepEqual(usuariosDe(acceso).map((u) => [u.clave, u.nombre]), [["matias", "Matías"], ["sofi", "Sofi"]]);
  assert.equal(acceso.usuarios[0].iteraciones, 600_000);
});

test("cada persona entra con su contraseña", async () => {
  const matias = await abrirAcceso(acceso, "  MATIAS ", "mate con tostadas");
  assert.equal(matias.token, TOKEN);
  assert.deepEqual(matias.usuario, { clave: "matias", nombre: "Matías", perfil: "matias" });
  assert.equal((await abrirAcceso(acceso, "Sofi", "otra frase larga")).token, TOKEN);
});

test("usuario o contraseña incorrectos", async () => {
  await assert.rejects(abrirAcceso(acceso, "Matías", "otra frase larga"), /incorrectos/);
  await assert.rejects(abrirAcceso(acceso, "Nadie", "mate con tostadas"), /incorrectos/);
  await assert.rejects(abrirAcceso(acceso, "__proto__", "x"), /incorrectos/);
  await assert.rejects(abrirAcceso({}, "Matías", "mate con tostadas"), /incorrectos/);
});

test("una entrada copiada a otro nombre no sirve", async () => {
  const trucho = structuredClone(acceso);
  trucho.usuarios.push({ ...trucho.usuarios[0], clave: "intruso", nombre: "Intruso" });
  await assert.rejects(abrirAcceso(trucho, "Intruso", "mate con tostadas"), /incorrectos/);
});

test("iteraciones fuera de rango se rechazan", async () => {
  const debil = structuredClone(acceso);
  debil.usuarios[0].iteraciones = 1;
  await assert.rejects(abrirAcceso(debil, "Matías", "mate con tostadas"), /dañado/);
});

test("cambiar el token no obliga a cambiar contraseñas; sumar y quitar personas", async () => {
  const copia = structuredClone(acceso);
  const { claveDeDatos } = await abrirAcceso(copia, "Matías", "mate con tostadas");
  await cambiarToken(copia, claveDeDatos, OTRO_TOKEN);
  assert.equal((await abrirAcceso(copia, "Sofi", "otra frase larga")).token, OTRO_TOKEN);
  // cuándo vence, sin volver a cargarlo
  anotarVencimiento(copia, "2027-03-01");
  assert.equal(copia.token_vence, "2027-03-01");
  assert.throws(() => anotarVencimiento(copia, "2027-02-30"), /Revisá la fecha/);
  assert.equal((await abrirAcceso(copia, "Sofi", "otra frase larga")).token, OTRO_TOKEN);

  await agregarUsuario(copia, claveDeDatos, "Abuela", "la contraseña de la abuela");
  assert.equal((await abrirAcceso(copia, "abuela", "la contraseña de la abuela")).token, OTRO_TOKEN);
  await assert.rejects(agregarUsuario(copia, claveDeDatos, "SOFI", "una frase cualquiera"), /Ya hay una persona/);

  quitarUsuario(copia, "sofi");
  await assert.rejects(abrirAcceso(copia, "Sofi", "otra frase larga"), /incorrectos/);
});

test("validaciones de nombre, contraseña y token", () => {
  assert.equal(validarNombreUsuario(" Matías  "), "Matías");
  assert.throws(() => validarNombreUsuario("<script>"), /solo puede tener/);
  assert.throws(() => validarContrasenia("corta"), /al menos 10/);
  assert.throws(() => validarContrasenia("mate con tostadas", "mate con tostada"), /no coinciden/);
  assert.equal(validarToken(` ${TOKEN} `), TOKEN);
  assert.throws(() => validarToken("hola"), /token/);
  assert.throws(() => validarToken(`${TOKEN}<`), /token/);
});

test("la primera persona administra; cambiar la contraseña no le quita el rol", async () => {
  assert.ok(esAdministrador(acceso, "matias"));
  assert.ok(!esAdministrador(acceso, "sofi"));
  const copia = structuredClone(acceso);
  const { claveDeDatos } = await abrirAcceso(copia, "Matías", "mate con tostadas");
  await cambiarContrasenia(copia, claveDeDatos, "matias", "otra frase distinta");
  assert.ok(esAdministrador(copia, "matias"));
  assert.deepEqual(copia.usuarios.map((u) => u.clave), ["matias", "sofi"], "no cambia el orden");
  await assert.rejects(abrirAcceso(copia, "Matías", "mate con tostadas"), /incorrectos/);
  assert.equal((await abrirAcceso(copia, "Matías", "otra frase distinta")).token, TOKEN);
  await assert.rejects(cambiarContrasenia(copia, claveDeDatos, "nadie", "otra frase distinta"), /ya no está/);
});

test("sin el rol en el archivo, no administra nadie", () => {
  const sinRol = structuredClone(acceso);
  for (const usuario of sinRol.usuarios) delete usuario.admin;
  assert.equal(administrador(sinRol), null);
  assert.ok(!esAdministrador(sinRol, "matias"));
  assert.ok(!esAdministrador(null, "matias"));
});

test("cada persona tiene su perfil (el de su nombre si no se elige otro)", async () => {
  const { crearAcceso, abrirAcceso } = await import("../docs/js/cifrado.js");
  const acceso = await crearAcceso({
    token: "github_pat_" + "a".repeat(40),
    repoDatos: "matias/jacaranda-datos",
    repoSitio: "matias/jacaranda",
    usuarios: [
      { nombre: "Matías", contrasenia: "una frase bastante larga" },
      { nombre: "Cami", contrasenia: "otra frase bastante larga", perfil: "camila" },
    ],
  });
  assert.equal((await abrirAcceso(acceso, "matias", "una frase bastante larga")).usuario.perfil, "matias");
  assert.equal((await abrirAcceso(acceso, "Cami", "otra frase bastante larga")).usuario.perfil, "camila");
});

test("la sesión guardada en esta compu no deja ver el token", async () => {
  const { abrirSesion, cifrarSesion } = await import("../docs/js/sesion.js");
  const clave = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const sesion = { token: "github_pat_ESTO_NO_SE_VE", nombre: "Matías", clave: "matias", perfil: "matias", repoDatos: "a/b", repoSitio: "a/c" };
  const guardada = await cifrarSesion(clave, sesion);
  assert.equal(guardada.v, 2);
  assert.doesNotMatch(JSON.stringify(guardada), /github_pat|Matías/);
  assert.deepEqual(await abrirSesion(clave, guardada), sesion);
  // con otra clave, o tocada, no se abre
  const otra = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  assert.equal(await abrirSesion(otra, guardada), null);
  assert.equal(await abrirSesion(clave, { ...guardada, c: guardada.c.replace(/^./, (c) => (c === "A" ? "B" : "A")) }), null);
});
