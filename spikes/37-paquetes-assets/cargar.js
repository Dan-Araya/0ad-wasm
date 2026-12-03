const WASM_PACK_CONCURRENCY = 8;
const wasmMountedFiles = new Map();

async function wasmPackSHA256(bytes)
{
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function wasmDecodePack(bytes, size)
{
	const contents = new Uint8Array(size);
	const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
	let offset = 0;
	for (;;)
	{
		const { done, value } = await reader.read();
		if (done)
			break;
		if (offset + value.length > size)
		{
			await reader.cancel();
			throw new Error("El paquete excede su tamaño decodificado");
		}
		contents.set(value, offset);
		offset += value.length;
	}
	if (offset !== size)
		throw new Error("Tamaño decodificado incorrecto");
	return contents;
}

async function wasmRetryPacks(failures)
{
	const dialog = document.createElement("dialog");
	const message = document.createElement("p");
	message.textContent = `No se pudieron cargar ${failures.length} paquetes. Comprueba la conexión y reintenta.`;
	const button = document.createElement("button");
	button.type = "button";
	button.textContent = "Reintentar";
	dialog.append(message, button);
	document.body.append(dialog);
	dialog.addEventListener("cancel", event => event.preventDefault());
	dialog.showModal();
	console.warn("SPIKE37: descarga fallida", failures.map(item => item.error).join("; "));
	await new Promise(resolve => button.addEventListener("click", resolve, { once: true }));
	dialog.close();
	dialog.remove();
}

async function wasmDownloadEntries(index, entries, label)
{
	const started = performance.now();
	const stats = {
		label, files: 0, networkBytes: 0, cacheBytes: 0, decodedBytes: 0,
		packs: 0, retries: 0, attempts: 0, gzipMs: 0, hashMs: 0, mountMs: 0, cachePutMs: 0,
		fetchMs: 0, bodyMs: 0, ms: 0,
	};
	const cache = await wasmAssetCachePromise;
	const needed = new Map(entries.map(entry => [entry.path, entry]));
	for (const path of wasmMountedFiles.keys())
		needed.delete(path);
	let packs = index.packs.filter(pack => pack.files.some(path => needed.has(path)));

	async function load(pack)
	{
		++stats.attempts;
		const url = wasmAssetUrl(index.base, pack.path, index.revision);
		try
		{
			let response = await cache?.match(url);
			const reused = !!response;
			const fetchAt = performance.now();
			response ??= await fetch(url);
			if (!reused)
				stats.fetchMs += performance.now() - fetchAt;
			if (!response.ok)
				throw new Error(`HTTP ${response.status}`);
			const bodyAt = performance.now();
			const encoded = await response.arrayBuffer();
			stats.bodyMs += performance.now() - bodyAt;
			const hashAt = performance.now();
			if (encoded.byteLength !== pack.wireSize || await wasmPackSHA256(encoded) !== pack.sha256)
				throw new Error("Tamaño o SHA-256 de paquete incorrecto");
			stats.hashMs += performance.now() - hashAt;
			const decodeAt = performance.now();
			const body = pack.gzip ? await wasmDecodePack(encoded, pack.size) : new Uint8Array(encoded);
			if (pack.gzip)
				stats.gzipMs += performance.now() - decodeAt;
			const mountAt = performance.now();
			const layout = pack.files.map(path => {
				const entry = needed.get(path);
				if (!entry)
					throw new Error(`El perfil seleccionó solo parte del paquete: ${path}`);
				return entry;
			});
			if (layout.reduce((size, entry) => size + entry.size, 0) !== body.length)
				throw new Error("El índice no coincide con el cuerpo del paquete");
			let offset = 0;
			for (const entry of layout)
			{
				FS.writeFile(entry.path, body.subarray(offset, offset + entry.size));
				offset += entry.size;
			}
			stats.mountMs += performance.now() - mountAt;
			for (const entry of layout)
				wasmMountedFiles.set(entry.path, entry.sha256);
			stats.files += layout.length;
			++stats.packs;
			stats.decodedBytes += body.length;
			stats[reused ? "cacheBytes" : "networkBytes"] += encoded.byteLength;
			if (cache && !reused)
			{
				const putAt = performance.now();
				try
				{
					await cache.put(url, new Response(encoded));
				}
				catch (error)
				{
					console.warn(`SPIKE37: no se pudo guardar ${pack.path}: ${error.message}`);
				}
				stats.cachePutMs += performance.now() - putAt;
			}
		}
		catch (error)
		{
			await cache?.delete(url);
			throw new Error(`${pack.path}: ${error.message}`);
		}
	}

	while (packs.length)
	{
		let next = 0;
		const failures = [];
		async function worker()
		{
			while (next < packs.length)
			{
				const pack = packs[next++];
				try
				{
					await load(pack);
				}
				catch (error)
				{
					failures.push({ pack, error: error.message });
				}
			}
		}
		await Promise.all(Array.from({ length: Math.min(WASM_PACK_CONCURRENCY, packs.length) }, worker));
		if (!failures.length)
			break;
		if (label !== "startup")
			throw new Error(failures.map(item => item.error).join("; "));
		await wasmRetryPacks(failures);
		packs = failures.map(item => item.pack);
		stats.retries += packs.length;
	}
	for (const path of needed.keys())
		if (!wasmMountedFiles.has(path))
			throw new Error(`Ruta sin paquete: ${path}`);
	stats.ms = Math.round(performance.now() - started);
	return stats;
}

Module["auditAssetPacks"] = async function()
{
	const mismatches = [];
	for (const [path, sha256] of wasmMountedFiles)
		if (await wasmPackSHA256(FS.readFile(path)) !== sha256)
			mismatches.push(path);
	return { files: wasmMountedFiles.size, mismatches };
};
