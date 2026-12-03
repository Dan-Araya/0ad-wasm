// node cdp-l10n.mjs <targetId> <salida.png>   (Node >= 22: WebSocket global)
// Spike ICU/L10n: espera a que L10n se inicialice y a que la página GUI esté
// renderizada, y captura el canvas. Estructura del driver del spike 13.
import fs from "node:fs";

const targetId = process.argv[2];
const outPng = process.argv[3] || "/tmp/spike14.png";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function waitForLog(substr, timeoutMs) {
  const hit = logs.find(l => l.includes(substr));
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
  }
};

async function shot(name, clip) {
  const r = await send("Page.captureScreenshot",
    { clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  fs.writeFileSync(name, Buffer.from(r.data, "base64"));
  console.log(`captura: ${name}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");

    console.log("esperando L10n…");
    console.log(await waitForLog("SPIKE: L10n initialized", 180000));
    console.log(await waitForLog("SPIKE: GUI page loaded", 60000));
    console.log(await waitForLog("SPIKE: mbButton1 caption", 60000));
    await waitForLog("SPIKE: first CRenderer frame presented", 60000).catch(() => {});
    await sleep(1500);

    const rect = JSON.parse((await send("Runtime.evaluate", {
      expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
      returnByValue: true })).result.value);
    const clip = { x: rect.x, y: rect.y, width: 1024, height: 768 };
    await shot(outPng, clip);

    // Recorte del botón: mbButton1 = (320,438)-(704,466) en el canvas.
    await shot(outPng.replace(/\.png$/, "-btn.png"),
      { x: rect.x + 300, y: rect.y + 425, width: 420, height: 50 });

    console.log("--- logs SPIKE ---");
    for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    console.error("--- logs recibidos ---");
    for (const l of logs.slice(-40)) console.error(l);
    process.exit(1);
  }
};
