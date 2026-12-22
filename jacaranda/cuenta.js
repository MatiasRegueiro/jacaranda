/* Jacarandá: la cuenta de Zonaprop en la PC de la búsqueda (lo usa jacaranda/zonaprop.py, en Chrome).

   - clave(): arma el par de claves de la PC (RSA-OAEP, 2048 bits, SHA-256). La pública va a la página, que cifra
     con ella el email y la contraseña (docs/js/cifrado.js, cifrarParaLaPC); la privada queda guardada en la PC.
   - abrir(privada, cifrado): descifra lo que mandó la página. El cifrado es { v, k, iv, c } en base64: una clave
     AES-GCM al azar (k, cifrada con la clave pública) y los datos cifrados con ella (c).
   - entrar(email, contraseña): entra a la cuenta como el formulario de Zonaprop (en una página de Zonaprop).

   Se usa la criptografía del navegador (crypto.subtle): Python no la trae. */
globalThis.__JZ = {
  b64: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
  txt: buf => btoa(Array.from(new Uint8Array(buf), b => String.fromCharCode(b)).join('')),

  async clave() {
    const par = await crypto.subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['encrypt', 'decrypt']);
    const publica = await crypto.subtle.exportKey('jwk', par.publicKey);
    return { publica, privada: this.txt(await crypto.subtle.exportKey('pkcs8', par.privateKey)) };
  },

  async abrir(privada, cifrado) {
    const key = await crypto.subtle.importKey('pkcs8', this.b64(privada), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    const m = JSON.parse(new TextDecoder().decode(this.b64(cifrado)));
    if (m.v !== 1) throw new Error('formato desconocido');
    const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, this.b64(m.k));
    const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const datos = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.b64(m.iv) }, aes, this.b64(m.c));
    return JSON.parse(new TextDecoder().decode(datos));
  },

  // Responde { estado: 'ok' } si entró; 'rechazada' si Zonaprop no aceptó los datos (o pidió una verificación),
  // con sus mensajes; 'error' si no respondió.
  async entrar(email, password) {
    const body = new URLSearchParams({ email, password, recordarme: 'true', homeSeeker: 'true', urlActual: location.origin });
    let r;
    try {
      r = await (await fetch('/login_login.ajax', {
        method: 'POST', body, credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      })).json();
    } catch (e) {
      return { estado: 'error', error: String(e && e.message || e).slice(0, 100) };
    }
    if (r && r.status && r.status.status === 200) {
      if (r.contenido && r.contenido.result) return { estado: 'ok' };
      const errores = r.contenido && r.contenido.validation && r.contenido.validation.errores;
      const textos = (Array.isArray(errores) ? errores : Object.values(errores || {}))
        .map(e => (typeof e === 'string' ? e : e && (e.mensaje || e.message || e.descripcion)) || '').filter(Boolean);
      return { estado: 'rechazada', error: textos.join(' ').slice(0, 160) };
    }
    return { estado: 'error', error: `respuesta ${r && r.status ? r.status.status : 'desconocida'}` };
  },
};
