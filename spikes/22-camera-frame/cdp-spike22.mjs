// node cdp-spike22.mjs <targetId> <output-prefix>
//
// Browser gate for Spike 22. It drives wheel and middle-button drag through
// Chrome's input domain; C++ only observes camera state and never moves it on
// behalf of the harness.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike22";
if (!targetId)
	throw new Error("missing CDP target id");

const ws = new WebSocket(`ws://127.0.0.1:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let waiters = [];

function send(method, params = {})
{
	return new Promise((resolve, reject) => {
		const id = nextId++;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
}

function waitForLogWhere(predicate, description, timeoutMs, startIndex = 0)
{
	const hit = logs.slice(startIndex).find(predicate);
	if (hit)
		return Promise.resolve(hit);
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`timeout waiting for log: ${description}`)), timeoutMs);
		waiters.push({
			predicate,
			resolve: line => {
				clearTimeout(timer);
				resolve(line);
			},
		});
	});
}

function waitForLog(text, timeoutMs, startIndex = 0)
{
	return waitForLogWhere(line => line.includes(text), text, timeoutMs, startIndex);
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
		const text = (message.params.args || []).map(arg => arg.value).join(" ");
		logs.push(text);
		waiters = waiters.filter(waiter => {
			if (!waiter.predicate(text))
				return true;
			waiter.resolve(text);
			return false;
		});
	}
	else if (message.method === "Runtime.exceptionThrown")
		logs.push("JS-EXCEPTION: " + message.params.exceptionDetails.text);
};

async function evaluate(expression)
{
	const response = await send("Runtime.evaluate", {
		expression,
		returnByValue: true,
		awaitPromise: true,
	});
	if (response.exceptionDetails)
		throw new Error("evaluation failed: " + response.exceptionDetails.text);
	return response.result.value;
}

async function captureCanvas(path)
{
	const rectangle = JSON.parse(await evaluate(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
	const response = await send("Page.captureScreenshot", {
		format: "png",
		clip: {
			x: rectangle.x,
			y: rectangle.y,
			width: 1024,
			height: 768,
			scale: 1,
		},
		captureBeyondViewport: true,
	});
	fs.writeFileSync(path, Buffer.from(response.data, "base64"));
}

function parseCamera(line)
{
	const match = line.match(
		/camera (initial|changed) position (-?[0-9.]+) (-?[0-9.]+) (-?[0-9.]+) pivot (-?[0-9.]+) (-?[0-9.]+) (-?[0-9.]+) zoom (-?[0-9.]+)/);
	if (!match)
		throw new Error(`invalid camera state: ${line}`);
	return {
		label: match[1],
		position: match.slice(2, 5).map(Number),
		pivot: match.slice(5, 8).map(Number),
		zoom: Number(match[8]),
		raw: line,
	};
}

function horizontalDistance(a, b)
{
	return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-replay%3Dverify_commands.txt&arg=-camera-probe",
		});

		await waitForLog("profiles: replay", 300000);
		const actorFocus = await waitForLog("SPIKE: focusing grass actor entity", 300000);
		await waitForLog("SPIKE: CGameView scene and ObjectManager active", 300000);
		await waitForLog("SPIKE: first native CRenderer frame presented", 180000);
		const initial = parseCamera(await waitForLog("SPIKE: camera initial", 180000));
		const canvas = JSON.parse(await evaluate(`(() => {
			window.scrollTo(0, 0);
			const canvas = document.getElementById("canvas");
			for (const type of ["mousedown", "mouseup", "mousemove", "wheel"])
				canvas.addEventListener(type, event => console.log(
					"SPIKE: DOM " + type + " button " + event.button + " buttons " + event.buttons + " delta " + event.deltaY), true);
			const rectangle = canvas.getBoundingClientRect().toJSON();
			console.log("SPIKE: DOM canvas " + JSON.stringify(rectangle));
			return JSON.stringify(rectangle);
		})()`));
		const inputOrigin = {
			x: Math.round(canvas.x + canvas.width * 0.5),
			y: Math.round(canvas.y + canvas.height * 0.5),
		};
		await waitForLog("Turn 50 done (hashes ok so far: 50)", 300000);
		await new Promise(resolve => setTimeout(resolve, 1000));
		await captureCanvas(`${prefix}-before.png`);

		const zoomLogStart = logs.length;
		await send("Input.dispatchMouseEvent", {
			type: "mousePressed", ...inputOrigin, button: "left", buttons: 1,
			clickCount: 1,
		});
		await send("Input.dispatchMouseEvent", {
			type: "mouseReleased", ...inputOrigin, button: "left", buttons: 0,
			clickCount: 1,
		});
		await send("Input.dispatchMouseEvent", {
			type: "mouseMoved", ...inputOrigin, button: "none", buttons: 0,
		});
		await send("Input.dispatchMouseEvent", {
			type: "mouseWheel", ...inputOrigin, deltaX: 0, deltaY: 360,
		});
		const wheelEvent = await waitForLog("SPIKE: input SDL_MOUSEWHEEL", 30000, zoomLogStart);
		const wheelHotkey = await waitForLog("name camera.zoom.wheel.out", 30000, zoomLogStart);
		const zoomed = parseCamera(await waitForLogWhere(line => {
			if (!line.includes("SPIKE: camera changed"))
				return false;
			return Math.abs(parseCamera(line).zoom - initial.zoom) > 1.0;
		}, "wheel-driven zoom", 30000, zoomLogStart));
		await new Promise(resolve => setTimeout(resolve, 500));
		await captureCanvas(`${prefix}-zoom.png`);

		const panLogStart = logs.length;
		await send("Input.dispatchMouseEvent", {
			type: "mousePressed", ...inputOrigin, button: "middle", buttons: 4,
			clickCount: 1,
		});
		for (const [x, y] of [[20, 10], [50, 30], [90, 50]])
		{
			await send("Input.dispatchMouseEvent", {
				type: "mouseMoved", x: inputOrigin.x + x, y: inputOrigin.y + y,
				button: "middle", buttons: 4,
			});
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		await send("Input.dispatchMouseEvent", {
			type: "mouseReleased", x: inputOrigin.x + 90, y: inputOrigin.y + 50,
			button: "middle", buttons: 0,
			clickCount: 1,
		});
		const panEvent = await waitForLog("SPIKE: input SDL_MOUSEMOTION middle", 30000, panLogStart);
		const panHotkey = await waitForLog("name camera.pan", 30000, panLogStart);
		const panned = parseCamera(await waitForLogWhere(line => {
			if (!line.includes("SPIKE: camera changed"))
				return false;
			return horizontalDistance(parseCamera(line).pivot, zoomed.pivot) > 1.0;
		}, "middle-drag camera pan", 30000, panLogStart));
		await new Promise(resolve => setTimeout(resolve, 500));
		await captureCanvas(`${prefix}-pan.png`);

		await waitForLog("Replay complete: 200 hashes ok, 0 mismatches", 600000);

		const actorPaths = [
			"grass_soft_large.xml",
			"grass_la_tall_a",
			"grass_la_tall_b",
			"grass_field.dds",
			"model_transparent.xml",
			"model_common",
		];
		const fatal = logs.filter(line =>
			line.includes("Aborted") || line.includes("JS-EXCEPTION") ||
			actorPaths.some(path => line.includes("ERROR:") && line.includes(path)));
		if (fatal.length)
			throw new Error("browser gate failed: " + fatal.slice(0, 5).join(" | "));

		const assetStats = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const evidence = {
			assetStats,
			actorFocus,
			inputPath: "DOM/CDP -> SDL2 -> in_dispatch_event -> hotkeys -> game_view_handler",
			inputEvidence: { wheelEvent, wheelHotkey, panEvent, panHotkey },
			nativeRendererFrame: true,
			camera: {
				initial,
				zoomed,
				panned,
				zoomDelta: zoomed.zoom - initial.zoom,
				panPivotDelta: horizontalDistance(panned.pivot, zoomed.pivot),
			},
			replay: "200 hashes ok, 0 mismatches",
			actorErrors: [],
			knownMissingActors: logs.filter(line =>
				line.includes("CObjectManager::FindActorDef(): Cannot find actor")).length,
		};
		fs.writeFileSync(`${prefix}-evidence.json`, JSON.stringify(evidence, null, 2));
		console.log("SPIKE 22 BROWSER GATE OK");
		console.log(`zoom delta: ${evidence.camera.zoomDelta.toFixed(3)}`);
		console.log(`pan pivot delta: ${evidence.camera.panPivotDelta.toFixed(3)}`);
		console.log(`evidence: ${prefix}-evidence.json`);
		process.exit(0);
	}
	catch (error)
	{
		console.error("FAIL:", error.message);
		for (const line of logs.filter(line =>
			line.includes("SPIKE: input") || line.includes("SPIKE: DOM") ||
			line.includes("SPIKE: camera")))
			console.error("DIAGNOSTIC:", line);
		for (const line of logs.slice(-80))
			console.error(line);
		process.exit(1);
	}
};
