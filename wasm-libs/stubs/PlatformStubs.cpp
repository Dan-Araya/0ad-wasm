// Globals of engine modules excluded from the headless WASM link (gui,
// atlas, audio). Only their presence is needed; code paths that use them
// check for null or are never reached headless.
//
// The platform functions that used to live here (sys_ExecutablePathname,
// debug_SetThreadName, debug_DumpStack, dir_watch_*, XInitThreads) were
// migrated to the source tree on the wasm-port branch
// (lib/sysdep/os/emscripten/, MUST_INIT_X11 in GameSetup.cpp).
//
// Do not add anything here that a linked object already defines, or the
// link fails with duplicate symbols.
#include "lib/precompiled.h"

#include "gui/GUIManager.h"
CGUIManager* g_GUI = nullptr;

bool g_AtlasGameLoop = false;
void* g_SoundManager = nullptr;
