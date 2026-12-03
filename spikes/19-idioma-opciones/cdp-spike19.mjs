// node cdp-spike19.mjs <targetId> <prefijo-salida>
//
// Puerta end-to-end del Spike 19. Todo cambio se hace por input real del
// navegador (CDP -> SDL2 -> GUI -> JS del mod):
//   1. abre Opciones, cambia el nombre del jugador y guarda;
//   2. abre Idioma, selecciona español y acepta;
//   3. comprueba ambos valores en IndexedDB;
//   4. navega al arnés sin -locale y comprueba que Init consume `es` antes
//      de abrir el GUI;
//   5. reabre Opciones y comprueba visualmente el valor restaurado.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike19";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];
let canvasOrigin = { x: 0, y: 0 };

const CONFIG_MOUNT = "/home/web_user/.config/0ad";
const USER_CFG = `${CONFIG_MOUNT}/config/user.cfg`;
const PLAYER_NAME = "Jugador WASM";

// Coordenadas dentro del canvas 1024x768. Los botones del menú se generan
// desde MainMenuItems.js; estas posiciones son las de menupanel.xml.
const SPLASH_OK = { x: 348, y: 583 };
const SETTINGS = { x: 188, y: 286 };
const SUBMENU_OPTIONS = { x: 420, y: 286 };
const SUBMENU_LANGUAGE = { x: 420, y: 350 };
const PLAYER_NAME_INPUT = { x: 800, y: 44 };
const OPTIONS_SAVE = { x: 605, y: 728 };
const OPTIONS_CLOSE = { x: 777, y: 728 };
const LANGUAGE_DROPDOWN = { x: 595, y: 350 };
const LANGUAGE_SPANISH = { x: 595, y: 412 };
const LANGUAGE_ACCEPT = { x: 650, y: 438 };

