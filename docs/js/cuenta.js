// Ajustes → Tu cuenta: cambiar la contraseña y salir. Quien administra
// además ve a todas las personas, puede sumarlas o borrarlas (con sus
// perfiles) y cambiar el token de GitHub; a las demás esas opciones no
// les aparecen.

import {
  abrirAcceso,
  administrador,
  agregarUsuario,
  anotarVencimiento,
  cambiarContrasenia,
  cambiarToken,
  esAdministrador,
  nombreVisible,
  perfilDe,
  quitarUsuario,
  usuariosDe,
  validarContrasenia,
  validarNombreUsuario,
  validarToken,
  validarVencimiento,
} from "./cifrado.js?v=bb6e68049d";
import { GitHub } from "./github.js?v=f30ac7fcc7";
import { guardarAcceso, leerAcceso } from "./sesion.js?v=0b85e418c3";
import { claveDeArchivo } from "./texto.js?v=2353b9d319";

// Los avisos y las preguntas de la página (comun.js)
const preguntar = (...a) => globalThis.preguntar(...a);

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const CAMPO_CLAVE = (id, texto, autocompletar = "current-password") =>
  `<label for="${id}">${texto}</label><input id="${id}" type="password" autocomplete="${autocompletar}" maxlength="200">`;

export class Cuenta {
  #sesion;
  #github;
  #datos;
  #caja = null;

  constructor({ sesion, github, datos }) {
    this.#sesion = sesion;
    this.#github = github;
    this.#datos = datos;
  }

  /** Dibuja la sección en `caja` (dentro de Ajustes) y lee las personas. */
  mostrar(caja) {
    if (!caja) return;
    this.#caja = caja;
    const s = this.#sesion;
    caja.innerHTML = `
      <h2>Tu cuenta</h2>
      <p class="hint">Entraste como <b>${esc(s.nombre)}</b>${s.admin ? " y administrás Jacarandá" : ""}.</p>
      <p class="cuenta-msg" role="status" hidden></p>
      <div class="row-btns"><button class="ghost small" data-cuenta="clave">Cambiar mi contraseña</button><button class="ghost small" data-cuenta="salir">Salir</button></div>
      <form class="cuenta-form" id="ctaFormClave" hidden novalidate>
        ${CAMPO_CLAVE("ctaActual", "Contraseña actual")}
        ${CAMPO_CLAVE("ctaNueva", "Contraseña nueva", "new-password")}
        ${CAMPO_CLAVE("ctaRepetir", "Repetila", "new-password")}
        <button class="primary small" type="submit">Cambiar la contraseña</button>
      </form>
      <div id="ctaAdmin" hidden>
        <h3>Personas</h3>
        <ul class="personas" id="ctaPersonas"><li class="hint">Cargando…</li></ul>
        <details class="more-b">
          <summary>Sumar a una persona</summary>
          <form class="cuenta-form" id="ctaFormPersona" novalidate>
            <label for="ctaPersonaNombre">Nombre</label><input id="ctaPersonaNombre" autocomplete="off" maxlength="30">
            ${CAMPO_CLAVE("ctaPersonaClave", "Su contraseña (mínimo 10 caracteres)", "new-password")}
            <label for="ctaPersonaPerfil">Perfil</label><select id="ctaPersonaPerfil"></select>
            ${CAMPO_CLAVE("ctaPersonaMia", "Tu contraseña, para confirmar")}
            <button class="primary small" type="submit">Sumar</button>
          </form>
        </details>
        <h3>Token de GitHub</h3>
        <p class="hint" id="ctaVence"></p>
        <form class="cuenta-form" id="ctaFormVence" novalidate hidden>
          <label for="ctaVenceEl">¿Cuándo vence?</label><input id="ctaVenceEl" type="date">
          <p class="hint">Lo dice GitHub en <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">tu lista de tokens</a>, al lado del nombre.</p>
          <button class="primary small" type="submit">Anotar la fecha</button>
        </form>
        <p class="hint">Para cambiarlo, creá uno nuevo (paso 1 de la guía del repositorio jacaranda), con vencimiento de 90 días, y pegalo acá con la fecha en que vence. Las contraseñas de todos siguen igual.</p>
        <details class="more-b">
          <summary>Cambiar el token</summary>
          <form class="cuenta-form" id="ctaFormToken" novalidate>
            <label for="ctaToken">Token nuevo</label><input id="ctaToken" type="password" autocomplete="off" spellcheck="false" maxlength="255">
            <label for="ctaTokenVence">Vence el</label><input id="ctaTokenVence" type="date">
            ${CAMPO_CLAVE("ctaTokenMia", "Tu contraseña")}
            <button class="primary small" type="submit">Guardar el token</button>
          </form>
        </details>
      </div>`;
    caja.addEventListener("click", (e) => this.#clic(e));
    caja.addEventListener("submit", (e) => {
      e.preventDefault();
      const tareas = {
        ctaFormClave: () => this.#cambiarContrasenia(),
        ctaFormPersona: () => this.#sumarPersona(),
        ctaFormToken: () => this.#cambiarToken(),
        ctaFormVence: () => this.#anotarVencimiento(),
      };
      const tarea = tareas[e.target.id];
      if (tarea) this.#trabajar(e.target.querySelector('button[type="submit"]'), tarea, e.target);
    });
    this.#cargarPersonas();
  }

  #clic(e) {
    const boton = e.target.closest("[data-cuenta]");
    if (!boton) return;
    const accion = boton.dataset.cuenta;
    if (accion === "salir") {
      globalThis.salir(); // (encabezado.js: guarda lo pendiente, borra la sesión y vuelve a la portada)
    } else if (accion === "clave") {
      const form = this.#caja.querySelector("#ctaFormClave");
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector("input").focus();
    } else if (accion === "borrar-persona") {
      this.#trabajar(boton, () => this.#borrarPersona(boton.dataset.clave));
    } else if (accion === "borrar-perfil") {
      this.#trabajar(boton, () => this.#borrarPerfilSuelto(boton.dataset.perfil, boton.dataset.nombre));
    }
  }

