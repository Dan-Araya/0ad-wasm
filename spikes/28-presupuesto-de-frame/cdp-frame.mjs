// Spike 28, fases A y B — una escena, quieta, cronometrada y (si se pide)
// perfilada.
//
//   node cdp-frame.mjs <targetId> <salida> [opciones]
//
//     --arnes=index-medida.html   documento a cargar
//     --escena=splash|menu|gamesetup|sesion
//     --observar=30               segundos de observación quieta
//     --perfil                    perfil de muestreo de Chrome (.cpuprofile)
//     --gl=contar|medir           instrumenta el contexto WebGL2
//     --etiqueta=loquesea         sufijo de los ficheros de salida
//
// Es la misma herramienta para las dos fases porque son la misma medida con
// distintos parámetros:
//
//   fase A — el mismo escenario con tres arneses distintos, para saber cuánto
//            del frame era el espejo de log del arnés y no el motor;
//   fase B — el mismo escenario con el perfilador, para saber en qué se va.
//
// El instrumento NO vive en el documento sino que se inyecta desde aquí
// (instrumento.mjs, vía Page.addScriptToEvaluateOnNewDocument). Si cada arnés
// trajera el suyo, la fase A mediría las diferencias entre los cronómetros.
//
// El recorrido hasta el menú y la configuración no necesita leer el log: son
// los tres píxeles fijos de los spikes 25/26/27. Sólo `--escena=sesion` exige
// un arnés que escriba en la consola (index.html o index-medida.html), porque
// el botón de empezar partida lo publica el motor y no lo fija el arnés.
import fs from "node:fs";
import { INSTRUMENTO, INSTRUMENTO_GL, INSTRUMENTO_SIN_GETERROR } from "./instrumento.mjs";

const targetId = process.argv[2];
const outDir = process.argv[3] || "/tmp/spike28";
const opt = (nombre, pordefecto) => {
	const a = process.argv.find(x => x.startsWith(`--${nombre}=`));
	return a ? a.slice(nombre.length + 3) : pordefecto;
};
const tiene = nombre => process.argv.includes(`--${nombre}`);

const arnes = opt("arnes", "index-medida.html");
const escena = opt("escena", "menu");
const segundos = Number(opt("observar", "30"));
const conPerfil = tiene("perfil");
// Sin Runtime.enable no llegan los eventos de consola, y ese es justo el
// punto: un jugador no tiene un depurador conectado. Con el dominio Runtime
// habilitado, cada console.log del arnés se serializa y se envía por el
// WebSocket, de modo que el observador entra en la medida. Las escenas
// `menu` y `gamesetup` se alcanzan con píxeles fijos y no necesitan leer el
// log, así que pueden medirse sin observador; `sesion` no.
const sinConsola = tiene("sin-consola");
const modoGL = opt("gl", "");
// Un ejecutable distinto del mismo build: bin/pyrogenesis-perfil.js trae la
// tabla de nombres de función (enlaza_con_simbolos.sh) para que el perfil de
// Chrome pueda nombrar lo que mide. Por defecto, el binario de siempre.
const modulo = opt("modulo", "");
// El lienzo a otra resolución, para separar el relleno de píxeles del número
// de llamadas: si el frame no baja con un cuarto de los píxeles, no es
// relleno. El motor lee su tamaño del canvas (CVideoMode vía SDL_GetWindowSize
// → offsetWidth/offsetHeight), así que basta con el documento.
const res = opt("res", "");
// Neutraliza glGetError: la medida diferencial de lo que costaría el frame si
// el build definiera NDEBUG. Ver INSTRUMENTO_SIN_GETERROR.
const sinGetError = tiene("sin-geterror");
const etiqueta = opt("etiqueta", `${escena}-${arnes.replace(/\.html$/, "")}` +
	(sinConsola ? "-sinconsola" : "") + (modoGL ? `-gl${modoGL}` : "") +
	(sinGetError ? "-singeterror" : ""));
const gpuModo = process.env.GPU_MODO || "desconocido";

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
		clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 },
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

// Espera a que el bucle del motor esté corriendo, contando los frames que ve
// el instrumento. No mira el log: así vale para los tres arneses por igual.
async function esperarMotor(timeoutMs = 300000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const n = await evaluar("window.__frames ? window.__frames() : 0");
		if (n >= 5) return n;
		await sleep(1000);
	}
	throw new Error("el motor nunca empezó a dibujar frames");
}

