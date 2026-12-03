export async function medir(harness) {
	const { until, evaluate, record, logs, click, shot, sleep, readReplay, replay, turn, save, checkBases = true } = harness;

	const frame = await until("first native CRenderer frame presented", 0, 420000);
	const stats = await evaluate("Module.wasmAssetStats");
	const gl = await evaluate(`(() => {
		const gl = Module.canvas.getContext("webgl2");
		const debug = gl.getExtension("WEBGL_debug_renderer_info");
		return {
			renderer: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
			version: gl.getParameter(gl.VERSION),
			viewport: [innerWidth, innerHeight, devicePixelRatio],
		};
	})()`);
	record("arranque", { frame: frame.ms, stats, gl });

	const beforeSplash = logs.length;
	await click(355, 583, "left", "cerrar splash");
	const main = await until("GUI page stack depth is now 1", beforeSplash, 4000).catch(() => null);
	record("menú principal", main);
	await click(188, 222, "left", "Single-player");
	await click(425, 222, "left", "Matches");
	const setup = await until("gamesetup page ready", 0, 20000);
	const { left, right, top, bottom } = JSON.parse(setup.data.slice(setup.data.indexOf("{")));
	record("menú utilizable", setup);
	await shot("01-configuracion");

	const beforeStart = logs.length;
	await click(Math.round((left + right) / 2), Math.round((top + bottom) / 2), "left", "Start Game!");
	await evaluate("scrollTo(0,0)");
	await until("live match started", beforeStart, 60000);
	await until("live match unit 151", 0, 20000);
	let picked = false;
	for (const offset of [-8, 0, -15]) {
		const projection = logs.findLast(entry => String(entry.data).includes("live match unit 151"));
		const [, x, y] = projection.data.match(/projects to (\d+) (\d+)/);
		const beforeClick = logs.length;
		await click(Number(x), Number(y) + offset, "left", "trabajadora 151");
		picked = await until("selection is now [151]", beforeClick, 1200).catch(() => null);
		if (picked) break;
	}
	if (!picked) throw Error("No se seleccionó la trabajadora 151");
	const beforeGather = logs.length;
	await click(761, 246, "right", "recolectar bayas");
	const gather = await until("session command accepted", beforeGather, 4500);
	if (!gather.data.includes('"action":"gather"')) throw Error(gather.data);
	record("primera orden aceptada", gather);
	save();

	const gatherCommand = /^cmd 1 .*"type":"gather","entities":\[151\],"target":167/m;
	const deadline = performance.now() + 10000;
	let commands = await readReplay();
	while (!gatherCommand.test(commands) && performance.now() < deadline) {
		await sleep(300);
		commands = await readReplay();
	}
	const { map, settings } = JSON.parse(commands.split("\n")[0].slice(6));
	const { Size, Seed, Biome, AISeed, VictoryConditions, PlayerData } = settings;
	if (map !== "maps/random/mainland" || Size !== 128 || Seed !== 42 ||
		Biome !== "generic/temperate" || AISeed !== 0 || VictoryConditions.join(",") !== "conquest" ||
		PlayerData[0].Civ !== "iber" || PlayerData[1].Civ !== "gaul" || PlayerData[1].AI !== "petra" ||
		!gatherCommand.test(commands)) {
		throw Error("Escenario u orden inesperados");
	}
	await replay();
	record("escenario y orden confirmados", { map, Size, Seed, Biome, AISeed, VictoryConditions, PlayerData });
	if (!checkBases) return;
	await shot("02-base-ibera");

	let march;
	for (const [x, y] of [[685, 438], [683, 437], [690, 425]]) {
		const beforeSelect = logs.length;
		await click(x, y, "left", "Ezpatari");
		if (!await until("selection is now [155]", beforeSelect, 1100).catch(() => null)) continue;
		const beforeMarch = logs.length;
		await click(156, 658, "right", "enviar Ezpatari hacia la base gala");
		march = await until("session command accepted", beforeMarch, 4500);
		break;
	}
	if (!march) throw Error("No se confirmó la marcha");
	const marchTurn = Number(march.data.match(/execution turn (\d+)/)[1]);
	await replay();

	const explorationDeadline = performance.now() + 240000;
	while (await turn() < marchTurn + 175 && performance.now() < explorationDeadline) await sleep(1500);
	if (await turn() < marchTurn + 175) throw Error("La exploración se quedó detenida");
	await click(154, 658, "left", "cámara de la base gala");
	await sleep(850);
	await shot("03-base-gala");
	record("vista gala", await turn());
	await replay();
	save();
}
