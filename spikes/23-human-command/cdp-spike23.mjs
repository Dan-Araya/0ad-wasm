// node cdp-spike23.mjs <targetId> <output-directory>
//
// Drives one real right-click through Chrome into the native input handler,
// waits for the synchronized command to move its entity, and preserves the
// replay emitted by CReplayLogger from browser MEMFS.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const targetId = process.argv[2];
const outputDirectory = process.argv[3] || "/tmp/spike23";
if (!targetId)
	throw new Error("missing CDP target id");
fs.mkdirSync(outputDirectory, { recursive: true });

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

async function captureCanvas(fileName)
{
	const rectangle = JSON.parse(await evaluate(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
	const response = await send("Page.captureScreenshot", {
		format: "png",
		clip: {
			x: rectangle.x,
			y: rectangle.y,
			width: rectangle.width,
			height: rectangle.height,
			scale: 1,
		},
		captureBeyondViewport: true,
	});
	fs.writeFileSync(path.join(outputDirectory, fileName),
		Buffer.from(response.data, "base64"));
}

function replayTurnForMarker(replay, marker)
{
	let turn = null;
	for (const line of replay.split("\n"))
	{
		if (line.startsWith("turn "))
			turn = Number(line.split(" ")[1]);
		if (line.includes(marker))
			return turn;
	}
	return null;
}

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-replay%3Dverify_commands.txt&arg=-command-probe",
		});

		await waitForLog("profiles: replay", 300000);
		const selected = await waitForLog("SPIKE: command probe selected", 300000);
		await waitForLog("SPIKE: first native CRenderer frame presented", 180000);
		const paused = await waitForLog(
			"SPIKE: command probe paused at current turn 50", 300000);
		const rectangle = JSON.parse(await evaluate(`(() => {
			window.scrollTo(0, 0);
			const canvas = document.getElementById("canvas");
			for (const type of ["mousedown", "mouseup"])
				canvas.addEventListener(type, event => console.log(
					"SPIKE: DOM command " + type + " button " + event.button +
					" at " + event.offsetX + " " + event.offsetY), true);
			return JSON.stringify(canvas.getBoundingClientRect().toJSON());
		})()`));
		const click = {
			x: Math.round(rectangle.x + rectangle.width * 0.70),
			y: Math.round(rectangle.y + rectangle.height * 0.58),
		};
		await captureCanvas("spike23-before.png");

		const gestureStart = logs.length;
		await send("Input.dispatchMouseEvent", {
			type: "mousePressed", ...click, button: "right", buttons: 2,
			clickCount: 1,
		});
		await send("Input.dispatchMouseEvent", {
			type: "mouseReleased", ...click, button: "right", buttons: 0,
			clickCount: 1,
		});
		const domGesture = await waitForLog(
			"SPIKE: DOM command mouseup button 2", 30000, gestureStart);
		const posted = await waitForLog(
			"SPIKE: human command posted current turn 50 execution turn 51",
			30000, gestureStart);
		const movement = await waitForLog(
			"SPIKE: human command observable", 180000, gestureStart);
		const summary = await waitForLog(
			"SPIKE: command probe captured 60 full hashes; command count 1; movement observed",
			300000, gestureStart);
		const ready = await waitForLog(
			"SPIKE: command replay ready at /spike23-command-replay.txt",
			60000, gestureStart);
		await captureCanvas("spike23-after.png");

		const replay = await evaluate(
			"new TextDecoder().decode(FS.readFile('/spike23-command-replay.txt'))");
		const marker = '"spike23":"human-command-v1"';
		const commandLines = replay.split("\n").filter(line => line.startsWith("cmd "));
		const markerLines = commandLines.filter(line => line.includes(marker));
		const hashLines = replay.split("\n").filter(line => line.startsWith("hash "));
		const turnLines = replay.split("\n").filter(line => line.startsWith("turn "));
		if (commandLines.length !== 1 || markerLines.length !== 1)
			throw new Error(
				`expected exactly one recorded human command, got ${commandLines.length}/${markerLines.length}`);
		if (hashLines.length !== 60 || turnLines.length !== 60)
			throw new Error(
				`expected 60 turns and hashes, got ${turnLines.length}/${hashLines.length}`);
		const recordedTurn = replayTurnForMarker(replay, marker);
		if (recordedTurn !== 50)
			throw new Error(`human command recorded in replay turn ${recordedTurn}, expected 50`);

		const replayPath = path.join(outputDirectory, "spike23-commands.txt");
		fs.writeFileSync(replayPath, replay);
		const fatal = logs.filter(line =>
			line.includes("Aborted") || line.includes("JS-EXCEPTION") ||
			line.includes("hash MISMATCH") || line.includes("FATAL:"));
		if (fatal.length)
			throw new Error("browser gate failed: " + fatal.slice(0, 5).join(" | "));

		const evidence = {
			assetStats: JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)")),
			inputPath: "DOM/CDP -> SDL2 -> in_dispatch_event -> CommandProbeInputHandler -> ICmpCommandQueue -> CLocalTurnManager",
			selected,
			paused,
			gesture: { click, domGesture, posted },
			movement,
			summary,
			ready,
			replay: {
				file: "spike23-commands.txt",
				sha256: crypto.createHash("sha256").update(replay).digest("hex"),
				turns: turnLines.length,
				fullHashes: hashLines.length,
				commands: commandLines.length,
				humanCommandTurn: recordedTurn,
				humanCommand: markerLines[0],
			},
		};
		fs.writeFileSync(path.join(outputDirectory, "spike23-evidence.json"),
			JSON.stringify(evidence, null, 2));
		console.log("SPIKE 23 BROWSER GATE OK");
		console.log(`human command replay turn: ${recordedTurn}`);
		console.log(`replay sha256: ${evidence.replay.sha256}`);
		console.log(`evidence: ${path.join(outputDirectory, "spike23-evidence.json")}`);
		process.exit(0);
	}
	catch (error)
	{
		console.error("FAIL:", error.message);
		for (const line of logs.filter(line =>
			line.includes("SPIKE: command") || line.includes("SPIKE: human") ||
			line.includes("SPIKE: DOM command") || line.includes("FATAL:")))
			console.error("DIAGNOSTIC:", line);
		for (const line of logs.slice(-100))
			console.error(line);
		process.exit(1);
	}
};
