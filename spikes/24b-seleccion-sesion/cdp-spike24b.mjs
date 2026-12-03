// node cdp-spike24b.mjs <targetId> <output-directory> [--search]
//
// Spike 24B: page_session.xml of the public mod is opened on top of the live
// session of Spike 23, and the whole gesture belongs to the mod:
//
//   left click  -> handleInputBeforeGui -> Engine.PickEntityAtPoint -> g_Selection
//   right click -> determineAction -> unit_actions.js "move".execute
//                  -> Engine.PostNetworkCommand -> ICmpCommandQueue
//
// C++ only observes. The gate demands that the entity was chosen by the
// gesture, that exactly one synchronized command was recorded, that the unit
// moved, and that the fifty hashes before the order are byte-identical to the
// Spike 23 oracle: opening the session GUI and selecting a unit must not
// perturb the simulation.
//
// --search stops right after the selection and reports which pixel hit the
// unit. It exists to freeze SELECTION_PIXEL in the reproduction guide when the
// camera framing changes, not to run the gate.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const targetId = process.argv[2];
const outputDirectory = process.argv[3] || "/tmp/spike24b";
const search = process.argv.includes("--search");
if (!targetId)
	throw new Error("missing CDP target id");
fs.mkdirSync(outputDirectory, { recursive: true });

// Frozen SDL pixels, the same coordinate space the engine logs and Spike 23
// recorded. A CDP viewport coordinate becomes the pixel the Emscripten SDL2
// port delivers by subtracting the canvas origin, and nothing else: the port
// re-reads getBoundingClientRect on every event and the canvas is not scaled
// (SDL_emscriptenevents.c computes window->w / client_w, which is 1024/1024).
// So with the canvas anchored instead of centred — see index.html — the
// conversion is the identity and this estimate is zero. It stayed at eight for
// three spikes because a centred canvas moved half a scrollbar while the page
// laid out, and the measurement below absorbed the difference (Spike 26,
// fase 0). Every click still measures it again from the engine's own report.
const CDP_TO_SDL_X = 0;
// Where CGameView projects entity 151 with the frame this harness sets up.
const SELECTION_PIXEL = { x: 466, y: 354 };
// The Spike 23/24A destination: far enough from the unit for a visible walk.
const ORDER_PIXEL = { x: 717, y: 445 };
// Tried in order around the frozen pixel; the run reports which one hit.
const SELECTION_NEIGHBOURHOOD = [
	{ dx: 0, dy: 0 }, { dx: 0, dy: -8 }, { dx: 0, dy: -16 }, { dx: 0, dy: 8 },
	{ dx: -8, dy: 0 }, { dx: 8, dy: 0 }, { dx: -8, dy: -8 }, { dx: 8, dy: -8 },
];

const canonicalReplay = fs.readFileSync(
	path.resolve("spikes/23-human-command/spike23-commands.txt"), "utf8");
const canonicalHashes = canonicalReplay.split("\n").filter(line => line.startsWith("hash "));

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

function canvasPoint(rectangle, sdlPixel, offset = { x: CDP_TO_SDL_X, y: 0 })
{
	return {
		x: Math.round(rectangle.x + sdlPixel.x + offset.x),
		y: Math.round(rectangle.y + sdlPixel.y + offset.y),
	};
}

async function click(point, button)
{
	const buttons = button === "right" ? 2 : 1;
	await send("Input.dispatchMouseEvent", {
		type: "mouseMoved", ...point, button: "none", buttons: 0,
	});
	await send("Input.dispatchMouseEvent", {
		type: "mousePressed", ...point, button, buttons, clickCount: 1,
	});
	await send("Input.dispatchMouseEvent", {
		type: "mouseReleased", ...point, button, buttons: 0, clickCount: 1,
	});
}

function lastSelection()
{
	const line = logs.filter(text => text.includes("SPIKE: session selection is now")).pop();
	if (!line)
		return null;
	return line.match(/session selection is now \[([^\]]*)\]/)?.[1] ?? null;
}

// The engine's passive observer prints, on every mouse-up, the pixel the SDL
// port actually delivered and where the framed unit projects. Both are
// diagnostics, not decisions: they say where to aim, never which entity to
// take — the entity always comes back from Engine.PickEntityAtPoint through the
// mod's own g_Selection.
function lastGesture(startIndex = 0)
{
	const line = logs.slice(startIndex).filter(
		text => text.includes("SPIKE: gesture button")).pop();
	const delivered = line?.match(/up at (-?\d+) (-?\d+)/);
	const projected = line?.match(/projects to (-?\d+) (-?\d+)/);
	return {
		delivered: delivered ? { x: Number(delivered[1]), y: Number(delivered[2]) } : null,
		projected: projected ? { x: Number(projected[1]), y: Number(projected[2]) } : null,
	};
}

