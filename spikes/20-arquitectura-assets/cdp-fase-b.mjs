// node cdp-fase-b.mjs <targetId> <prefijo-salida>   (Node >= 22: WebSocket global)
// Spike 20, fase B: mide lo que cuesta arrancar con los assets servidos por
// HTTP, y comprueba que la segunda visita no vuelve a pedirlos.
//
// Dos cargas sobre el mismo perfil:
//   1. cache limpia  -> todo por red (es el numero que sustituye a los 110 MB)
//   2. recarga       -> los assets salen de Cache Storage, la red se queda
//                       en el .wasm y el .js, que los cachea el navegador
//
// De cada una saca los bytes que Chrome cuenta en el cable (Network.*), lo
// que el cargador cree haber traido (Module.spike20Stats) y una captura del
// menu, que es la prueba de que el resultado visible es el mismo.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike20b";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];
let red = { bytes: 0, peticiones: 0, porTipo: new Map() };

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function waitForLog(substr, timeoutMs, fromIndex = 0) {
  const hit = logs.slice(fromIndex).find(l => l.includes(substr));
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`TIMEOUT esperando log: ${substr}`)), timeoutMs);
    logWaiters.push({ substr, resolve: v => { clearTimeout(t); resolve(v); } });
  });
}

const urlPorPeticion = new Map();

ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  } else if (m.method === "Runtime.consoleAPICalled") {
    const text = (m.params.args || []).map(a => a.value).join(" ");
    logs.push(text);
    logWaiters = logWaiters.filter(w => {
      if (text.includes(w.substr)) { w.resolve(text); return false; }
      return true;
    });
  } else if (m.method === "Network.requestWillBeSent") {
    urlPorPeticion.set(m.params.requestId, m.params.request.url);
  } else if (m.method === "Network.loadingFinished") {
    // encodedDataLength = lo que de verdad viajo, cabeceras incluidas.
    const url = urlPorPeticion.get(m.params.requestId) || "?";
    const n = m.params.encodedDataLength || 0;
    red.bytes += n;
    red.peticiones++;
    const clave = url.includes("/assets/") ? "assets"
                : url.endsWith(".wasm") ? "wasm"
                : url.endsWith(".js") ? "js"
                : url.endsWith(".json") ? "indice" : "otros";
    red.porTipo.set(clave, (red.porTipo.get(clave) || 0) + n);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const mb = n => (n / 1048576).toFixed(2);

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails.text));
  return r.result.value;
}

async function shot(name) {
  const rect = JSON.parse(await evaluate(
    "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
  const r = await send("Page.captureScreenshot", {
    clip: { x: rect.x, y: rect.y, width: 1024, height: 768, scale: 1 },
    captureBeyondViewport: true });
  fs.writeFileSync(name, Buffer.from(r.data, "base64"));
  console.log(`captura: ${name}`);
}

// Una carga completa: recarga, espera al menu y devuelve lo medido.
async function carga(etiqueta, limpiarCache) {
  red = { bytes: 0, peticiones: 0, porTipo: new Map() };
  logs.length = 0;
  if (limpiarCache) {
    await send("Network.clearBrowserCache");
    await evaluate("caches.delete('0ad-assets-v1')");
  }
  const t0 = Date.now();
  await send("Page.reload", { ignoreCache: false });
  await sleep(1200);
  await send("Runtime.enable");

  await waitForLog("SPIKE20: assets listos", 180000);
  await waitForLog("SPIKE: InitGraphics() done", 180000);
  await waitForLog("SPIKE: first CRenderer frame presented", 90000).catch(() => {});
  const ms = Date.now() - t0;
  await sleep(2500);

  const stats = await evaluate("JSON.stringify(Module.spike20Stats)").then(JSON.parse);
  console.log(`\n=== ${etiqueta} ===`);
  console.log(`  red total        : ${mb(red.bytes)} MB en ${red.peticiones} peticiones`);
  for (const [k, v] of [...red.porTipo].sort((a, b) => b[1] - a[1]))
    console.log(`    ${k.padEnd(8)} ${mb(v)} MB`);
  console.log(`  cargador         : ${stats.archivos} archivos, ` +
              `${mb(stats.red)} MB de red, ${mb(stats.cache)} MB de Cache Storage (${stats.ms} ms)`);
  console.log(`  hasta el 1er frame: ${(ms / 1000).toFixed(1)} s`);
  return { etiqueta, red: red.bytes, peticiones: red.peticiones, stats, ms };
}

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Network.enable");

    const primera = await carga("primera visita (cache limpia)", true);
    await shot(`${prefix}-primera.png`);

    const segunda = await carga("segunda visita (Cache Storage)", false);
    await shot(`${prefix}-segunda.png`);

    // Bytes exactos del build anterior, en bytes: 95.133.347 (.data) +
    // 15.148.450 (.wasm). Comparar en la misma unidad que Network.* mide.
    const ANTES = 95133347 + 15148450;
    console.log("\n=== comparacion ===");
    console.log(`  antes (bundle --preload-file): ${mb(ANTES)} MiB  (.data + .wasm)`);
    console.log(`  primera visita               : ${mb(primera.red)} MiB`);
    console.log(`  segunda visita               : ${segunda.red} bytes en ${segunda.peticiones} peticiones`);
    console.log(`  reduccion primera visita     : ${(100 * (1 - primera.red / ANTES)).toFixed(1)} %`);

    fs.writeFileSync(`${prefix}-medidas.json`,
      JSON.stringify({ primera, segunda }, null, 2));
    console.log(`medidas: ${prefix}-medidas.json`);

    console.log("\n--- errores del motor ---");
    for (const l of logs.filter(l => l.includes("ERROR:") || l.includes("Aborted")).slice(0, 10))
      console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    for (const l of logs.slice(-30)) console.error(l);
    process.exit(1);
  }
};
