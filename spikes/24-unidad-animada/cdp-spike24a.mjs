// node cdp-spike24a.mjs <targetId> <output-directory>
//
// Reuses Spike 23's synchronized command but adds the visual/animation gate:
// entity 151 must resolve to the real female Iberian actor, start with a
// skeletal idle, switch to skeletal walk, move visibly and preserve all 60
// replay hashes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const targetId = process.argv[2];
const outputDirectory = process.argv[3] || "/tmp/spike24a";
if (!targetId)
	throw new Error("missing CDP target id");
fs.mkdirSync(outputDirectory, { recursive: true });

const canonicalReplay = fs.readFileSync(
	path.resolve("spikes/23-human-command/spike23-commands.txt"), "utf8");
const canonicalHashes = canonicalReplay.split("\n").filter(line => line.startsWith("hash "));
const canonicalCommands = canonicalReplay.split("\n").filter(line => line.startsWith("cmd "));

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
		const selected = await waitForLog(
			"SPIKE: command probe selected player 1 entity 151", 300000);
		const visual = await waitForLog(
			"SPIKE: unit 151 visual ready phenotype female", 30000);
		if (!visual.includes("f_dress.dae") || !/bones [1-9][0-9]*/.test(visual))
			throw new Error("entity 151 did not resolve to the expected skeletal dress model");
		const idle = await waitForLog(
			"SPIKE: unit 151 animation idle skeletal yes", 180000);
		await waitForLog("SPIKE: first native CRenderer frame presented", 180000);
		const paused = await waitForLog(
			"SPIKE: command probe paused at current turn 50", 300000);

		// The log div grows while the replay runs and can add or remove the page
		// scrollbar, which moves the centred canvas by half a scrollbar width and
		// with it every pixel the SDL port reports.  Reserving the scrollbar once
		// pins the layout for the rest of the run.
		const rectangle = JSON.parse(await evaluate(`(() => {
			document.documentElement.style.overflowY = "scroll";
			window.scrollTo(0, 0);
			const canvas = document.getElementById("canvas");
			for (const type of ["mousedown", "mouseup"])
				canvas.addEventListener(type, event => console.log(
					"SPIKE: DOM command " + type + " button " + event.button +
					" at " + event.offsetX + " " + event.offsetY), true);
			return JSON.stringify(canvas.getBoundingClientRect().toJSON());
		})()`));
		// Before calibrating, not after: Page.captureScreenshot with
		// captureBeyondViewport resizes the viewport, which moves the centred
		// canvas and invalidates any offset measured before it.
		await captureCanvas("spike24a-idle.png");

		// Spike 23 froze SDL pixel (717, 445).  Two things stand between a CDP
		// coordinate and that pixel.  First, the SDL2 port reports the position of
		// the last mouse *move*, not the one carried by the button event, so every
		// click here is preceded by an explicit mouseMoved.  Second, the canvas
		// offset that converts page to SDL coordinates moves with the page layout
		// (a scrollbar appearing shifts the centred canvas by half its width), so
		// it is measured instead of frozen: harmless left clicks on empty terrain
		// are repeated until the engine's passive gesture observer reports exactly
		// the pixel that was asked for.  Only then is the irreversible right click
		// dispatched.
		const target = { x: 717, y: 445 };
		let offset = { x: 0, y: 0 };
		let click = null;
		for (let attempt = 0; ; ++attempt)
		{
			const current = JSON.parse(await evaluate(
				"JSON.stringify(document.getElementById('canvas').getBoundingClientRect())"));
			click = {
				x: Math.round(current.x + target.x + offset.x),
				y: Math.round(current.y + target.y + offset.y),
			};
			const calibrationStart = logs.length;
			await send("Input.dispatchMouseEvent", {
				type: "mouseMoved", ...click, button: "none", buttons: 0,
			});
			await send("Input.dispatchMouseEvent", {
				type: "mousePressed", ...click, button: "left", buttons: 1, clickCount: 1,
			});
			await send("Input.dispatchMouseEvent", {
				type: "mouseReleased", ...click, button: "left", buttons: 0, clickCount: 1,
			});
			const reported = await waitForLog(
				"SPIKE: gesture button 1 up at", 30000, calibrationStart);
			const delivered = reported.match(/up at (-?\d+) (-?\d+)/);
			if (!delivered)
				throw new Error("the gesture observer reported no delivered pixel");
			const deliveredX = Number(delivered[1]);
			const deliveredY = Number(delivered[2]);
			if (deliveredX === target.x && deliveredY === target.y)
				break;
			if (attempt === 7)
				throw new Error(
					`could not aim at SDL pixel ${target.x},${target.y}; the last click ` +
					`was delivered at ${deliveredX},${deliveredY}`);
			offset = {
				x: offset.x + target.x - deliveredX,
				y: offset.y + target.y - deliveredY,
			};
		}

		const gestureStart = logs.length;
		await send("Input.dispatchMouseEvent", {
			type: "mouseMoved", ...click, button: "none", buttons: 0,
		});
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
		const walk = await waitForLog(
			"SPIKE: unit 151 animation walk skeletal yes", 180000, gestureStart);
		const movement = await waitForLog(
			"SPIKE: human command observable", 180000, gestureStart);
		const summary = await waitForLog(
			"SPIKE: command probe captured 60 full hashes; command count 1; movement observed",
			300000, gestureStart);
		await waitForLog(
			"SPIKE: command replay ready at /spike23-command-replay.txt",
			60000, gestureStart);
		await captureCanvas("spike24a-walk.png");

		const replay = await evaluate(
			"new TextDecoder().decode(FS.readFile('/spike23-command-replay.txt'))");
		const marker = '"spike23":"human-command-v1"';
		const commandLines = replay.split("\n").filter(line => line.startsWith("cmd "));
		const hashLines = replay.split("\n").filter(line => line.startsWith("hash "));
		const turnLines = replay.split("\n").filter(line => line.startsWith("turn "));
		if (commandLines.length !== 1 || hashLines.length !== 60 || turnLines.length !== 60)
			throw new Error(
				`expected 1 command and 60 turns/hashes, got ${commandLines.length}/${turnLines.length}/${hashLines.length}`);
		if (JSON.stringify(commandLines) !== JSON.stringify(canonicalCommands))
			throw new Error(
				"the recorded command differs from the Spike 23 oracle\n" +
				`EXPECTED: ${canonicalCommands.join("\\n")}\n` +
				`ACTUAL: ${commandLines.join("\\n")}\n` +
				`POSTED: ${posted}`);
		if (JSON.stringify(hashLines) !== JSON.stringify(canonicalHashes))
			throw new Error("the 60 browser hashes differ from the Spike 23 oracle");
		const recordedTurn = replayTurnForMarker(replay, marker);
		if (recordedTurn !== 50)
			throw new Error(`human command recorded in turn ${recordedTurn}, expected 50`);

		const unitErrors = logs.filter(line =>
			/(units\/iberians\/citizen_female|f_dress|dudette_head_a|head_female_d|iberian_02|idle_relax_f|walk_relax_f|run\.dae|idle_carry_meat_f|carry_meat_f|slaughter\.dae|gather_meat\.dae|dress_female_01_04|achae_fem_a|iber_02\.dds|player_trans_norm_spec|objectcolor_norm_spec)/i.test(line) &&
			/(error|failed|cannot|could not|unable)/i.test(line));
		if (unitErrors.length)
			throw new Error("unit closure emitted errors: " + unitErrors.slice(0, 5).join(" | "));

		const fatal = logs.filter(line =>
			line.includes("Aborted") || line.includes("JS-EXCEPTION") ||
			line.includes("hash MISMATCH") || line.includes("FATAL:"));
		if (fatal.length)
			throw new Error("browser gate failed: " + fatal.slice(0, 5).join(" | "));

		const assetStats = JSON.parse(
			await evaluate("JSON.stringify(Module.wasmAssetStats)"));
		const unitGroup = JSON.parse(await evaluate(`fetch("asset-index.json", {
			cache: "no-cache"
		}).then(response => response.json()).then(index => JSON.stringify({
			files: index.groups["replay-unit-151"].files.length,
			bytes: index.groups["replay-unit-151"].files.reduce(
				(total, entry) => total + entry.size, 0)
		}))`));
		const evidence = {
			assetStats,
			unitGroup,
			selected,
			visual,
			animations: { idle, walk },
			paused,
			gesture: { click, domGesture, posted },
			movement,
			summary,
			unitErrors,
			replay: {
				sha256: crypto.createHash("sha256").update(replay).digest("hex"),
				turns: turnLines.length,
				fullHashes: hashLines.length,
				commands: commandLines.length,
				humanCommandTurn: recordedTurn,
				matchesSpike23Hashes: true,
			},
		};
		fs.writeFileSync(path.join(outputDirectory, "spike24a-evidence.json"),
			JSON.stringify(evidence, null, 2));
		console.log("SPIKE 24A BROWSER GATE OK");
		console.log(`unit closure: ${unitGroup.files} files, ${unitGroup.bytes} bytes`);
		console.log(`replay sha256: ${evidence.replay.sha256}`);
		console.log(`evidence: ${path.join(outputDirectory, "spike24a-evidence.json")}`);
		process.exit(0);
	}
	catch (error)
	{
		console.error("FAIL:", error.message);
		for (const line of logs.filter(line =>
			line.includes("SPIKE: unit") || line.includes("SPIKE: command") ||
			line.includes("SPIKE: human") || line.includes("FATAL:") ||
			(/(actor|model|mesh|animation|variant)/i.test(line) &&
				/(error|failed|cannot|could not|unable)/i.test(line))))
			console.error("DIAGNOSTIC:", line);
		for (const line of logs.slice(-100))
			console.error(line);
		process.exit(1);
	}
};
