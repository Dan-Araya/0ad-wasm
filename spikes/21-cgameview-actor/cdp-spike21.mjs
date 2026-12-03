// node cdp-spike21.mjs <targetId> <output-prefix>
//
// Browser gate for Spike 21. It starts the frozen replay through the real
// CGameView scene, hides the unrelated pregame GUI, captures the canvas, and
// rejects any failure in the deliberately small grass-actor closure.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike21";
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

function waitForLog(text, timeoutMs)
{
	const hit = logs.find(line => line.includes(text));
	if (hit)
		return Promise.resolve(hit);
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`timeout waiting for log: ${text}`)), timeoutMs);
		waiters.push({
			text,
			resolve: line => {
				clearTimeout(timer);
				resolve(line);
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
		const text = (message.params.args || []).map(arg => arg.value).join(" ");
		logs.push(text);
		waiters = waiters.filter(waiter => {
			if (!text.includes(waiter.text))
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

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-replay%3Dverify_commands.txt&arg=-noguidraw",
		});

		await waitForLog("profiles: replay", 300000);
		const actorFocus = await waitForLog("SPIKE: focusing grass actor entity", 300000);
		await waitForLog("SPIKE: CGameView scene and ObjectManager active", 300000);
		await waitForLog("SPIKE: first CRenderer frame presented", 180000);
		// Meshes/textures progress through the regular async loader. Capture only
		// after a fixed replay milestone, not immediately after the first terrain
		// frame, so the image proves the actor rather than merely its scene.
		await waitForLog("Turn 50 done (hashes ok so far: 50)", 300000);
		await new Promise(resolve => setTimeout(resolve, 1000));
		await captureCanvas(`${prefix}-actor.png`);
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
			throw new Error("actor closure failed: " + fatal.slice(0, 5).join(" | "));

		const assetStats = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const evidence = {
			assetStats,
			cGameViewActive: true,
			actorFocus,
			firstFramePresented: true,
			replay: "200 hashes ok, 0 mismatches",
			actorErrors: [],
			knownMissingActors: logs.filter(line =>
				line.includes("CObjectManager::FindActorDef(): Cannot find actor")).length,
		};
		fs.writeFileSync(`${prefix}-evidence.json`, JSON.stringify(evidence, null, 2));
		console.log("SPIKE 21 BROWSER GATE OK");
		console.log(`actor screenshot: ${prefix}-actor.png`);
		console.log(`known out-of-scope missing actors: ${evidence.knownMissingActors}`);
		console.log(`evidence: ${prefix}-evidence.json`);
		process.exit(0);
	}
	catch (error)
	{
		console.error("FAIL:", error.message);
		for (const line of logs.slice(-50))
			console.error(line);
		process.exit(1);
	}
};
