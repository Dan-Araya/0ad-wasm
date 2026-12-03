// node cdp-fase-c.mjs <targetId> <output-prefix>
//
// Phase C gate:
//   1. the canonical visual target starts from the HTTP startup index;
//   2. a real pregame-background group is absent from the mounted VFS,
//      fetched after main(), repopulated, and then visible to native code;
//   3. a second request reuses the in-memory group;
//   4. navigation with -replay selects the replay profile before main() and
//      completes the 200-hash visual replay without the old .data bundle.
import fs from "node:fs";

const targetId = process.argv[2];
const prefix = process.argv[3] || "/tmp/spike20c";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let waiters = [];
let network = { bytes: 0, requests: 0, assets: 0 };
const requestUrls = new Map();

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

function resetObservation()
{
	logs.length = 0;
	waiters = [];
	network = { bytes: 0, requests: 0, assets: 0 };
	requestUrls.clear();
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
	else if (message.method === "Network.requestWillBeSent")
		requestUrls.set(message.params.requestId, message.params.request.url);
	else if (message.method === "Network.loadingFinished")
	{
		const url = requestUrls.get(message.params.requestId) || "";
		const bytes = message.params.encodedDataLength || 0;
		network.bytes += bytes;
		++network.requests;
		if (url.includes("/assets/"))
			network.assets += bytes;
	}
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

async function screenshot(path)
{
	const rectangle = JSON.parse(await evaluate(
		"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
	const response = await send("Page.captureScreenshot", {
		clip: { x: rectangle.x, y: rectangle.y, width: 1024, height: 768, scale: 1 },
		captureBeyondViewport: true,
	});
	fs.writeFileSync(path, Buffer.from(response.data, "base64"));
}

function assertCleanLogs(phase)
{
	const fatal = logs.filter(line =>
		line.includes("Aborted") || line.includes("JS-EXCEPTION") ||
		line.includes("WASM asset startup failed"));
	if (fatal.length)
		throw new Error(`${phase}: ${fatal.slice(0, 3).join(" | ")}`);
}

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");
		await send("Network.enable");

		await send("Network.clearBrowserCache");
		await evaluate("caches.keys().then(names => Promise.all(names.filter(n => n.startsWith('0ad-assets-')).map(n => caches.delete(n))))");
		resetObservation();
		await send("Page.navigate", { url: "http://127.0.0.1:8095/index.html" });
		await waitForLog("WASM assets: startup ready", 180000);
		await waitForLog("SPIKE: InitGraphics() done", 180000);
		await waitForLog("SPIKE: first CRenderer frame presented", 90000).catch(() => {});

		const startup = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const probe = await evaluate(
			"fetch('asset-index.json').then(r => r.json()).then(i => i.groups['pregame-backgrounds'].probes[0])");
		const before = await evaluate(
			`Module.ccall('WasmVfsFileExists', 'number', ['string'], [${JSON.stringify(probe)}])`);
		if (before !== 0)
			throw new Error(`late-load probe was already present in the VFS: ${probe}`);

		const late = JSON.parse(await evaluate(
			"Module.loadAssetGroup('pregame-backgrounds').then(value => JSON.stringify(value))"));
		if (!Object.values(late.vfsProbes).every(Boolean))
			throw new Error("late group did not become visible in the native VFS");
		const reused = JSON.parse(await evaluate(
			"Module.loadAssetGroup('pregame-backgrounds').then(value => JSON.stringify(value))"));
		if (!reused.reused)
			throw new Error("second late-group request was not reused");
		assertCleanLogs("late-load");
		await screenshot(`${prefix}-late-group.png`);
		const menuNetwork = { ...network };

		resetObservation();
		await send("Page.navigate", { url: "http://127.0.0.1:8095/index.html" });
		await waitForLog("WASM assets: startup ready", 180000);
		await waitForLog("SPIKE: InitGraphics() done", 180000);
		const menuReload = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		if (menuReload.startup.networkBytes !== 0 || menuReload.startup.cacheBytes === 0)
			throw new Error("second menu visit did not come from Cache Storage");
		assertCleanLogs("menu-reload");
		const menuReloadNetwork = { ...network };

		resetObservation();
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-replay%3Dverify_commands.txt",
		});
		await waitForLog("WASM assets: startup ready", 300000);
		await waitForLog("profiles: replay", 300000);
		await waitForLog("Replay complete: 200 hashes ok, 0 mismatches", 600000);
		assertCleanLogs("replay");
		const replay = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const replayNetwork = { ...network };

		const evidence = {
			startup,
			late: { probe, before, result: late, reused },
			menuNetwork,
			menuReload,
			menuReloadNetwork,
			replay,
			replayNetwork,
		};
		fs.writeFileSync(`${prefix}-evidence.json`, JSON.stringify(evidence, null, 2));
		console.log("SPIKE 20 PHASE C OK");
		console.log(`late VFS probe: ${probe}`);
		console.log(`menu network: ${menuNetwork.bytes} bytes; replay navigation: ${replayNetwork.bytes} bytes`);
		console.log(`second menu startup: ${menuReload.startup.cacheBytes} cache bytes, 0 asset network bytes`);
		console.log(`evidence: ${prefix}-evidence.json`);
		process.exit(0);
	}
	catch (error)
	{
		console.error("FAIL:", error.message);
		for (const line of logs.slice(-40))
			console.error(line);
		process.exit(1);
	}
};
