// Stubs for symbols from excluded modules (graphics, renderer, gui, soundmanager)
// These provide empty implementations so the engine can initialize without graphics

#include "lib/precompiled.h"

// === graphics/LightEnv ===
#include "graphics/LightEnv.h"
CLightEnv::CLightEnv() = default;
CLightEnv::~CLightEnv() = default;

// === graphics ===
#include "graphics/GameView.h"
CGameView::CGameView(CGame&) {}
CGameView::~CGameView() {}
void CGameView::Update(float) {}

// === renderer ===
#include "renderer/Renderer.h"
#include "renderer/SceneRenderer.h"
#include "renderer/backend/IDevice.h"
#include "renderer/backend/IDeviceCommandContext.h"

// === gui ===
#include "gui/CGUI.h"
#include "gui/GUIManager.h"
CGUIManager* g_GUI = nullptr;

// === soundmanager ===
// No stubs needed with CONFIG2_AUDIO=0

// === global renderer object ===
#include "renderer/Renderer.h"
CRenderer g_Renderer;