// CDP page coordinates and the pixel the Emscripten SDL2 port reports differ by
// the canvas offset, which the page layout can still move after load. Every
// click is therefore aimed with the offset measured on the previous one.
let sdlOffset = { x: CDP_TO_SDL_X, y: 0 };

// Everything that can turn a CDP viewport coordinate into the pixel the SDL2
// port reports: the canvas origin (a translation) and the ratio between the
// backing store and the laid-out box (a scale). Sampled before and after every
// click so the run can tell a layout that moved from a scale that was never one.
const GEOMETRY = `(() => {
	const canvas = document.getElementById("canvas");
	const rect = canvas.getBoundingClientRect();
	return JSON.stringify({
		x: rect.x, y: rect.y, width: rect.width, height: rect.height,
		clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight,
		backingWidth: canvas.width, backingHeight: canvas.height,
		scrollX: window.scrollX, scrollY: window.scrollY,
		innerWidth: window.innerWidth, innerHeight: window.innerHeight,
		documentHeight: document.documentElement.scrollHeight,
		devicePixelRatio: window.devicePixelRatio,
	});
})()`;

// Fase 0 of Spike 26: the diagnosis of the 24B gate failure ends in an
// inference (the canvas moved), not a measurement. This records the geometry of
// every click so the inference can be confirmed or discarded before any fix.
const geometryLog = [];

async function aim(rectangle, sdlPixel, button, label = "")
{
	// The canvas rectangle is re-read on every click: Page.captureScreenshot with
	// captureBeyondViewport resizes the viewport, and the growing log div can add
	// or drop the page scrollbar, both of which move the centred canvas.
	const before = JSON.parse(await evaluate(GEOMETRY));
	const point = canvasPoint(before, sdlPixel, sdlOffset);
	const start = logs.length;
	const aimedWith = { ...sdlOffset };
	await click(point, button);
	await waitForLog("SPIKE: gesture button", 5000, start).catch(() => {});
	const { delivered } = lastGesture(start);
	const after = JSON.parse(await evaluate(GEOMETRY));
	geometryLog.push({
		label, button, sdlPixel, aimedWith, point, delivered, before, after,
		// If the port were a pure translation by the live rect, this would be
		// exactly the delivered pixel.
		predictedFromBefore: { x: point.x - before.x, y: point.y - before.y },
		predictedFromAfter: { x: point.x - after.x, y: point.y - after.y },
	});
	console.error(`GEOMETRY ${label || button}: asked ${sdlPixel.x},${sdlPixel.y} ` +
		`offset ${aimedWith.x},${aimedWith.y} point ${point.x},${point.y} ` +
		`delivered ${delivered ? `${delivered.x},${delivered.y}` : "none"} ` +
		`rect.x ${before.x}->${after.x} rect.y ${before.y}->${after.y} ` +
		`box ${before.width}x${before.height} client ${before.clientWidth}x${before.clientHeight} ` +
		`backing ${before.backingWidth}x${before.backingHeight} ` +
		`scroll ${before.scrollX},${before.scrollY} viewport ${before.innerWidth}x${before.innerHeight} ` +
		`predicted ${point.x - before.x},${point.y - before.y}`);
	if (delivered)
		sdlOffset = {
			x: sdlOffset.x + sdlPixel.x - delivered.x,
			y: sdlOffset.y + sdlPixel.y - delivered.y,
		};
	return { point, delivered, start };
}

async function tryPixel(rectangle, sdlPixel)
{
	const { point, delivered, start } = await aim(rectangle, sdlPixel, "left", "search");
	try
	{
		await waitForLog("SPIKE: session selection is now", 2000, start);
	}
	catch
	{
		return null;
	}
	const selection = lastSelection();
	return selection ? { point, sdlPixel: delivered || sdlPixel, selection } : null;
}

async function selectByGesture(rectangle)
{
	// The frozen pixel and its neighbourhood first; then, if the camera framing
	// ever moves, the pixel the engine itself reports for the framed unit.
	const candidates = SELECTION_NEIGHBOURHOOD.map(offset => ({
		x: SELECTION_PIXEL.x + offset.dx,
		y: SELECTION_PIXEL.y + offset.dy,
	}));
	for (const sdlPixel of candidates)
	{
		const hit = await tryPixel(rectangle, sdlPixel);
		if (hit)
			return hit;
	}

	const { projected } = lastGesture();
	if (projected)
		for (const offset of SELECTION_NEIGHBOURHOOD)
		{
			const hit = await tryPixel(rectangle,
				{ x: projected.x + offset.dx, y: projected.y + offset.dy });
			if (hit)
				return { ...hit, drifted: SELECTION_PIXEL };
		}
	throw new Error("no candidate pixel selected an entity through the session GUI" +
		(projected ? `; the framed unit projects to ${projected.x} ${projected.y}` : ""));
}

