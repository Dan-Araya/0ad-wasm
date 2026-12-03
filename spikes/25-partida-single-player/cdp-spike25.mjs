// Spike 25 — partida iniciada desde «Single-player», por el camino del mod.
//
//   node cdp-spike25.mjs <targetId> <directorio-de-salida>
//
// El motor arranca con `-gamesetup -session-gui` y **no** crea ninguna
// partida: se queda en el menú principal real. Todo lo que sigue lo decide el
// mod `public`:
//
//   MainMenuItems.js  «Single-player» → «Matches» → page_gamesetup.xml
//   StartGameButton   → GameSettings.launchGame → Engine.StartGame(attribs, 1)
//   page_loading.xml  → el motor drena PS::Loader → CGame::ReallyStartGame
//   loading.js        reallyStartGame → page_session.xml
//
// El arnés sólo hace gestos y comprueba. Las dos lecciones del spike 24B se
// respetan: las coordenadas son píxeles SDL medidos contra el rect del canvas
// en cada clic, y todo clic lleva su `mouseMoved` delante porque el port SDL2
// entrega la última posición conocida del ratón, no la del evento de botón.
import fs from "node:fs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike25";

// Menú principal a 1024x768 (spike 16) y submenú desplegado a su derecha.
const SPLASH_OK = { x: 355, y: 583 };
const SINGLE_PLAYER = { x: 188, y: 222 };
const MATCHES = { x: 425, y: 222 };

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

async function canvasRect() {
	return JSON.parse((await send("Runtime.evaluate", {
		expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
		returnByValue: true })).result.value);
}

async function shot(name) {
	const rect = await canvasRect();
	const r = await send("Page.captureScreenshot", {
		clip: { x: rect.x, y: rect.y, width: 1024, height: 768, scale: 1 },
		captureBeyondViewport: true });
	fs.writeFileSync(name, Buffer.from(r.data, "base64"));
	console.log(`captura: ${name}`);
}

// El rect se relee en cada gesto: la maquetación mueve el canvas cuando
// aparece la barra de desplazamiento, y con ella el origen del espacio SDL.
async function mouse(type, pt, extra = {}) {
	const rect = await canvasRect();
	await send("Input.dispatchMouseEvent", {
		type, x: rect.x + pt.x, y: rect.y + pt.y,
		button: extra.button || "none", clickCount: extra.clickCount || 0,
		buttons: extra.buttons || 0,
	});
}

async function click(pt, button = "left") {
	await mouse("mouseMoved", pt);
	await sleep(250);
	await mouse("mousePressed", pt, { button, clickCount: 1, buttons: button === "left" ? 1 : 2 });
	await sleep(120);
	await mouse("mouseReleased", pt, { button, clickCount: 1 });
	await sleep(400);
}

