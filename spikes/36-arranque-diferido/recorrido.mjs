import { medir as recorrido } from "../35-entrega-http/recorrido.mjs";

export async function medir(harness) {
	const { evaluate, until, record, save, shot } = harness;
	try {
		await recorrido({
			...harness,
			async until(pattern, since, timeout) {
				if (pattern === "first native CRenderer frame presented") timeout = 900000;
				if (pattern === "live match started") {
					timeout = 900000;
					const waiting = await evaluate("document.querySelector('dialog')?.open ?? false");
					record("progreso visible al pulsar Start Game", waiting);
					if (waiting && process.env.WASM_FAIL_ASSET) await shot("01b-progreso");
					if (process.env.WASM_FAIL_ASSET) {
						await until("SPIKE36: descarga fallida", 0, timeout);
						const failed = await evaluate(`(() => {
							const dialog = document.querySelector('dialog');
							return { open: dialog.open, text: dialog.querySelector('p').textContent,
								retry: !dialog.querySelector('button[type=button]').hidden };
						})()`);
						if (!failed.open || !failed.retry) throw Error("No se ofreció reintentar");
						if (harness.logs.some(event => String(event.data).includes("live match started")))
							throw Error("La partida arrancó con un archivo ausente");
						record("fallo recuperable", failed);
						await shot("01c-error");
						await evaluate("document.querySelector('dialog button[type=button]').click()");
					}
				}
				return until(pattern, since, timeout);
			},
		});
		const missing = await evaluate('JSON.parse(Module.ccall("WasmDumpMissingAssets","string",[],[]))');
		record("faltantes VFS", missing);
		record("validación de montaje", await evaluate(`(() => {
			const probes = Module.wasmAssetStats.groups["mainland-match"]?.vfsProbes;
			return probes && { count: Object.keys(probes).length, missing: Object.keys(probes).filter(p => !probes[p]) };
		})()`));
	} finally {
		save();
	}
}
