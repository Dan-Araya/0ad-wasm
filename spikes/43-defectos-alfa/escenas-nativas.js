{
	const sessionTick = onTick;
	let stage = 0;
	let installed = false;
	let placement;
	const getField = () => Engine.GuiInterfaceCall("GetPlayerEntities").find(id =>
		GetEntityState(id)?.template?.endsWith("structures/iber/field"));

	onTick = function()
	{
		sessionTick();
		if (installed || !g_Settings)
			return;
		installed = true;
		warn("QA43 nativo listo");
		Engine.SetGlobalHotkey("selection.idleworker", "Press", () => {
			if (stage === 0)
			{
				const id = Engine.GuiInterfaceCall("GetPlayerEntities").find(id => GetEntityState(id)?.template === "structures/iber/civil_centre");
				const { position } = GetEntityState(id);
				Engine.CameraMoveTo(position.x, position.z);
				g_Selection.reset();
				g_Selection.addList([id]);
				warn("QA43 nativo centro-civico " + uneval(position));
			}
			if (stage === 1)
			{
				const template = "structures/iber/field";
				const entities = Engine.GuiInterfaceCall("GetPlayerEntities").filter(id =>
					GetEntityState(id)?.template === "units/iber/support_civilian");
				const [x,z] = [0,4,-4,8,-8,12,-12,16,-16,20,-20,24,-24,28,-28,32,-32,36,-36].flatMap(dx => [0,4,-4,8,-8,12,-12,16,-16,20,-20,24,-24,28,-28,32,-32,36,-36].map(dz => [76+dx,256+dz])).find(([x, z]) =>
					Engine.GuiInterfaceCall("SetBuildingPlacementPreview", {template, x, z, angle:0, actorSeed:42}).success);
				placement = {template,x,z,entities,angle:0,actorSeed:42};
				Engine.CameraMoveTo(x,z);
				g_Selection.reset();
				g_Selection.addList(entities);
				warn("QA43 nativo campo-previa " + uneval(placement));
			}
			if (stage === 2)
			{
				Engine.GuiInterfaceCall("SetBuildingPlacementPreview", {template:""});
				Engine.PostNetworkCommand({...placement, type:"construct", autorepair:true, autocontinue:false,queued:false});
				warn("QA43 nativo orden de construir");
			}
			if (stage === 3)
			{
				warn("QA43 nativo campo-cimiento " + GetEntityState(getField())?.template);
				Engine.PostNetworkCommand({type:"cheat",player:1,action:"fastactions"});
			}
			if (stage === 4)
			{
				const field = GetEntityState(getField());
				if (field?.template !== "structures/iber/field")
					return;
				Engine.CameraMoveTo(field.position.x,field.position.z);
				g_Selection.reset();
				warn("QA43 nativo campo-terminado " + field.template);
			}
			if (stage === 5)
			{
				const [id,s] = Array.from({length:300}, (_,i) => [i+1,GetEntityState(i+1)]).find(([id,s]) =>
					s?.template === "gaia/fauna_chicken" && s.position && s.position.x < 130);
				Engine.CameraMoveTo(s.position.x,s.position.z);
				Engine.PostNetworkCommand({type:"cheat",player:1,action:"killunits",selected:[id]});
				warn("QA43 nativo gallina " + id + " " + uneval(s.position));
			}
			++stage;
		});
	};
}
