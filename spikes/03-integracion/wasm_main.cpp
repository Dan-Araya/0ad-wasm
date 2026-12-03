#include "lib/precompiled.h"
#include "lib/debug.h"
#include "lib/timer.h"
#include "lib/file/vfs/vfs.h"
#include "ps/Filesystem.h"
#include "ps/Game.h"
#include "ps/Replay.h"

#include <cstdio>
#include <memory>

int main(int argc, char* argv[])
{
	debug_printf("0 A.D. WASM - spike integracion replay\n");

	timer_Init();

	debug_printf("Creating VFS...\n");
	g_VFS = CreateVfs();

	debug_printf("Loading replay: commands.txt\n");

	CReplayPlayer replay;
	replay.Load(OsPath("commands.txt"));
	replay.Replay(
		-1,
		-1,
		false,
		true,
		false);

	debug_printf("Replay complete\n");

	g_VFS.reset();
	return 0;
}
