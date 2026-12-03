// Spike 25, fase A — reconocimiento del cierre de `page_gamesetup.xml`.
//
//   node cdp-fase-a.mjs <targetId> <directorio-de-salida> [x,y de «Matches»]
//
// Arranca el visual con `index-faltantes.html` (el detector de assets ausentes
// del spike 20: envuelve FS.stat/lstat/open/readdir y anota todo ENOENT),
// espera el menú principal, despliega «Single-player», pulsa «Matches» y
// vuelca la lista de rutas que el motor pidió y el índice HTTP no trajo.
//
// No escribe nada en el árbol servido ni toca el motor: es una medición.
// El resultado —`spike25-faltantes.json`— es la entrada de la decisión de
// alcance del spike, no un artefacto de build.
import fs from "node:fs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike25";
const matchesArg = process.argv[4];

// El arranque real abre `page_splashscreen.xml` encima del menú (pila a 2);
// su botón «Aceptar» la desapila. Medido a 1024x768.
const SPLASH_OK = { x: 355, y: 583 };
// Menú principal a 1024x768, medido en el spike 16.
const SINGLE_PLAYER = { x: 188, y: 222 };
// El submenú se despliega a la derecha del panel (columna 305..545) con su
// primer botón alineado con el item que lo abrió: «Matches» queda a la altura
// de «Single-player». Sobreescribible por línea de comandos.
const MATCHES = matchesArg
	? { x: Number(matchesArg.split(",")[0]), y: Number(matchesArg.split(",")[1]) }
	: { x: 425, y: 222 };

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

let origin = { x: 0, y: 0 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

// Lección del spike 24B: el port SDL2 entrega la última posición conocida del
// ratón, no la del evento de botón. Todo clic lleva su mouseMoved delante.
async function click(pt) {
	await mouse("mouseMoved", pt);
	await sleep(250);
	await mouse("mousePressed", pt, { button: "left", clickCount: 1, buttons: 1 });
	await sleep(120);
	await mouse("mouseReleased", pt, { button: "left", clickCount: 1 });
}

async function faltantes() {
	const r = await send("Runtime.evaluate", {
		expression: "JSON.stringify([...window.__spike20Faltantes.entries()])",
		returnByValue: true,
	});
	return JSON.parse(r.result.value);
}

ws.onopen = async () => {
	try {
		fs.mkdirSync(outDir, { recursive: true });
		await send("Runtime.enable");
		await send("Page.enable");

		console.log("esperando el menú principal…");
		console.log(await waitForLog("SPIKE: InitGraphics() done", 300000));
		console.log(await waitForLog("SPIKE: first native CRenderer frame presented", 120000));
		await sleep(3000);

		const rect = JSON.parse((await send("Runtime.evaluate", {
			expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
			returnByValue: true })).result.value);
		origin = { x: rect.x, y: rect.y };
		const canvas = { x: rect.x, y: rect.y, width: 1024, height: 768 };

		// 0. Desapilar el splashscreen de bienvenida.
		await shot(`${outDir}/spike25-splash.png`, canvas);
		await click(SPLASH_OK);
		await sleep(1500);

		const baseline = await faltantes();
		console.log(`línea base del menú: ${baseline.length} rutas ausentes`);
		await shot(`${outDir}/spike25-menu.png`, canvas);

		// 1. Desplegar el submenú «Single-player».
		await click(SINGLE_PLAYER);
		await sleep(1500);
		await shot(`${outDir}/spike25-submenu.png`, canvas);

		// 2. «Matches» → Engine.OpenChildPage no; el menú cierra la página y
		//    abre page_gamesetup.xml como página raíz (closePageCallback con
		//    Engine.openRequest).
		await click(MATCHES);
		await sleep(12000);
		await shot(`${outDir}/spike25-gamesetup.png`, canvas);

		const after = await faltantes();
		const nuevos = after.filter(([p]) => !baseline.some(([q]) => q === p));
		console.log(`tras «Matches»: ${after.length} rutas ausentes (${nuevos.length} nuevas)`);

		fs.writeFileSync(`${outDir}/spike25-faltantes.json`, JSON.stringify({
			baselineMenu: baseline.map(([path, hits]) => ({ path, hits })),
			trasMatches: after.map(([path, hits]) => ({ path, hits })),
			nuevas: nuevos.map(([path, hits]) => ({ path, hits })),
			logsSpike: logs.filter(l => l.startsWith("SPIKE:")),
			errores: logs.filter(l => /ERROR|error:|Failed|failed|assert/i.test(l)).slice(-120),
		}, null, "\t"));
		console.log(`escrito ${outDir}/spike25-faltantes.json`);

		console.log("--- primeras 40 rutas nuevas ---");
		for (const [p, n] of nuevos.slice(0, 40)) console.log(`  ${n}x ${p}`);
		console.log("--- logs SPIKE ---");
		for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.log(l);
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		try {
			const parcial = await faltantes();
			fs.mkdirSync(outDir, { recursive: true });
			fs.writeFileSync(`${outDir}/spike25-faltantes-parcial.json`,
				JSON.stringify(parcial.map(([path, hits]) => ({ path, hits })), null, "\t"));
			console.error(`volcado parcial: ${parcial.length} rutas`);
		} catch { /* la página puede haber muerto */ }
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-40)) console.error(l);
		process.exit(1);
	}
};
