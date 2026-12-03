# AGENTS.md

This file provides guidance to Codex when working with code in this repository.

> **Espejo:** `CLAUDE.md` y `AGENTS.md` son el mismo documento con distinto
> encabezado. Si tocas uno, regenera el otro; se quedó un spike entero
> desincronizado por no hacerlo.

## Git Structure

There are **two independent Git repositories**:

1. **The wrapper repo (`0ad-wasm/`, this directory)** — versions the WASM port work: docs, `wasm-libs/`, `spikes/` (documents and small sources only).
   - **Remote:** `origin` → https://github.com/Dan-Araya/0ad-wasm.git
   - **Integration branch:** `main` for wrapper scripts, documentation and patch exports.
   - `0ad/` and all large/regenerable artifacts (SpiderMonkey binaries, sysroots, build objects) are excluded via `.gitignore`, which documents how to regenerate each piece.

2. **The inner `0ad/` repo** — the upstream 0 A.D. source tree (NOT tracked by the wrapper repo):
   - **Remote:** origin (upstream 0 A.D.)
   - **Branch:** `main` (tracks `origin/main`)
   - **Work branch:** `wasm-port` for all engine changes. On a fresh clone, apply the published patch series to the pinned upstream base using the [reconstruction guide](0ad-patches/README.md#aplicar).

```sh
git log            # wrapper repo history (port work)
cd 0ad && git log  # upstream game history
```

Keep credentials, private deployment details, raw machine diagnostics,
and generated packages out of the public wrapper. Before publishing a patch
export, check its mail headers for private addresses. For the project
maintainer's patches, keep the author name and use the maintainer's
GitHub `noreply` address. Preserve third-party license and attribution notices.

## Repository Layout

This is a port/fork of **0 A.D.** (open-source real-time strategy game by Wildfire Games) aimed at a WebAssembly target. The repository contains the upstream game source under `0ad/`.

```
0ad/                  # upstream 0 A.D. source tree
  source/             # C++ engine source
  binaries/data/      # game data, mods, and JS scripts
  libraries/          # third-party libs (source + platform builds)
  build/              # build system (Premake5 + generated makefiles)
    premake/          # premake5.lua and Lua modules
    workspaces/       # generated makefiles (not committed)
```

## WASM Port (primary goal)

**Phase 1 complete (2026-07-11):** headless replay of 199 turns runs in Node.js with all 200 per-turn state hashes matching the native x86_64 binary byte-for-byte.

**Shadow-patch migration complete (2026-07-12):** every engine patch now lives as a guarded commit (`OS_EMSCRIPTEN`/`ARCH_WASM32`) on the `wasm-port` branch of the inner repo — a growing series backed up in `0ad-patches/` (13 commits at migration time; 99 at the close of Spike 44, 2026-12-02). `wasm-libs/` no longer shadows any engine file. Regression gates after any engine/build change: `bash wasm-libs/verify.sh` (mainland, 200 turns), `bash wasm-libs/verify.sh verify2_commands.txt 501` (independent 3-AI replay), `bash wasm-libs/verify.sh spike23_commands.txt 60` (one recorded human command) and `bash wasm-libs/verify.sh spike24b_commands.txt 60` (one order issued from the real session GUI); all must print REGRESSION OK. The first two compare against the frozen goldens in `wasm-libs/hash-comparison/GOLDEN*_native.txt` (read-only oracle — never regenerate); the last two are additive and also verified by the native binary.

### Spike 44 reference

The reference engine tree comes from `921f5f1986c7aef9bf694f51696c45e1ef58cf00`
on base `62e116340e`. Applying the public patch series reproduces the tree.
The author email and local `git am` metadata can change the reconstructed commit IDs.
Spike 44 changes the web package UI. Local Chrome verified the fixed Mainland
Tiny preset, the disabled controls, the reference pages and an accepted move
order. HTTPS checks covered revision delivery and continuity of the Spike 43
reference. An independent computer and network still need to complete a match
and measure cold and warm starts through the first accepted order.

See the [spike index](spikes/README.md#spike-44--opciones-disponibles-en-la-alfa-mainland),
[Spike 44 evidence](spikes/44-opciones-alfa/evidencia/RESULTADO.md) and
[external playtest handoff](spikes/PROXIMO_SPIKE.md).

### Prerequisites

- `~/emsdk` — Emscripten SDK 4.0.10 (`source ~/emsdk/emsdk_env.sh`)
- Node.js 22
- `spikes/02-sm-compilacion/sm_full.a` — SpiderMonkey compiled for WASM32 (369 MB, not in git; see [the SpiderMonkey build guide](spikes/mozjs128-wasm/GUIA_COMPILAR_SPIDERMONKEY_128_WASM.md))
- `wasm-libs/install/lib/libxml2.a` — libxml2 cross-compiled for WASM32 (see `WASM_LIBS.md §1`)

### Build and run

```sh
bash wasm-libs/build_engine.sh        # full rebuild (~all engine objects)
cd wasm-libs/build && node pyrogenesis.js  # → 199 turns, "Replay complete", exit 0
```

`build_engine.sh` is the canonical **headless** build. It compiles the engine with `em++` and links against `sm_full.a` + `libxml2.a`; its output is `wasm-libs/build/pyrogenesis.{js,wasm,data}`. The canonical visual build is the Premake workspace generated with `--emscripten=visual`; it emits `pyrogenesis.{js,wasm}` plus the HTTP asset tree and `asset-index.json`, not a monolithic `.data`.

### `wasm-libs/` layout

```
build_engine.sh       # canonical headless WASM build (compiles from the wasm-port tree)
verify.sh             # regression gate: replays frozen golden hashes (see above)
relink_pyrogenesis.sh # partial relink (only recompiles 3 libxml2-touching files)
sm-include/           # SpiderMonkey WASM headers (JS_NUNBOX32 / wasm32)
install/              # libxml2.a + headers installed here (emconfigure/emmake)
stubs/PlatformStubs.cpp # globals of modules excluded from the headless link (g_GUI, ...)
native-shim/          # LD_PRELOAD shim for the PRE-MIGRATION native binary only
hash-comparison/      # frozen goldens (chmod 444) + verify replay generator
gen_unit_151_assets.sh # measured PMD/PSA/DDS/actor closure for Spike 24A
gen_session_assets.sh # page_session.xml script/XML closure into the visual overlay
gen_session_cache.sh  # DDS for the three minimap mouse-event masks
gen_gamesetup_assets.sh # script/XML closure of the menu → match path
gen_summary_assets.sh # script/XML closure of the end-of-match summary
obj-full/             # object files from the last build_engine.sh run (gitignored)
build/                # output artifacts: pyrogenesis.{js,wasm,data} (gitignored)
```

The engine entry point (`source/main_wasm.cpp`), platform backends
(`source/lib/sysdep/os/emscripten/`) and all engine patches live in the
`wasm-port` branch of `0ad/` — see `0ad/BUILD_WASM.md` there.

### Key design rules

- **Engine changes are commits on the `wasm-port` branch, never worktree-only edits and never shadow copies.** One patch = one commit, guarded with `OS_EMSCRIPTEN`/`ARCH_WASM32` (0 A.D. house style, defined in `lib/sysdep/{os,arch}.h`), verified with `verify.sh` before committing, and backed up to `0ad-patches/` via `git format-patch 62e116340e..wasm-port`. `main` of the inner repo stays untouched.
- SpiderMonkey headers in `wasm-libs/sm-include/` must match the `sm_full.a` build (NUNBOX32/wasm32). Do not mix with the native `0ad/libraries/source/spidermonkey/include-release/` headers (PUNBOX64/x86_64).
- `build_engine.sh` is incremental **by object existence only**: after editing a tree file, delete its `obj-full/<dir>_<name>.o` (or wipe `obj-full/` for header/flag changes) or the change silently won't be compiled.
- **A spike is not complete until its documentation is committed.** When
  closing every spike (GO, NO-GO, or GO with reservations), create
  `spikes/NN-short-name/` with both `GUIA_REPRODUCIBILIDAD.md`
  (prerequisites, exact happy-path commands, expected evidence, regression
  checks, and troubleshooting) and `BITACORA_PROBLEMAS.md` (problems
  encountered, symptoms, root cause, resolution, and lesson; explicitly
  state when none occurred). Also update `spikes/README.md` with the spike's
  objective, final status, summary, and links to its documents and versioned
  artifacts.

### Key reference documents

| Document | Contents |
|---|---|
| `ESTADO_Y_CAMINO.md` | Current project state and external playtest after Spike 44 |
| `HISTORIAL_INGENIERIA.md` | Condensed engineering history: symptom, root cause, fix and lesson |
| `spikes/PROXIMO_SPIKE.md` | Operational handoff and recommended scope for the next cut |
| `0ad/BUILD_WASM.md` (branch `wasm-port`) | The in-tree patch series, guards, build + regression instructions |
| `0ad-patches/README.md` | The 99-commit series with rationale; how to rebuild `wasm-port` from upstream |
| `WASM_LIBS.md` | libxml2 build, the 11 startup blockers, hash comparison methodology |
| `spikes/05-replay-determinismo/GUIA_REPRODUCIBILIDAD.md` | Step-by-step reproduction guide (Phase 1) |
| `spikes/05-replay-determinismo/BITACORA_PROBLEMAS.md` | 27 problems with root cause and fix (Phase 1) |
| `spikes/06-migracion-wasm-port/GUIA_REPRODUCIBILIDAD.md` | Happy path of the shadow-patch migration, with rationale per step |
| `spikes/06-migracion-wasm-port/BITACORA_PROBLEMAS.md` | 13 migration problems with root cause, fix and lesson |
| `spikes/README.md` | Master index of all investigation spikes |

---

## Native Build System

The build uses **Premake5** to generate GNU makefiles. The bundled premake binary lives in `libraries/source/premake-core/bin/premake5`.

### Step 1 — Build third-party libraries (first time only)

```sh
cd 0ad/libraries
./build-source-libs.sh -j$(nproc)   # Linux
# or
./build-macos-libs.sh               # macOS
```

Key flags: `--without-nvtt`, `--with-system-mozjs`, `--with-system-premake` — see `--help` for full list.

### Step 2 — Generate makefiles

```sh
cd 0ad/build/workspaces
./update-workspaces.sh              # generates build/workspaces/gcc/
# Notable premake options:
#   --without-tests   skip test projects
#   --without-audio   disable OpenAL/Ogg
#   --without-lobby   disable gloox/XMPP
#   --without-atlas   skip map editor
#   --sanitize-address / --sanitize-thread / --sanitize-undefined-behaviour
#   --with-lto
```

### Step 3 — Compile

```sh
cd 0ad/build/workspaces/gcc
make -j$(nproc) config=release  # or config=debug
```

The main game binary is `pyrogenesis`; the test runner is `test`.

### Running the game

```sh
./binaries/system/pyrogenesis        # game
./binaries/system/pyrogenesis -editor # Atlas map editor
./binaries/system/test               # all C++ unit tests
```

## Code Architecture

### C++ Engine (`source/`)

| Directory | Purpose |
|---|---|
| `lib/` | Low-level platform abstraction (filesystem, VFS, sysdep, allocators) |
| `ps/` | Core engine services: logging, config, console, string interning |
| `graphics/` | Scene graph, model loading, texture management, terrain |
| `renderer/` | Rendering pipeline; `renderer/backend/` provides a graphics API abstraction layer with `gl/` and `vulkan/` backends |
| `simulation2/` | Entity-Component System; turn-based deterministic simulation |
| `simulation2/system/` | ComponentManager, TurnManager, ParamNode, IComponent |
| `simulation2/components/` | All built-in components (`CCmp*.cpp`) |
| `simulation2/scripting/` | JS↔C++ bridge for simulation |
| `scriptinterface/` | SpiderMonkey (MozJS 128) wrapper — ScriptContext, JSON, promises |
| `gui/` | UI system driven by XML+JS; `gui/Scripting/` exposes engine to JS |
| `network/` | Multiplayer networking |
| `lobby/` | XMPP lobby (gloox) |
| `maths/` | Vector, matrix, fixed-point math |
| `soundmanager/` | OpenAL audio |
| `dapinterface/` | Debug Adapter Protocol interface for script debugging |
| `rlinterface/` | Reinforcement-learning headless interface |
| `tools/` | Developer tools (lint helpers, i18n extraction, profiler, SPIR-V) |
| `third_party/` | Vendored libs (glad, tinygettext, VMA) |

### Simulation / ECS

`simulation2/system/ComponentManager` owns all entities and routes messages. Components register via the `REGISTER_COMPONENT_TYPE` macro. Script components live in `binaries/data/mods/public/simulation/components/` and are loaded via `ScriptComponent.cpp`. `ParamNode` is the XML-based read-only config tree passed to each component at init.

### Scripting bridge

SpiderMonkey is the JS engine. `ScriptContext` wraps a JS runtime. `FunctionWrapper.h` + `ScriptInterface` expose C++ functions to JS. Engine APIs are split by subsystem under `source/*/Scripting/` directories.

### Renderer backend abstraction

`renderer/backend/IDevice*` interfaces allow plugging in different graphics backends (OpenGL via `gl/`, Vulkan via `vulkan/`, dummy for tests). The `Backend.h` header selects the implementation at compile time.

### Game data and JavaScript mods

`binaries/data/mods/public/` contains the default mod:
- `simulation/components/` — script components (JS)
- `globalscripts/` — shared JS utilities
- `gui/` — UI pages (XML + JS)
- `art/`, `maps/`, `audio/` — assets

Mods are loaded in order; later mods override earlier ones via the VFS.

## Testing

C++ tests use **CxxTest** with headers named `Test*.h` co-located with sources (e.g., `source/simulation2/tests/test_Simulation2.h`). The `test_setup.cpp` harness drives them.

```sh
cd 0ad/build/workspaces/gcc
make -j$(nproc) test
./binaries/system/test              # run all tests
./binaries/system/test TestFoo      # run a single suite
```

Script tests run in-game via `binaries/data/tests/`.

## Linting

Pre-commit hooks cover all linting — install with `pre-commit install` inside `0ad/`.

```sh
# Python (ruff)
cd 0ad && ruff check source/
cd 0ad && ruff format --check source/

# JavaScript/ECMAScript (ESLint)
cd 0ad && npm install && npm run lint

# Shell (shfmt + shellcheck)
shfmt --diff path/to/script.sh
shellcheck path/to/script.sh
```

Code style: C++ uses tabs for indentation; JS uses tabs; Python uses 4-space indent; YAML uses 2-space. Line endings are LF everywhere. Configs: `.editorconfig`, `ruff.toml`, `eslint.config.mjs`, `.shellcheckrc`, `.yamllint.yaml`.

## Premake options reference

Commonly needed flags for `update-workspaces.sh`:

| Flag | Effect |
|---|---|
| `--without-tests` | Skip CxxTest projects |
| `--without-audio` | Disable OpenAL/Ogg/Vorbis |
| `--without-lobby` | Disable gloox XMPP |
| `--without-atlas` | Disable map editor |
| `--without-nvtt` | Disable NVIDIA Texture Tools |
| `--sanitize-address` | Enable ASAN |
| `--with-lto` | Enable LTO |
| `--coverage` | GCC coverage instrumentation |
