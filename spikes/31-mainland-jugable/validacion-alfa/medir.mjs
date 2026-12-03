import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { gzipSync } from "node:zlib";

const [port, url, output] = process.argv.slice(2);
const observer = process.env.WASM_CDP_OBSERVER
	? await import(path.resolve(process.env.WASM_CDP_OBSERVER))
	: null;
const endpoint = `http://127.0.0.1:${port}`;
const version = await (await fetch(endpoint + "/json/version")).json();
const tabs = await (await fetch(endpoint + "/json/list")).json();
const tab = tabs.find(item => item.type === "page" && item.url === "about:blank");
if (!tab) throw new Error("Se requiere una pestaña about:blank");
fs.mkdirSync(output, { recursive: true });

async function connect(address, onEvent = () => {}) {
	const ws = new WebSocket(address);
	await new Promise((resolve, reject) => {
		ws.onopen = resolve;
		ws.onerror = reject;
	});
	const pending = new Map();
	let id = 0;
	ws.onmessage = ({ data }) => {
		const message = JSON.parse(data);
		if (!message.id) return onEvent(message);
		const { resolve, reject } = pending.get(message.id);
		pending.delete(message.id);
		if (message.error) reject(new Error(JSON.stringify(message.error)));
		else resolve(message.result);
	};
	ws.onclose = () => {
		for (const { reject } of pending.values())
			reject(new Error("Chrome cerró la conexión de DevTools"));
		pending.clear();
	};
	return {
		send: (method, params = {}) => new Promise((resolve, reject) => {
			if (ws.readyState !== WebSocket.OPEN) {
				reject(new Error("La conexión de DevTools no está abierta"));
				return;
			}
			pending.set(++id, { resolve, reject });
			ws.send(JSON.stringify({ id, method, params }));
		}),
		close: () => ws.close(),
	};
}

const logs = [];
const responses = new Map();
const responseHashes = new Map();
const started = performance.now();
function record(label, data) {
	const entry = { ms: Math.round(performance.now() - started), label, data };
	fs.appendFileSync(path.join(output, "eventos.jsonl"), JSON.stringify(entry) + "\n");
	return entry;
}

