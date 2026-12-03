// node cdp-manifiesto.mjs <targetId> <prefijo-salida> [modo]   (Node >= 22: WebSocket global)
// Spike 20, fase A: recoge el manifiesto de accesos a archivos del arranque.
//
// No prueba capacidad nueva: mide. Conduce el mismo camino del spike 17
// (arranque real -> splash -> menú) sobre `index-trace.html`, marca las fases
// en la secuencia del hook de FS y vuelca un resumen compacto a JSON.
//
// modo: "menu" (por defecto) o "replay". En "replay" no hay splash ni ratón,
// solo se espera a que el replay avance para medir la carga del terreno.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike20";
const modo = process.argv[4] || "menu";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

// Coordenadas heredadas del spike 17 (canvas de 1024x768).
const SPLASH_OK = { x: 348, y: 583 };
const CREDITS = { x: 188, y: 350 };
const CLOSE = { x: 884, y: 713 };

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

// fromIndex evita que una espera se resuelva con una línea anterior (spike 17).
function waitForLog(substr, timeoutMs, fromIndex = 0) {
  const hit = logs.slice(fromIndex).find(l => l.includes(substr));
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`TIMEOUT esperando log: ${substr}`)), timeoutMs);
    logWaiters.push({ substr, resolve: v => { clearTimeout(t); resolve(v); } });
  });
}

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
  } else if (m.method === "Runtime.exceptionThrown") {
    logs.push("JS-EXCEPTION: " + JSON.stringify(m.params.exceptionDetails.text));
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function evaluate(expression, returnByValue = true) {
  const r = await send("Runtime.evaluate", { expression, returnByValue, awaitPromise: true });
  if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails.text));
  return r.result.value;
}

// Marca una frontera de fase dentro de la misma secuencia que los opens.
async function fase(nombre) {
  await evaluate(`window.__fsTrace.mark(${JSON.stringify("FASE:" + nombre)}), 0`);
  console.log(`fase marcada: ${nombre}`);
}

let origin = { x: 0, y: 0 };
async function mouse(type, pt, extra = {}) {
  await send("Input.dispatchMouseEvent", {
    type, x: origin.x + pt.x, y: origin.y + pt.y,
    button: extra.button || "none", clickCount: extra.clickCount || 0,
    buttons: extra.buttons || 0,
  });
}

async function click(pt) {
  await mouse("mouseMoved", pt);
  await sleep(400);
  await mouse("mousePressed", pt, { button: "left", clickCount: 1, buttons: 1 });
  await sleep(120);
  await mouse("mouseReleased", pt, { button: "left", clickCount: 1 });
}

