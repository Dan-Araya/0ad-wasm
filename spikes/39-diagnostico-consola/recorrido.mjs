import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { verificar as verificarCarga } from "../38-pantalla-carga/recorrido.mjs";

export async function verificar(harness) {
	let checked = false;
	await verificarCarga({
		...harness,
		async click(x, y, button, label) {
			if (!checked && label === "trabajadora 151") {
				await verificarDiagnostico(harness);
				checked = true;
			}
			return harness.click(x, y, button, label);
		},
	});
	assert.ok(checked, "La partida no llegó al diagnóstico");
}

async function verificarDiagnostico(harness) {
	const { evaluate, key, logs, output, record, send, sleep, until } = harness;
	await evaluate("scrollTo(0, 0)");
	const page = await evaluate(`(() => {
		const { width, height } = getComputedStyle(Module.canvas);
		return {
			log: !!document.querySelector("#log, #status"),
			canvas: [Math.round(parseFloat(width)), Math.round(parseFloat(height))],
			loading: !document.querySelector("#loading").hidden
		};
	})()`);
	assert.deepEqual(page, { log: false, canvas: [1024, 768], loading: false });
	record("vista de juego", page);

	async function runInGameConsole(command) {
		await key("F9", "F9", 120);
		for (const text of command)
			await send("Input.dispatchKeyEvent", { type: "char", text });
		await key("Enter", "Enter", 13);
		await key("F9", "F9", 120);
		await sleep(500);
	}

	async function capture(name) {
		const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 90 });
		fs.writeFileSync(path.join(output, name + ".webp"), Buffer.from(data, "base64"));
		return record(name);
	}

	const before = logs.length;
	await runInGameConsole('warn("QA39 aviso controlado"); error("QA39 error controlado")');
	const diagnostics = await Promise.all([
		until("WARNING: QA39 aviso controlado", before, 5000),
		until("ERROR: QA39 error controlado", before, 5000),
	]);
	assert.ok(diagnostics.every(entry => entry.label.startsWith("consola ")));
	const screenshot = await capture("vista-limpia");
	assert.ok(screenshot.ms - diagnostics[0].ms < 10000);
	const consoleFile = path.join(output, "consola.jsonl");
	fs.writeFileSync(consoleFile, diagnostics.map(entry => JSON.stringify(entry) + "\n").join(""));

	const beforeAttack = logs.length;
	await runInGameConsole('g_NotificationsTypes.attack({attacker:2,target:151,position:{x:100,z:100}},1); print("QA39 HUD: "+Engine.GetGUIObjectByName("chatLines").children.filter(line=>!line.hidden).map(line=>line.caption).join(" ")+"\\n")');
	const notification = await until("QA39 HUD:", beforeAttack, 5000);
	assert.match(notification.data, /have been attacked by/);
	await capture("aviso-de-ataque");

	fs.appendFileSync(consoleFile, JSON.stringify(notification) + "\n");
}
