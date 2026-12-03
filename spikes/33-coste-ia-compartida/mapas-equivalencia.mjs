import assert from "node:assert/strict";
import fs from "node:fs";

async function infoMap(filename) {
	const contents = fs.readFileSync(filename);
	return (await import("data:text/javascript;base64," + contents.toString("base64"))).InfoMap;
}

const [Base, Candidate] = await Promise.all(process.argv.slice(2).map(infoMap));
let seed = 42;
const rand = () => {
	seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
	return seed / 0x100000000;
};

const types = [undefined, "constant", "linear", "quadratic"];
const strengths = [undefined, 0, -255, -23.125, .75, 9, 700, NaN, Infinity, -Infinity];
let count = 0;
for (const [width, height] of [[32, 32], [16, 48], [96, 64]]) {
	const shared = { territoryMap: { width, height, cellSize: 8 } };
	for (const originalMap of [Uint8Array, Array]) {
		const initial = new originalMap(width * height);
		for (let i = 0; i < initial.length; ++i)
			initial[i] = Math.floor(rand() * 256);
		const base = new Base(shared, "resource", initial.slice());
		const candidate = new Candidate(shared, "resource", initial.slice());
		for (let i = 0; i < 512; ++i) {
			const args = [Math.floor(rand() * (width + 8)) - 4 + (i % 2) * .5,
				Math.floor(rand() * (height + 8)) - 4 + (i % 3) * .5,
				i % 13 === 0 ? 0 : Math.floor(rand() * 33) / 2,
				strengths[Math.floor(rand() * strengths.length)],
				types[Math.floor(rand() * types.length)]];
			base.setMaxVal(i % 11 === 0 ? 111 : 255);
			candidate.setMaxVal(base.maxVal);
			base.addInfluence(...args);
			candidate.addInfluence(...args);
			assert.deepEqual(candidate.map, base.map, JSON.stringify(args));
			++count;
		}
	}
}
console.log(JSON.stringify({ operaciones: count, resultado: "mismas celdas tras cada adición" }));