// El resumen se construye en la página: devolver los ~cientos de miles de
// eventos por CDP es innecesario, porque para un manifiesto de prefetch solo
// importa en qué fase se abre cada archivo por primera vez.
//
// Las fronteras de fase salen del log del propio motor, no de marcas del
// driver: el arranque entero ocurre antes de que el driver pueda conectar,
// así que las marcas útiles son las que el harness ya registra en `append`.
const RESUMEN = `(() => {
  const REGLAS = [
    [/^0 A\\.D\\. WASM - visual spike entry/, "A-initvfs-mods"],
    [/SPIKE: ICU common data initialized/,   "B-init-l10n"],
    [/SPIKE: Init\\(\\) done/,                 "C-initgraphics"],
    [/SPIKE: InitGraphics\\(\\) done/,         "D-gui-primer-frame"],
  ];
  const d = window.__fsTrace.dump();
  const first = new Map();          // ruta -> { seq, t, fase }
  const marks = [];
  let faseActual = "0-preload";
  for (const ev of d.events) {
    if (ev.op === "mark") {
      if (ev.path.startsWith("FASE:")) faseActual = ev.path.slice(5);
      else for (const [re, nombre] of REGLAS)
        if (re.test(ev.path)) { faseActual = nombre; break; }
      marks.push({ seq: ev.seq, t: ev.t, text: ev.path });
      continue;
    }
    // Solo las lecturas cuentan como acceso: 'openw' es el --preload-file
    // volcando el bundle en MEMFS.
    if (ev.op === 'open' && !first.has(ev.path))
      first.set(ev.path, { seq: ev.seq, t: ev.t, fase: faseActual });
  }
  return JSON.stringify({
    modo: ${JSON.stringify(modo)},
    stats: d.stats,
    truncatedLog: d.truncatedLog,
    totalEventos: d.events.length,
    dirs: d.dirs,
    marks,
    files: d.files.map(f => {
      // fase "nunca-leido": está en el bundle pero el motor no lo abrió en
      // ningún momento de este recorrido. Es la medida directa de cuánto del
      // --preload-file sobra para llegar al menú.
      const o = first.get(f.path) || { seq: -1, t: -1, fase: "nunca-leido" };
      return { path: f.path, size: f.size, opens: f.opens, writes: f.writes,
               bytesRead: f.bytesRead, firstSeq: o.seq, firstT: o.t, fase: o.fase };
    }),
  });
})()`;

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");

    // Recargar desde cero: la página pudo arrancar antes de que el driver
    // conectara, y entonces el trace no cubriría el arranque completo.
    console.log(`modo: ${modo}; recargando para medir desde el primer open…`);
    logs.length = 0;
    await send("Page.reload", { ignoreCache: false });
    await sleep(1500);
    await send("Runtime.enable");

    console.log(await waitForLog("SPIKE: Init() done", 300000));
    console.log(await waitForLog("SPIKE: InitGraphics() done", 300000));
    await waitForLog("SPIKE: first CRenderer frame presented", 90000).catch(() => {});
    await sleep(2500);

    if (modo === "replay") {
      // Sin GUI ni ratón: lo que interesa es el arte que pide el terreno.
      await fase("replay-turnos");
      await waitForLog("Turn 20", 300000).catch(() => console.log("(sin Turn 20)"));
      await sleep(3000);
      await fase("replay-estable");
      await sleep(2000);
    } else {
      const rect = JSON.parse(await evaluate(
        "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
      origin = { x: rect.x, y: rect.y };

      // isStartup=true: el mod abre page_splashscreen.xml en el primer tick.
      await waitForLog("SPIKE: GUI page stack depth is now 2", 90000).catch(() => {});
      await sleep(2000);
      await fase("splash-abierto");

      let mark = logs.length;
      await click(SPLASH_OK);
      await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark).catch(() => {});
      await sleep(1500);
      await fase("menu-estable");

      // Navegar a una página hija: mide lo que cuesta abrir contenido nuevo
      // cuando el menú ya está en pie (el caso que un prefetch debe cubrir).
      mark = logs.length;
      await click(CREDITS);
      await waitForLog("SPIKE: GUI page stack depth is now 2", 30000, mark).catch(() => {});
      await sleep(2000);
      await fase("pagina-hija");

      mark = logs.length;
      await click(CLOSE);
      await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark).catch(() => {});
      await sleep(1500);
      await fase("fin");
    }

    const json = await evaluate(RESUMEN);
    const out = `${prefix}-manifiesto-${modo}.json`;
    fs.writeFileSync(out, json);
    const resumen = JSON.parse(json);
    console.log(`manifiesto: ${out}`);
    console.log(`  archivos distintos abiertos: ${resumen.files.length}`);
    console.log(`  eventos de open: ${resumen.totalEventos}`);
    console.log(`  FS.stat totales: ${resumen.stats}`);
    console.log(`  directorios enumerados: ${resumen.dirs.length}`);

    const porFase = new Map();
    for (const f of resumen.files) {
      const e = porFase.get(f.fase) || { n: 0, bytes: 0 };
      e.n++; e.bytes += Math.max(0, f.size);
      porFase.set(f.fase, e);
    }
    console.log("--- por fase (primera apertura) ---");
    for (const [fase, e] of porFase)
      console.log(`  ${fase.padEnd(18)} ${String(e.n).padStart(6)} archivos  ${(e.bytes / 1048576).toFixed(1)} MB`);

    console.log("--- errores del motor ---");
    for (const l of logs.filter(l => l.includes("ERROR:") || l.includes("Aborted")).slice(0, 20))
      console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    console.error("--- últimos logs ---");
    for (const l of logs.slice(-40)) console.error(l);
    process.exit(1);
  }
};
