/* Jacarandá: achicar las fotos de los favoritos para el PDF (lo usa jacaranda/fotos.py, en Chrome).

   Corre en una página del mismo servidor que la foto: los portales no dejan leer sus fotos desde otro sitio (se ven,
   pero no se pueden guardar en un PDF). */
globalThis.__JF = {
  // La foto como JPEG, de hasta «lado» píxeles, en base64, con su huella: si dos fotos tienen casi la misma, es la
  // misma foto en dos avisos. { error } si no está.
  async foto({ url, lado, calidad }) {
    const r = await fetch(url, { credentials: 'omit' });
    if (!r.ok) return { error: `HTTP ${r.status}` };
    const img = await createImageBitmap(await r.blob());
    const k = Math.min(1, lado / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const dibujo = (ancho, alto) => {
      const ctx = new OffscreenCanvas(ancho, alto).getContext('2d');
      ctx.fillStyle = '#fff';  // (un JPEG no tiene partes transparentes)
      ctx.fillRect(0, 0, ancho, alto);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, ancho, alto);
      return ctx;
    };
    const jpg = new Uint8Array(await (await dibujo(w, h).canvas.convertToBlob({ type: 'image/jpeg', quality: calidad })).arrayBuffer());
    // la huella: en 9 × 8 puntos, si cada uno es más claro que el de al lado (64 bits)
    const px = dibujo(9, 8).getImageData(0, 0, 9, 8).data;
    const luz = i => px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114;
    let huella = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) huella += luz(y * 9 + x) > luz(y * 9 + x + 1) ? '1' : '0';
    return { w, h, huella, jpg: btoa(Array.from(jpg, b => String.fromCharCode(b)).join('')) };
  },
};
