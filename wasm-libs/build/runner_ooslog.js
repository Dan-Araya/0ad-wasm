// Runs pyrogenesis.wasm with -ooslog and copies the per-turn OOS dumps out
// of MEMFS to the real filesystem when the process exits.
//
// Usage: node runner_ooslog.js <output-dir> [extra engine args...]
'use strict';

const nodeFs = require('fs');
const nodePath = require('path');

const outDir = process.argv[2] || 'oos_wasm';
const extraArgs = process.argv.slice(3);

const OOS_ROOT = '/home/web_user/.local/state/0ad/log/oos_logs';

// Emscripten takes engine argv from process.argv.slice(2). Note that
// predefining global.Module does NOT work under CommonJS (the generated
// `var Module` hoists and shadows it); the real Module comes back via
// module.exports below.
process.argv = [process.argv[0], 'pyrogenesis', '-ooslog', ...extraArgs];

function copyTree(FS, memPath, dst) {
	nodeFs.mkdirSync(dst, { recursive: true });
	for (const name of FS.readdir(memPath)) {
		if (name === '.' || name === '..')
			continue;
		const full = memPath + '/' + name;
		const st = FS.stat(full);
		if (FS.isDir(st.mode))
			copyTree(FS, full, nodePath.join(dst, name));
		else
			nodeFs.writeFileSync(nodePath.join(dst, name), Buffer.from(FS.readFile(full)));
	}
}

const M = require('./pyrogenesis.js');

process.on('exit', (code) => {
	try {
		copyTree(M.FS, OOS_ROOT, outDir);
		console.error(`[runner] OOS logs copied to ${outDir} (exit ${code})`);
	} catch (e) {
		console.error(`[runner] OOS extraction failed: ${e}`);
	}
});
