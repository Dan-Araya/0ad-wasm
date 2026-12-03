const sampleReady = new Promise(resolve => {
	Module["preRun"] ??= [];
	Module["preRun"].push(() => {
		addRunDependency("sample-only");
		resolve();
	});
});
window.measureAssets = async function(mode) {
	await sampleReady;
	const index = await (await fetch("asset-index.json")).json();
	const byPath = new Map(index.files.map(file => [file.path, file]));
	for (const item of index.files)
		FS.mkdirTree(item.path.slice(0, item.path.lastIndexOf("/")));
	const mounted = new Set();
	const stats = { fetchMs: 0, bodyMs: 0, decodeMs: 0, mountMs: 0, requests: 0, wireBytes: 0 };
	const loose = mode === "loose";
	const selected = loose ? index.files : index.packs;
	const started = performance.now();
	let next = 0;
	async function worker() {
		while (next < selected.length) {
			const item = selected[next++];
			const path = item.path + (mode === "raw" ? ".raw" : "");
			let start = performance.now();
			const response = await fetch("assets" + path.split("/").map(encodeURIComponent).join("/") + "?v=" + index.revision);
			if (!response.ok) throw Error(path + ": " + response.status);
			stats.fetchMs += performance.now() - start;
			start = performance.now();
			let body = new Uint8Array(await response.arrayBuffer());
			stats.bodyMs += performance.now() - start;
			++stats.requests;
			stats.wireBytes += body.length;
			if (mode === "gzip" && item.gzip) {
				start = performance.now();
				body = new Uint8Array(await new Response(
					new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"))
				).arrayBuffer());
				stats.decodeMs += performance.now() - start;
			}
			if (body.length !== item.size) throw Error("Longitud incorrecta: " + path);
			start = performance.now();
			let offset = 0;
			for (const name of loose ? [item.path] : item.files) {
				const end = offset + byPath.get(name).size;
				FS.writeFile(name, body.subarray(offset, end));
				mounted.add(name);
				offset = end;
			}
			stats.mountMs += performance.now() - start;
		}
	}
	await Promise.all(Array.from({ length: 12 }, worker));
	stats.wallMs = performance.now() - started;
	stats.files = mounted.size;
	stats.mismatches = [];
	for (const name of mounted) {
		const hash = await crypto.subtle.digest("SHA-256", FS.readFile(name));
		const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
		if (hex !== byPath.get(name).sha256) stats.mismatches.push(name);
	}
	return stats;
};
