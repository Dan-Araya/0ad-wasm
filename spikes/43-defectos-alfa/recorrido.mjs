import assert from "node:assert/strict";

export async function verificar(harness) {
	const { send, evaluate, until, logs, record, shot, sleep, click, key, readReplay, turn, save } = harness;
	const candidate = /\/despues$/.test(harness.output);
	const dimensions = () => evaluate("[Module.canvas.width, Module.canvas.height]");
	async function checkStartup() {
		const untilLoading = async predicate => {
			for (let i = 0; i < 400; ++i) {
				const state = await evaluate(`(() => {
					const loading = document.getElementById("loading");
					if (!loading || loading.hidden) return null;
					const button = document.getElementById("loading-retry");
					const bar = document.getElementById("loading-progress");
					return { retry: !button.hidden, button: button.getBoundingClientRect().toJSON(),
						phase: document.getElementById("loading-phase").textContent,
						value: bar.hasAttribute("value") ? bar.value : null, total: bar.max };
				})()`);
				if (state && predicate(state)) return state;
				await sleep(250);
			}
			throw Error("No apareció el estado de carga solicitado");
		};
		const error = await untilLoading(state => state.retry);
		assert.ok(logs.some(entry => String(entry.data).includes("HTTP 503")));
		record("fallo HTTP y reintento", error);
		await shot("carga-error-reintento");
		await click(error.button.x + error.button.width / 2, error.button.y + error.button.height / 2, "left", "Reintentar");
		const progress = await untilLoading(state => !state.retry && state.value > 0 && state.value < state.total);
		record("barra de carga tras reintentar", progress);
		await shot("carga-progreso");
	}
	async function probe(expression) {
		const before = logs.length;
		await key("F9", "F9", 120);
		await sleep(420);
		const command = `print("QA43 " + JSON.stringify(${expression}) + "\\n")`;
		await evaluate(`(() => {
			for (const text of ${JSON.stringify(command)})
				window.dispatchEvent(new KeyboardEvent("keypress", { charCode: text.charCodeAt(0) }));
		})()`);
		await sleep(140);
		await key("Enter", "Enter", 13);
		const line = await until("QA43 ", before, 12000);
		await key("F9", "F9", 120);
		await sleep(500);
		return JSON.parse(line.data.slice(line.data.indexOf("QA43 ") + 5));
	}
	const object = name => `Engine.GetGUIObjectByName(${JSON.stringify(name)})`;
	const box = name => `${object(name)}.getComputedSize()`;
	async function panorama() {
		const { windowId, bounds } = await send("Browser.getWindowForTarget");
		const size = () => evaluate(`(() => {
			const {width, height} = Module.canvas.getBoundingClientRect();
			return {viewport: [innerWidth, innerHeight], css: [width, height],
				buffer: [Module.canvas.width, Module.canvas.height]};
		})()`);
		const original = await size();
		await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
		await send("Browser.setWindowBounds", { windowId, bounds: { width: 1230, height: 680 } });
		try {
			for (let i = 0; i < 40; ++i) {
				const resized = await size();
				if (resized.viewport[0] !== original.viewport[0] &&
					resized.buffer.every((dimension, axis) => Math.abs(dimension - resized.css[axis]) < 1) &&
					resized.viewport.every((dimension, axis) => Math.abs(dimension - resized.css[axis]) < 1)) {
					record("vista panorámica", { original, resized });
					await shot("vista-panoramica");
					return;
				}
				await sleep(250);
			}
			throw Error("El framebuffer no siguió al viewport");
		} finally {
			const { windowState, ...rectangle } = bounds;
			await send("Browser.setWindowBounds", { windowId, bounds: windowState === "normal" ? rectangle : { windowState } });
			await sleep(600);
		}
	}
	async function point(gui) {
		const bounds = await evaluate("Module.canvas.getBoundingClientRect().toJSON()");
		const [width, height] = await dimensions();
		const scale = Math.min(1, width / 1024, height / 768);
		return { x: (gui.left + gui.right) / 2 * scale * bounds.width / width,
			y: (gui.top + gui.bottom) / 2 * scale * bounds.height / height };
	}
	async function clickBox(gui, label) {
		const { x, y } = await point(gui);
		await click(x, y, "left", label);
	}
	async function clickGui(name) {
		await clickBox(await probe(box(name)), name);
	}
	async function altShift(letter) {
		const chord = [["Alt", "AltLeft", 18, 1], ["Shift", "ShiftLeft", 16, 9],
			[letter, "Key" + letter, letter.charCodeAt(0), 9]];
		for (const type of ["keyDown", "keyUp"])
			for (const [key, code, windowsVirtualKeyCode, modifiers] of type === "keyDown" ? chord : chord.toReversed())
				await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
		await sleep(450);
	}
	async function scene(label, expression, selection = true) {
		const entity = await probe(`(() => {
			const id = ${expression}, state = GetEntityState(id);
			if (!state?.position) return null;
			Engine.CameraMoveTo(state.position.x, state.position.z);
			g_Selection.reset();
			if (${selection}) g_Selection.addList([id]);
			return { id, template: state.template, position: state.position };
		})()`);
		assert.ok(entity, label);
		record(label, entity);
		await shot(label);
		return entity;
	}
	async function assets() {
		const missing = await evaluate('JSON.parse(Module.ccall("WasmDumpMissingAssets", "string", [], []))');
		const relevant = missing.filter(path => /^(structree|civinfo|session)\|/.test(path) &&
			!(/\|stat\|.*\.(png|dds)$/.test(path)));
		record("sonda de assets", relevant);
		if (candidate)
			assert.ok(!relevant.some(path => /\|cache\|.*\/(production|hover|groups)\.png$/.test(path)));
	}
	async function fieldAndBlood() {
		const preview = await probe(`(() => {
			const template = "structures/iber/field";
			const entities = Engine.GuiInterfaceCall("GetPlayerEntities").filter(id =>
				GetEntityState(id)?.template === "units/iber/support_civilian");
			g_Selection.reset();
			g_Selection.addList(entities);
			const offsets = [0,4,-4,8,-8,12,-12,16,-16,20,-20,24,-24,28,-28,32,-32,36,-36];
			const position = offsets.flatMap(dx => offsets.map(dz => [76 + dx, 256 + dz])).find(([x, z]) =>
				Engine.GuiInterfaceCall("SetBuildingPlacementPreview", {template, x, z, angle:0, actorSeed:42}).success);
			if (!position) return null;
			const [x,z] = position;
			Engine.CameraMoveTo(x,z);
			globalThis.qa43Field = {template, x, z, entities, angle:0, actorSeed:42};
			return qa43Field;
		})()`);
		assert.ok(preview, "Vista previa del cultivo");
		record("vista previa del cultivo", preview);
		await shot("campo-previa");
		await probe(`(() => {
			Engine.GuiInterfaceCall("SetBuildingPlacementPreview", {template:""});
			Engine.PostNetworkCommand({...qa43Field, type:"construct", autorepair:true, autocontinue:false, queued:false});
			return true;
		})()`);
		const field = 'Engine.GuiInterfaceCall("GetPlayerEntities").find(id => GetEntityState(id)?.template?.endsWith("structures/iber/field"))';
		const foundation = await probe(`GetEntityState(${field})?.template ?? null`);
		assert.match(foundation ?? "", /^foundation\|/);
		await shot("campo-cimiento");
		await probe('(Engine.PostNetworkCommand({type:"cheat",player:1,action:"fastactions"}),true)');
		for (let attempt = 0; attempt < 8; ++attempt) {
			if (await probe(`GetEntityState(${field})?.template === "structures/iber/field"`))
				break;
			await sleep(500);
		}
		const complete = await scene("campo-terminado", field, false);
		assert.equal(complete.template, "structures/iber/field");
		const chicken = await probe(`(() => {
			const state = Array.from({length: 300}, (_, i) => [i + 1, GetEntityState(i + 1)]).find(([id, s]) =>
				s?.template === "gaia/fauna_chicken" && s.position && s.position.x < 130);
			if (!state) return null;
			const [id,s] = state;
			g_Selection.reset();
			Engine.CameraMoveTo(s.position.x,s.position.z);
			Engine.PostNetworkCommand({type:"cheat",player:1,action:"killunits",selected:[id]});
			return {id,position:s.position};
		})()`);
		assert.ok(chicken, "Gallina en la base íbera");
		record("gallina", chicken);
		await sleep(1000);
		await shot("gallina-sangre");
	}

	if (process.env.WASM_FAIL_ASSET && candidate)
		await checkStartup();
	await until("first native CRenderer frame presented", 0, 420000);
	await clickGui("btnOK");
	await clickGui("mainMenuButton[2]");
	await clickBox(await probe('Engine.GetGUIObjectByName("submenuButtons").children.find(b => b.caption === "Matches").getComputedSize()'), "Matches");
	await until("gamesetup page ready");
	await shot("configuracion");
	await clickGui("startGameButton");
	await until("live match started", 0, 120000);
	await until("live match unit 151", 0, 30000);
	const { map, settings } = JSON.parse((await readReplay()).split("\n")[0].slice(6));
	assert.equal(map, "maps/random/mainland");
	assert.equal(settings.Size, 128);
	assert.equal(settings.Seed, 42);
	assert.equal(settings.PlayerData[0].Civ, "iber");
	assert.equal(settings.PlayerData[1].Civ, "gaul");
	assert.equal(settings.PlayerData[1].AI, "petra");
	record("escenario", { map, settings });
	if (candidate && process.env.WASM_PANORAMA === "1")
		await panorama();
	const civBox = await probe(box("civIconOverlay"));
	let fieldError;
	{
		const { x, y } = await point(civBox);
		await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		await sleep(750);
		await shot("hud-emblema");
		await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 150, y: y + 140 });
		const cc = await scene("centro-civico", 'Engine.GuiInterfaceCall("GetPlayerEntities").find(id => GetEntityState(id)?.template === "structures/iber/civil_centre")');
		await probe(`(Engine.PostNetworkCommand({type:"train",entities:[${cc.id}],template:"units/iber/support_civilian",count:3}),true)`);
		await sleep(750);
		const timer = await probe(`(() => { const timer = ${object("queueTimeRemaining")}.caption; if (timer) g_PauseControl.implicitPause(); return timer; })()`);
		assert.match(timer, /^\d+:\d{2}$/);
		record("temporizador de producción", timer);
		await shot("hud-cola");
		await probe('(resumeGame(),true)');
		for (const resource of ["stone", "metal"])
			await scene("hud-" + resource, `Array.from({length: 300}, (_, i) => i + 1).find(id => GetEntityState(id)?.resourceSupply?.type.generic === "${resource}" && GetEntityState(id)?.visibility === "visible") ?? Array.from({length: 300}, (_, i) => i + 1).find(id => GetEntityState(id)?.resourceSupply?.type.generic === "${resource}")`);
		await assets();
		if (process.env.WASM_FIELD_CASES !== "0") {
			try {
				await fieldAndBlood();
			} catch (error) {
				fieldError = error;
				record("fallo en la prueba de cultivo o sangre", error.message);
			}
		}
	}
	const before = logs.length;
	await clickBox(civBox, "Iberians");
	if (!candidate) {
		await until("gui/page_structree.xml", before, 12000);
		await sleep(800);
		await shot("civ-apertura-fallida");
		await assets();
		save();
		if (fieldError) throw fieldError;
		return;
	}
	{
		await sleep(400);
		assert.equal(await probe(object("civName") + ".caption"), "Iberians");
		await shot("civ-arbol-iber");
		assert.equal(await probe('(g_Page.civSelection.selectCiv("gaul"), Engine.GetGUIObjectByName("civName").caption)'), "Gauls");
		await shot("civ-arbol-gaul");
		await clickGui("closeButton");
		await altShift("H");
		assert.equal(await probe(object("civName") + ".caption"), "Gauls");
		await shot("civ-resumen-gaul");
		assert.equal(await probe('(g_Page.civSelection.selectCiv("iber"), Engine.GetGUIObjectByName("civName").caption)'), "Iberians");
		await shot("civ-resumen-iber");
		await clickGui("closeButton");
		await assets();
		await probe('((g_TopPanel.civIcon.dialogSelection.page = "page_qa43_missing.xml"), true)');
		const missingPage = logs.length;
		await clickBox(civBox, "Iberians con página ausente");
		await until("Failed to open page_qa43_missing.xml", missingPage, 12000);
		assert.ok(await probe('!!Engine.TryGetGUIObjectByName("civIconOverlay")'));
		await shot("civ-sesion-recuperada");
	}
	const resumed = await turn();
	await scene("trabajadora-tras-dialogo", "151");
	const bounds = await evaluate("Module.canvas.getBoundingClientRect().toJSON()");
	const command = logs.length;
	await click(bounds.width * .64, bounds.height * .45, "right", "orden tras el cierre");
	await until("session command accepted", command, 12000);
	await sleep(1500);
	assert.ok(await turn() > resumed);
	assert.match(await readReplay(), /^cmd 1 .*"entities":\[151\]/m);
	record("turnos y orden después del diálogo", { resumed, current: await turn() });
	save();
	if (fieldError) throw fieldError;
}
