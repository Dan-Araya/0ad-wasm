#include "lib/os_path.h"
#include "lib/debug.h"

#include <cstring>

OsPath sys_ExecutablePathname()
{
	return OsPath("/");
}

Status debug_DumpStack(wchar_t* buf, size_t maxChars, void* context, const wchar_t* lastFuncToSkip)
{
	if (maxChars > 0)
		buf[0] = L'\0';
	return INFO::OK;
}

// Stubs for excluded module globals

#include "gui/GUIManager.h"
CGUIManager* g_GUI = nullptr;

// NetClient stub
class CNetClient;
namespace { CNetClient* dummyNetClient = nullptr; }
// Using raw pointer to avoid header deps
extern "C" {
void* g_NetClient = nullptr;  // CNetClient* but we avoid the header
}

// Atlas game loop
bool g_AtlasGameLoop = false;

// Sound manager pointer
void* g_SoundManager = nullptr;

// Pathfinder debug overlay
void* g_VertexPathfinderDebugOverlay = nullptr;

