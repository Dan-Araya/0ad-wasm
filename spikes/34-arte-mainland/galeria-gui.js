// Adjunta solo al session.js de la copia de inspección.
function inspectMainlandGallery(stage)
{
	const group = mainlandGallery[stage];
	const data = { ...group, x: 236, z: 240 };
	const report = Engine.GuiInterfaceCall("MainlandArtGallery", data);
	Engine.CameraMoveTo(data.x, data.z);
	g_Selection.reset();
	warn("MAINLAND GALERIA " + stage + " " + JSON.stringify(report));
}
