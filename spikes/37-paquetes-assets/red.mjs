import fs from "node:fs";
import path from "node:path";
import * as network from "../36-arranque-diferido/red.mjs";

let timer;
let epoch;
let sampling = false;
const memory = [];

async function readProcess(pid) {
	try {
		const [list, map, cmd] = await Promise.all([
			fs.promises.readFile(`/proc/${pid}/task/${pid}/children`, "utf8"),
			fs.promises.readFile(`/proc/${pid}/smaps_rollup`, "utf8"),
			fs.promises.readFile(`/proc/${pid}/cmdline`, "utf8"),
		]);
		const children = list.trim().split(/\s+/).filter(Boolean);
		const pss = Number(map.match(/^Pss:\s+(\d+)/m)[1]);
		return { children, pss, renderer: cmd.includes("--type=renderer") };
	} catch {
		return null;
	}
}

async function sample() {
	if (sampling || epoch === undefined) return;
	sampling = true;
	const ms = performance.now() - epoch;
	const pending = [process.env.WASM_CHROME_PID];
	const seen = new Set();
	let pss = 0, rendererPss = 0, processes = 0;
	while (pending.length) {
		const pid = pending.pop();
		if (seen.has(pid)) continue;
		seen.add(pid);
		const process = await readProcess(pid);
		if (!process) continue;
		pending.push(...process.children);
		pss += process.pss;
		if (process.renderer) rendererPss += process.pss;
		++processes;
	}
	memory.push({ ms, pssKiB: pss, rendererPssKiB: rendererPss, processes });
	sampling = false;
}

export async function setup(send, context) {
	await network.setup(send, context);
	await send("Page.addScriptToEvaluateOnNewDocument", {
		source: fs.readFileSync(new URL("./sonda.js", import.meta.url), "utf8"),
	});
	timer = setInterval(sample, 250);
	timer.unref();
}

export function onEvent(method, params, ms) {
	epoch ??= performance.now() - ms;
	network.onEvent(method, params, ms);
}

export function save(output) {
	clearInterval(timer);
	network.save(output);
	fs.writeFileSync(path.join(output, "memoria.json"), JSON.stringify(memory) + "\n");
}