ws.onopen = async () => {
	try {
		fs.mkdirSync(outDir, { recursive: true });
		if (escena === "sesion" && sinConsola)
			throw new Error("--escena=sesion necesita la consola: el botón de " +
				"empezar partida lo publica el motor por el log");
		if (!sinConsola)
			await send("Runtime.enable");
		await send("Page.enable");
		// Antes que cualquier script del documento, incluido el envoltorio de
		// rAF que index-medida trae de serie (que quedará por debajo y medirá
		// lo mismo).
		await send("Page.addScriptToEvaluateOnNewDocument", { source: INSTRUMENTO });
		// Este orden importa: si se neutraliza glGetError primero, el contador
		// de llamadas GL lo envuelve después y sigue diciendo cuántas veces se
		// llama. Al revés, las llamadas dejarían de contarse justo cuando más
		// interesa saber cuántas son.
		if (sinGetError)
			await send("Page.addScriptToEvaluateOnNewDocument",
				{ source: INSTRUMENTO_SIN_GETERROR });
		if (modoGL)
			await send("Page.addScriptToEvaluateOnNewDocument",
				{ source: INSTRUMENTO_GL(modoGL) });
		logs.length = 0;

		const t0 = performance.now();
		const extra = (modulo ? `&modulo=${encodeURIComponent(modulo)}` : "") +
			(res ? `&res=${encodeURIComponent(res)}` : "");
		await send("Page.navigate", {
			url: `http://127.0.0.1:8095/${arnes}?arg=-gamesetup&arg=-session-gui${extra}`,
		});
		console.log(`navegando a ${arnes} (escena ${escena}, GPU ${gpuModo})`);
		await esperarMotor();
		const tMotor = (performance.now() - t0) / 1000;
		console.log(`[${tMotor.toFixed(2)} s] el motor dibuja`);

		// --- llegar a la escena pedida ---
		if (escena !== "splash") {
			await sleep(3000);
			await click(SPLASH_OK);          // cerrar el splashscreen
			await sleep(4000);
		}
		if (escena === "gamesetup" || escena === "sesion") {
			const desde = logs.length;
			let ready;
			for (let intento = 1; intento <= 4 && !ready; ++intento) {
				await click(SINGLE_PLAYER);
				await sleep(2000);
				await click(MATCHES);
				console.log(`intento ${intento}: abriendo la configuración de partida…`);
				// Con un arnés mudo no hay log que esperar: se le da tiempo y la
				// captura final es la prueba de qué había en pantalla.
				ready = await waitForLog("SPIKE: gamesetup page ready", 90000, desde)
					.catch(() => undefined);
				if (!ready && !logs.length) { await sleep(20000); break; }
			}
			if (escena === "sesion") {
				if (!ready)
					throw new Error("--escena=sesion necesita un arnés que escriba " +
						"en la consola (index.html o index-medida.html)");
				const setup = JSON.parse(ready.slice(ready.indexOf("{")));
				console.log(`mapa ${setup.map}, ${setup.players} jugadores, civs ${setup.civs}`);
				await click({
					x: Math.round((setup.left + setup.right) / 2),
					y: Math.round((setup.top + setup.bottom) / 2),
				});
				console.log("esperando el arranque de la partida…");
				await waitForLog("SPIKE: live match started", 600000, desde);
				console.log(`[${((performance.now() - t0) / 1000).toFixed(2)} s] partida viva`);
				await sleep(8000);
			}
		}

		// --- la ventana de observación, con la escena quieta ---
		const desdeT = await evaluar("window.__ultimoT()");
		let perfilAntes = 0;
		if (conPerfil) {
			await send("Profiler.enable");
			// 250 µs: a 3 fps un frame son ~1.300 muestras, suficiente para
			// repartirlo, y el fichero no se dispara.
			await send("Profiler.setSamplingInterval", { interval: 250 });
			await send("Profiler.start");
			perfilAntes = performance.now();
		}
		const glAntes = modoGL ? JSON.parse(await evaluar("window.__resumenGL()")) : null;

		console.log(`observando ${segundos} s…`);
		await sleep(segundos * 1000);

		const glDespues = modoGL ? JSON.parse(await evaluar("window.__resumenGL()")) : null;
		let perfil = null;
		if (conPerfil) {
			perfil = (await send("Profiler.stop")).profile;
			const dur = (performance.now() - perfilAntes) / 1000;
			fs.writeFileSync(`${outDir}/spike28-${etiqueta}.cpuprofile`,
				JSON.stringify(perfil));
			console.log(`perfil de ${dur.toFixed(1)} s con ${perfil.samples.length} ` +
				`muestras → spike28-${etiqueta}.cpuprofile`);
		}
		const hastaT = await evaluar("window.__ultimoT()");
		const resumen = JSON.parse(await evaluar(
			`JSON.stringify(window.__resumen(${desdeT}, ${hastaT}))`));

		await shot(`${outDir}/spike28-${etiqueta}.png`);

		// El delta de las cuentas GL: lo que costó ESTA ventana, no la corrida.
		let gl = null;
		if (modoGL) {
			const resta = (a, b) => Object.fromEntries(Object.keys(b)
				.map(k => [k, (b[k] || 0) - (a[k] || 0)]).filter(e => e[1] > 0.0001));
			gl = {
				modo: modoGL,
				llamadas: resta(glAntes.llamadas, glDespues.llamadas),
				msPorMetodo: resta(glAntes.msPorMetodo, glDespues.msPorMetodo),
				totalLlamadas: glDespues.totalLlamadas - glAntes.totalLlamadas,
				totalMs: glDespues.totalMs - glAntes.totalMs,
			};
			gl.llamadasPorFrame = gl.totalLlamadas / resumen.n;
			gl.msPorFrame = gl.totalMs / resumen.n;
		}

		const salida = {
			gpu: gpuModo, arnes, escena, segundos, etiqueta, sinConsola,
			sinGetError,
			getErrorLlamadas: sinGetError ?
				await evaluar("window.__sinGetError.llamadas") : null,
			modulo: modulo || "pyrogenesis.js",
			// El tamaño que de verdad tuvo el lienzo, no el que se pidió: el
			// motor fija g_xres/g_yres desde aquí y una medida de resolución
			// que no comprueba el lienzo no mide lo que cree.
			lienzo: JSON.parse(await evaluar(`(() => { const c =
				document.getElementById('canvas');
				return JSON.stringify({css: [c.clientWidth, c.clientHeight],
					buffer: [c.width, c.height]}); })()`)),
			arranqueMotorS: tMotor,
			resumen, gl,
			lineasDeLog: logs.length,
			frames: JSON.parse(await evaluar(
				"JSON.stringify(window.__medida.frames.map(f => [Math.round(f.t), " +
				"Math.round(f.dur * 100) / 100]))")),
		};
		fs.writeFileSync(`${outDir}/spike28-${etiqueta}.json`,
			JSON.stringify(salida, null, "\t"));

		console.log(`[${escena} · ${arnes}] ${resumen.n} frames, ` +
			`${resumen.fps.toFixed(2)} fps, CPU/frame p50 ${resumen.cpuFrameMs.p50.toFixed(1)} ms ` +
			`p95 ${resumen.cpuFrameMs.p95.toFixed(1)} ms, ocupación ` +
			`${(resumen.ocupacion * 100).toFixed(0)} %, ` +
			`${logs.length} líneas de consola`);
		if (gl)
			console.log(`  GL: ${gl.llamadasPorFrame.toFixed(0)} llamadas/frame` +
				(gl.totalMs ? `, ${gl.msPorFrame.toFixed(1)} ms/frame dentro de WebGL` : ""));
		console.log(`escrito ${outDir}/spike28-${etiqueta}.json`);
		console.log("SPIKE 28 MEDIDA OK");
		process.exit(0);
	} catch (err) {
		console.error("FALLO:", err.message);
		// El arranque que muere pidiendo assets no es una medida fallida sino
		// una corrida que no llegó a empezar (P2 de la bitácora, y P5 del
		// spike 26: sockets del Chrome anterior). Se distingue con un código
		// propio para que el lanzador la repita en vez de perderla.
		const arranqueRoto = logs.some(l =>
			l.includes("asset startup failed") || l.includes("Failed to fetch"));
		try { await shot(`${outDir}/spike28-${etiqueta}-fallo.png`); } catch { /* muerta */ }
		console.error("--- últimos logs ---");
		for (const l of logs.slice(-40)) console.error(l);
		if (arranqueRoto)
			console.error("ARRANQUE ROTO: el motor abortó pidiendo assets; " +
				"esto no es una medida, se repite");
		process.exit(arranqueRoto ? 3 : 1);
	}
};
