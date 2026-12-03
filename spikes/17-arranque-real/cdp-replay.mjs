// node cdp-replay.mjs <targetId> <prefijo-salida>   (Node >= 22: WebSocket global)
// Spike 17: comprueba que -replay sigue haciendo lo que hacía hasta el spike
// 16 — reproducir commands.txt dibujando su terreno — ahora que el arranque
// pasa por InitVfs/Init/InitGraphics y el menú es lo que sale por defecto.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike17-replay";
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
  } else if (m.method === "Runtime.exceptionThrown") {
    logs.push("JS-EXCEPTION: " + JSON.stringify(m.params.exceptionDetails.text));
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");

    console.log("esperando el arranque y la partida del replay…");
    console.log(await waitForLog("SPIKE: InitGraphics() done", 240000));
    console.log(await waitForLog("Game started; terrain is available", 300000));
    await waitForLog("SPIKE: first CRenderer frame presented", 60000).catch(() => {});
    await sleep(4000);

    const rect = JSON.parse((await send("Runtime.evaluate", {
      expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
      returnByValue: true })).result.value);
    const canvas = { x: rect.x, y: rect.y, width: 1024, height: 768 };

    const r = await send("Page.captureScreenshot",
      { clip: { ...canvas, scale: 1 }, captureBeyondViewport: true });
    fs.writeFileSync(`${prefix}-terreno.png`, Buffer.from(r.data, "base64"));
    console.log(`captura: ${prefix}-terreno.png`);

    // Dejar avanzar el replay para comprobar que la simulación sigue viva
    // con el GUI real por encima.
    console.log(await waitForLog("Turn 50 done", 300000));

    console.log("--- logs SPIKE ---");
    for (const l of logs.filter(l => l.startsWith("SPIKE:") || l.startsWith("Turn ") ||
      l.startsWith("Game started") || l.startsWith("Replay complete"))) console.log(l);
    console.log("--- errores del motor ---");
    for (const l of logs.filter(l => l.includes("ERROR:") || l.includes("Aborted")))
      console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    console.error("--- últimos logs ---");
    for (const l of logs.slice(-40)) console.error(l);
    process.exit(1);
  }
};
