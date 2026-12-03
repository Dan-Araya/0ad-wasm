// Adjunta solo al GuiInterface de la copia de inspección.
GuiInterface.prototype.MainlandArtEntities = function(player, owner)
{
	return Engine.QueryInterface(SYSTEM_ENTITY, IID_RangeManager).GetEntitiesByPlayer(owner);
};
GuiInterface.prototype.exposedFunctions.MainlandArtEntities = 1;

GuiInterface.prototype.MainlandArtGallery = function(player, data)
{
	for (const id of this.mainlandArtGallery || [])
		Engine.DestroyEntity(id);
	this.mainlandArtGallery = [];

	const report = [];
	for (let i = 0; i < data.names.length; ++i)
	{
		const name = data.names[i];
		const id = Engine.AddLocalEntity(name);
		const position = Engine.QueryInterface(id, IID_Position);
		if (!position)
		{
			report.push({ name, visible: false });
			continue;
		}

		const columns = data.names.length <= 4 ? 2 : 3;
		const rows = Math.ceil(data.names.length / columns);
		const x = data.x + (i % columns - (columns - 1) / 2) * data.spacing;
		const z = data.z + (Math.floor(i / columns) - (rows - 1) / 2) * data.spacing;
		position.JumpTo(x, z);
		position.SetYRotation(Math.PI / 4);
		const ownership = Engine.QueryInterface(id, IID_Ownership);
		ownership?.SetOwner(data.owner);
		this.mainlandArtGallery.push(id);
		report.push({ name, id, x, z, visible: !!Engine.QueryInterface(id, IID_Visual) });
	}
	return report;
};
GuiInterface.prototype.exposedFunctions.MainlandArtGallery = 1;
