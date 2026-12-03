export async function medir({ evaluate, record, save, sleep }) {
	const mode = process.env.WASM_SAMPLE_MODE;
	const deadline = performance.now() + 30000;
	while (await evaluate('typeof measureAssets') !== "function") {
		if (performance.now() >= deadline) throw Error("La página de muestra no se inicializó");
		await sleep(50);
	}
	const result = await evaluate(`measureAssets(${JSON.stringify(mode)})`);
	record("muestra", { mode, ...result });
	save();
	if (result.mismatches.length) throw Error("SHA-256 distinto en la muestra");
}
