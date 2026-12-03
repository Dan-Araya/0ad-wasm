import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { verificar as verificarCarga } from "../38-pantalla-carga/recorrido.mjs";

export async function verificar(harness) {
	const { evaluate, key, logs, output, record, send, sleep, until } = harness;
	const geometry = () => evaluate(`(() => ({
		canvas: [Module.canvas.width, Module.canvas.height],
		rect: Module.canvas.getBoundingClientRect().toJSON(),
		view: document.querySelector(".game-viewport").getBoundingClientRect().toJSON(),
		window: [innerWidth, innerHeight, scrollX, scrollY],
		fullscreen: document.fullscreenElement?.id ?? null,
		button: document.querySelector("#fullscreen").textContent,
	}))()`);

	async function pageClick(point, button, move = true) {
		if (move) {
			await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
			await sleep(100);
		}
		for (const type of ["mousePressed", "mouseReleased"]) {
			await send("Input.dispatchMouseEvent", { type, ...point, button, clickCount: 1 });
			await sleep(90);
		}
	}

	async function aim(x, y) {
		const { rect, canvas: [width, height] } = await geometry();
		const point = {
			x: Math.round(rect.left + x * rect.width / width),
			y: Math.round(rect.top + y * rect.height / height),
		};
		const sdl = [
			Math.trunc((point.x - Math.trunc(rect.left)) * width / rect.width),
			Math.trunc((point.y - Math.trunc(rect.top)) * height / rect.height),
		];
		assert.ok(Math.abs(sdl[0] - x) <= 2 && Math.abs(sdl[1] - y) <= 2);
		return { point, sdl };
	}

	async function click(x, y, button, label, move = true) {
		const { point, sdl } = await aim(x, y);
		const since = logs.length;
		await pageClick(point, button, move);
		const input = await until(`input SDL_MOUSEBUTTONUP button ${button === "left" ? 1 : 3} at `, since, 3000);
		const [, screenX, screenY] = input.data.match(/at (\d+) (\d+) focus 1/);
		assert.deepEqual([Number(screenX), Number(screenY)], sdl);
		record("clic SDL", { label, button, requested: [x, y], point, sdl, move });
		if (label === "Single-player")
			await sleep(500);
	}

	async function screenshot(name) {
		const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 88 });
		fs.writeFileSync(path.join(output, name + ".webp"), Buffer.from(data, "base64"));
	}

	async function waitFor(predicate) {
		for (let attempt = 0; attempt < 75; ++attempt) {
			const state = await geometry();
			if (predicate(state))
				return state;
			await sleep(100);
		}
		throw Error(JSON.stringify(await geometry()));
	}

	const { windowId } = await send("Browser.getWindowForTarget");
	async function resize(width, height) {
		await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
		await send("Browser.setWindowBounds", { windowId, bounds: { width, height, left: 30, top: 40 } });
		return waitFor(s => Math.abs(s.window[0] - width) < 64 && s.window[1] >= height - 160 && s.window[1] < height);
	}

	async function toggle(enter) {
		const previous = await geometry();
		const point = await evaluate(`(() => {
			const { x, y, width, height } = document.querySelector("#fullscreen").getBoundingClientRect();
			return {x: Math.round(x + width / 2), y: Math.round(y + height / 2)};
		})()`);
		await pageClick(point, "left");
		const state = await waitFor(state => enter ?
			state.fullscreen === "game" && state.button === "Salir de pantalla completa" &&
				state.window[1] > previous.window[1] :
			state.fullscreen === null && state.button === "Pantalla completa" &&
				state.window[1] < previous.window[1]);
		const { bounds } = await send("Browser.getWindowForTarget");
		assert.equal(bounds.windowState, enter ? "fullscreen" : "normal");
		return state;
	}

	await verificarCarga({ ...harness, click, shot: screenshot });

	async function consoleProbe(code) {
		const since = logs.length;
		await key("F9", "F9", 120);
		const command = 'print("QA40 " + JSON.stringify(' + code + ') + "\\n")';
		await evaluate(`(() => {
			for (const text of ${JSON.stringify(command)})
				window.dispatchEvent(new KeyboardEvent("keypress", { charCode: text.charCodeAt(0) }));
		})()`);
		await key("Enter", "Enter", 13);
		await key("F9", "F9", 120);
		const { data } = await until("QA40 ", since, 5000);
		return JSON.parse(data.slice(data.indexOf("QA40 ") + 5));
	}

	const camera = '[Engine.GetCameraPosition(),Engine.GetCameraRotation(),Engine.GetCameraZoom()]';
	const [position, rotation, zoom] = await consoleProbe(camera);
	const restore = `Engine.SetCameraData(${position.x},${position.y},${position.z},${rotation.x},${rotation.y},${zoom})`;
	const minimap = await consoleProbe('Engine.GetGUIObjectByName("minimap").getComputedSize()');
	const mapPoint = [
		Math.round(minimap.left + (minimap.right - minimap.left) * .66),
		Math.round((minimap.top + minimap.bottom) / 2),
	];
	const commands = [];
	async function check(name) {
		const state = await geometry();
		const { rect, view } = state;
		assert.deepEqual(state.canvas, [1024, 768]);
		assert.deepEqual(state.window.slice(2), [0, 0]);
		assert.ok(Math.abs(rect.width * 3 - rect.height * 4) < .1);
		assert.ok(rect.left >= view.left && rect.top >= view.top);
		assert.ok(rect.right <= view.right && rect.bottom <= view.bottom);
		assert.ok(Math.min(view.width - rect.width, view.height - rect.height) < .05);
		record(name, state);

		const index = commands.length;
		const walkPoint = [[716, 447], [735, 468], [692, 495], [735, 511], [680, 460]][index];
		const { sdl } = await aim(...walkPoint);
		const movingUnits = [151, ...commands.map(command => command.entity)];
		const probe = await consoleProbe(`(() => {
			${restore};
			const pick = Engine.PickEntityAtPoint;
			const old = Number(g_Selection.toList()[0]);
			let unit;
			for (let y = 270; y < 570 && !unit; y += 5)
				for (let x = 380; x < 800 && !unit; x += 5) {
					const id = pick(x,y);
					if (id && id !== old && !${JSON.stringify(movingUnits)}.includes(id) &&
					    pick(x-2,y-2) === id && pick(x+2,y+2) === id &&
					    Engine.GuiInterfaceCall("GetEntityState",id)?.unitAI &&
					    Engine.GuiInterfaceCall("GetEntityState",id)?.player === 1)
						unit = [id,x,y];
				}
			return {unit, terrain: Engine.GetTerrainAtScreenPoint(${sdl})};
		})()`);
		assert.ok(probe.unit, "No hay unidad propia visible");
		const [entity, x, y] = probe.unit;
		const beforeSelection = logs.length;
		await click(x, y, "left", name + " unidad " + entity, name !== "05-salida-escape");
		const selection = await until(`selection is now [${entity}]`, beforeSelection, 3500);
		const beforeOrder = logs.length;
		await click(...walkPoint, "right", name + " movimiento");
		const accepted = await until("session command accepted", beforeOrder, 4500);
		const action = JSON.parse(accepted.data.slice(accepted.data.indexOf("{")));
		assert.equal(action.action, "move");
		assert.deepEqual(action.selection, [entity]);
		assert.deepEqual(action.position, probe.terrain);
		const expected = command => command.type === "walk" && command.entities.join() === String(entity) &&
			command.x === probe.terrain.x && command.z === probe.terrain.z;
		let replayLine;
		for (let attempt = 0; attempt < 40 && !replayLine; ++attempt) {
			replayLine = (await harness.readReplay()).split("\n").find(line =>
				line.startsWith("cmd 1 ") && expected(JSON.parse(line.slice(6))));
			if (!replayLine)
				await sleep(200);
		}
		assert.ok(replayLine);
		commands.push({ name, state, entity, selection: selection.data, sdl, terrain: probe.terrain, accepted: accepted.data, replayLine });
		fs.writeFileSync(path.join(output, "ordenes.json"), JSON.stringify(commands, null, 2) + "\n");
		await screenshot(name);

		const beforeMapPosition = (await consoleProbe(camera))[0];
		const beforeMap = logs.length;
		await click(...mapPoint, "left", name + " minimapa");
		const mapCamera = await until("camera changed", beforeMap, 5000);
		await sleep(500);
		const previous = await consoleProbe(camera);
		assert.ok(Math.hypot(previous[0].x - beforeMapPosition.x, previous[0].z - beforeMapPosition.z) > 10);
		record("cámara tras minimapa", { name, log: mapCamera.data, before: beforeMapPosition, after: previous[0] });
		const wheelPoint = (await aim(535, 393)).point;
		await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...wheelPoint });
		await sleep(150);
		const beforeWheel = logs.length;
		await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...wheelPoint, deltaX: 0, deltaY: -300 });
		const wheel = await until("input SDL_MOUSEWHEEL", beforeWheel, 3500);
		await sleep(700);
		const current = await consoleProbe(camera);
		assert.ok(Math.abs(current[2] - previous[2]) > 1);
		record("zoom por rueda", { name, log: wheel.data, before: previous[2], after: current[2] });
		await screenshot(name + "-minimapa-zoom");
		harness.save();
	}

	await resize(760, 660);
	await check("01-ventana-pequena");
	await resize(1440, 760);
	await check("02-ventana-panoramica");
	// Focus emulation in the shared harness keeps Fullscreen inside the tab.
	await send("Emulation.setFocusEmulationEnabled", { enabled: false });
	await send("Page.bringToFront");
	await toggle(true);
	await check("03-pantalla-completa");
	await toggle(false);
	await check("04-salida-boton");
	const full = await toggle(true);
	await key("Escape", "Escape", 27);
	await waitFor(state => state.fullscreen === null && state.button === "Pantalla completa" &&
		state.window[1] < full.window[1]);
	await check("05-salida-escape");
	await harness.replay();
	harness.save();
}
