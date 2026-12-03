// Se añade al shared.js del paquete de diagnóstico. El reloj tiene resolución de ms.
const originalUpdate = SharedScript.prototype.onUpdate;
const originalEntities = SharedScript.prototype.ApplyEntitiesDelta;
const originalTemplates = SharedScript.prototype.ApplyTemplatesDelta;
const originalResources = SharedScript.prototype.updateResourceMaps;
const originalCreateMaps = SharedScript.prototype.createResourceMaps;
const originalGameState = GameState.prototype.update;
const originalUpdateEnt = EntityCollection.prototype.updateEnt;

let stats;
let pairs;

SharedScript.prototype.onUpdate = function(state)
{
	// Mantener la instrumentación intensa fuera de la aceleración.
	if (state.timeElapsed < 1174000 || state.timeElapsed > 1260000)
		return originalUpdate.call(this, state);

	stats = {
		"simMs": state.timeElapsed, "entitiesMs": 0, "templatesMs": 0,
		"resourceMs": 0, "rebuildMs": 0, "gameStateMs": 0, "totalMs": 0,
		"calls": 0, "repeated": 0, "modified": 0, "repeatedModified": 0,
		"rebuilds": 0, "entities": this._entities.size,
		"created": state.events.Create.length, "destroyed": state.events.Destroy.length
	};
	const start = Date.now();
	try
	{
		return originalUpdate.call(this, state);
	}
	finally
	{
		stats.totalMs = Date.now() - start;
		print("SPIKE33 " + JSON.stringify(stats) + "\n");
		stats = undefined;
	}
};

SharedScript.prototype.ApplyEntitiesDelta = function(state)
{
	if (!stats)
		return originalEntities.call(this, state);

	pairs = new Map();
	const start = Date.now();
	try
	{
		return originalEntities.call(this, state);
	}
	finally
	{
		stats.entitiesMs = Date.now() - start;
		pairs = undefined;
	}
};

EntityCollection.prototype.updateEnt = function(ent, force)
{
	if (!pairs)
		return originalUpdateEnt.call(this, ent, force);

	const id = ent.id();
	let collections = pairs.get(id);
	if (!collections)
		pairs.set(id, collections = new Set());
	const repeated = collections.has(this);
	collections.add(this);
	++stats.calls;
	stats.repeated += Number(repeated);
	const modified = originalUpdateEnt.call(this, ent, force);
	stats.modified += Number(modified);
	stats.repeatedModified += Number(repeated && modified);
	return modified;
};

function measure(original, key, ...args)
{
	if (!stats)
		return original.apply(this, args);

	const start = Date.now();
	try
	{
		return original.apply(this, args);
	}
	finally
	{
		stats[key] += Date.now() - start;
	}
}

SharedScript.prototype.ApplyTemplatesDelta = function(state)
{
	return measure.call(this, originalTemplates, "templatesMs", state);
};

SharedScript.prototype.updateResourceMaps = function(events)
{
	return measure.call(this, originalResources, "resourceMs", events);
};

SharedScript.prototype.createResourceMaps = function()
{
	if (stats)
		++stats.rebuilds;
	return measure.call(this, originalCreateMaps, "rebuildMs");
};

GameState.prototype.update = function(shared)
{
	return measure.call(this, originalGameState, "gameStateMs", shared);
};

print("SPIKE33 DIAGNOSTICO ACTIVO\n");