function send(method, params = {})
{
	return new Promise((resolve, reject) => {
		const id = nextId++;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
}

function waitForLog(fragment, timeoutMs, fromIndex = 0)
{
	const hit = logs.slice(fromIndex).find(line => line.includes(fragment));
	if (hit)
		return Promise.resolve(hit);

	return new Promise((resolve, reject) => {
		const timeout = setTimeout(
			() => reject(new Error(`TIMEOUT esperando log: ${fragment}`)), timeoutMs);
		logWaiters.push({
			fragment,
			fromIndex,
			resolve: value => {
				clearTimeout(timeout);
				resolve(value);
			},
		});
	});
}

ws.onmessage = event => {
	const message = JSON.parse(event.data);
	if (message.id && pending.has(message.id))
	{
		const { resolve, reject } = pending.get(message.id);
		pending.delete(message.id);
		message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
	}
	else if (message.method === "Runtime.consoleAPICalled")
	{
		const line = (message.params.args || [])
			.map(argument => argument.value ?? argument.description ?? "")
			.join(" ");
		logs.push(line);
		logWaiters = logWaiters.filter(waiter => {
			if (logs.length - 1 >= waiter.fromIndex && line.includes(waiter.fragment))
			{
				waiter.resolve(line);
				return false;
			}
			return true;
		});
	}
	else if (message.method === "Runtime.exceptionThrown")
		logs.push(`JS-EXCEPTION: ${message.params.exceptionDetails.text}`);
};

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function evaluate(expression)
{
	const response = await send("Runtime.evaluate", {
		expression,
		awaitPromise: true,
		returnByValue: true,
	});
	if (response.exceptionDetails)
		throw new Error(`Runtime.evaluate: ${response.exceptionDetails.text}`);
	return response.result.value;
}

async function refreshCanvasOrigin()
{
	const rect = JSON.parse(await evaluate(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
	canvasOrigin = { x: rect.x, y: rect.y };
}

async function mouse(type, point, extra = {})
{
	await send("Input.dispatchMouseEvent", {
		type,
		x: canvasOrigin.x + point.x,
		y: canvasOrigin.y + point.y,
		button: extra.button || "none",
		clickCount: extra.clickCount || 0,
		buttons: extra.buttons || 0,
	});
}

async function click(point)
{
	await mouse("mouseMoved", point);
	await sleep(250);
	await mouse("mousePressed", point, { button: "left", clickCount: 1, buttons: 1 });
	await sleep(100);
	await mouse("mouseReleased", point, { button: "left", clickCount: 1 });
}

async function key(type, keyName, extra = {})
{
	await send("Input.dispatchKeyEvent", {
		type,
		key: keyName,
		code: extra.code || keyName,
		windowsVirtualKeyCode: extra.windowsVirtualKeyCode || 0,
		modifiers: extra.modifiers || 0,
		text: extra.text || "",
	});
}

async function replaceText(point, value)
{
	await click(point);
	await key("keyDown", "a", { code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
	await key("keyUp", "a", { code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
	for (const character of value)
	{
		const upper = character.toUpperCase();
		await key("keyDown", character, {
			code: character === " " ? "Space" : `Key${upper}`,
			windowsVirtualKeyCode: character === " " ? 32 : upper.charCodeAt(0),
			text: character,
		});
		await key("keyUp", character, {
			code: character === " " ? "Space" : `Key${upper}`,
			windowsVirtualKeyCode: character === " " ? 32 : upper.charCodeAt(0),
		});
	}
}

async function screenshot(suffix)
{
	await refreshCanvasOrigin();
	const result = await send("Page.captureScreenshot", {
		clip: {
			x: canvasOrigin.x,
			y: canvasOrigin.y,
			width: 1024,
			height: 768,
			scale: 1,
		},
		captureBeyondViewport: true,
	});
	const path = `${prefix}-${suffix}.png`;
	fs.writeFileSync(path, Buffer.from(result.data, "base64"));
	console.log(`captura: ${path}`);
}

async function readPersistedConfig()
{
	return evaluate(`new Promise((resolve, reject) => {
		const open = indexedDB.open(${JSON.stringify(CONFIG_MOUNT)});
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			if (!db.objectStoreNames.contains("FILE_DATA")) {
				db.close();
				resolve(null);
				return;
			}
			const request = db.transaction("FILE_DATA", "readonly")
				.objectStore("FILE_DATA").get(${JSON.stringify(USER_CFG)});
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const entry = request.result;
				db.close();
				resolve(entry && entry.contents ?
					new TextDecoder().decode(entry.contents) : null);
			};
		};
	})`);
}

async function waitForPersistedConfig(fragments, timeoutMs = 20000)
{
	const deadline = Date.now() + timeoutMs;
	let content = null;
	while (Date.now() < deadline)
	{
		content = await readPersistedConfig();
		if (content && fragments.every(fragment => content.includes(fragment)))
			return content;
		await sleep(250);
	}
	throw new Error(`IndexedDB no contiene ${fragments.join(", ")}; último valor: ${content}`);
}

function assertCleanLogs(fromIndex = 0)
{
	const failures = logs.slice(fromIndex).filter(line =>
		line.includes("JS-EXCEPTION") ||
		line.includes("Aborted") ||
		line.includes("ERROR:") ||
		(line.includes("CCacheLoader failed") && line.includes("/ui/")));
	if (failures.length)
		throw new Error(`errores de runtime:\n${failures.join("\n")}`);
}

ws.onopen = async() => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");

		console.log(await waitForLog(
			"WASM persistence: restored 2 mount points before main()", 240000));
		console.log(await waitForLog(
			"SPIKE: Init() done (locale 'en_US', 0 dictionaries loaded)", 240000));
		console.log(await waitForLog("SPIKE: InitGraphics() done", 240000));
		await refreshCanvasOrigin();

		// Perfil limpio: cerrar el splash que fuerza la versión 0 del default.
		// Su preferencia queda fuera del alcance de este spike (ya la cubre el
		// Spike 18); aquí se conserva marcada deliberadamente.
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 60000));
		let mark = logs.length;
		await click(SPLASH_OK);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));

		// Opciones: editar mediante eventos de teclado reales y guardar mediante
		// el callback original de options.js.
		await click(SETTINGS);
		await sleep(700);
		mark = logs.length;
		await click(SUBMENU_OPTIONS);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 30000, mark));
		await sleep(800);
		await replaceText(PLAYER_NAME_INPUT, PLAYER_NAME);
		await screenshot("opcion-editada");
		await click(OPTIONS_SAVE);
		const optionConfig = await waitForPersistedConfig([
			`playername.singleplayer = "${PLAYER_NAME}"`,
		]);
		console.log(`IndexedDB: opción persistida (${optionConfig.length} bytes)`);
		await screenshot("opcion-guardada");

		mark = logs.length;
		await click(OPTIONS_CLOSE);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));

		// Idioma: abrir el dropdown, seleccionar su segunda fila (`es`) y
		// aceptar. SaveLocale escribe directamente la clave `locale`.
		await click(SETTINGS);
		await sleep(700);
		mark = logs.length;
		await click(SUBMENU_LANGUAGE);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 30000, mark));
		await sleep(700);
		await click(LANGUAGE_DROPDOWN);
		await sleep(500);
		await screenshot("idioma-lista");
		await click(LANGUAGE_SPANISH);
		await sleep(400);
		await screenshot("idioma-es-seleccionado");

		mark = logs.length;
		await click(LANGUAGE_ACCEPT);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));
		const fullConfig = await waitForPersistedConfig([
			`playername.singleplayer = "${PLAYER_NAME}"`,
			'locale = "es"',
		]);
		console.log(`IndexedDB: idioma y opción persistidos (${fullConfig.length} bytes)`);
		await sleep(1000);
		await screenshot("menu-es-inmediato");
		assertCleanLogs();

		// La primera URL llevaba ?arg=-locale=en_US. Navegar al arnés sin ese
		// override fuerza a Init a obtener el locale exclusivamente de user.cfg.
		mark = logs.length;
		await send("Page.navigate", { url: "http://127.0.0.1:8095/index.html" });
		console.log(await waitForLog(
			"WASM persistence: restored 2 mount points before main()", 240000, mark));
		console.log(await waitForLog(
			"SPIKE: Init() done (locale 'es', 1 dictionary loaded)", 240000, mark));
		console.log(await waitForLog("SPIKE: InitGraphics() done", 240000, mark));
		await sleep(2500);

		const restoredConfig = await evaluate(
			`FS.readFile(${JSON.stringify(USER_CFG)}, { encoding: "utf8" })`);
		if (!restoredConfig.includes(`playername.singleplayer = "${PLAYER_NAME}"`) ||
			!restoredConfig.includes('locale = "es"'))
			throw new Error(`user.cfg restaurado incompleto: ${restoredConfig}`);
		console.log(`MEMFS: idioma y opción restaurados (${restoredConfig.length} bytes)`);

		// `gui.splashscreen.enable` se dejó en true a propósito, así que el mod
		// debe abrirlo también en la segunda carga. Cerrarlo permite continuar
		// con la comprobación visual de Opciones en español.
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 60000, mark));
		mark = logs.length;
		await click(SPLASH_OK);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));
		await sleep(700);
		await screenshot("recarga-es");

		// Reabrir Opciones deja el nombre persistido visible en el control.
		await click(SETTINGS);
		await sleep(700);
		mark = logs.length;
		await click(SUBMENU_OPTIONS);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 30000, mark));
		await sleep(1000);
		await screenshot("opcion-restaurada-es");
		mark = logs.length;
		await click(OPTIONS_CLOSE);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));

		assertCleanLogs();
		console.log("SPIKE 19 REGRESSION OK");
		process.exit(0);
	}
	catch (error)
	{
		console.error("FALLO:", error.message);
		console.error("--- últimos logs ---");
		for (const line of logs.slice(-80))
			console.error(line);
		process.exit(1);
	}
};
