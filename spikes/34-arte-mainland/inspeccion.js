// Solo para la copia de diagnóstico. La partida normal usa el session.js de la alfa.
{
	const originalTick = onTick;
	const points = [
		["base-ibera", 1], ["base-gala", 2],
		["centro", 256, 256], ["noroeste", 160, 352], ["noreste", 352, 352],
		["suroeste", 160, 160], ["sureste", 352, 160], ["ciervo", 0],
	];
	const gallerySize = typeof mainlandGallery === "undefined" ? 0 : mainlandGallery.length;
	const end = points.length + gallerySize;
	let stage = 0;
	let ready = false;
	let advance = false;

	onTick = function()
	{
		originalTick();
		if (!g_SimState || stage > end)
			return;
		if (!ready)
		{
			ready = true;
			Engine.SetGlobalHotkey("selection.idleworker", "Press", () => { advance = true; });
			Engine.PostNetworkCommand({ "type": "reveal-map", "enable": true });
			warn("MAINLAND INSPECCION lista");
			return;
		}
		if (!advance)
			return;
		advance = false;
		if (stage === end)
			Engine.PostNetworkCommand({ "type": "cheat", "player": 1, "action": "defeatplayer", "parameter": 1 });
		else if (stage >= points.length)
			inspectMainlandGallery(stage - points.length);
		else
		{
			const [label, x, z] = points[stage];
			let target = { x, z };
			if (z !== undefined)
				Engine.CameraMoveTo(x, z);
			else
			{
				const ent = Engine.GuiInterfaceCall("MainlandArtEntities", x).find(id => {
					const state = GetEntityState(id);
					return x === 0 ? state?.template === "gaia/fauna_deer" :
						state?.template === "structures/" + (x === 1 ? "iber" : "gaul") + "/civil_centre";
				});
				const state = GetEntityState(ent);
				if (!state?.position)
					warn("MAINLAND SIN ENTIDAD " + label);
				else
				{
					target = { "entidad": ent, "plantilla": state.template, "x": state.position.x, "z": state.position.z };
					Engine.CameraMoveTo(state.position.x, state.position.z);
					g_Selection.reset();
					g_Selection.addList([ent]);
				}
			}
			warn("MAINLAND INSPECCION " + label + " " + JSON.stringify(target));
		}
		++stage;
	};
}
