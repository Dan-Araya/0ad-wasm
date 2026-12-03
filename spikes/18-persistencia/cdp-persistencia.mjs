// node cdp-persistencia.mjs <targetId> <prefijo-salida>
//
// Prueba end-to-end del IDBFS del build visual:
//   1. arranque limpio -> aparece el splash;
//   2. OK guarda user.cfg y un probe en saves/;
//   3. IndexedDB recibe ambos archivos automáticamente;
//   4. reload -> user.cfg y el probe se restauran antes de Init();
//   5. IndexedDB deshabilitado -> el motor falla abierto sobre MEMFS.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike18";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];
let canvasOrigin = { x: 0, y: 0 };

const CONFIG_MOUNT = "/home/web_user/.config/0ad";
const USER_MOUNT = "/home/web_user/.local/share/0ad";
const USER_CFG = `${CONFIG_MOUNT}/config/user.cfg`;
const SAVE_PROBE = `${USER_MOUNT}/saves/spike18-idbfs-probe.txt`;
const PROBE_TEXT = "spike18 survives reload";
const SPLASH_CHECKBOX = { x: 218, y: 542 };
const SPLASH_OK = { x: 348, y: 583 };

function send(method, params = {})
{
	return new Promise((resolve, reject) => {
		const id = nextId++;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
}

function waitForLog(substr, timeoutMs, fromIndex = 0)
{
	const hit = logs.slice(fromIndex).find(line => line.includes(substr));
	if (hit)
		return Promise.resolve(hit);

	return new Promise((resolve, reject) => {
		const timeout = setTimeout(
			() => reject(new Error(`TIMEOUT esperando log: ${substr}`)), timeoutMs);
		logWaiters.push({
			substr,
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
		const text = (message.params.args || [])
			.map(argument => argument.value ?? argument.description ?? "")
			.join(" ");
		logs.push(text);
		logWaiters = logWaiters.filter(waiter => {
			if (logs.length - 1 >= waiter.fromIndex && text.includes(waiter.substr))
			{
				waiter.resolve(text);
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

async function readPersistedText(databaseName, path)
{
	return evaluate(`new Promise((resolve, reject) => {
		const open = indexedDB.open(${JSON.stringify(databaseName)});
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			if (!db.objectStoreNames.contains("FILE_DATA")) {
				db.close();
				resolve(null);
				return;
			}
			const request = db.transaction("FILE_DATA", "readonly")
				.objectStore("FILE_DATA").get(${JSON.stringify(path)});
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const entry = request.result;
				db.close();
				resolve(entry && entry.contents ? new TextDecoder().decode(entry.contents) : null);
			};
		};
	})`);
}

async function waitForPersistedText(databaseName, path, fragment, timeoutMs = 20000)
{
	const deadline = Date.now() + timeoutMs;
	let lastValue = null;
	while (Date.now() < deadline)
	{
		lastValue = await readPersistedText(databaseName, path);
		if (lastValue?.includes(fragment))
			return lastValue;
		await sleep(250);
	}
	throw new Error(`IndexedDB no persistió ${path}; último valor: ${lastValue}`);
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
	await sleep(300);
	await mouse("mousePressed", point, { button: "left", clickCount: 1, buttons: 1 });
	await sleep(120);
	await mouse("mouseReleased", point, { button: "left", clickCount: 1 });
}

async function screenshot(name)
{
	const rect = JSON.parse(await evaluate(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
	canvasOrigin = { x: rect.x, y: rect.y };
	const result = await send("Page.captureScreenshot", {
		clip: { x: rect.x, y: rect.y, width: 1024, height: 768, scale: 1 },
		captureBeyondViewport: true,
	});
	fs.writeFileSync(name, Buffer.from(result.data, "base64"));
	console.log(`captura: ${name}`);
}

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");

		console.log(await waitForLog(
			"WASM persistence: restored 2 mount points before main()", 240000));
		console.log(await waitForLog("SPIKE: InitGraphics() done", 240000));
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 60000));
		await sleep(1500);
		await screenshot(`${prefix}-primera-carga.png`);

		let mark = logs.length;
		// El mod inicializa la casilla desde config y su default es true. Para
		// que el criterio sea "la versión guardada evita el siguiente splash",
		// el usuario debe desmarcar explícitamente "Show this message...".
		await click(SPLASH_CHECKBOX);
		await sleep(500);
		await screenshot(`${prefix}-splash-desmarcado.png`);
		await click(SPLASH_OK);
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 1", 30000, mark));

		await evaluate(`FS.writeFile(${JSON.stringify(SAVE_PROBE)}, ${JSON.stringify(PROBE_TEXT)})`);
		const persistedConfig = await waitForPersistedText(
			CONFIG_MOUNT, USER_CFG, "gui.splashscreen.version");
		const persistedSave = await waitForPersistedText(
			USER_MOUNT, SAVE_PROBE, PROBE_TEXT);
		console.log(`IndexedDB: user.cfg persistido (${persistedConfig.length} bytes)`);
		console.log(`IndexedDB: ${JSON.stringify(persistedConfig)}`);
		console.log(`IndexedDB: probe persistido (${persistedSave.length} bytes)`);

		mark = logs.length;
		await send("Page.reload", { ignoreCache: true });
		console.log(await waitForLog(
			"WASM persistence: restored 2 mount points before main()", 240000, mark));
		console.log(await waitForLog("SPIKE: InitGraphics() done", 240000, mark));
		await sleep(4000);

		const restoredConfig = await evaluate(
			`FS.readFile(${JSON.stringify(USER_CFG)}, { encoding: "utf8" })`);
		const restoredSave = await evaluate(
			`FS.readFile(${JSON.stringify(SAVE_PROBE)}, { encoding: "utf8" })`);
		console.log(`MEMFS restaurado: ${JSON.stringify(restoredConfig)}`);
		if (!restoredConfig.includes("gui.splashscreen.version"))
			throw new Error("user.cfg no fue restaurado antes de Init()");
		if (restoredSave !== PROBE_TEXT)
			throw new Error(`probe restaurado incorrectamente: ${restoredSave}`);

		const reloadLogs = logs.slice(mark);
		if (reloadLogs.some(line => line.includes("SPIKE: GUI page stack depth is now 2")))
			throw new Error("el splash reapareció después de restaurar user.cfg");
		await screenshot(`${prefix}-recarga-persistida.png`);

		// Simula un navegador que no ofrece IndexedDB. El script de plataforma
		// debe continuar sobre MEMFS y el motor tiene que llegar otra vez al GUI.
		await send("Page.addScriptToEvaluateOnNewDocument", {
			source: "Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });",
		});
		mark = logs.length;
		await send("Page.reload", { ignoreCache: true });
		console.log(await waitForLog(
			"WASM persistence: IndexedDB unavailable; using ephemeral storage", 240000, mark));
		console.log(await waitForLog("SPIKE: InitGraphics() done", 240000, mark));
		console.log(await waitForLog("SPIKE: GUI page stack depth is now 2", 60000, mark));

		console.log("PERSISTENCE REGRESSION OK");
		process.exit(0);
	}
	catch (error)
	{
		console.error("FALLO:", error.message);
		console.error("--- últimos logs ---");
		for (const line of logs.slice(-50))
			console.error(line);
		process.exit(1);
	}
};