ws.onopen = async () => {
	const evidence = { stages: [] };
	try {
		fs.mkdirSync(outDir, { recursive: true });
		await send("Runtime.enable");
		await send("Page.enable");

		console.log("esperando el menú principal…");
		console.log(await waitForLog("SPIKE: gamesetup mode", 300000));
		console.log(await waitForLog("SPIKE: first native CRenderer frame presented", 180000));
		await sleep(3000);

		// 0. El arranque real abre page_splashscreen.xml encima del menú.
		await click(SPLASH_OK);
		await sleep(1200);
		await shot(`${outDir}/spike25-menu.png`);

		// 1. «Single-player» → «Matches». Nada de esto lo decide C++: es
		//    MainMenuItems.js pidiendo page_gamesetup.xml al CGUIManager.
		await click(SINGLE_PLAYER);
		await sleep(1200);
		await click(MATCHES);
		console.log("esperando page_gamesetup.xml…");
		const ready = await waitForLog("SPIKE: gamesetup page ready", 180000);
		console.log(ready);
		await sleep(2500);
		await shot(`${outDir}/spike25-gamesetup.png`);

		// 2. «Start Game!». Sus coordenadas salen de la propia página: el
		//    objeto GUI sabe dónde está, así que no hay ningún píxel congelado
		//    que la maquetación pueda desmentir.
		const setup = JSON.parse(ready.slice(ready.indexOf("{")));
		const start = {
			x: Math.round((setup.left + setup.right) / 2),
			y: Math.round((setup.top + setup.bottom) / 2),
		};
		evidence.stages.push({ stage: "gamesetup", ...setup, startPixel: start });
		console.log(`mapa ${setup.map} (${setup.mapType}), ${setup.players} jugadores, civs ${setup.civs}`);
		console.log(`pulsando «Start Game!» en el píxel SDL ${start.x},${start.y}`);
		await click(start);

		console.log("esperando el arranque de la partida…");
		console.log(await waitForLog("SPIKE: live match started", 300000));
		await sleep(8000);
		await shot(`${outDir}/spike25-session.png`);
		evidence.stages.push({ stage: "session", startedLog: logs.find(
			l => l.includes("SPIKE: live match started")) });

		// 3. Seleccionar. El píxel no está congelado ni se mide una sola vez:
		//    la partida corre en tiempo real desde que arranca, así que la
		//    unidad camina. El motor publica su proyección cada medio segundo
		//    y el arnés pulsa siempre la última, reintentando si falla.
		await waitForLog("SPIKE: live match unit", 120000);
		let unit, entity, list = "";
		for (let attempt = 1; attempt <= 8 && !list; ++attempt) {
			const projection = logs.filter(l => l.includes("SPIKE: live match unit")).at(-1);
			const match = projection.match(/unit (\d+) .*projects to (-?\d+) (-?\d+)/);
			entity = Number(match[1]);
			unit = { x: Number(match[2]), y: Number(match[3]) };
			console.log(`intento ${attempt}: entidad ${entity} en el píxel SDL ${unit.x},${unit.y}`);
			await click(unit);
			await sleep(600);
			const selected = logs.filter(
				l => l.includes("SPIKE: session selection is now [")).at(-1);
			if (selected)
				list = selected.slice(selected.indexOf("[") + 1, selected.indexOf("]"));
		}
		if (!list)
			throw new Error("ningún clic sobre la proyección seleccionó una entidad");
		console.log(`selección por gesto: [${list}]`);
		await shot(`${outDir}/spike25-selected.png`);
		evidence.stages.push({ stage: "selection", entity, pixel: unit, list });

		// 4. Ordenar. El destino es terreno visible a la derecha de la unidad;
		//    el mod decide qué acción es (determineAction → unit_actions.js) y
		//    la envía con Engine.PostNetworkCommand.
		const destination = { x: unit.x + 150, y: unit.y + 60 };
		console.log(`orden al píxel SDL ${destination.x},${destination.y}`);
		await click(destination, "right");
		const ordered = await waitForLog("SPIKE: session command accepted", 30000);
		console.log(ordered);
		await sleep(4000);
		await shot(`${outDir}/spike25-ordered.png`);
		evidence.stages.push({ stage: "order", log: ordered,
			action: logs.filter(l => l.includes("SPIKE: session action from the mod")).at(-1) });

		fs.writeFileSync(`${outDir}/spike25-evidence.json`, JSON.stringify({
			...evidence,
			logsSpike: logs.filter(l => l.startsWith("SPIKE:")),
			errores: logs.filter(l => /ERROR|error:|FATAL|assert/i.test(l)).slice(-100),
		}, null, "\t"));
		console.log(`escrito ${outDir}/spike25-evidence.json`);
		console.log("--- logs SPIKE ---");
		for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.log(l);
		console.log("SPIKE 25 BROWSER GATE OK");
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		try { await shot(`${outDir}/spike25-fallo.png`); } catch { /* la página puede haber muerto */ }
		try {
			fs.writeFileSync(`${outDir}/spike25-fallo.json`, JSON.stringify({
				logs, error: err.message }, null, "\t"));
		} catch { /* nada que hacer */ }
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-60)) console.error(l);
		process.exit(1);
	}
};
