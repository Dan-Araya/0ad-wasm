// Spike 27, fase 0 — el inventario del cierre OBSERVADO.
//
//   node cdp-spike27.mjs <targetId> <directorio-de-salida>
//
// Recorre las cuatro escenas que el port ya sabe recorrer —menú principal,
// configuración de partida, sesión y resumen— con el motor arrancado en modo
// `-asset-probe`, y recoge lo único que ningún cierre declarado puede dar: la
// lista de rutas que el VFS no encontró de verdad, dicha por el propio motor,
// escena a escena.
//
// El recorrido es el del spike 26 sin la segunda partida, que aquí no aporta
// nada: lo que se mide son escenas, y la segunda visita a una escena ya
// visitada no añade rutas nuevas (la sonda deduplica por escena).
//
// Por qué el motor y no una lista escrita a mano: los spikes 25 y 26
// tropezaron dos veces con el mismo punto ciego. El 25 no veía los directorios
// que el JS lee por nombre; el 26 no veía page_msgbox.xml, que se abre con
// Engine.OpenChildPage desde una cadena de JavaScript. En ambos casos el
// síntoma fue una línea de CCacheLoader perdida entre cientos.
//
// Salida:
//   spike27-cierre-observado.json  el inventario, agrupado por escena y tipo
//   spike27-<escena>.png           una captura por escena, como estaba
import fs from "node:fs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike27";
// Con --go el mismo recorrido deja de ser un inventario y pasa a ser la puerta:
// exige que no quede ni una ruta ausente de las que significan que algo falta.
// Es la misma herramienta porque es la misma medida; lo único que cambia es que
// el resultado se exige en vez de anotarse.
const exigirCero = process.argv.includes("--go");

// El alcance del spike son las cuatro escenas que el port recorre, y con --go se
// exige cero en todas menos en una. La excepción es `loading`, y está aquí con
// su motivo escrito para que sea una reserva y no un olvido: lo que le falta son
// familias que el motor SORTEA —un tip de 103 y las variantes de actor que elige
// por `frequency`—, así que cerrarlas exige servir sus directorios enteros: 713
// peticiones más, que dejarían el perfil en 4.796 y cruzarían el umbral de
// ~4.500 fijado de antemano. Cuarenta y seis MB de imágenes para las que se ven
// tres segundos es justo lo que este proyecto lleva seis spikes sin hacer:
// servir el catálogo del que sale la escena en vez del cierre de la escena.
const ESCENAS_DE_RESERVA = ["loading"];

// Los mismos tres píxeles fijos del spike 25/26: el menú principal no publica
// la caja de sus entradas. Todo lo demás lo sitúa la página.
const SPLASH_OK = { x: 355, y: 583 };
const SINGLE_PLAYER = { x: 188, y: 222 };
const MATCHES = { x: 425, y: 222 };

const ws = new WebSocket(`ws://127.0.0.1:9333/devtools/page/${targetId}`);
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

