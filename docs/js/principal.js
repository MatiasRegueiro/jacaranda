// Arranque: entrar con usuario y contraseña y, recién entonces, abrir
// Jacarandá (app.js espera a `Jacaranda.listo`).

import { mostrarAcceso, mostrarConfiguracion } from "./acceso.js";
import { usuariosDe } from "./cifrado.js";
import { Cuenta } from "./cuenta.js";
import { Datos } from "./datos.js";
import { ErrorDeToken, GitHub } from "./github.js";
import { cerrarSesion, guardarSesion, leerAccesoPublicado, leerAviso, leerSesion } from "./sesion.js";

let arrancar;
const Jacaranda = {
  listo: new Promise((resolver) => {
    arrancar = resolver;
  }),
};
window.Jacaranda = Jacaranda;

function entrar(sesion) {
  guardarSesion(sesion);
  const github = new GitHub(sesion.token);
  const datos = new Datos({ github, repoDatos: sesion.repoDatos });
  Object.assign(Jacaranda, {
    sesion,
    datos,
    cuenta: new Cuenta({ sesion, github, datos }),
    /** Nombre del perfil de quien entró (entre los perfiles guardados). */
    perfilPropio: (perfiles) => perfiles.find((p) => p.clave === sesion.perfil)?.name,
  });
  // Si quien administra cambia el token, se sigue con el nuevo sin volver a entrar.
  addEventListener("jacaranda:token", (e) => {
    sesion.token = e.detail;
    guardarSesion(sesion);
    location.reload();
  });
  // Un error al guardar (por ejemplo, el token venció) se avisa una vez.
  addEventListener("jacaranda:error-guardado", (e) => {
    const error = e.detail;
    const texto =
      error instanceof ErrorDeToken
        ? "No se pudieron guardar los cambios: GitHub rechazó el token. Quien administra tiene que cargar uno nuevo."
        : `No se pudieron guardar los cambios: ${error?.message || "sin conexión"}. Se reintenta con el próximo cambio.`;
    globalThis.toast?.(texto, 8000);
  });
  document.getElementById("app").hidden = false;
  arrancar();
}

function mostrarFalla(texto) {
  const puerta = document.getElementById("puerta");
  puerta.hidden = false;
  puerta.replaceChildren();
  const p = document.createElement("p");
  p.className = "puerta-panel puerta-error";
  p.textContent = texto;
  puerta.append(p);
}

async function iniciar() {
  // No se deja usar dentro de otra página (así nadie la "disfraza").
  if (window.top !== window.self) {
    mostrarFalla("Jacarandá no se puede abrir dentro de otra página.");
    return;
  }
  let acceso;
  try {
    acceso = await leerAccesoPublicado();
  } catch (error) {
    mostrarFalla(`No se pudo abrir Jacarandá: ${error.message} Probá recargar la página.`);
    return;
  }
  if (!usuariosDe(acceso).length) {
    mostrarConfiguracion(entrar);
    return;
  }
  const sesion = leerSesion();
  if (sesion) {
    // Si a la persona la borraron, se le cierra la sesión.
    if (usuariosDe(acceso).some((u) => u.clave === sesion.clave)) {
      entrar(sesion);
      return;
    }
    cerrarSesion("Tu usuario ya no está en Jacarandá.");
  }
  mostrarAcceso(acceso, entrar, leerAviso());
}

iniciar();
