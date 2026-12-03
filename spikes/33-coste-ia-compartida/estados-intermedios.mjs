import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const [api, candidate] = process.argv.slice(2);

async function load(sharedPath) {
	const context = vm.createContext({ Engine: { ProfileStart() {}, ProfileStop() {} } });
	const modules = new Map();
	async function resolve(identifier) {
		const name = path.basename(identifier);
		if (modules.has(name))
			return modules.get(name);
		const stubs = {
			"entity.js": "export class Entity {}",
			"gamestate.js": "export class GameState {}",
			"map-module.js": "export class InfoMap {}",
			"terrain-analysis.js": "export class Accessibility {} export class TerrainAnalysis {}",
			"utils.js": "export function SquareVectorDistance() {}"
		};
		const source = stubs[name] ?? fs.readFileSync(
			name === "shared.js" ? sharedPath : path.join(api, name), "utf8");
		const module = new vm.SourceTextModule(source, { context, identifier });
		modules.set(name, module);
		return module;
	}
	const shared = await resolve("shared.js");
	await shared.link(resolve);
	await shared.evaluate();
	const filters = await resolve("filters.js");
	await filters.link(resolve);
	await filters.evaluate();
	return { SharedScript: shared.namespace.SharedScript,
		EntityCollection: modules.get("entitycollection.js").namespace.EntityCollection,
		filters: filters.namespace };
}

async function membership(sharedPath, scenario) {
	const { SharedScript, EntityCollection, filters } = await load(sharedPath);
	const shared = new SharedScript({ players: [1], templates: {} });
	const entity = {
		_entity: { owner: 1, idle: false, position: undefined },
		id: () => 42,
		owner() { return this._entity.owner; },
		isIdle() { return this._entity.idle; },
		position() { return this._entity.position; }
	};
	shared._entities = new Map([[entity.id(), entity]]);
	shared.entities = new EntityCollection(shared, shared._entities);
	const collection = shared.entities.filter(scenario.filter(filters));
	if (scenario.freeze)
		collection.freeze();
	collection.registerUpdates();
	shared.ApplyEntitiesDelta({
		events: { Create: [], EntityRenamed: [], TrainingFinished: [],
			ConstructionFinished: [], AIMetadata: [], Destroy: [] },
		entities: { 42: scenario.delta },
		changedEntityTemplateInfo: {}
	});
	return Array.from(collection.toIdArray());
}

const cases = [
	{
		name: "colección congelada, transición propietario → inactividad",
		filter: f => f.or(f.byOwner(1), f.isIdle()),
		freeze: true,
		delta: { owner: 2, idle: true },
		base: [], grouped: [42]
	},
	{
		name: "colección activa, posición después de la última propiedad registrada",
		filter: f => f.and(f.or(f.byOwner(1), f.isIdle()), f.isGarrisoned()),
		delta: { owner: 2, idle: true, position: [10, 20] },
		base: [42], grouped: []
	}
];
for (const scenario of cases) {
	const base = await membership(path.join(api, "shared.js"), scenario);
	const grouped = await membership(candidate, scenario);
	assert.deepEqual(base, scenario.base);
	assert.deepEqual(grouped, scenario.grouped);
	console.log(JSON.stringify({ case: scenario.name, base, grouped }));
}
