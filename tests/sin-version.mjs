// Gancho de Node (lo registra ganchos.mjs): un archivo propio con "?v=…" es el mismo archivo.
export async function resolve(especificador, contexto, siguiente) {
  const r = await siguiente(especificador, contexto);
  if (r.url.startsWith("file:") && r.url.includes("?v=")) return { ...r, url: r.url.split("?")[0] };
  return r;
}
