// Spike 26 — una partida iniciada, jugada, cerrada, y otra detrás.
//
//   node cdp-spike26.mjs <targetId> <directorio-de-salida>
//
// Continúa donde acabó el spike 25. El motor arranca con `-gamesetup
// -session-gui` y no crea ninguna partida: se queda en el menú principal real.
// Todo lo que sigue lo decide el mod `public`, incluida la salida:
//
//   MainMenuItems.js   «Single-player» → «Matches» → page_gamesetup.xml
//   StartGameButton    → GameSettings.launchGame → Engine.StartGame
//   loading.js         reallyStartGame → page_session.xml
//   Menu.js            menuButton → despliega menuButtonPanel
//   MenuButtons.js     «Exit» → QuitConfirmationMenu.Singleplayer
//   QuitConfirmation   «Quit and View Summary» → endGame(true)
//   session.js         Engine.EndGame → {openRequest: page_summary.xml}
//   summary.js         continueButton → {openRequest: page_pregame.xml}
//
// El arnés sólo hace gestos y comprueba. Ni un píxel está congelado: cada
// botón lo sitúa la propia página y el motor lo publica por el log (sonda
// PollExitPath). Todo clic lleva su `mouseMoved` delante, porque el port SDL2
// entrega la última posición conocida del ratón y no la del evento de botón
// (spike 24B), y el rect del canvas se relee en cada gesto (spike 26, fase 0).
//
// La puerta exige las cinco cosas que definen «cerrar una partida»:
//   1. la partida arranca desde el menú y es jugable (selección por gesto);
//   2. el camino de salida es el del mod, botón a botón;
//   3. Engine.EndGame destruye CGame de verdad — el motor lo reporta;
//   4. la pantalla de resumen abre y devuelve al menú principal;
//   5. una segunda partida arranca en la misma sesión del navegador y también
//      es jugable, que es donde aparecerían los punteros colgantes.
import fs from "node:fs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike26";

// Menú principal a 1024x768 (spike 16) y submenú desplegado a su derecha. Son
// los únicos píxeles fijos del arnés, y son los del spike 25: el menú
// principal no publica la caja de sus entradas.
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

// Con índice de arranque, y no como en el spike 25: esta corrida pasa dos veces
// por la página de configuración y dos veces por el arranque de partida, así
// que esperar «el primero que haya» devolvería el de la primera partida.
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

// El rect se relee en cada gesto. Desde la fase 0 de este spike el canvas está
// anclado y no se mueve, pero releerlo es gratis y la maquetación es del arnés,
// no del producto.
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

// El último reporte de la sonda del motor, con el índice en el que llegó. El
// índice importa: el panel del menú baja con una animación de varios frames, y
// bajo SwiftShader un frame puede durar cientos de milisegundos, así que la
// pregunta no es «¿ha dejado de moverse el log?» sino «¿ha publicado el motor
// algo DESPUÉS de mi gesto?». Sin esa distinción el arnés lee la posición
// plegada, que es estable porque todavía no ha llegado la nueva.
function lastExitReport() {
	const index = logs.findLastIndex(l => l.includes("SPIKE: exit path buttons"));
	if (index < 0)
		return { index, buttons: [] };
	const line = logs[index];
	return { index, buttons: JSON.parse(line.slice(line.indexOf("["))) };
}

// Por rótulo o por nombre. Los tres botones del msgbox se buscan por nombre
// (mbButton1..3) porque sus rótulos están traducidos y el orden lo fija
// QuitConfirmation.prototype.Buttons; las entradas del menú de sesión son
// objetos anónimos («__internal(237)») y sólo se distinguen por el rótulo.
function findButton(buttons, wanted) {
	if (wanted.name)
		return buttons.find(b => b.name === wanted.name);
	return buttons.find(b => b.caption === wanted.caption) ||
		buttons.find(b => b.caption.includes(wanted.caption));
}

// Un botón sólo es pulsable si está dentro del lienzo: el panel del menú nace
// plegado por encima del borde superior y sus entradas tienen y negativo.
function onScreen(button) {
	return button.x >= 0 && button.x < 1024 && button.y >= 0 && button.y < 768;
}