  async #trabajar(boton, tarea, formulario = null) {
    this.#mensaje("");
    if (boton) boton.disabled = true;
    try {
      const listo = await tarea();
      if (listo) {
        this.#mensaje(listo);
        formulario?.reset();
      }
    } catch (error) {
      this.#mensaje(error.message, true);
    } finally {
      if (boton) boton.disabled = false;
    }
  }

  #mensaje(texto, error = false) {
    const caja = this.#caja?.querySelector(".cuenta-msg");
    if (!caja) return;
    caja.textContent = texto;
    caja.hidden = !texto;
    caja.classList.toggle("error", error);
  }

  /** Lee acceso.json al día: si administra, muestra las personas y los perfiles. */
  async #cargarPersonas() {
    let acceso;
    let perfiles;
    try {
      [{ acceso }, perfiles] = await Promise.all([
        leerAcceso(this.#github, this.#sesion.repoSitio),
        this.#datos.perfiles(),
      ]);
    } catch (error) {
      this.#mensaje(`No se pudo leer la lista de personas: ${error.message}`, true);
      return;
    }
    const admin = esAdministrador(acceso, this.#sesion.clave);
    this.#sesion.admin = admin;
    const zona = this.#caja?.querySelector("#ctaAdmin");
    if (!zona) return;
    zona.hidden = !admin;
    if (!admin) return;
    const claveAdmin = administrador(acceso)?.clave;
    const nombreDePerfil = new Map(perfiles.map((p) => [p.clave, p.nombre]));
    const usados = new Set();
    const filas = usuariosDe(acceso).map((u) => {
      const perfil = perfilDe(u);
      usados.add(perfil);
      const notas = [u.clave === this.#sesion.clave ? "vos" : "", u.clave === claveAdmin ? "administra" : ""].filter(Boolean);
      const borrar =
        u.clave === this.#sesion.clave
          ? ""
          : `<button class="link danger-link" data-cuenta="borrar-persona" data-clave="${esc(u.clave)}">Borrar</button>`;
      return `<li><b>${esc(nombreVisible(u))}</b>${notas.length ? ` <span class="dim">(${notas.join(", ")})</span>` : ""}
        <span class="dim">perfil ${esc(nombreDePerfil.get(perfil) || "sin crear")}</span>${borrar}</li>`;
    });
    const sueltos = perfiles.filter((p) => !usados.has(p.clave));
    for (const p of sueltos) {
      filas.push(`<li><span class="dim">Perfil sin persona:</span> <b>${esc(p.nombre)}</b>
        <button class="link danger-link" data-cuenta="borrar-perfil" data-perfil="${esc(p.clave)}" data-nombre="${esc(p.nombre)}">Borrar el perfil</button></li>`);
    }
    zona.querySelector("#ctaPersonas").innerHTML = filas.join("");
    const vence = typeof acceso.token_vence === "string" ? acceso.token_vence : "";
    zona.querySelector("#ctaVence").textContent = vence
      ? `El token vence el ${vence.split("-").reverse().join("/")}. Jacarandá avisa dos semanas antes.`
      : "No está anotada la fecha en que vence el token, así que Jacarandá no puede avisar antes. Si no vence nunca, conviene cambiarlo por uno que venza: si se filtra, serviría para siempre.";
    zona.querySelector("#ctaFormVence").hidden = !!vence;
    const lista = zona.querySelector("#ctaPersonaPerfil");
    lista.replaceChildren(new Option("Uno nuevo, con su nombre", ""));
    for (const p of sueltos) lista.add(new Option(`${p.nombre} (sin persona)`, p.clave));
  }

  /**
   * Lee acceso.json, comprueba la contraseña (y, si hace falta, que sea
   * quien administra) y aplica `cambio`.
   */
  async #modificarAcceso({ contrasenia, cambio, mensaje, soloAdmin, github = this.#github }) {
    const { acceso, sha } = await leerAcceso(github, this.#sesion.repoSitio);
    if (soloAdmin && !esAdministrador(acceso, this.#sesion.clave)) {
      throw new Error(`Solo ${nombreVisible(administrador(acceso))} puede hacer esto.`);
    }
    const { claveDeDatos } = await abrirAcceso(acceso, this.#sesion.clave, contrasenia);
    await cambio(acceso, claveDeDatos);
    await guardarAcceso(github, this.#sesion.repoSitio, acceso, sha, mensaje);
  }

  #valor(id) {
    return this.#caja.querySelector(`#${id}`).value;
  }

  async #cambiarContrasenia() {
    const nueva = validarContrasenia(this.#valor("ctaNueva"), this.#valor("ctaRepetir"));
    await this.#modificarAcceso({
      contrasenia: this.#valor("ctaActual"),
      cambio: (acceso, claveDeDatos) => cambiarContrasenia(acceso, claveDeDatos, this.#sesion.clave, nueva),
      mensaje: `Cambio de contraseña de ${this.#sesion.nombre}`,
    });
    this.#caja.querySelector("#ctaFormClave").hidden = true;
    return "Listo: la próxima vez entrá con la contraseña nueva.";
  }

  async #sumarPersona() {
    const nombre = validarNombreUsuario(this.#valor("ctaPersonaNombre"));
    const clave = validarContrasenia(this.#valor("ctaPersonaClave"));
    const perfil = this.#valor("ctaPersonaPerfil") || claveDeArchivo(nombre);
    await this.#modificarAcceso({
      contrasenia: this.#valor("ctaPersonaMia"),
      cambio: async (acceso, claveDeDatos) => {
        await agregarUsuario(acceso, claveDeDatos, nombre, clave, { perfil });
        await this.#datos.crearPerfil(nombre, 99, perfil);
      },
      mensaje: `${this.#sesion.nombre} sumó a ${nombre}`,
      soloAdmin: true,
    });
    await this.#cargarPersonas();
    return `Listo: ${nombre} ya puede entrar (puede tardar un par de minutos en funcionar).`;
  }

  async #borrarPersona(clave) {
    const { acceso, sha } = await leerAcceso(this.#github, this.#sesion.repoSitio);
    if (!esAdministrador(acceso, this.#sesion.clave)) {
      throw new Error(`Solo ${nombreVisible(administrador(acceso))} puede borrar personas.`);
    }
    const usuario = usuariosDe(acceso).find((u) => u.clave === clave);
    if (!usuario) return "";
    const nombre = nombreVisible(usuario);
    const seguro = await preguntar(
      `¿Borrar a ${nombre}? No va a poder volver a entrar (si tiene Jacarandá abierto, se le cierra la próxima vez que lo abra). ` +
        "También se borra su perfil, con sus filtros, favoritos y notas.",
      { si: "Borrar", peligro: true },
    );
    if (!seguro) return "";
    quitarUsuario(acceso, clave);
    await guardarAcceso(this.#github, this.#sesion.repoSitio, acceso, sha, `${this.#sesion.nombre} borró a ${nombre}`);
    const perfil = perfilDe(usuario);
    if (perfil && !usuariosDe(acceso).some((u) => perfilDe(u) === perfil)) await this.#datos.borrarPerfil(perfil);
    await this.#cargarPersonas();
    return `Listo: se borró a ${nombre}. Para cortarle el acceso del todo, cambiá también el token.`;
  }

  async #borrarPerfilSuelto(perfil, nombre) {
    if (!(await preguntar(`¿Borrar el perfil «${nombre}», con sus filtros, favoritos y notas?`, { si: "Borrar", peligro: true }))) return "";
    await this.#datos.borrarPerfil(perfil);
    await this.#cargarPersonas();
    return `Listo: se borró el perfil «${nombre}».`;
  }

  async #anotarVencimiento() {
    const vence = validarVencimiento(this.#valor("ctaVenceEl"));
    if (!vence) throw new Error("Elegí la fecha en que vence.");
    const { acceso, sha } = await leerAcceso(this.#github, this.#sesion.repoSitio);
    if (!esAdministrador(acceso, this.#sesion.clave)) throw new Error(`Solo ${nombreVisible(administrador(acceso))} puede hacer esto.`);
    anotarVencimiento(acceso, vence);
    await guardarAcceso(this.#github, this.#sesion.repoSitio, acceso, sha, "Fecha en que vence el token");
    await this.#cargarPersonas();
    return "Listo: Jacarandá avisa dos semanas antes.";
  }

  async #cambiarToken() {
    const token = validarToken(this.#valor("ctaToken"));
    const vence = validarVencimiento(this.#valor("ctaTokenVence"));
    // Se usa el token nuevo para todo: el viejo puede haber vencido.
    await this.#modificarAcceso({
      contrasenia: this.#valor("ctaTokenMia"),
      cambio: (acceso, claveDeDatos) => cambiarToken(acceso, claveDeDatos, token, vence),
      mensaje: "Token de GitHub reemplazado",
      soloAdmin: true,
      github: new GitHub(token),
    });
    dispatchEvent(new CustomEvent("jacaranda:token", { detail: token }));
    return "Listo: se guardó el token nuevo.";
  }
}
