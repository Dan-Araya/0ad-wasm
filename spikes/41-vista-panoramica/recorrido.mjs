import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { verificar as verificarCarga } from "../38-pantalla-carga/recorrido.mjs";

export async function verificar(harness) {
	const { evaluate, key, logs, output, record, send, sleep, until } = harness;
	const box = name => `Engine.GetGUIObjectByName(${JSON.stringify(name)}).getComputedSize()`;
	const geometry = () => evaluate(`(() => {
		const canvas = Module.canvas;
		const rect = canvas.getBoundingClientRect();
		const view = document.querySelector(".game-viewport").getBoundingClientRect();
		const gl = canvas.getContext("webgl2");
		return {
			canvas: [canvas.width, canvas.height],
			webgl: [gl.drawingBufferWidth, gl.drawingBufferHeight],
			rect: rect.toJSON(), view: view.toJSON(),
			window: [innerWidth, innerHeight], screen: [screen.width, screen.height],
			scroll: [scrollX, scrollY], dpr: devicePixelRatio,
			fullscreen: document.fullscreenElement?.id ?? null,
			button: document.getElementById("fullscreen").textContent,
		};
	})()`);
	const scale = ({ canvas: [width, height] }) => Math.min(1, width / 1024, height / 768);

	async function waitFor(predicate) {
		for (let attempt = 0; attempt < 100; ++attempt) {
			const state = await geometry();
			if (predicate(state) && state.canvas.every((n, i) => n === state.webgl[i]) &&
				state.canvas[0] === Math.round(state.rect.width) &&
				state.canvas[1] === Math.round(state.rect.height))
				return state;
			await sleep(100);
		}
		throw Error(JSON.stringify(await geometry()));
	}

	async function screenshot(name) {
		const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 90 });
		fs.writeFileSync(path.join(output, name + ".webp"), Buffer.from(data, "base64"));
	}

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
		return { point, sdl };
	}

	async function click(x, y, button, label, move = true) {
		const { point, sdl } = await aim(x, y);
		const since = logs.length;
		await pageClick(point, button, move);
		const input = await until(`input SDL_MOUSEBUTTONUP button ${button === "left" ? 1 : 3} at `, since, 5000);
		const [, screenX, screenY] = input.data.match(/at (\d+) (\d+) focus 1/);
		assert.deepEqual([Number(screenX), Number(screenY)], sdl);
		record("clic SDL", { label, button, point, sdl, move });
	}

	async function consoleProbe(code) {
		const since = logs.length;
		await key("F9", "F9", 120);
		const command = 'print("QA41 " + JSON.stringify(' + code + ') + "\\n")';
		await evaluate(`(() => {
			for (const text of ${JSON.stringify(command)})
				window.dispatchEvent(new KeyboardEvent("keypress", { charCode: text.charCodeAt(0) }));
		})()`);
		await key("Enter", "Enter", 13);
		await key("F9", "F9", 120);
		await sleep(180);
		const { data } = await until("QA41 ", since, 5000);
		return JSON.parse(data.slice(data.indexOf("QA41 ") + 5));
	}

	async function clickGUI(rect, label, xFraction = .5) {
		const factor = scale(await geometry());
		await click((rect.left + (rect.right - rect.left) * xFraction) * factor,
			(rect.top + rect.bottom) / 2 * factor, "left", label);
	}

	const { windowId } = await send("Browser.getWindowForTarget");
	async function resize(width, height) {
		await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
		await send("Browser.setWindowBounds", { windowId, bounds: { width, height, left: 30, top: 40 } });
		return waitFor(s => Math.abs(s.window[0] - width) < 64 &&
			s.window[1] >= height - 160 && s.window[1] < height);
	}

	async function toggle(enter) {
		const previous = await geometry();
		const point = await evaluate(`(() => {
			const { x, y, width, height } = document.getElementById("fullscreen").getBoundingClientRect();
			return {x: Math.round(x + width / 2), y: Math.round(y + height / 2)};
		})()`);
		await pageClick(point, "left");
		const state = await waitFor(s => enter ?
			s.fullscreen === "game" && s.button === "Salir de pantalla completa" &&
				s.window[1] > previous.window[1] &&
				s.window.every((n, i) => Math.abs(n - s.screen[i]) <= 1) :
			s.fullscreen === null && s.button === "Pantalla completa" &&
				s.window[1] < previous.window[1]);
		const { bounds } = await send("Browser.getWindowForTarget");
		assert.equal(bounds.windowState, enter ? "fullscreen" : "normal");
		return state;
	}

	function checkSize(state) {
		const { rect, view } = state;
		assert.deepEqual(state.scroll, [0, 0]);
		assert.deepEqual(rect, view);
		assert.ok(Math.abs(rect.width - state.window[0]) < 1);
		assert.ok(Math.abs(rect.bottom - state.window[1]) < 1);
		assert.deepEqual(state.canvas, [Math.round(rect.width), Math.round(rect.height)]);
		assert.deepEqual(state.canvas, state.webgl);
	}

	function checkVisible(state, rect) {
		const factor = scale(state);
		assert.ok(rect.left >= 0 && rect.top >= 0 && rect.right > rect.left && rect.bottom > rect.top,
			JSON.stringify(rect));
		assert.ok(rect.right * factor <= state.canvas[0] + 1 &&
			rect.bottom * factor <= state.canvas[1] + 1, JSON.stringify(rect));
	}

	async function checkMenu(name) {
		const state = await waitFor(() => true);
		checkSize(state);
		const [background, menu] = await consoleProbe(`[${box("backgrounds")}, ${box("mainMenuButton[2]")}]`);
		checkVisible(state, menu);
		assert.ok(Math.abs(background.right * scale(state) - state.canvas[0]) < 1);
		assert.ok(Math.abs(background.bottom * scale(state) - state.canvas[1]) < 1);
		record(name, { ...state, scale: scale(state), background, menu });
		await screenshot(name);
	}

	const camera = '[Engine.GetCameraPosition(),Engine.GetCameraRotation(),Engine.GetCameraZoom()]';
	await verificarCarga({
		...harness,
		shot: screenshot,
		async click(x, y, button, label) {
			switch (label) {
			case "cerrar splash":
				await clickGUI(await consoleProbe(box("btnOK")), label);
				return;
			case "Single-player":
				await resize(760, 660);
				await checkMenu("menu-01-ventana-pequena");
				await resize(1440, 760);
				await checkMenu("menu-02-ventana-panoramica");
				// Focus emulation prevents Chrome from expanding outside the tab.
				await send("Emulation.setFocusEmulationEnabled", { enabled: false });
				await send("Page.bringToFront");
				await toggle(true);
				await checkMenu("menu-03-pantalla-completa");
				await toggle(false);
				await clickGUI(await consoleProbe(box("mainMenuButton[2]")), label);
				await sleep(500);
				return;
			case "Matches":
				await clickGUI(await consoleProbe(
					'Engine.GetGUIObjectByName("submenuButtons").children.find(b => b.caption === "Matches").getComputedSize()'), label);
				return;
			case "Start Game!":
				await clickGUI(await consoleProbe(box("startGameButton")), label);
				return;
			case "recolectar bayas": {
				const { canvas: [width, height] } = await geometry();
				const point = await consoleProbe(`(() => {
					const pick = Engine.PickEntityAtPoint;
					for (let y = 8; y < ${height} * .65; y += 3)
						for (let x = ${width} * .30 | 0; x < ${width} * .90; x += 3)
							if (pick(x,y) === 167 && pick(x-2,y-2) === 167 && pick(x+2,y+2) === 167)
								return [x,y];
				})()`);
				assert.ok(point, "Las bayas deben estar visibles");
				await click(...point, button, label);
				return;
			}
			default:
				await click(x, y, button, label);
			}
		},
	});

	const [position, rotation, zoom] = await consoleProbe(camera);
	const restore = `Engine.SetCameraData(${position.x},${position.y},${position.z},${rotation.x},${rotation.y},${zoom})`;
	const commands = [];
	async function checkMatch(name, move = true) {
		const state = await waitFor(() => true);
		const { canvas: [width, height] } = state;
		checkSize(state);
		const [minimap, menu, resources, population] = await consoleProbe(
			`[${box("minimap")}, ${box("menuButton")}, ${box("resource[0]_count")}, ${box("resource[4]_count")}]`);
		for (const area of [minimap, menu, resources, population])
			checkVisible(state, area);
		assert.ok(Math.abs(menu.right * scale(state) - width) < 9);
		assert.ok(minimap.bottom * scale(state) > height - 20);
		record(name, { ...state, scale: scale(state), minimap, menu, resources, population });

		const movingUnits = [151, ...commands.map(command => command.entity)];
		const unit = await consoleProbe(`(() => {
			${restore};
			const pick = Engine.PickEntityAtPoint;
			for (let y = ${height} * .35 | 0; y < ${height} * .74; y += 3)
				for (let x = ${width} * .25 | 0; x < ${width} * .84; x += 3) {
					const id = pick(x,y);
					if (id && !${JSON.stringify(movingUnits)}.includes(id) &&
						pick(x-2,y-2) === id && pick(x+2,y+2) === id &&
						Engine.GuiInterfaceCall("GetEntityState",id)?.unitAI &&
						Engine.GuiInterfaceCall("GetEntityState",id)?.player === 1)
						return [id,x,y];
				}
		})()`);
		assert.ok(unit, "Debe haber una unidad propia visible");
		const [entity, x, y] = unit;
		const beforeSelection = logs.length;
		await click(x, y, "left", name + " unidad " + entity, move);
		const selection = await until(`selection is now [${entity}]`, beforeSelection, 4500);
		const walk = await consoleProbe(`(() => {
			for (let y = ${height} * .58 | 0; y < ${height} * .69; y += 5)
				for (let x = ${width} * .65 | 0; x < ${width} * .82; x += 5)
					if (!Engine.PickEntityAtPoint(x,y) && Engine.GetTerrainAtScreenPoint(x,y))
						return [x,y];
		})()`);
		assert.ok(walk, "Debe haber terreno visible");
		const { sdl } = await aim(...walk);
		const terrain = await consoleProbe(`Engine.GetTerrainAtScreenPoint(${sdl})`);
		const beforeOrder = logs.length;
		await click(...walk, "right", name + " movimiento");
		const accepted = await until("session command accepted", beforeOrder, 5000);
		const action = JSON.parse(accepted.data.slice(accepted.data.indexOf("{")));
		assert.equal(action.action, "move");
		assert.deepEqual(action.selection, [entity]);
		assert.deepEqual(action.position, terrain);

		let replayLine;
		for (let attempt = 0; attempt < 40 && !replayLine; ++attempt) {
			replayLine = (await harness.readReplay()).split("\n").find(line => {
				if (!line.startsWith("cmd 1 ")) return false;
				const cmd = JSON.parse(line.slice(6));
				return cmd.type === "walk" && cmd.entities.join() === String(entity) &&
					cmd.x === terrain.x && cmd.z === terrain.z;
			});
			if (!replayLine) await sleep(200);
		}
		assert.ok(replayLine);
		commands.push({ name, state, entity, selection: selection.data, sdl, terrain, accepted: accepted.data, replayLine });
		fs.writeFileSync(path.join(output, "ordenes.json"), JSON.stringify(commands, null, 2) + "\n");
		await screenshot(name);

		const beforeMapPosition = (await consoleProbe(camera))[0];
		await clickGUI(minimap, name + " minimapa", .66);
		await sleep(650);
		const [mapPosition, , beforeZoom] = await consoleProbe(camera);
		assert.ok(Math.hypot(mapPosition.x - beforeMapPosition.x, mapPosition.z - beforeMapPosition.z) > 10);
		record("cámara tras minimapa", { name, before: beforeMapPosition, after: mapPosition });
		const wheelPoint = (await aim(width * .53, height * .51)).point;
		await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...wheelPoint });
		await sleep(150);
		const beforeWheel = logs.length;
		await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...wheelPoint, deltaX: 0, deltaY: -300 });
		const wheel = await until("input SDL_MOUSEWHEEL", beforeWheel, 3500);
		await sleep(700);
		const [, , afterZoom] = await consoleProbe(camera);
		assert.ok(Math.abs(afterZoom - beforeZoom) > 1);
		record("zoom por rueda", { name, log: wheel.data, before: beforeZoom, after: afterZoom });
		harness.save();
	}

	await resize(760, 660);
	await checkMatch("partida-01-ventana-pequena");
	await resize(1440, 760);
	await checkMatch("partida-02-ventana-panoramica");
	await toggle(true);
	await checkMatch("partida-03-pantalla-completa");
	await toggle(false);
	await checkMatch("partida-04-salida-boton");
	const full = await toggle(true);
	await key("Escape", "Escape", 27);
	await waitFor(s => s.fullscreen === null && s.button === "Pantalla completa" && s.window[1] < full.window[1]);
	await checkMatch("partida-05-salida-escape", false);
	await harness.replay();
	harness.save();
}
