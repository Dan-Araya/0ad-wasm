(() => {
	const totals = {};
	let first, last;
	function add(kind, start, size = 0) {
		const end = performance.now();
		const stat = totals[kind] ??= { count: 0, ms: 0, bytes: 0 };
		++stat.count;
		stat.ms += end - start;
		stat.bytes += size;
		first ??= start;
		last = end;
	}
	window.assetProbe = () => ({ first, last, totals });
	const installed = new WeakSet();
	function wrap(object, name, kind, filter = () => true) {
		const original = object[name];
		object[name] = async function(...args) {
			const start = performance.now();
			try {
				return await original.apply(this, args);
			} finally {
				if (filter(...args)) add(kind, start);
			}
		};
	}
	const isAsset = request => String(request?.url ?? request).includes("assets/");
	wrap(Cache.prototype, "match", "cacheLookup", isAsset);
	wrap(Cache.prototype, "put", "cacheWrite", isAsset);

	const open = CacheStorage.prototype.open;
	CacheStorage.prototype.open = function(...args) {
		const fs = globalThis.FS;
		if (fs && !installed.has(fs)) {
			installed.add(fs);
			const write = fs.writeFile;
			fs.writeFile = function(path, data, options) {
				const start = performance.now();
				const result = write.call(this, path, data, options);
				if (/^\/(data|icu)\//.test(path)) add("memfsWrite", start, data.byteLength);
				return result;
			};
		}
		return open.apply(this, args);
	};
})();
