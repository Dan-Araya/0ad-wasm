import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { medir } from "../35-entrega-http/recorrido.mjs";

export async function verificar(harness) {
	const { send, evaluate, record, logs, sleep, output } = harness;
	const visit = path.basename(output);
	const state = () => evaluate(`(() => {
		const get = id => document.getElementById(id);
		const bar = get("loading-progress");
		return bar && {
			visible: !get("loading").hidden,
			phase: get("loading-phase").textContent,
			detail: get("loading-detail").textContent,
			value: bar.hasAttribute("value") ? bar.value : null,
			total: bar.max,
			inert: get("canvas").inert,
			retry: !get("loading-retry").hidden,
		};
	})()`);
	async function waitFor(predicate, timeout = 180000) {
		const end = performance.now() + timeout;
		while (performance.now() < end) {
			const value = await state().catch(() => null);
			if (value && predicate(value))
				return value;
			await sleep(100);
		}
		throw Error("Estado de carga inesperado: " + JSON.stringify(await state()));
	}
	async function capture(name, current) {
		const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 88 });
		fs.writeFileSync(path.join(output, name + ".webp"), Buffer.from(data, "base64"));
		record(name, current);
	}

	if (visit === "fria" || visit === "cache") {
		const phase = visit === "fria" ? "Descargando archivos" : "Preparando el juego";
		const loaded = await waitFor(s => s.visible && s.phase === phase && s.value >= 500 && s.value < s.total);
		assert.equal(loaded.total, 6962);
		assert.ok(loaded.inert);
		await capture(visit === "fria" ? "descarga-fria" : "preparacion-cache", loaded);
	}
	if (visit === "fallo") {
		const error = await waitFor(s => s.visible && s.retry);
		assert.equal(error.phase, "No se pudo cargar el juego");
		assert.ok(error.inert);
		assert.ok(logs.some(entry => String(entry.data).includes("HTTP 503")));
		assert.ok(!logs.some(entry => String(entry.data).includes("first native CRenderer frame presented")));
		await capture("error-http", error);
		const point = await evaluate(`(() => {
			const { x, y, width, height } = document.getElementById("loading-retry").getBoundingClientRect();
			return {x: x + width / 2, y: y + height / 2};
		})()`);
		await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
		await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
		await waitFor(s => s.visible && !s.retry);
	}

	await harness.until("first native CRenderer frame presented");
	await waitFor(s => !s.visible && !s.inert);
	const startup = await evaluate("Module.wasmAssetStats.startup");
	assert.equal(startup.files, 6962);
	if (visit === "fria") {
		assert.equal(startup.cacheBytes, 0);
		assert.ok(startup.networkBytes > 0);
	}
	if (visit === "cache") {
		assert.equal(startup.networkBytes, 0);
		assert.ok(startup.cacheBytes > 0);
	}
	await medir({
		...harness, checkBases: false,
		async click(x, y, button, label) {
			const before = logs.length;
			await harness.click(x, y, button, label);
			if (visit === "fallo" && label === "cerrar splash") {
				await harness.until("GUI page stack depth is now 1", before, 4500);
				await capture("recuperacion-menu", await state());
			}
			if (label !== "Start Game!")
				return;
			const match = await waitFor(s => s.visible && s.phase === "Cargando partida", 30000);
			assert.equal(match.value, null);
			assert.ok(match.inert);
			await capture("cargando-partida", match);
			await waitFor(s => !s.visible && !s.inert);
		},
	});
	await capture("partida-utilizable", await state());
	harness.save();
}
