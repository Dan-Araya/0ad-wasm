import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

export async function verificar({ send, evaluate, until, logs, record, shot, sleep, output, save, key }) {
	const state = () => evaluate(`(() => {
		const button = document.querySelector("#fullscreen");
		const canvas = document.querySelector("#canvas");
		const loading = document.querySelector("#loading");
		if (!button) return null;
		const gl = loading.hidden ? canvas.getContext("webgl2") : null;
		const { x, y, width, height } = canvas.getBoundingClientRect();
		const anchor = button.getBoundingClientRect();
		return {
			hidden: button.hidden, boxes: button.getClientRects().length,
			focused: document.activeElement === button, text: button.textContent,
			hit: document.elementFromPoint(innerWidth - 24, 18)?.id,
			viewport: [innerWidth, innerHeight], rect: [x, y, width, height],
			framebuffer: gl && [gl.drawingBufferWidth, gl.drawingBufferHeight],
			fullscreen: document.fullscreenElement?.id ?? null,
			displayFullscreen: matchMedia("(display-mode: fullscreen)").matches,
			loading: !loading.hidden, phase: document.querySelector("#loading-phase").textContent,
			retry: !document.querySelector("#loading-retry").hidden,
			progress: document.querySelector("#loading-progress").hasAttribute("value"),
			anchor: { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 },
		};
	})()`);
	async function waitFor(predicate, timeout = 15000) {
		const deadline = Date.now() + timeout;
		do {
			const value = await predicate();
			if (value) return value;
			await sleep(100);
		} while (Date.now() < deadline);
		throw Error("Estado inesperado: " + JSON.stringify(await state()));
	}
	const phase = (test, timeout) => waitFor(async () => {
		const s = await state();
		return s && test(s) && s;
	}, timeout);
	async function capture(name, s) {
		assert.equal(s.boxes, Number(!s.hidden));
		record(name, s);
		await shot(name);
	}
	async function geometry(name, hidden, fullscreen) {
		const s = await phase(s => !s.loading && s.hidden === hidden && s.fullscreen === fullscreen &&
			s.framebuffer?.every((size, i) => size === Math.round(s.rect[i + 2])));
		assert.deepEqual(s.rect.slice(0, 2), [0, 0]);
		assert.ok(s.viewport.every((size, i) => Math.abs(size - s.rect[i + 2]) < 1));
		assert.equal(s.hit, hidden ? "canvas" : "fullscreen");
		await capture(name, s);
		return s;
	}
	function nativeKey(name) {
		execFileSync("python3", [new URL("./tecla-x11.py", import.meta.url).pathname, name]);
	}
	async function pointer({ x, y }, move = true) {
		if (move) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		for (const type of ["mousePressed", "mouseReleased"]) {
			await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
			await sleep(130);
		}
	}
	async function click(x, y, label, move = true) {
		const { rect, framebuffer } = await state();
		const point = { x: Math.round(x * rect[2] / framebuffer[0]), y: Math.round(y * rect[3] / framebuffer[1]) };
		const expected = [Math.trunc(point.x * framebuffer[0] / rect[2]), Math.trunc(point.y * framebuffer[1] / rect[3])];
		const before = logs.length;
		await pointer(point, move);
		const { data } = await until("input SDL_MOUSEBUTTONUP button 1 at ", before, 5000);
		const coordinates = data.match(/at (\d+) (\d+) focus 1/).slice(1).map(Number);
		assert.deepEqual(coordinates, expected);
		record("clic SDL", { label, point, coordinates, move });
	}
	const box = name => `Engine.GetGUIObjectByName(${JSON.stringify(name)}).getComputedSize()`;
	async function probe(expression) {
		const before = logs.length;
		await key("F9", "F9", 120);
		await until("name console.toggle focus 1", before, 8000);
		await sleep(450);
		const command = `print("QA42 " + JSON.stringify(${expression}) + "\\n")`;
		await evaluate(`(() => {
			for (const text of ${JSON.stringify(command)})
				window.dispatchEvent(new KeyboardEvent("keypress", { charCode: text.charCodeAt(0) }));
		})()`);
		await sleep(350);
		await key("Enter", "Enter", 13);
		const { data } = await until("QA42 ", before, 12000);
		await key("F9", "F9", 120);
		return JSON.parse(data.slice(data.indexOf("QA42 ") + 5));
	}
	async function clickGUI({ left, top, right, bottom }, label) {
		const { framebuffer: [width, height] } = await state();
		const scale = Math.min(1, width / 1024, height / 768);
		await click((left + right) * scale / 2, (top + bottom) * scale / 2, label);
	}
	async function exitButton(wanted, since) {
		return waitFor(async () => {
			const report = logs.slice(since).findLast(line => String(line.data).startsWith("SPIKE: exit path buttons "));
			if (!report) return null;
			const buttons = JSON.parse(report.data.slice(report.data.indexOf("[")));
			const button = buttons.find(b => b.name === wanted || b.caption === wanted);
			const s = await state();
			const scale = Math.min(1, s.framebuffer[0] / 1024, s.framebuffer[1] / 768);
			return button && button.y > 0 && button.y * scale < s.rect[3] && { ...button, scale };
		});
	}
	async function clickExit(wanted, since) {
		await exitButton(wanted, since);
		await sleep(650);
		const { x, y, scale } = await exitButton(wanted, since);
		await click(x * scale, y * scale, wanted);
	}
	const selected = [];
	async function selectUnit(label, move) {
		const { framebuffer: [width, height] } = await state();
		const [id, x, y] = await probe(`(() => {
			const pick = Engine.PickEntityAtPoint;
			for (let y = ${height} * .35 | 0; y < ${height} * .76; y += 3)
				for (let x = ${width} * .25 | 0; x < ${width} * .84; x += 3) {
					const id = pick(x, y);
					if (id && !${JSON.stringify(selected)}.includes(id) && pick(x-2, y-2) === id && pick(x+2, y+2) === id) {
						const entity = Engine.GuiInterfaceCall("GetEntityState", id);
						if (entity?.unitAI && entity.player === 1) return [id, x, y];
					}
				}
		})()`);
		const before = logs.length;
		await click(x, y, label, move);
		selected.push(id);
		record(label, await until(`selection is now [${id}]`, before, 5000));
	}

	await send("Page.bringToFront");
	const { windowId } = await send("Browser.getWindowForTarget");
	await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
	await send("Browser.setWindowBounds", { windowId, bounds: { width: 1240, height: 735, left: 30, top: 10 } });
	if (output.endsWith("/fallo")) {
		const error = await phase(s => s.loading && s.retry && s.hidden, 120000);
		assert.ok(logs.some(entry => String(entry.data).includes("HTTP 503")));
		await capture("error-http", error);
		const point = await evaluate(`(() => {
			const r = document.querySelector("#loading-retry").getBoundingClientRect();
			return { x:r.x + r.width / 2, y:r.y + r.height / 2 };
		})()`);
		await pointer(point);
	} else {
		await capture("carga-inicial", await phase(s => s.loading && s.progress && s.hidden, 180000));
	}

	await phase(s => !s.loading, 240000);
	const splash = await state();
	assert.ok(splash.hidden);
	await clickGUI(await probe(box("btnOK")), "cerrar aviso inicial");
	const windowed = await geometry(output.endsWith("/fallo") ? "menu-recuperado" : "menu-ventana", false, null);
	assert.equal(windowed.text, "Pantalla completa");
	if (output.endsWith("/fallo")) {
		save();
		return;
	}

	await send("Emulation.setFocusEmulationEnabled", { enabled: false });
	await send("Page.bringToFront");
	execFileSync("python3", [new URL("./tecla-x11.py", import.meta.url).pathname]);
	await key("Tab", "Tab", 9);
	await capture("menu-foco-tab", await phase(s => s.focused));
	await send("Input.dispatchKeyEvent", {
		type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r",
	});
	await send("Input.dispatchKeyEvent", {
		type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13,
	});
	await geometry("menu-pantalla-completa", true, "game");
	await key("Escape", "Escape", 27);
	await geometry("menu-tras-esc", false, null);

	async function browserFullscreen(enter) {
		const before = logs.length;
		nativeKey("F11");
		await waitFor(async () => {
			const { bounds } = await send("Browser.getWindowForTarget");
			return enter ? bounds.windowState === "fullscreen" : bounds.windowState !== "fullscreen";
		});
		await sleep(450);
		assert.ok(!logs.slice(before).some(entry => /input hotkey.*profile[2]?\./.test(entry.data)));
		record("F11 de Chrome", { enter, fullscreen: (await state()).fullscreen });
	}
	await browserFullscreen(true);
	const browserMenu = await geometry("menu-f11", true, null);
	assert.equal(browserMenu.displayFullscreen, true);
	await browserFullscreen(false);
	await geometry("menu-tras-f11", false, null);

	await pointer((await state()).anchor);
	await geometry("menu-entrada-por-clic", true, "game");
	await clickGUI(await probe(box("mainMenuButton[2]")), "Single-player");
	await sleep(450);
	await clickGUI(await probe(`Engine.GetGUIObjectByName("submenuButtons").children.find(b => b.caption === "Matches").getComputedSize()`), "Matches");
	await clickGUI(await probe(box("startGameButton")), "Start Game!");
	await capture("carga-partida", await phase(s => s.loading && s.phase === "Cargando partida" && s.hidden));
	await phase(s => !s.loading, 120000);
	await geometry("partida-pantalla-completa", true, "game");
	await selectUnit("selección en pantalla completa", true);
	await key("Escape", "Escape", 27);
	await geometry("partida-ventana", true, null);
	await selectUnit("selección tras Esc", false);
	await browserFullscreen(true);
	await geometry("partida-f11", true, null);
	await browserFullscreen(false);
	await geometry("partida-tras-f11", true, null);
	await selectUnit("selección tras F11", false);

	await clickExit("menuButton", 0);
	let before = logs.length;
	await clickExit("Exit", 0);
	await exitButton("mbButton2", before);
	before = logs.length;
	await key("Escape", "Escape", 27);
	await until("name cancel focus 1", before, 5000);
	await waitFor(async () => !await probe('!!Engine.TryGetGUIObjectByName("mbButton2")'));
	await geometry("partida-esc-cierra-dialogo", true, null);

	before = logs.length;
	await clickExit("menuButton", 0);
	await clickExit("Exit", before);
	await clickExit("mbButton2", before);
	await until("match closed; g_Game destroyed", before, 30000);
	await exitButton("continueButton", before);
	await geometry("resumen-ventana", true, null);
	await clickExit("continueButton", before);
	await geometry("regreso-menu-ventana", false, null);
	save();
}
