import assert from "node:assert/strict";

export async function verificar(harness) {
	const { send, evaluate, until, logs, record, shot, sleep, click, key, readReplay } = harness;

	async function probe(expression) {
		const before = logs.length;
		await key("F9", "F9", 120);
		await sleep(420);
		const command = `print("QA44 " + JSON.stringify(${expression}) + "\\n")`;
		await evaluate(`(() => {
			for (const text of ${JSON.stringify(command)})
				window.dispatchEvent(new KeyboardEvent("keypress", { charCode: text.charCodeAt(0) }));
		})()`);
		await sleep(140);
		await key("Enter", "Enter", 13);
		const line = await until("QA44 ", before, 12000);
		await key("F9", "F9", 120);
		await sleep(500);
		return JSON.parse(line.data.slice(line.data.indexOf("QA44 ") + 5));
	}

	const object = name => `Engine.GetGUIObjectByName(${JSON.stringify(name)})`;

	async function clickObject(expression, label, button = "left") {
		const { left, right, top, bottom } = await probe(expression + ".getComputedSize()");
		const { width, height, cssWidth, cssHeight } = await evaluate(`(() => {
			const { width, height } = Module.canvas;
			const rect = Module.canvas.getBoundingClientRect();
			return { width, height, cssWidth: rect.width, cssHeight: rect.height };
		})()`);
		const scale = Math.min(1, width / 1024, height / 768);
		await click((left + right) / 2 * scale * cssWidth / width,
			(top + bottom) / 2 * scale * cssHeight / height, button, label);
		await sleep(450);
	}

	const state = expression => probe(`(() => {
		const o = ${expression};
		return { enabled: o.enabled, hidden: o.hidden };
	})()`);
	const menuItem = (group, caption) =>
		`${object(group)}.children.find(b => !b.hidden && b.caption === ${JSON.stringify(caption)})`;
	const setupValues = () => probe(`({
		map: g_GameSettings.map.map,
		size: g_GameSettings.mapSize.size,
		civs: g_GameSettings.playerCiv.values,
		players: g_GameSettings.playerCount.nbPlayers
	})`);

	await until("first native CRenderer frame presented", 0, 420000);
	await clickObject(object("btnOK"), "Cerrar aviso inicial");
	const multiplayer = menuItem("mainMenuButtons", "Multiplayer");
	assert.equal((await state(multiplayer)).enabled, false);
	await clickObject(multiplayer, "Multiplayer bloqueado");
	assert.equal((await state(object("submenu"))).hidden, true);
	for (const name of ["userReportEnableButton", "userReportTermsButton"])
		assert.equal((await state(object(name))).enabled, false);
	assert.ok(await probe(`${object("communityButtons")}.children.filter(b => !b.hidden).every(b => !b.enabled)`));
	await shot("01-menu-principal");

	// Simulate a previous alpha visit with a different persisted map.
	await probe('(Engine.WriteJSONFile("config/matchsettings.json", {attributes:{map:"maps/random/unknown"}}), true)');
	await clickObject(menuItem("mainMenuButtons", "Single-player"), "Single-player");
	const load = menuItem("submenuButtons", "Load Game");
	assert.equal((await state(load)).enabled, false);
	await clickObject(load, "Load Game bloqueado");
	await clickObject(menuItem("submenuButtons", "Matches"), "Matches");
	await until("gamesetup page ready");
	const expected = await setupValues();
	assert.equal(expected.map, "maps/random/mainland");
	assert.deepEqual(expected.civs, ["iber", "gaul"]);

	const controls = "g_SetupWindow.pages.GameSetupPage.gameSettingControlManager.gameSettingControls";
	for (const [expression, label] of [
		[controls + ".MapSelection.dropdown", "Mapa"], [controls + ".MapBrowser.button", "Explorar mapas"],
		[controls + ".MapSize.dropdown", "Tamaño del mapa"], [object("playerCiv[0]"), "Civilización local"],
		[object("playerCiv[1]"), "Civilización rival"], [object("playerAssignment[1]"), "Rival"],
		[object("aiConfigButton[1]"), "Opciones de Petra"], [object("civResetButton"), "Restablecer civilizaciones"]
	]) {
		const control = await state(expression);
		assert.equal(control.enabled, false, label);
		assert.equal(control.hidden, false, label);
		await clickObject(expression, label);
	}
	assert.deepEqual(await setupValues(), expected);
	await shot("02-configuracion");
	await clickObject(object("startGameButton"), "Start Game!");
	await until("live match started", 0, 120000);
	await until("live match unit 151", 0, 30000);

	const { map: replayMap, settings } = JSON.parse((await readReplay()).split("\n")[0].slice(6));
	assert.equal(replayMap, "maps/random/mainland");
	assert.equal(settings.Size, 128);
	assert.equal(settings.Seed, 42);
	assert.equal(settings.Biome, "generic/temperate");
	assert.deepEqual(settings.VictoryConditions, ["conquest"]);
	assert.deepEqual(settings.PlayerData.map(player => player.Civ), ["iber", "gaul"]);
	assert.ok(!settings.PlayerData[0].AI);
	assert.equal(settings.PlayerData[1].AI, "petra");
	record("Escenario de la alfa", { map: replayMap, settings });

	await key("F10", "F10", 121);
	assert.equal(await probe("g_Menu.isOpen"), true);
	const save = "g_Menu.buttons.find(b => b instanceof MenuButtons.prototype.Save).button";
	const summary = "g_Menu.buttons.find(b => b instanceof MenuButtons.prototype.Summary).button";
	assert.equal((await state(save)).enabled, false);
	await clickObject(save, "Guardar bloqueado");
	assert.equal((await state(summary)).enabled, true);
	await shot("03-menu-partida");
	await clickObject(summary, "Resumen");
	assert.equal((await state(object("continueButton"))).enabled, true);
	await clickObject(object("continueButton"), "Volver a la partida");

	await clickObject(object("civIconOverlay"), "Árbol de tecnologías");
	assert.deepEqual((await probe(object("civSelection") + ".list_data")).sort(), ["gaul", "iber"]);
	await clickObject(object("closeButton"), "Cerrar árbol");
	const bounds = await evaluate("Module.canvas.getBoundingClientRect().toJSON()");
	await probe('(g_Selection.reset(), g_Selection.addList([151]), true)');
	const beforeOrder = logs.length;
	await click(bounds.width * .64, bounds.height * .45, "right", "Orden de movimiento");
	await until("session command accepted", beforeOrder, 12000);
	const move = /^cmd 1 .*"entities":\[151\]/m;
	let recorded = false;
	for (let i = 0; i < 40 && !recorded; ++i) {
		await sleep(250);
		recorded = move.test(await readReplay());
	}
	assert.ok(recorded, "La orden aceptada debe quedar en el replay al ejecutarse su turno");
	await shot("04-orden");
	record("Comprobación de interfaz", "Bloqueos, resumen, árbol y primera orden verificados");
}