// Pulsa el botón que la página dice tener, exigiendo dos cosas: que esté dentro
// del lienzo y que el reporte que lo sitúa siga siendo el último un momento
// después.
//
// Estar dentro del lienzo es lo que descarta una posición obsoleta, y no hace
// falta nada más: mientras el panel del menú está plegado sus entradas tienen y
// negativo, y los botones del msgbox y del resumen sencillamente no existen en
// la página anterior. Exigir además que el reporte fuese posterior al gesto
// parecía más estricto y era peor: el reporte del despliegue llega mientras el
// propio `click` todavía está durmiendo entre `mousePressed` y `mouseReleased`,
// así que ese corte descartaba la única lectura buena y esperaba en vano.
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
				// Con los hermanos del reporte que se usó: leerlos después del
				// clic devolvería los de la página siguiente, que es otra.
				return { ...button, siblings: buttons };
			}
			stable = index;
		} else
			stable = -1;
		await sleep(1500);
	}
	const { buttons } = lastExitReport();
	throw new Error(`la página nunca publicó un botón «${label}» pulsable (${description}); ` +
		`publicados: ${JSON.stringify(buttons.map(b => `${b.name}:${b.caption}@${b.x},${b.y}`))}`);
}

// «Single-player» → «Matches» → «Start Game!» → partida corriendo.
async function startMatch(evidence, label) {
	const from = logs.length;
	// Con reintentos porque la segunda vez el menú principal acaba de
	// reconstruirse tras el resumen: un gesto que llegue antes de que
	// page_pregame.xml esté puesta cae en la página que se va.
	let ready;
	for (let attempt = 1; attempt <= 4 && !ready; ++attempt) {
		await click(SINGLE_PLAYER);
		await sleep(1200);
		await click(MATCHES);
		console.log(`[${label}] intento ${attempt}: esperando page_gamesetup.xml…`);
		ready = await waitForLog("SPIKE: gamesetup page ready", 45000, from)
			.catch(() => undefined);
	}
	if (!ready)
		throw new Error(`[${label}] el menú principal nunca abrió page_gamesetup.xml`);
	console.log(ready);
	await sleep(2500);

	const setup = JSON.parse(ready.slice(ready.indexOf("{")));
	const start = {
		x: Math.round((setup.left + setup.right) / 2),
		y: Math.round((setup.top + setup.bottom) / 2),
	};
	console.log(`[${label}] mapa ${setup.map} (${setup.mapType}), ${setup.players} jugadores, civs ${setup.civs}`);
	await click(start);

	console.log(`[${label}] esperando el arranque de la partida…`);
	const started = await waitForLog("SPIKE: live match started", 300000, from);
	console.log(started);
	await sleep(8000);
	evidence.stages.push({ stage: `match-${label}`, setup, startPixel: start, started });
	return setup;
}

// Selección por gesto: prueba de que la partida es jugable, no sólo de que
// arrancó. El píxel no se congela ni se mide una vez — la partida corre en
// tiempo real y la ciudadana camina —, así que se pulsa siempre la última
// proyección que publicó el motor (lección del spike 25).
async function selectUnit(label) {
	const from = logs.length;
	await waitForLog("SPIKE: live match unit", 120000, from);
	for (let attempt = 1; attempt <= 8; ++attempt) {
		const projection = logs.filter(l => l.includes("SPIKE: live match unit")).at(-1);
		const match = projection.match(/unit (\d+) .*projects to (-?\d+) (-?\d+)/);
		const entity = Number(match[1]);
		const pixel = { x: Number(match[2]), y: Number(match[3]) };
		console.log(`[${label}] intento ${attempt}: entidad ${entity} en el píxel SDL ${pixel.x},${pixel.y}`);
		await click(pixel);
		await sleep(600);
		const selected = logs.filter(l => l.includes("SPIKE: session selection is now [")).at(-1);
		const list = selected ?
			selected.slice(selected.indexOf("[") + 1, selected.indexOf("]")) : "";
		if (list)
			return { entity, pixel, list };
	}
	throw new Error(`[${label}] ningún clic sobre la proyección seleccionó una entidad`);
}

