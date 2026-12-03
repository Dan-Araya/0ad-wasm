// node cdp-click.mjs <targetId> <prefijo-salida>   (Node >= 22: WebSocket global)
// Spike 16, fase E: espera al menú principal, captura, hace hover y click
// sobre el item «Credits» y comprueba que la pila de páginas del CGUIManager
// crece — Engine.OpenChildPage("page_credits.xml") desde el JS del mod.
// Estructura del driver del spike 13 (Input.dispatchMouseEvent).
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike16";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

// Coordenadas del item «Credits» dentro del canvas de 1024x768, leídas de la
// captura de la fase D: el texto está centrado en (188, 350).
const CREDITS = { x: 188, y: 350 };
// Botón «Close» de page_credits.xml, esquina inferior derecha del diálogo.
const CLOSE = { x: 884, y: 713 };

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

let origin = { x: 0, y: 0 };
async function shot(name, clip) {
  const r = await send("Page.captureScreenshot",
    { clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  fs.writeFileSync(name, Buffer.from(r.data, "base64"));
  console.log(`captura: ${name}`);
}

async function mouse(type, pt, extra = {}) {
  await send("Input.dispatchMouseEvent", {
    type, x: origin.x + pt.x, y: origin.y + pt.y,
    button: extra.button || "none", clickCount: extra.clickCount || 0,
    buttons: extra.buttons || 0,
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");

    console.log("esperando el menú principal…");
    console.log(await waitForLog("SPIKE: GUI page loaded", 240000));
    await waitForLog("SPIKE: first CRenderer frame presented", 60000).catch(() => {});
    await sleep(2500);

    const rect = JSON.parse((await send("Runtime.evaluate", {
      expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
      returnByValue: true })).result.value);
    origin = { x: rect.x, y: rect.y };
    const canvas = { x: rect.x, y: rect.y, width: 1024, height: 768 };

    await shot(`${prefix}-menu.png`, canvas);

    // Hover: el item debe reaccionar antes de aceptar el click.
    await mouse("mouseMoved", CREDITS);
    await sleep(700);
    await shot(`${prefix}-hover.png`, canvas);
    await shot(`${prefix}-hover-item.png`,
      { x: rect.x + 78, y: rect.y + 336, width: 224, height: 30 });

    // Click.
    await mouse("mousePressed", CREDITS, { button: "left", clickCount: 1, buttons: 1 });
    await sleep(120);
    await mouse("mouseReleased", CREDITS, { button: "left", clickCount: 1 });

    const depth = await waitForLog("SPIKE: GUI page stack depth is now 2", 30000);
    console.log(depth);
    await sleep(2000);
    await shot(`${prefix}-child.png`, canvas);

    // Cerrar la página hija: el botón «Close» de page_credits.xml resuelve
    // su promesa y el CGUIManager desapila. La pila debe volver a 1 y el
    // menú quedar otra vez visible y operativo.
    await mouse("mouseMoved", CLOSE);
    await sleep(400);
    await mouse("mousePressed", CLOSE, { button: "left", clickCount: 1, buttons: 1 });
    await sleep(120);
    await mouse("mouseReleased", CLOSE, { button: "left", clickCount: 1 });
    console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000));
    await sleep(2000);
    await shot(`${prefix}-closed.png`, canvas);

    // El tooltip del item pulsado sigue dibujado: mientras la hija estaba
    // encima, CGUIManager::HandleEvent solo alimentaba a top(), así que el
    // m_MousePos de la página del menú quedó congelado sobre «Credits» —
    // pero TickObjects sí la tickeaba, y su GUITooltip siguió en ST_SHOWING.
    // Un movimiento de ratón lo resuelve, que es lo que ocurre siempre con
    // una persona delante.
    await mouse("mouseMoved", { x: 620, y: 300 });
    await sleep(800);
    await shot(`${prefix}-settled.png`, canvas);

    console.log("--- logs SPIKE ---");
    for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.log(l);
    console.log("--- texturas que faltan ---");
    for (const l of logs.filter(l => l.includes("CCacheLoader failed") && l.includes("/ui/")))
      console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    console.error("--- últimos logs ---");
    for (const l of logs.slice(-30)) console.error(l);
    process.exit(1);
  }
};
