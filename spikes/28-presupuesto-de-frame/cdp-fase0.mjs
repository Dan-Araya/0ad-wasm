// Spike 28, fase 0 — ¿estaba cargando o estaba jugando?
//
//   node cdp-fase0.mjs <targetId> <directorio-de-salida>
//
// La pregunta que abre el spike no es «por qué va lento» sino una anterior y
// más barata: cuánto de «mortalmente lento» era el juego TODAVÍA CARGANDO. El
// arranque son 25,6 s de CPU en Node más 109 MiB en 3.903 peticiones, y nadie
// había cronometrado el reparto en el navegador.
//
// Mide dos cosas a la vez, porque el recorrido es el mismo:
//
//   1. La línea de tiempo del arranque: navigate → runtime → primer frame del
//      CRenderer → menú → configuración → partida viva → la sesión responde a
//      un gesto. Con la red superpuesta (peticiones y bytes por tramo), que es
//      lo que distingue «cargando» de «calculando».
//   2. El FPS estacionario de cada escena, tomado con el arnés index-medida,
//      que envuelve el rAF del motor y cronometra cada iteración del bucle.
//
// No optimiza nada y no toca el motor: el alcance del spike es medir.
import fs from "node:fs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike28";
const arnes = process.argv[4] || "index-medida.html";
const gpuModo = process.env.GPU_MODO || "desconocido";

// Los mismos tres píxeles fijos de los spikes 25/26/27: el menú principal no
// publica la caja de sus entradas. Todo lo demás lo sitúa la página.
const SPLASH_OK = { x: 355, y: 583 };
const SINGLE_PLAYER = { x: 188, y: 222 };
const MATCHES = { x: 425, y: 222 };