ws.onopen = async () => {
	const evidence = { stages: [] };
	try {
		fs.mkdirSync(outDir, { recursive: true });
		await send("Runtime.enable");
		await send("Page.enable");
		// El driver navega, como el del spike 24B: así la puerta no depende de
		// con qué URL se lanzó Chrome.
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui",
		});

		console.log("esperando el menú principal…");
		console.log(await waitForLog("SPIKE: gamesetup mode", 300000));
		console.log(await waitForLog("SPIKE: first native CRenderer frame presented", 180000));
		await sleep(3000);

		// 0. El arranque real abre page_splashscreen.xml encima del menú.
		await click(SPLASH_OK);
		await sleep(1200);

		// 1. Primera partida, y jugable.
		await startMatch(evidence, "primera");
		await shot(`${outDir}/spike26-primera-partida.png`);
		const firstSelection = await selectUnit("primera");
		console.log(`[primera] selección por gesto: [${firstSelection.list}]`);
		evidence.stages.push({ stage: "selection-primera", ...firstSelection });

		// 2. El camino de salida, botón a botón, todo del mod. El panel de
		//    entradas nace plegado por encima del borde superior: menuButton lo
		//    baja, y hasta que baje sus entradas tienen y negativo.
		const menuButton = await pressButton({ name: "menuButton" },
			"botón de menú de la sesión");
		const exitButton = await pressButton({ caption: "Exit" },
			"entrada del menú de sesión");
		console.log(`menú de sesión desplegado: ` +
			`${JSON.stringify(exitButton.siblings.map(b => b.caption))}`);
		await sleep(1500);
		await shot(`${outDir}/spike26-menu-sesion.png`);
		evidence.stages.push({ stage: "exit-menu", menuButton: menuButton.caption,
			pressed: exitButton.caption, buttons: exitButton.siblings });

		// 3. QuitConfirmationMenu.Singleplayer: tres botones —Stay, Quit and
		//    View Summary, Quit— en el orden que fija QuitConfirmation. Se
		//    pulsa el segundo por nombre y no por rótulo, que está traducido,
		//    pero se anotan los tres: eso identifica el diálogo.
		const closedFrom = logs.length;
		const msgbox = await pressButton({ name: "mbButton2" },
			"«Quit and View Summary» de la confirmación de salida");
		const msgboxButtons = msgbox.siblings.filter(b => b.name.startsWith("mbButton"));
		if (msgboxButtons.length !== 3)
			throw new Error("la confirmación de salida no tenía los tres botones de " +
				"QuitConfirmation: " + JSON.stringify(msgbox.siblings.map(b => b.caption)));
		console.log(`confirmación de salida: ${JSON.stringify(msgboxButtons.map(b => b.caption))}`);
		evidence.stages.push({ stage: "quit-confirmation", pressed: msgbox.name,
			caption: msgbox.caption, buttons: msgboxButtons });
		const closed = await waitForLog("SPIKE: match closed; g_Game destroyed", 120000, closedFrom);
		console.log(closed);
		evidence.stages.push({ stage: "endgame", log: closed });

		// 4. La pantalla de resumen, y de ahí al menú principal.
		await sleep(2500);
		await shot(`${outDir}/spike26-resumen.png`);
		const continueButton = await pressButton({ name: "continueButton" },
			"vuelta al menú principal desde el resumen");
		evidence.stages.push({ stage: "summary", button: continueButton });
		await sleep(3000);
		await shot(`${outDir}/spike26-menu-principal.png`);

		// 5. Segunda partida en la misma sesión del navegador: aquí es donde
		//    aparecerían los punteros que el cierre dejase colgando.
		await startMatch(evidence, "segunda");
		await shot(`${outDir}/spike26-segunda-partida.png`);
		const secondSelection = await selectUnit("segunda");
		console.log(`[segunda] selección por gesto: [${secondSelection.list}]`);
		evidence.stages.push({ stage: "selection-segunda", ...secondSelection });

		const fatal = logs.filter(l =>
			l.includes("Aborted") || l.includes("JS-EXCEPTION") || l.includes("FATAL:"));
		if (fatal.length)
			throw new Error("la corrida registró fallos: " + fatal.slice(0, 5).join(" | "));

		fs.writeFileSync(`${outDir}/spike26-evidence.json`, JSON.stringify({
			...evidence,
			matchesClosed: logs.filter(l => l.includes("SPIKE: match closed")),
			logsSpike: logs.filter(l => l.startsWith("SPIKE:")),
			errores: logs.filter(l => /ERROR|error:|FATAL|assert/i.test(l)).slice(-100),
		}, null, "\t"));
		console.log(`escrito ${outDir}/spike26-evidence.json`);
		console.log("SPIKE 26 BROWSER GATE OK");
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		try { await shot(`${outDir}/spike26-fallo.png`); } catch { /* la página puede haber muerto */ }
		try {
			fs.writeFileSync(`${outDir}/spike26-fallo.json`,
				JSON.stringify({ logs, error: err.message }, null, "\t"));
		} catch { /* nada que hacer */ }
		console.error("--- logs SPIKE ---");
		for (const l of logs.filter(l => l.startsWith("SPIKE:"))) console.error(l);
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-60)) console.error(l);
		process.exit(1);
	}
};