const browser = await connect(version.webSocketDebuggerUrl);
const { gpu } = await browser.send("SystemInfo.getInfo");
delete version.webSocketDebuggerUrl;
record("Chrome", version);
record("GPU de Chrome", gpu);
browser.close();
const page = await connect(tab.webSocketDebuggerUrl, ({ method, params }) => {
	observer?.onEvent(method, params, performance.now() - started);
	if (method === "Runtime.consoleAPICalled") {
		const message = params.args.map(arg => arg.value ?? arg.description).join(" ");
		logs.push(record("consola " + params.type, message));
		if (message.includes('Assertion failed: "!m_InsideFramebufferPass"')) {
			fs.writeFileSync(path.join(output, "pila-cdp.json"),
				JSON.stringify(params.stackTrace, null, 2) + "\n");
		}
	} else if (method === "Runtime.exceptionThrown" || method === "Log.entryAdded" ||
		method === "Page.javascriptDialogOpening") {
		logs.push(record(method, params));
	} else if (method === "Network.responseReceived") {
		const { url, status, mimeType, fromDiskCache, fromServiceWorker } = params.response;
		const name = new URL(url).pathname.split("/").at(-1);
		if (/^(index\.html|asset-index\.json|pyrogenesis(?:-corregido)?\.(?:js|wasm))$/.test(name))
			responses.set(params.requestId, { name, url, status, mimeType, fromDiskCache, fromServiceWorker });
	} else if (method === "Network.loadingFinished" && responses.has(params.requestId)) {
		const { name, ...response } = responses.get(params.requestId);
		responses.delete(params.requestId);
		responseHashes.set(name, saveResponseHash(params.requestId, name, response));
	}
});
const { send } = page;
async function saveResponseHash(requestId, name, response) {
	try {
		const { body, base64Encoded } = await send("Network.getResponseBody", { requestId });
		const bytes = Buffer.from(body, base64Encoded ? "base64" : "utf8");
		return record("respuesta HTTP recibida", {
			name, ...response, bytes: bytes.length,
			sha256: createHash("sha256").update(bytes).digest("hex"),
		});
	} catch (error) {
		return record("error al leer respuesta HTTP", { name, ...response, error: error.message });
	}
}
async function evaluate(expression) {
	const { result, exceptionDetails } = await send("Runtime.evaluate", {
		expression, returnByValue: true, awaitPromise: true,
	});
	if (exceptionDetails) throw new Error(result.description);
	return result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(pattern, since = 0, timeout = 240000) {
	const deadline = performance.now() + timeout;
	while (performance.now() < deadline) {
		const hit = logs.slice(since).find(entry =>
			typeof entry.data === "string" && entry.data.includes(pattern));
		if (hit) return hit;
		await sleep(75);
	}
	throw new Error("Sin mensaje: " + pattern);
}
const rect = () => evaluate("document.querySelector('canvas').getBoundingClientRect().toJSON()");
async function shot(name) {
	await evaluate("window.scrollTo(0, 0)");
	const { x, y, width, height } = await rect();
	const { data } = await send("Page.captureScreenshot", {
		format: "webp", quality: 83, captureBeyondViewport: true,
		clip: { x, y, width, height, scale: 1 },
	});
	fs.writeFileSync(path.join(output, name + ".webp"), Buffer.from(data, "base64"));
}
async function click(sx, sy, button = "left", label = "", modifiers = 0) {
	await evaluate(`(() => {
		const y = document.querySelector("canvas").getBoundingClientRect().y + ${sy};
		if (y > innerHeight - 20 || y < 20) window.scrollBy(0, y - innerHeight / 2);
	})()`);
	const bounds = await rect();
	const point = { x: bounds.x + sx, y: bounds.y + sy, modifiers };
	await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
	await sleep(100);
	await send("Input.dispatchMouseEvent", {
		type: "mousePressed", ...point, button, clickCount: 1,
		buttons: button === "left" ? 1 : 2,
	});
	await sleep(80);
	const mark = record("clic", { sx, sy, button, label, modifiers });
	await send("Input.dispatchMouseEvent", {
		type: "mouseReleased", ...point, button, clickCount: 1,
	});
	return mark;
}
async function key(key, code, vk) {
	for (const type of ["keyDown", "keyUp"]) {
		await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk });
		await sleep(120);
	}
}
async function frames(name, seconds) {
	const data = await evaluate(`new Promise(resolve => {
		const gaps = [];
		let start, previous;
		function sample(now) {
			if (start === undefined) start = now;
			else gaps.push(now - previous);
			previous = now;
			if (now - start < ${seconds * 1000}) requestAnimationFrame(sample);
			else resolve({ start, end: now, gaps, visible: document.visibilityState });
		}
		requestAnimationFrame(sample);
	})`);
	const sorted = [...data.gaps].sort((a, b) => a - b);
	const percentile = value => sorted[Math.ceil(sorted.length * value) - 1];
	const stats = {
		n: sorted.length, ms: data.end - data.start, median: percentile(0.5),
		p95: percentile(0.95), p99: percentile(0.99), max: sorted.at(-1),
	};
	fs.writeFileSync(path.join(output, name + ".json"), JSON.stringify({ stats, ...data }));
	record(name, stats);
	return stats;
}
async function replay() {
	const commands = await readReplay();
	fs.writeFileSync(path.join(output, "partida.commands.txt.gz"), gzipSync(commands));
	return commands.split("\n").at(-2);
}
function readReplay() {
	const marker = logs.findLast(entry => /^FILES\| Replay written to '/.test(entry.data));
	const directory = marker?.data.match(/Replay written to '([^']+)'/)?.[1];
	if (!directory)
		throw new Error("La consola de Chrome todavía no registra la ruta del replay");
	return evaluate(`FS.readFile(${JSON.stringify(directory + "/commands.txt")}, { encoding: "utf8" })`);
}
async function turn() {
	return Number([...((await readReplay()).matchAll(/^turn (\d+)/gm))].at(-1)[1]);
}
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
if (process.env.WASM_HASH_RESPONSES)
	await send("Network.enable", { maxTotalBufferSize: 64 * 1024 * 1024, maxResourceBufferSize: 32 * 1024 * 1024 });
await observer?.setup(send, { output, url });
if (process.env.WASM_TRACE_UNIFORMS) {
	await send("Page.addScriptToEvaluateOnNewDocument", {
		source: fs.readFileSync(process.env.WASM_TRACE_UNIFORMS, "utf8"),
	});
}
await send("Page.bringToFront");
record("navegación", url);
await send("Page.navigate", { url });

// Ejecutar acciones en orden desde stdin. Las coordenadas son relativas al canvas.
const lines = readline.createInterface({ input: process.stdin, terminal: false });
for await (const line of lines) {
	if (!line.trim()) continue;
	try {
		const result = await eval("(async()=>{" + line + "})()");
		console.log(result ?? "OK");
	} catch (error) {
		if (process.env.WASM_FAIL_FAST) {
			page.close();
			throw error;
		}
		console.error(error);
		process.exitCode = 1;
	}
}
page.close();