const ws = new WebSocket(`ws://127.0.0.1:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

// El reloj del driver. Todo se cuenta desde el Page.navigate, que es el
// instante en que el usuario abriría la pestaña.
let t0 = 0;
const ahora = () => performance.now() - t0;
const linea = [];
function marca(nombre, extra = {}) {
	const t = ahora();
	linea.push({ hito: nombre, t, ...extra });
	console.log(`[${(t / 1000).toFixed(2)} s] ${nombre}`);
	return t;
}

// La red, contada por el propio navegador. `encodedDataLength` es lo que viajó
// por el cable; `fromCache` distingue una segunda visita de la primera.
const red = { peticiones: 0, terminadas: 0, bytes: 0, fallidas: 0, eventos: [] };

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
	} else if (m.method === "Network.requestWillBeSent") {
		red.peticiones++;
	} else if (m.method === "Network.loadingFinished") {
		red.terminadas++;
		red.bytes += m.params.encodedDataLength || 0;
		red.eventos.push({ t: ahora(), bytes: m.params.encodedDataLength || 0 });
	} else if (m.method === "Network.loadingFailed") {
		red.fallidas++;
	}
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function evaluar(expression) {
	const r = await send("Runtime.evaluate", { expression, returnByValue: true });
	if (r.exceptionDetails)
		throw new Error("evaluate: " + JSON.stringify(r.exceptionDetails.text));
	return r.result.value;
}

async function canvasRect() {
	return JSON.parse(await evaluar(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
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

const onScreen = b => b.x >= 0 && b.x < 1024 && b.y >= 0 && b.y < 768;

// Pulsa el botón que la página dice tener (spikes 26/27): exige que esté dentro
// del lienzo y que el reporte que lo sitúa siga siendo el último un momento
// después, porque el panel del menú de sesión baja durante varios frames.
async function pressButton(wanted, description, timeoutMs = 120000) {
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

// Una ventana de observación quieta: nadie toca el ratón, el motor corre solo y
// el arnés cronometra sus frames. Es la unidad de medida de todo el spike.
async function observar(escena, segundos) {
	const desde = await evaluar("window.MEDIDA.frames.length ? " +
		"window.MEDIDA.frames.at(-1).t : 0");
	const redAntes = { ...red };
	await sleep(segundos * 1000);
	const hasta = await evaluar("window.MEDIDA.frames.at(-1).t");
	const resumen = JSON.parse(await evaluar(
		`JSON.stringify(window.resumenFrames(${desde}, ${hasta}))`));
	const lineas = await evaluar("window.MEDIDA.lineas");
	const muestra = {
		escena, segundos, ...resumen,
		lineasDeLog: lineas,
		red: { peticiones: red.peticiones - redAntes.peticiones,
			bytes: red.bytes - redAntes.bytes },
	};
	console.log(`  [${escena}] ${resumen.n} frames, ${resumen.fps?.toFixed(2)} fps, ` +
		`CPU/frame p50 ${resumen.cpuFrameMs?.p50?.toFixed(1)} ms ` +
		`p95 ${resumen.cpuFrameMs?.p95?.toFixed(1)} ms, ` +
		`periodo p50 ${resumen.periodoMs?.p50?.toFixed(1)} ms, ` +
		`ocupación ${(resumen.ocupacion * 100).toFixed(0)} %` +
		(muestra.red.peticiones ? `, red ${muestra.red.peticiones} peticiones` : ""));
	return muestra;
}

ws.onopen = async () => {
	const observaciones = [];
	try {
		fs.mkdirSync(outDir, { recursive: true });
		await send("Runtime.enable");
		await send("Page.enable");
		await send("Network.enable");
		logs.length = 0;

		t0 = performance.now();
		await send("Page.navigate", {
			url: `http://127.0.0.1:8095/${arnes}?arg=-gamesetup&arg=-session-gui`,
		});
		marca("navigate");

		// 1. Arranque. Tres hitos y lo que hay entre ellos: descargar+compilar
		//    el wasm, el arranque del motor (InitVfs/Init/InitGraphics) y el
		//    primer frame que el CRenderer llega a presentar.
		await waitForLog("MEDIDA: runtime inicializado", 300000);
		marca("runtime-inicializado", { redPeticiones: red.peticiones, redBytes: red.bytes });

		await waitForLog("SPIKE: gamesetup mode", 300000);
		marca("gamesetup-mode", { redPeticiones: red.peticiones, redBytes: red.bytes });

		await waitForLog("SPIKE: first native CRenderer frame presented", 300000);
		marca("primer-frame", { redPeticiones: red.peticiones, redBytes: red.bytes });

		// El menú aparece detrás del splashscreen; se mide con él delante y
		// después de cerrarlo, porque son dos escenas distintas de dibujo.
		observaciones.push(await observar("splash", 15));
		await shot(`${outDir}/spike28-splash.png`);

		await click(SPLASH_OK);
		await sleep(2500);
		marca("menu-principal", { redPeticiones: red.peticiones, redBytes: red.bytes });
		observaciones.push(await observar("menu-principal", 20));
		await shot(`${outDir}/spike28-menu.png`);

		// 2. Configuración de partida.
		const desdeSetup = logs.length;
		let ready;
		for (let attempt = 1; attempt <= 4 && !ready; ++attempt) {
			await click(SINGLE_PLAYER);
			await sleep(1200);
			await click(MATCHES);
			console.log(`intento ${attempt}: esperando page_gamesetup.xml…`);
			ready = await waitForLog("SPIKE: gamesetup page ready", 90000, desdeSetup)
				.catch(() => undefined);
		}
		if (!ready)
			throw new Error("el menú principal nunca abrió page_gamesetup.xml");
		marca("gamesetup-listo", { redPeticiones: red.peticiones, redBytes: red.bytes });
		observaciones.push(await observar("gamesetup", 20));
		await shot(`${outDir}/spike28-gamesetup.png`);

		// 3. La partida. Del clic en «empezar» al primer frame jugable hay una
		//    carga entera de mapa: es el tramo que más se parece a «el juego no
		//    responde» y hay que cronometrarlo aparte.
		const setup = JSON.parse(ready.slice(ready.indexOf("{")));
		console.log(`mapa ${setup.map} (${setup.mapType}), ${setup.players} jugadores, civs ${setup.civs}`);
		const tClic = ahora();
		await click({
			x: Math.round((setup.left + setup.right) / 2),
			y: Math.round((setup.top + setup.bottom) / 2),
		});
		marca("clic-empezar-partida");
		console.log("esperando el arranque de la partida…");
		await waitForLog("SPIKE: live match started", 600000, desdeSetup);
		marca("partida-viva", { cargaMapaMs: ahora() - tClic,
			redPeticiones: red.peticiones, redBytes: red.bytes });

		// La sesión, quieta: nadie mueve el ratón, la simulación corre sola y la
		// IA piensa. Es LA medida del spike, la que corresponde al síntoma.
		await sleep(5000);
		observaciones.push(await observar("sesion-quieta", 60));
		await shot(`${outDir}/spike28-sesion.png`);

		// 4. «La sesión responde»: el gesto que selecciona una unidad. Cierra la
		//    pregunta de la fase 0 — hasta aquí, el juego estaba cargando.
		await waitForLog("SPIKE: live match unit", 180000);
		const tGesto = ahora();
		let selected = "";
		for (let attempt = 1; attempt <= 8 && !selected; ++attempt) {
			const projection = logs.filter(l => l.includes("SPIKE: live match unit")).at(-1);
			const match = projection.match(/unit (\d+) .*projects to (-?\d+) (-?\d+)/);
			const pixel = { x: Number(match[2]), y: Number(match[3]) };
			console.log(`intento ${attempt}: entidad ${match[1]} en el píxel SDL ${pixel.x},${pixel.y}`);
			await click(pixel);
			await sleep(1200);
			const line = logs.filter(l => l.includes("SPIKE: session selection is now [")).at(-1);
			selected = line ? line.slice(line.indexOf("[") + 1, line.indexOf("]")) : "";
		}
		if (!selected)
			throw new Error("ningún clic sobre la proyección seleccionó una entidad");
		marca("sesion-responde", { seleccion: selected, gestoMs: ahora() - tGesto });

		// Con una unidad seleccionada el panel de órdenes está desplegado: otra
		// escena de dibujo, y la que el jugador tiene delante mientras juega.
		observaciones.push(await observar("sesion-con-seleccion", 45));
		await shot(`${outDir}/spike28-seleccion.png`);

		// El detalle por frame, entero, para poder mirar la forma de la serie y
		// no sólo sus percentiles.
		const frames = JSON.parse(await evaluar(
			"JSON.stringify(window.MEDIDA.frames.map(f => [Math.round(f.t), " +
			"Math.round(f.dur * 100) / 100]))"));
		const longtasks = JSON.parse(await evaluar(
			"JSON.stringify(window.MEDIDA.longtasks.map(l => [Math.round(l.t), " +
			"Math.round(l.dur)]))"));
		const hitosPagina = JSON.parse(await evaluar(
			"JSON.stringify(window.MEDIDA.hitos)"));

		const salida = {
			gpu: gpuModo,
			arnes,
			renderer: JSON.parse(await evaluar(`(() => {
				const gl = document.getElementById('canvas').getContext('webgl2');
				if (!gl) return JSON.stringify({renderer: 'sin contexto'});
				const d = gl.getExtension('WEBGL_debug_renderer_info');
				return JSON.stringify({renderer: d ?
					gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)});
			})()`)),
			lineaDeTiempo: linea,
			red: { peticiones: red.peticiones, terminadas: red.terminadas,
				fallidas: red.fallidas, bytes: red.bytes,
				MiB: red.bytes / 1048576 },
			observaciones,
			frames,
			longtasks,
			hitosPagina,
		};
		fs.writeFileSync(`${outDir}/spike28-fase0-${gpuModo}.json`,
			JSON.stringify(salida, null, "\t"));
		console.log(`escrito ${outDir}/spike28-fase0-${gpuModo}.json`);

		console.log("\n=== línea de tiempo ===");
		for (const h of linea)
			console.log(`  ${(h.t / 1000).toFixed(2).padStart(8)} s  ${h.hito}`);
		console.log(`\nred: ${red.peticiones} peticiones, ` +
			`${(red.bytes / 1048576).toFixed(1)} MiB, ${red.fallidas} fallidas`);

		const fatal = logs.filter(l =>
			l.includes("Aborted") || l.includes("JS-EXCEPTION") || l.includes("FATAL:"));
		if (fatal.length)
			throw new Error("la corrida registró fallos: " + fatal.slice(0, 5).join(" | "));

		console.log("SPIKE 28 FASE 0 OK");
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		try { await shot(`${outDir}/spike28-fallo.png`); } catch { /* la página puede haber muerto */ }
		try {
			fs.writeFileSync(`${outDir}/spike28-fase0-fallo.json`, JSON.stringify({
				lineaDeTiempo: linea, observaciones, red, error: err.message,
				logs: logs.slice(-200),
			}, null, "\t"));
		} catch { /* nada que hacer */ }
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-40)) console.error(l);
		process.exit(1);
	}
};