ws.onopen = async () => {
	try
	{
		await send("Runtime.enable");
		await send("Page.enable");
		logs.length = 0;
		await send("Page.navigate", {
			url: "http://127.0.0.1:8095/index.html?arg=-replay%3Dverify_commands.txt" +
				"&arg=-command-probe&arg=-session-gui",
		});

		const profiles = await waitForLog("WASM assets: startup ready", 300000);
		if (!profiles.includes("session"))
			throw new Error("the session asset profile was not requested: " + profiles);
		await waitForLog("SPIKE: session GUI owns the gesture", 300000);
		const page = await waitForLog("SPIKE: switched to page_session.xml", 300000);
		await waitForLog("SPIKE: first native CRenderer frame presented", 300000);
		const observers = await waitForLog(
			"SPIKE: session gesture observers installed", 120000);
		const paused = await waitForLog(
			"SPIKE: command probe paused at current turn 50", 300000);

		// The log div grows while the session runs and can add or remove the page
		// scrollbar, which moves the centred canvas by half a scrollbar width and
		// with it every pixel the SDL port reports.  Reserving the scrollbar once
		// pins the layout for the rest of the run.
		const rectangle = JSON.parse(await evaluate(`(() => {
			document.documentElement.style.overflowY = "scroll";
			window.scrollTo(0, 0);
			const canvas = document.getElementById("canvas");
			for (const type of ["mousedown", "mouseup"])
				canvas.addEventListener(type, event => console.log(
					"SPIKE: DOM session " + type + " button " + event.button +
					" at " + event.offsetX + " " + event.offsetY), true);
			return JSON.stringify(canvas.getBoundingClientRect().toJSON());
		})()`));
		await captureCanvas("spike24b-session.png");

		const selected = await selectByGesture(rectangle);
		if (search)
		{
			console.log("SEARCH: selection " + JSON.stringify(selected));
			process.exit(0);
		}
		if (selected.drifted)
			console.warn("WARNING: the frozen selection pixel " +
				`${selected.drifted.x},${selected.drifted.y} missed; the run used ` +
				`${selected.sdlPixel.x},${selected.sdlPixel.y}`);
		if (selected.selection !== "151")
			throw new Error(
				`the gesture selected [${selected.selection}], expected the framed entity 151`);
		const selectionLog = await waitForLog("SPIKE: session selection is now [151]", 1000);
		await captureCanvas("spike24b-selected.png");

		// The order click is irreversible: it posts the synchronized command. So
		// the offset is refreshed first with harmless repeats of the very click
		// that already selected the unit, until the engine reports the exact
		// pixel that was asked for.
		for (let attempt = 0; attempt < 8; ++attempt)
		{
			const check = await aim(rectangle, selected.sdlPixel, "left",
				`calibration-${attempt}`);
			if (check.delivered && check.delivered.x === selected.sdlPixel.x &&
				check.delivered.y === selected.sdlPixel.y)
				break;
			if (attempt === 7)
				throw new Error("could not calibrate the CDP to SDL canvas offset");
		}
		if (lastSelection() !== "151")
			throw new Error("the calibration clicks lost the gesture's selection");

		const orderStart = logs.length;
		const order = await aim(rectangle, ORDER_PIXEL, "right", "order");
		if (order.delivered && (order.delivered.x !== ORDER_PIXEL.x ||
			order.delivered.y !== ORDER_PIXEL.y))
			throw new Error(
				`the order click landed on SDL pixel ${order.delivered.x},${order.delivered.y}` +
				` instead of the frozen ${ORDER_PIXEL.x},${ORDER_PIXEL.y}`);
		const modCommand = await waitForLog(
			"SPIKE: session action from the mod:", 30000, orderStart);
		const accepted = await waitForLog(
			"SPIKE: session command accepted current turn 50 execution turn 51",
			30000, orderStart);
		const movement = await waitForLog("SPIKE: human command observable", 300000, orderStart);
		const summary = await waitForLog(
			"SPIKE: command probe captured 60 full hashes; command count 1; movement observed",
			300000, orderStart);
		await waitForLog("SPIKE: command replay ready at", 60000, orderStart);
		await captureCanvas("spike24b-walk.png");

		const replay = await evaluate(
			"new TextDecoder().decode(FS.readFile('/spike23-command-replay.txt'))");
		const commandLines = replay.split("\n").filter(line => line.startsWith("cmd "));
		const hashLines = replay.split("\n").filter(line => line.startsWith("hash "));
		const turnLines = replay.split("\n").filter(line => line.startsWith("turn "));
		if (commandLines.length !== 1 || hashLines.length !== 60 || turnLines.length !== 60)
			throw new Error(
				`expected 1 command and 60 turns/hashes, got ${commandLines.length}/${turnLines.length}/${hashLines.length}`);

		const command = JSON.parse(commandLines[0].replace(/^cmd \d+ /, ""));
		if (command.type !== "walk")
			throw new Error("the mod produced a '" + command.type + "' order, expected walk");
		if (JSON.stringify(command.entities) !== "[151]")
			throw new Error(
				"the order names entities " + JSON.stringify(command.entities) + ", expected [151]");
		if ("spike23" in command)
			throw new Error("the order still carries this harness's Spike 23 marker");

		// The session GUI must be inert for the simulation: every hash before the
		// order has to be the Spike 23 oracle's, byte for byte.
		const beforeOrder = hashLines.slice(0, 50);
		if (JSON.stringify(beforeOrder) !== JSON.stringify(canonicalHashes.slice(0, 50)))
		{
			const divergent = beforeOrder.findIndex(
				(line, index) => line !== canonicalHashes[index]);
			throw new Error(
				`the session GUI perturbed the simulation: first divergent hash at turn ${divergent + 1}`);
		}

		const fatal = logs.filter(line =>
			line.includes("Aborted") || line.includes("JS-EXCEPTION") ||
			line.includes("hash MISMATCH") || line.includes("FATAL:"));
		if (fatal.length)
			throw new Error("browser gate failed: " + fatal.slice(0, 5).join(" | "));

		fs.writeFileSync(path.join(outputDirectory, "spike24b-commands.txt"), replay);

		const assetStats = JSON.parse(await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const sessionGroup = JSON.parse(await evaluate(`fetch("asset-index.json", {
			cache: "no-cache"
		}).then(response => response.json()).then(index => JSON.stringify({
			files: index.groups["session-gui"].files.length,
			bytes: index.groups["session-gui"].files.reduce(
				(total, entry) => total + entry.size, 0)
		}))`));
		const evidence = {
			assetStats,
			sessionGroup,
			page,
			observers,
			paused,
			gesture: {
				selectionPixel: selected.sdlPixel,
				selectionPoint: selected.point,
				selectionLog,
				orderPixel: ORDER_PIXEL,
				modCommand,
				accepted,
			},
			command,
			movement,
			summary,
			replay: {
				sha256: crypto.createHash("sha256").update(replay).digest("hex"),
				turns: turnLines.length,
				fullHashes: hashLines.length,
				commands: commandLines.length,
				hashesMatchingSpike23BeforeTheOrder: 50,
			},
		};
		fs.writeFileSync(path.join(outputDirectory, "spike24b-evidence.json"),
			JSON.stringify(evidence, null, 2));
		fs.writeFileSync(path.join(outputDirectory, "spike24b-geometry.json"),
			JSON.stringify(geometryLog, null, 2));
		console.log("SPIKE 24B BROWSER GATE OK");
		console.log(`session closure: ${sessionGroup.files} files, ${sessionGroup.bytes} bytes`);
		console.log(`selection by gesture: entity ${selected.selection} ` +
			`at SDL pixel ${selected.sdlPixel.x},${selected.sdlPixel.y}`);
		console.log(`order from the mod: ${commandLines[0]}`);
		console.log(`replay sha256: ${evidence.replay.sha256}`);
		process.exit(0);
	}
	catch (error)
	{
		// The session page is verbose (every missing panel texture is drawn by
		// CLogger every frame), so the whole console goes to a file and only the
		// gesture lines stay on stderr.
		fs.writeFileSync(path.join(outputDirectory, "spike24b-console.log"),
			logs.join("\n"));
		fs.writeFileSync(path.join(outputDirectory, "spike24b-geometry.json"),
			JSON.stringify(geometryLog, null, 2));
		console.error("FAIL:", error.message);
		console.error("full console: " + path.join(outputDirectory, "spike24b-console.log"));
		for (const line of logs.filter(line =>
			line.includes("SPIKE: session") || line.includes("SPIKE: command") ||
			line.includes("SPIKE: human") || line.includes("FATAL:") ||
			line.includes("JS-EXCEPTION")))
			console.error("DIAGNOSTIC:", line);
		for (const line of logs.slice(-120))
			console.error(line);
		process.exit(1);
	}
};
