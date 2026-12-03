// node cdp-arranque.mjs <targetId> <prefijo-salida>   (Node >= 22: WebSocket global)
// Spike 17: comprueba que el menú principal llega por el camino real
// (InitVfs -> Init -> InitGraphics -> InitPs) sin replay ninguno, y que
// sigue respondiendo al ratón: hover sobre «Credits», click que abre la
// página hija, y «Close» que la desapila.
//
// Deriva del driver del spike 16 (cdp-pregame.mjs). La diferencia está en
// el log que se espera: ya no hay "GUI page loaded" emitido por el arnés,
// sino "SPIKE: InitGraphics() done", que es el motor el que ha abierto la
// página por su cuenta.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike17";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

// Coordenadas dentro del canvas de 1024x768, heredadas del spike 16.
const CREDITS = { x: 188, y: 350 };
const CLOSE = { x: 884, y: 713 };
// btnOK del splash: el diálogo es size="50%-340 50%-230 50%+340 50%+230"
// (680x460 centrado) y el botón "18 100%-45 50%-5 100%-17" dentro de él.
const SPLASH_OK = { x: 348, y: 583 };

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

// fromIndex evita que una espera se resuelva con una línea anterior: la pila
// de páginas sube y baja varias veces, así que "depth is now 2" aparece más
// de una vez y cada espera tiene que mirar solo lo que llegó después.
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

    console.log("esperando el arranque real…");
    console.log(await waitForLog("SPIKE: Init() done", 240000));
    console.log(await waitForLog("SPIKE: InitGraphics() done", 240000));
    await waitForLog("SPIKE: first CRenderer frame presented", 60000).catch(() => {});
    await sleep(2500);

    const rect = JSON.parse((await send("Runtime.evaluate", {
      expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
      returnByValue: true })).result.value);
    origin = { x: rect.x, y: rect.y };
    const canvas = { x: rect.x, y: rect.y, width: 1024, height: 768 };

    // El arranque real pasa isStartup=true a la página, así que
    // SplashscreenHandler.js abre page_splashscreen.xml en el primer tick
    // del menú: la primera página hija la pide el mod, no el arnés.
    console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 60000));
    await sleep(2000);
    await shot(`${prefix}-splash.png`, canvas);

    // Cerrar el splash con su btnOK devuelve el menú a la cima de la pila.
    let mark = logs.length;
    await mouse("mouseMoved", SPLASH_OK);
    await sleep(400);
    await mouse("mousePressed", SPLASH_OK, { button: "left", clickCount: 1, buttons: 1 });
    await sleep(120);
    await mouse("mouseReleased", SPLASH_OK, { button: "left", clickCount: 1 });
    console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));
    await sleep(1500);

    await shot(`${prefix}-menu.png`, canvas);

    // Hover: el item debe reaccionar antes de aceptar el click.
    await mouse("mouseMoved", CREDITS);
    await sleep(700);
    await shot(`${prefix}-hover.png`, canvas);

    // Click: abre la página hija.
    mark = logs.length;
    await mouse("mousePressed", CREDITS, { button: "left", clickCount: 1, buttons: 1 });
    await sleep(120);
    await mouse("mouseReleased", CREDITS, { button: "left", clickCount: 1 });
    console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 30000, mark));
    await sleep(2000);
    await shot(`${prefix}-child.png`, canvas);

    // Cerrar la hija: la pila vuelve a 1 y el menú queda operativo.
    mark = logs.length;
    await mouse("mouseMoved", CLOSE);
    await sleep(400);
    await mouse("mousePressed", CLOSE, { button: "left", clickCount: 1, buttons: 1 });
    await sleep(120);
    await mouse("mouseReleased", CLOSE, { button: "left", clickCount: 1 });
    console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));
    await sleep(1500);
    await mouse("mouseMoved", { x: 620, y: 300 });
    await sleep(800);
    await shot(`${prefix}-closed.png`, canvas);

    console.log("--- logs SPIKE ---");
    for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.log(l);
    console.log("--- errores del motor ---");
    for (const l of logs.filter(l => l.includes("ERROR:") || l.includes("Aborted")))
      console.log(l);
    console.log("--- texturas que faltan ---");
    for (const l of logs.filter(l => l.includes("CCacheLoader failed") && l.includes("/ui/")))
      console.log(l);
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    console.error("--- últimos logs ---");
    for (const l of logs.slice(-40)) console.error(l);
    process.exit(1);
  }
};
