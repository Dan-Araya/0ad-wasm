// Spike 20, fase B — carga de assets por HTTP en lugar de --preload-file.
//
// Va como --pre-js del build visual. Sustituye al bundle: antes de que
// arranque main(), trae del servidor solo los archivos que la fase A midio
// que el motor lee de verdad (asset-index.json) y los escribe en MEMFS.
//
// Por que este modelo y no un backend VFS que hable HTTP en cada Load():
// la fase A conto 9.058 FS.stat frente a 330 lecturas en el arranque del
// menu (25.321 en el replay). Con la red detras de cada operacion mandarian
// los metadatos, no los bytes. Aqui los metadatos son locales desde el
// primer momento y la red solo mueve contenido, una vez por archivo.
//
// La segunda visita no toca el servidor: cada respuesta queda en Cache
// Storage, que es el sitio para cientos de MB (IDBFS queda para la config
// del usuario, que es lo que persiste el spike 18).

const SPIKE20_CACHE = "0ad-assets-v1";
const SPIKE20_CONCURRENCIA = 12;

Module["preRun"] ??= [];
Module["preRun"].push(() => {
  addRunDependency("spike20-assets");

  const stats = { red: 0, cache: 0, archivos: 0, fallos: [] };
  const t0 = performance.now();

  // Un fetch que consulta Cache Storage primero. Devuelve el ArrayBuffer y
  // anota de donde salio, que es la medida que interesa en la fase B.
  async function traer(cache, url) {
    if (cache) {
      const hit = await cache.match(url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        stats.cache += buf.byteLength;
        return buf;
      }
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`${resp.status} ${url}`);
    if (cache) await cache.put(url, resp.clone());
    const buf = await resp.arrayBuffer();
    stats.red += buf.byteLength;
    return buf;
  }

  // Cada segmento se codifica por separado: las rutas del mod llevan
  // espacios y acentos, y un encodeURI del conjunto dejaria pasar '#'.
  const url = (base, ruta) =>
    base + "/" + ruta.split("/").filter(Boolean).map(encodeURIComponent).join("/");

  async function descargar(indice, lista) {
    let siguiente = 0;
    const cache = self.caches ? await caches.open(SPIKE20_CACHE) : null;
    if (!cache) console.warn("SPIKE20: sin Cache Storage; cada carga ira a la red");

    async function trabajador() {
      while (siguiente < lista.length) {
        const entrada = lista[siguiente++];
        try {
          const buf = await traer(cache, url(indice.base, entrada.path));
          FS.writeFile(entrada.path, new Uint8Array(buf));
          stats.archivos++;
        } catch (e) {
          // No abortar: un archivo ausente se comporta como hoy se comporta
          // una textura sin .cached.dds — el motor registra el fallo y sigue.
          stats.fallos.push(`${entrada.path}: ${e.message}`);
        }
      }
    }
    await Promise.all(Array.from({ length: SPIKE20_CONCURRENCIA }, trabajador));
  }

  (async () => {
    try {
      const indice = await (await fetch("asset-index.json")).json();
      // Los directorios van antes que cualquier escritura: el VFS los
      // enumera al montar y un mount sobre un directorio inexistente
      // cambiaria el arbol que ve el motor.
      for (const d of indice.dirs) try { FS.mkdirTree(d); } catch (e) { /* ya existe */ }

      await descargar(indice, indice.arranque);

      const ms = (performance.now() - t0).toFixed(0);
      const mb = n => (n / 1048576).toFixed(2);
      console.log(`SPIKE20: assets listos en ${ms} ms — ${stats.archivos} archivos, ` +
                  `${mb(stats.red)} MB de red, ${mb(stats.cache)} MB de cache`);
      if (stats.fallos.length)
        console.warn(`SPIKE20: ${stats.fallos.length} fallos: ${stats.fallos.slice(0, 5).join("; ")}`);

      // Lo dejamos accesible para el driver: es la evidencia de la fase B.
      Module["spike20Stats"] = { ...stats, ms: +ms,
                                 diferidos: indice.diferidos, base: indice.base };
    } catch (e) {
      console.error("SPIKE20: fallo cargando los assets:", e.message);
      Module["spike20Stats"] = { error: e.message };
    } finally {
      removeRunDependency("spike20-assets");
    }
  })();
});
