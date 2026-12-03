import { medir as original } from "../35-entrega-http/recorrido.mjs";

export async function medir(harness) {
	const { until, evaluate, shot, record, save } = harness;
	try {
		await original({
			...harness,
			checkBases: process.env.WASM_CHECK_BASES === "1",
			async shot(name) {
				if (name !== "01-configuracion") return shot(name);
			},
			async until(pattern, since, timeout) {
				if (pattern === "first native CRenderer frame presented") {
					if (process.env.WASM_FAIL_ASSET) {
						await until("SPIKE37: descarga fallida", 0, 420000);
						const failed = await evaluate(`(() => {
							const dialog = document.querySelector("dialog");
							return { open: dialog.open, text: dialog.querySelector("p").textContent };
						})()`);
						if (!failed.open || harness.logs.some(event => String(event.data).includes(pattern)))
							throw Error("El arranque no quedó bloqueado durante el fallo");
						record("fallo recuperable", failed);
						await shot("00-error");
						await evaluate('document.querySelector("dialog button").click()');
					}
					timeout = 420000;
				}
				return until(pattern, since, timeout);
			},
		});
		record("preparación local", await evaluate("assetProbe()"));
		if (process.env.WASM_AUDIT_MOUNT) {
			const result = await evaluate("Module.auditAssetPacks()");
			record("SHA-256 de MEMFS", result);
			if (result.mismatches.length || result.files !== 6962) throw Error("Montaje diferente al índice");
		}
	} finally {
		save();
	}
}
