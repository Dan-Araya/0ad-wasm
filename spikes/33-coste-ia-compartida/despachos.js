// Extensión auxiliar para separar los despachos de propiedades en el replay headless.
const tracedDelta = SharedScript.prototype.ApplyEntitiesDelta;
const tracedUpdateEnt = EntityCollection.prototype.updateEnt;
const originalDispatch = SharedScript.prototype.updateEntityCollections;
let dispatchKind;
let propertyPairs;

SharedScript.prototype.ApplyEntitiesDelta = function(state)
{
	if (!stats)
		return tracedDelta.call(this, state);

	stats.propertyCalls = 0;
	stats.metadataCalls = 0;
	stats.directCalls = 0;
	stats.repeatedBetweenProperties = 0;
	propertyPairs = new Map();
	try
	{
		return tracedDelta.call(this, state);
	}
	finally
	{
		propertyPairs = undefined;
	}
};

SharedScript.prototype.updateEntityCollections = function(property, entity)
{
	if (!propertyPairs)
		return originalDispatch.call(this, property, entity);

	dispatchKind = property === "metadata" || property.startsWith("metadata.") ? "metadata" : "property";
	try
	{
		return originalDispatch.call(this, property, entity);
	}
	finally
	{
		dispatchKind = undefined;
	}
};

EntityCollection.prototype.updateEnt = function(ent, force)
{
	if (propertyPairs)
	{
		if (dispatchKind === "property")
		{
			++stats.propertyCalls;
			const id = ent.id();
			let collections = propertyPairs.get(id);
			if (!collections)
				propertyPairs.set(id, collections = new Set());
			stats.repeatedBetweenProperties += Number(collections.has(this));
			collections.add(this);
		}
		else if (dispatchKind === "metadata")
			++stats.metadataCalls;
		else
			++stats.directCalls;
	}
	return tracedUpdateEnt.call(this, ent, force);
};
