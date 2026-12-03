// Reemplaza la descarga del paquete HTTP de Mainland. Las rutas, la caché
// versionada, el montaje y las estadísticas conservan el contrato de Premake.
async function wasmFetchAsset(index, cache, entry, stats, report)
{
	if (ENVIRONMENT_IS_NODE)
	{
		const buffer = await readAsync(locateFile(`${index.base}/${entry.path.replace(/^\/+/, "")}`));
		stats.localBytes += buffer.byteLength;
		return buffer;
	}

	const url = wasmAssetUrl(index.base, entry.path, index.revision);
	if (cache)
	{
		const hit = await cache.match(url);
		if (hit)
		{
			const buffer = await hit.arrayBuffer();
			if (buffer.byteLength === entry.size)
			{
				stats.cacheBytes += buffer.byteLength;
				return buffer;
			}
			await cache.delete(url);
		}
	}

	let copy;
	let buffer;
	report(1);
	try
	{
		const response = await fetch(url);
		if (!response.ok)
			throw new Error(`HTTP ${response.status} ${url}`);
		copy = cache ? response.clone() : null;
		buffer = await response.arrayBuffer();
		if (buffer.byteLength !== entry.size)
			throw new Error(`Tamaño inesperado para ${url}: ${buffer.byteLength} de ${entry.size} bytes`);
		stats.networkBytes += buffer.byteLength;
	}
	finally
	{
		report(-1);
	}

	if (copy)
	{
		try
		{
			await cache.put(url, copy);
		}
		catch (error)
		{
			console.warn("WASM assets: no se pudo guardar en caché", url, error);
		}
	}
	return buffer;
}

async function wasmDownloadEntries(index, entries, label)
{
	const stats = {
		label, files: 0, networkBytes: 0, cacheBytes: 0, localBytes: 0,
		failures: [], ms: 0,
	};
	const started = performance.now();
	const cache = await wasmAssetCachePromise.catch(error => {
		console.warn("WASM assets: no se pudo abrir Cache Storage", error);
		return null;
	});
	let next = 0;
	let downloading = 0;
	let failed = false;

	function report(networkChange = 0)
	{
		downloading += networkChange;
		if (!failed)
			Module["onWasmAssetProgress"]?.({
				phase: downloading > 0 ? "download" : "prepare",
				files: stats.files,
				total: entries.length,
			});
	}

	async function worker()
	{
		while (!failed && next < entries.length)
		{
			const entry = entries[next++];
			try
			{
				const buffer = await wasmFetchAsset(index, cache, entry, stats, report);
				if (failed)
					return;
				FS.writeFile(entry.path, new Uint8Array(buffer));
				++stats.files;
				report();
			}
			catch (error)
			{
				failed = true;
				throw new Error(`${label}: ${entry.path}: ${error.message}`, { cause: error });
			}
		}
	}

	report();
	await Promise.all(Array.from({ length: Math.min(WASM_ASSET_CONCURRENCY, entries.length) }, worker));
	stats.ms = Math.round(performance.now() - started);
	return stats;
}
