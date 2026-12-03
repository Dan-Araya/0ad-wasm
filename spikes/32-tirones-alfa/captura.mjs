import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const revision = "27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e";

export function exigirGPU({ data }, expectedRevision = revision) {
	const physical = /Intel.*UHD/i.test(data.renderer) && !/SwiftShader|llvmpipe|software/i.test(data.renderer);
	if (!physical || !data.webgl.startsWith("WebGL 2") || data.visible !== "visible" ||
		data.revision !== expectedRevision)
		throw new Error(`Lienzo fuera de las condiciones de referencia: ${JSON.stringify(data)}`);
}

export async function preparar({ connect, evaluate, endpoint, send, output, record, turn }) {
	const browserVersion = await (await fetch(endpoint + "/json/version")).json();
	let tracingComplete;
	const browser = await connect(browserVersion.webSocketDebuggerUrl, ({ method, params }) => {
		if (method === "Tracing.tracingComplete") tracingComplete?.(params);
	});
	const save = (name, data) => {
		fs.writeFileSync(path.join(output, name), JSON.stringify(data) + "\n");
	};
	await send("Performance.enable", { timeDomain: "timeTicks" });
	await send("Profiler.enable");
	await send("Profiler.setSamplingInterval", { interval: 1000 });
	await evaluate("performance.setResourceTimingBufferSize(20000)");

	async function clock() {
		const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics
			.map(({ name, value }) => [name, value * 1000]));
		const brackets = [];
		for (let i = 0; i < 3; ++i) {
			const before = await metrics();
			const { now, origin } = await evaluate("({now:performance.now(),origin:performance.timeOrigin})");
			const after = await metrics();
			if (![before.Timestamp, after.Timestamp, after.NavigationStart].every(Number.isFinite))
				throw new Error("Chrome no devolvió los relojes monotónicos de Performance");
			brackets.push({
				low: before.Timestamp - now, high: after.Timestamp - now, origin,
				navigationStart: after.NavigationStart,
			});
		}
		return brackets;
	}

	async function sample(name, mode, seconds = 30, startAt = null) {
		const before = await clock();
		const firstTurn = await turn();
		const cpu = mode === "cpu" || mode === "cpu-trace";
		const trace = mode === "trace" || mode === "cpu-trace";
		const cpuPressure = () => fs.existsSync("/proc/pressure/cpu") ?
			fs.readFileSync("/proc/pressure/cpu", "utf8") : null;
		let traceDone;
		if (trace) {
			traceDone = new Promise(resolve => { tracingComplete = resolve; });
			await browser.send("Tracing.start", {
				transferMode: "ReturnAsStream",
				streamCompression: "gzip",
				traceConfig: {
					includedCategories: ["toplevel", "blink.user_timing", "devtools.timeline",
						"cc", "gpu", "viz", "benchmark", "latencyInfo",
						"disabled-by-default-devtools.timeline.frame",
						"disabled-by-default-gpu.service", "disabled-by-default-cc.debug.scheduler"],
				},
			});
		}
		if (cpu) await send("Profiler.start");
		const pressureBefore = cpuPressure();
		const data = await evaluate(`new Promise(resolve => {
			const name = ${JSON.stringify(name)};
			const frames = [], turns = [], consoleEvents = [], visibility = [];
			const dir = [...document.querySelector("#log").textContent.matchAll(/Replay written to '([^']+)'/g)].at(-1)[1];
			const commandsPath = dir + "/commands.txt";
			const stream = FS.streams.find(s => s?.path === commandsPath);
			if (!stream) throw new Error("No se encontró el stream de commands.txt");
			const ops = stream.stream_ops;
			const log = console.log;
			const commands = FS.readFile(commandsPath, { encoding:"utf8" });
			let currentTurn = Number(commands.slice(commands.lastIndexOf("\\nturn ") + 6).split(" ", 1)[0]);
			let startTurn;
			const visibilityChanged = () => visibility.push([performance.now(), document.visibilityState, document.hasFocus()]);
			stream.stream_ops = { ...ops, write(stream, bytes, offset, length, ...args) {
				if (bytes[offset] === 116 && bytes[offset + 1] === 117) {
					const header = String.fromCharCode(...bytes.subarray(offset, offset + Math.min(32, length)));
					const match = /^turn (\\d+) (\\d+)\\n/.exec(header);
					if (match) {
						currentTurn = Number(match[1]);
						turns.push([performance.now(), currentTurn, Number(match[2])]);
					}
				}
				return ops.write(stream, bytes, offset, length, ...args);
			}};
			console.log = function (...args) {
				consoleEvents.push([performance.now(), ...args.map(String)]);
				return log.apply(this, args);
			};
			document.addEventListener("visibilitychange", visibilityChanged);
			window.addEventListener("focus", visibilityChanged);
			window.addEventListener("blur", visibilityChanged);
			visibilityChanged();
			function sampleFrame(raf) {
				if (currentTurn < ${startAt ?? 0}) {
					requestAnimationFrame(sampleFrame);
					return;
				}
				const now = performance.now();
				frames.push([raf, now]);
				if (frames.length === 1) {
					startTurn = currentTurn;
					performance.mark(name + "-inicio");
				}
				if (raf - frames[0][0] < ${seconds * 1000}) {
					requestAnimationFrame(sampleFrame);
					return;
				}
				performance.mark(name + "-fin");
				stream.stream_ops = ops;
				console.log = log;
				document.removeEventListener("visibilitychange", visibilityChanged);
				window.removeEventListener("focus", visibilityChanged);
				window.removeEventListener("blur", visibilityChanged);
				resolve({frames, startTurn, endTurn: currentTurn,
					turns: turns.filter(([at]) => at >= frames[0][1]), consoleEvents,
					visibility, origin: performance.timeOrigin,
					resourceCapacity: 20000, assetStats: Module.wasmAssetStats,
					resources: performance.getEntriesByType("resource")
						.filter(r => r.responseEnd >= frames[0][1]).map(r => r.toJSON())});
			}
			requestAnimationFrame(sampleFrame);
		})`);
		const pressureAfter = cpuPressure();
		if (traceDone) await browser.send("Tracing.end");
		if (cpu) {
			const { profile } = await send("Profiler.stop");
			fs.writeFileSync(path.join(output, name + ".cpuprofile.gz"), gzipSync(JSON.stringify(profile)));
		}
		const after = await clock();
		const lastTurn = await turn();
		save(name + ".json", { name, mode, startAt, firstTurn, lastTurn, clock: { before, after },
			pressureBefore, pressureAfter, ...data });
		record(name, { mode, firstTurn, lastTurn, loggedTurns: data.turns.length, frames: data.frames.length });
		if (traceDone) {
			let timer;
			const timeout = new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error("Chrome no terminó de exportar la traza")), 180000);
			});
			const { stream, dataLossOccurred } = await Promise.race([traceDone, timeout])
				.finally(() => clearTimeout(timer));
			save(name + ".trace-info.json", { dataLossOccurred });
			const trace = fs.openSync(path.join(output, name + ".trace.json.gz"), "w");
			try {
				let eof;
				do {
					const chunk = await browser.send("IO.read", { handle: stream, size: 1048576 });
					fs.writeSync(trace, Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "utf8"));
					eof = chunk.eof;
				} while (!eof);
			} finally {
				fs.closeSync(trace);
				await browser.send("IO.close", { handle: stream });
			}
		}
	}

	return { sample, close: () => browser.close() };
}