function waitForLog(substr, timeoutMs, startIndex = 0) {
	const hit = logs.slice(startIndex).find(l => l.includes(substr));
	if (hit) return Promise.resolve(hit);
	return new Promise((resolve, reject) => {
		const t = setTimeout(
			() => reject(new Error(`TIMEOUT esperando log: ${substr}`)), timeoutMs);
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

function lastExitReport() {
	const index = logs.findLastIndex(l => l.includes("SPIKE: exit path buttons"));
	if (index < 0)
		return { index, buttons: [] };
	const line = logs[index];
	return { index, buttons: JSON.parse(line.slice(line.indexOf("["))) };
}

function findButton(buttons, wanted) {
	if (wanted.name)
		return buttons.find(b => b.name === wanted.name);
	return buttons.find(b => b.caption === wanted.caption) ||
		buttons.find(b => b.caption.includes(wanted.caption));
}

function onScreen(button) {
	return button.x >= 0 && button.x < 1024 && button.y >= 0 && button.y < 768;
}

// Pulsa el botón que la página dice tener, exigiendo que esté dentro del
// lienzo y que el reporte que lo sitúa siga siendo el último un momento
// después (spike 26: el panel del menú de sesión baja durante varios frames).
async function pressButton(wanted, description, timeoutMs = 60000) {
	const label = wanted.name || wanted.caption;
	const deadline = Date.now() + timeoutMs;
	let stable = -1;
	while (Date.now() < deadline) {
		const { index, buttons } = lastExitReport();
		const button = findButton(buttons, wanted);
		if (button && onScreen(button)) {
			if (stable === index) {
				console.log(`pulsando «${button.caption || label}» (${description}) ` +
					`en el píxel SDL ${button.x},${button.y}`);
				await click(button);
				return { ...button, siblings: buttons };
			}
			stable = index;
		} else
			stable = -1;
		await sleep(1500);
	}
	throw new Error(`la página nunca publicó un botón «${label}» pulsable (${description})`);
}

// El volcado del cierre observado. Sólo el arnés sabe cuándo ha terminado de
// mirar una escena, así que el motor no lo publica solo: se le pide.
//
// Lo que devuelve no son las rutas que fallaron alguna vez sino las que SIGUEN
// ausentes ahora, porque los grupos de assets llegan por HTTP mientras el juego
// ya corre y un primer intento fallido dice «todavía no» tan a menudo como dice
// «no servido».
//
// Vuelve como valor de retorno y no por el log: son más de mil rutas, y el
// espejo de consola de index.html las escribiría una a una en el DOM.
let ultimoInventario = [];

async function dumpMissing(label) {
	const from = logs.length;
	const result = await send("Runtime.evaluate", {
		expression: "Module.ccall('WasmDumpMissingAssets', 'string', [], [])",
		returnByValue: true });
	ultimoInventario = JSON.parse(result.result.value);
	const done = await waitForLog("SPIKE: missing dump complete", 60000, from);
	console.log(`[${label}] ${done}`);
	return done;
}

// El inventario es acumulativo: el último volcado ya trae todo lo que sigue
// ausente, escena a escena.
function buildInventory() {
	const confirmed = new Map();
	for (const entry of ultimoInventario) {
		const [scene, kind, ...rest] = entry.split("|");
		const path = rest.join("|");
		if (!confirmed.has(scene)) confirmed.set(scene, new Map());
		const byKind = confirmed.get(scene);
		if (!byKind.has(kind)) byKind.set(kind, new Set());
		byKind.get(kind).add(path);
	}

	const escenas = {};
	for (const [scene, byKind] of confirmed) {
		escenas[scene] = {};
		for (const [kind, paths] of byKind)
			escenas[scene][kind] = [...paths].sort();
	}
	return escenas;
}

// El criterio del GO de este spike, medido y no opinado: las líneas de error
// que el motor emite cuando una textura o un XML se quedan sin fuente y sin
// caché. Es la línea exacta en la que un panel se vuelve magenta.
function cacheFailures() {
	const paths = new Set();
	for (const line of logs) {
		const m = line.match(/CCacheLoader failed to find archived or source file for: "([^"]+)"/);
		if (m) paths.add(m[1]);
	}
	return [...paths].sort();
}

ws.onopen = async () => {
	const evidence = { escenas: [] };
	try {
		fs.mkdirSync(outDir, { recursive: true });
		await send("Runtime.enable");
		await send("Page.enable");
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui&arg=-asset-probe",
		});

		console.log("esperando el menú principal…");
		console.log(await waitForLog("SPIKE: asset probe on", 300000));
		console.log(await waitForLog("SPIKE: gamesetup mode", 300000));
		console.log(await waitForLog("SPIKE: first native CRenderer frame presented", 180000));
		await sleep(4000);

		// 1. Menú principal. El splashscreen se cierra antes de la captura: es
		//    una página más y su arte cuenta, pero la escena que interesa es la
		//    que queda debajo.
		await click(SPLASH_OK);
		await sleep(2500);
		await shot(`${outDir}/spike27-menu-principal.png`);
		evidence.escenas.push({ escena: "pregame", dump: await dumpMissing("menú principal") });

		// 2. Configuración de partida.
		const from = logs.length;
		let ready;
		for (let attempt = 1; attempt <= 4 && !ready; ++attempt) {
			await click(SINGLE_PLAYER);
			await sleep(1200);
			await click(MATCHES);
			console.log(`intento ${attempt}: esperando page_gamesetup.xml…`);
			ready = await waitForLog("SPIKE: gamesetup page ready", 45000, from)
				.catch(() => undefined);
		}
		if (!ready)
			throw new Error("el menú principal nunca abrió page_gamesetup.xml");
		await sleep(4000);
		await shot(`${outDir}/spike27-gamesetup.png`);
		evidence.escenas.push({ escena: "gamesetup", dump: await dumpMissing("configuración") });

		// 3. La sesión. Se juega un poco antes de mirar: el arte de la sesión
		//    no se pide entero al abrir la página —los retratos salen con la
		//    selección y el panel de órdenes con la unidad seleccionada—, así
		//    que un inventario tomado nada más cargar mediría de menos.
		const setup = JSON.parse(ready.slice(ready.indexOf("{")));
		console.log(`mapa ${setup.map} (${setup.mapType}), ${setup.players} jugadores, civs ${setup.civs}`);
		await click({
			x: Math.round((setup.left + setup.right) / 2),
			y: Math.round((setup.top + setup.bottom) / 2),
		});
		console.log("esperando el arranque de la partida…");
		console.log(await waitForLog("SPIKE: live match started", 300000, from));
		await sleep(10000);

		await waitForLog("SPIKE: live match unit", 120000);
		let selected = "";
		for (let attempt = 1; attempt <= 8 && !selected; ++attempt) {
			const projection = logs.filter(l => l.includes("SPIKE: live match unit")).at(-1);
			const match = projection.match(/unit (\d+) .*projects to (-?\d+) (-?\d+)/);
			const pixel = { x: Number(match[2]), y: Number(match[3]) };
			console.log(`intento ${attempt}: entidad ${match[1]} en el píxel SDL ${pixel.x},${pixel.y}`);
			await click(pixel);
			await sleep(800);
			const line = logs.filter(l => l.includes("SPIKE: session selection is now [")).at(-1);
			selected = line ? line.slice(line.indexOf("[") + 1, line.indexOf("]")) : "";
		}
		if (!selected)
			throw new Error("ningún clic sobre la proyección seleccionó una entidad");
		console.log(`selección por gesto: [${selected}]`);
		await sleep(4000);
		await shot(`${outDir}/spike27-sesion.png`);
		evidence.escenas.push({ escena: "session", seleccion: selected,
			dump: await dumpMissing("sesión") });

		// 4. El resumen, por el camino del mod.
		await pressButton({ name: "menuButton" }, "botón de menú de la sesión");
		await pressButton({ caption: "Exit" }, "entrada del menú de sesión");
		const closedFrom = logs.length;
		await pressButton({ name: "mbButton2" }, "«Quit and View Summary»");
		console.log(await waitForLog("SPIKE: match closed; g_Game destroyed", 120000, closedFrom));
		await sleep(4000);
		await shot(`${outDir}/spike27-resumen.png`);
		evidence.escenas.push({ escena: "summary", dump: await dumpMissing("resumen") });

		// Vuelta al menú, para que el recorrido termine donde empezó y el
		// inventario incluya lo que pide la reconstrucción del menú principal.
		await pressButton({ name: "continueButton" }, "vuelta al menú principal");
		await sleep(5000);
		evidence.escenas.push({ escena: "pregame-vuelta", dump: await dumpMissing("vuelta al menú") });

		const inventario = buildInventory();
		const cacheFails = cacheFailures();
		const resumen = logs.filter(l => l.includes("SPIKE: missing summary")).at(-1);

		fs.writeFileSync(`${outDir}/spike27-cierre-observado.json`, JSON.stringify({
			escenas: inventario,
			resumenDelMotor: resumen ? JSON.parse(resumen.slice(resumen.indexOf("{"))) : null,
			ccacheLoaderFailed: cacheFails,
			recorrido: evidence.escenas,
			totales: Object.fromEntries(Object.entries(inventario).map(([scene, kinds]) =>
				[scene, Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.length]))])),
		}, null, "\t"));
		console.log(`escrito ${outDir}/spike27-cierre-observado.json`);

		for (const [scene, kinds] of Object.entries(inventario))
			console.log(`  ${scene}: ` + Object.entries(kinds)
				.map(([k, v]) => `${k}=${v.length}`).join(" "));
		console.log(`CCacheLoader failed: ${cacheFails.length} rutas distintas`);

		const fatal = logs.filter(l =>
			l.includes("Aborted") || l.includes("JS-EXCEPTION") || l.includes("FATAL:"));
		if (fatal.length)
			throw new Error("la corrida registró fallos: " + fatal.slice(0, 5).join(" | "));

		// Las tres columnas que significan que algo falta de verdad. `stat` no
		// cuenta: es una comprobación de existencia y es legítimamente negativa
		// casi siempre (toda textura pregunta si tiene caché suelta).
		const pendientes = [];
		const reservados = [];
		for (const [scene, kinds] of Object.entries(inventario))
			for (const kind of ["cache", "load", "dir"])
				for (const path of kinds[kind] || [])
					(ESCENAS_DE_RESERVA.includes(scene) ? reservados : pendientes)
						.push(`${scene}|${kind}|${path}`);
		if (reservados.length)
			console.log(`reserva declarada (${ESCENAS_DE_RESERVA.join(", ")}): ` +
				`${reservados.length} rutas, todas de familias sorteadas`);
		if (exigirCero && pendientes.length) {
			console.error(`quedan ${pendientes.length} rutas ausentes:`);
			for (const p of pendientes.slice(0, 40)) console.error("  " + p);
			throw new Error(`el cierre no está completo: ${pendientes.length} rutas ` +
				`siguen ausentes (lista entera en el JSON)`);
		}

		console.log(exigirCero ?
			`SPIKE 27 BROWSER GATE OK (cero assets ausentes fuera de ` +
			`${ESCENAS_DE_RESERVA.join(", ")})` : "SPIKE 27 INVENTARIO OK");
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		try { await shot(`${outDir}/spike27-fallo.png`); } catch { /* la página puede haber muerto */ }
		try {
			fs.writeFileSync(`${outDir}/spike27-fallo.json`,
				JSON.stringify({ logs, error: err.message }, null, "\t"));
		} catch { /* nada que hacer */ }
		console.error("--- logs SPIKE ---");
		for (const l of logs.filter(l => l.startsWith("SPIKE:") && !l.includes("missing "))) console.error(l);
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-60)) console.error(l);
		process.exit(1);
	}
};
