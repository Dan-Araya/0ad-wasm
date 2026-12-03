# Spike — Real Text in the Browser (FreeType: Runtime vs. Offline)

**Date:** 2026-07-17
**Branch:** `wasm-port` (inner repo `0ad/`)
**Build:** Premake `--emscripten=visual` (spike 08) → `build-premake-wasm/visual/`
**Minimum success criterion (GO):** a readable string rendered with a real 0 A.D.
font over the already-working terrain in the browser.
**Status:** COMPLETE — **GO**. Real FreeType-rasterized text over the terrain in
the browser (see `SPIKE_REAL_TEXT.png`), all regression gates green.

---

## A1. Does 0 A.D. use FreeType at RUNTIME or only OFFLINE? → **RUNTIME**

FreeType rasterizes glyphs on demand while the game is running. There is **no
offline atlas pipeline** in the current tree — no `.fnt` files, no pre-baked
font bitmaps, no font build tool. The "atlas" is a CPU-side 1024×1024 buffer
built **at runtime**, one glyph at a time, and re-uploaded to the GPU when dirty.

### Evidence (file:line)

| What | Where | When in the lifecycle |
|---|---|---|
| `FT_Init_FreeType(&lib)` | `graphics/FontManager.cpp:113` | `CFontManager` ctor — it is a **by-value member** of `CRenderer::Internals`, so it runs at renderer startup (`new CRenderer`). Throws on failure. |
| `FT_New_Memory_Face(...)` | `graphics/Font.cpp:214` | `CFont::AddFontFromPath` ← `CFontManager::LoadFont` ← `CTextRenderer::SetCurrentFont` — i.e. the first time anyone draws text with a given font. Reads the `.ttf` bytes **from the VFS at runtime** (`g_VFS->LoadFile`, `fonts/` dir). |
| `FT_Set_Char_Size(...)` | `graphics/Font.cpp:229` | Same path, right after face creation. |
| `FT_Load_Glyph` / `FT_Get_Glyph` / `FT_Glyph_To_Bitmap` | `graphics/Font.cpp:355-505` | `CFont::GetGlyph` → `ExtractAndGenerateGlyph` — **lazily, per codepoint**, the first time each character is seen (plus an ASCII preload loop at `FontManager.cpp:241-245`). Result cached in `CFont::GlyphMap`. |
| `FT_Stroker_New/Set`, `FT_Glyph_StrokeBorder` | `graphics/Font.cpp:176-183`, `434-477` | Only for `-stroke` font variants (outline text, e.g. `sans-stroke-16`). |
| `FT_Get_Char_Index` / `FT_Get_Kerning` | `graphics/Font.cpp:134-144`, `345` | String metrics (`CalculateStringSize`) and glyph lookup — every new string. |
| Atlas → GPU | `graphics/Font.cpp:509-522` | `CFont::UploadAtlasTextureToGPU` ← `CFontManager::UploadAtlasTexturesToGPU` ← **`renderer/Renderer.cpp:725`** (every frame, dirty-flagged); first upload from `CTextRenderer::Render` → `InitalizeAtlasTextureIfNeeded` (`TextRenderer.cpp:246`). |
| `FT_Init_FreeType` (probe) | `ps/GameSetup/HWDetect.cpp:183` | Sysinfo version report only; **already excluded** from all WASM builds (premake5.lua:928-930). |

Font selection is config-driven: `CTextRenderer` asks for e.g. `"sans-16"`,
`"sans-bold-16"`, `"sans-stroke-16"`; `ParseFontSpec` (`FontManager.cpp:61-101`)
splits alias/size/style, then config keys `fonts.sans.regular|bold|italic`
(`binaries/data/config/default.cfg` `[fonts.sans]`, `[fonts.mono]`) name the
`.ttf` files to load under VFS `fonts/`.

### Consequence

Because atlases are generated per (font, size, GUI-scale, stroke) at runtime,
"pre-generating atlases offline" would mean reimplementing `CFont`'s packing,
metrics and kerning logic outside the engine — a large, wrong trade-off.
**FreeType must run under wasm32.** The offline path was rejected on evidence,
not preference.

### Is the official Emscripten FreeType port sufficient? → **YES**

`~/emsdk/upstream/emscripten/tools/ports/freetype.py`:

- **Version `VER-2-13-3` (FreeType 2.13.3).** The native oracle uses the
  system FreeType; its headers (`native-sysroot/usr/include/freetype2`) report
  `FREETYPE_MAJOR 2`, `FREETYPE_MINOR 13` — same feature family. Exact
  rasterization parity with native is **not required**: text is visual-only and
  never enters the deterministic simulation (golden hashes).
- **Full module build**: `truetype`, `cff`, `type1`, `sfnt`, `smooth`
  (anti-aliased rasterizer used by `FT_Glyph_To_Bitmap`), `autofit`,
  `ftstroke` (`FT_Stroker_*`), `psnames`, `ftgzip`, etc. Every `FT_*` entry
  point used by 0 A.D. (table above) is covered.
- Depends on `zlib` — already used (`-sUSE_ZLIB=1`).
- First use auto-downloads the source (~2.5 MB from github.com/freetype) into
  the emsdk port cache (currently has sdl2/libpng/zlib, **no freetype yet**).

Building FreeType from source (the libxml2 "Route A" pattern) is therefore
unnecessary.

---

## Font format and Git LFS findings

- **Assets:** `.ttf` (Latin/UI) + `.otf` (CJK, SourceHanSans*) in
  `0ad/binaries/data/mods/mod/fonts/`. The Latin set needed by the spike:
  `LinBiolinum_Rah/RBah/RIah.ttf`, `FreeSans.ttf`, `FreeSansBold.ttf`,
  `FreeSansOblique.ttf`, `FreeMono.ttf`, `DejaVuSansMono.ttf` (8 files).
- **LFS:** `.gitattributes` lists `*.ttf` and `*.otf` as LFS. Verified
  firsthand: every `.ttf` in the tree is a ~131-byte **LFS pointer**
  (`cat FreeSans.ttf` → `version https://git-lfs.github.com/spec/v1`, real size
  1,563,256 bytes), and `git lfs ls-files` shows 15,714 LFS objects — the same
  situation as the Spike-10 alphamaps.
- **The frozen headless bundle is also pointers:**
  `spikes/03-integracion/assets/data/mods/mod/fonts/*.ttf` are 131-byte ASCII
  files. It was assembled before `git lfs pull`.
- **Required:** `git lfs pull --include="binaries/data/mods/mod/fonts/*.ttf"`
  (scoped to the Latin set; the CJK `.otf` files are ~100+ MB and unneeded).
- **Delivery to the browser:** copy the real `.ttf` into the visual overlay
  `wasm-libs/visual-assets/data/mods/mod/fonts/` — preloaded **only** by the
  visual build (emscripten5.lua:83-86), so the frozen headless bundle and the
  determinism gate stay byte-identical.
  - *Caveat, confirmed and resolved in Phase B:* the frozen bundle contains
    the pointer copies at the same `.data` paths and **won** the dedup.
    `file_packager.py` sorts by destination path and keeps the **first**
    occurrence of each duplicate target (stable sort → command-line order
    breaks ties), so the premake now emits the overlay **before** the base
    bundle in visual mode — a true "overlay wins". The base bundle stays
    untouched; `.data` grew by exactly the real font size (46.5 → 52.3 MB).
- **Config:** the WASM bundles contain no `data/config/`, and
  `main_wasm_visual.cpp` never loads `default.cfg` → `fonts.sans.regular` must
  be set programmatically (`CFG_COMMAND`) before the first `LoadFont`.
  Display-only; zero simulation impact.

---

## Text rendering path (and where WASM failures are most likely)

```
CTextRenderer::SetCurrentFont("sans-16")
  → CFontManager::LoadFont              (FontManager.cpp:127)
      → CFont: SetFontParams → ConstructAtlasTexture  (1024×1024 backend texture)
      → CFont::AddFontFromPath → FT_New_Memory_Face + FT_Set_Char_Size
      → ASCII glyph preload
CTextRenderer::Put(x, y, L"...")        → batches per (font, color, translate)
CCanvas2D::DrawText(textRenderer)       (Canvas2D.cpp:471)
  → CTextRenderer::Render               (TextRenderer.cpp:208)
      per batch: SetTexture(atlas) · SetUniform(translation/colorAdd/colorMul)
                 SetVertexBufferData(0=pos, 1=uv) · SetIndexBufferData · DrawIndexed
      glyph quads: 4 verts + 6 indices per char (u16, MAX 65536/4 per flush)
```

- **Shader:** `shaders/effects/canvas2d.xml` → pass with **depth off** and
  `<blend src="src_alpha" dst="one_minus_src_alpha"/>`; program
  `glsl/canvas2d.{vs,fs}` (`#version 110`, goes through the same preprocessor
  pipeline as terrain). `<require shaders="glsl"/>` is satisfied under WebGL2
  (same mechanism as `terrain_base`, proven in Spike 10). **All these files are
  already in the frozen bundle** (`assets/data/mods/mod/shaders/`).
- **Dynamic vertex data** uses `SetVertexBufferData`/`SetIndexBufferData`, which
  route through `UploadDynamicBufferRegionImpl` — **already patched for WebGL**
  (staging + `glBufferSubData`, `DeviceCommandContext.cpp:135-160`, the Spike-10
  glMapBuffer fix). Not a new risk.
- **New GL surface introduced by text:**
  1. **`A8_UNORM` textures** (unstroked fonts): `glTexImage2D`/`glTexSubImage2D`
     with `internalformat/format = GL_ALPHA` (`Texture.cpp:204`,
     `DeviceCommandContext.cpp:375`). `GL_ALPHA` is legal in WebGL2/GLES3 and
     samples as `(0,0,0,a)` — exactly what the canvas2d FS +
     `colorAdd`/`colorMul` math in `CTextRenderer::Render` expects.
     **This is the #1 untested path** (terrain never created an A8 texture).
     Full-atlas uploads are 1024×1024×1 B (row-aligned, no
     `UNPACK_ALIGNMENT` issue).
  2. Stroked fonts (`-stroke-`) use `R8G8B8A8_UNORM` instead — the most
     exercised format in the engine.
- **Non-GL runtime blocker found:** `CFontManager::LoadFont` calls
  `g_L10n.GetCurrentLocale()` / `icu::Locale::getUS()` whenever the locale
  argument is empty (`FontManager.cpp:134-138`). **icu is deliberately
  undefined in the WASM link** — calling it traps. This is the *only* icu
  touchpoint in the whole text path (`TextRenderer.cpp`, `Font.cpp`,
  `FontMetrics.cpp`: none). Fix: `OS_EMSCRIPTEN` guard in `LoadFont` to skip the
  g_L10n lookup (use only the explicit locale; empty → global `fonts.*` keys).

### What Spike 10 left in place (premake, premake5.lua)

- `graphics` project: removes `TextRenderer.cpp` **and** `FontMetrics.cpp` for
  all emscripten builds; `Font.cpp`/`FontManager.cpp` compile only in visual.
- `lowlevel` project: compiles `lib/sysdep/os/emscripten/efreetype.cpp`
  (no-op `FT_*` stubs) — resolves the visual link today; **must be removed for
  visual** once the real port is linked (a static-lib object would shadow the
  port archive).
- freetype headers: `wasm-libs/ft-include` + native-sysroot (headers-only
  strategy, to be superseded by the port's own headers for consistency).

---

## Chosen implementation strategy (Phase B — pending approval)

1. **`git lfs pull --include="binaries/data/mods/mod/fonts/*.ttf"`** in `0ad/`;
   copy the 8 real Latin `.ttf` into `wasm-libs/visual-assets/data/mods/mod/fonts/`.
2. **Premake, visual-only** (zero diff for headless):
   - `emscripten5.lua`: `extern_lib_defs.freetype` → for `visual`,
     compile flag + link flag `-sUSE_FREETYPE=1` (port headers + library),
     replacing the `ft-include`/native-sysroot include dirs; headless keeps
     today's behavior.
   - `premake5.lua` graphics project: for `visual`, stop removing
     `TextRenderer.cpp` (keep removing `FontMetrics.cpp` — GUI-only, unneeded).
   - `premake5.lua` lowlevel project: for `visual`, `removefiles` `efreetype.cpp`.
3. **One engine patch** (house style: own commit, `OS_EMSCRIPTEN` guard, backed
   up to `0ad-patches/`): `graphics/FontManager.cpp` — skip the `g_L10n`/icu
   locale lookup under Emscripten in `LoadFont`.
4. **Spike entry** (`main_wasm_visual.cpp`, whole file already `OS_EMSCRIPTEN`):
   set `fonts.sans.regular` (CFG_COMMAND) at init; in `RenderFrame()`, after
   `RenderScene` and before `EndFramebufferPass`, draw a test string (e.g.
   `"0 A.D. WASM — Hello"` at a fixed screen position) via
   `CCanvas2D` + `CTextRenderer`, after calling
   `GetFontManager().UploadAtlasTexturesToGPU(dcc)` (the call
   `CRenderer::RenderFrameImpl` makes at `Renderer.cpp:725`, which the spike's
   hand-rolled frame must mirror). Canvas2d has depth test off → text draws
   over terrain.
5. **Phase C:** serve `build-premake-wasm/visual/bin/` over HTTP, screenshot
   with the available Chrome/Playwright, verify readable pixels.
6. **Phase D:** `bash wasm-libs/verify.sh` → 200/200 and
   `bash wasm-libs/verify.sh verify2_commands.txt 501` → 501/501
   (headless manual build compiles neither `Font*.cpp` nor premake files →
   expected untouched), plus a premake headless rebuild sanity check.

## How far text rendering progressed — **COMPLETE (GO)**

All four phases done. Readable text over the terrain in the browser:
**`SPIKE_REAL_TEXT.png`** — `"0 A.D. WASM - real text via FreeType"` and a
live `"turn N - hashes ok N"` counter, anti-aliased LinBiolinum_Rah (the real
0 A.D. UI font) over the Spike-10 terrain, via headless Chrome + Playwright
against `build-premake-wasm/visual/bin/`.

End-to-end validation of the pipeline:

```
LinBiolinum_Rah.ttf (VFS, real LFS file)
  → FT_New_Memory_Face / FT_Set_Char_Size / FT_Load_Glyph / FT_Glyph_To_Bitmap
    (FreeType 2.13.3, official Emscripten port, runtime rasterization)
  → CFont runtime atlas (1024×1024, A8_UNORM → GL_ALPHA WebGL2 texture)
  → CTextRenderer batches → staged dynamic GL buffers
  → canvas2d shader (alpha blend, depth off) → readable pixels over terrain
```

### Problems encountered in Phase B/C (root cause → fix)

1. **`Font file format is not supported` despite real fonts in the overlay.**
   `file_packager.py` dedups duplicate `--preload-file` targets by keeping the
   first occurrence after a stable sort by destination path — the frozen base
   bundle (listed first) shadowed the overlay with its 131-byte LFS-pointer
   `.ttf`. **Fix:** emit the overlay before the base bundle in visual mode
   (`emscripten5.lua`). Verified: `.data` +5.6 MB; metadata + on-disk bytes
   carry TTF magic `00 01 00 00`.
2. **Same error persisted after the premake fix.** The premake static-lib
   rule (`ar rcs`) never removes stale members: `efreetype.o` (the no-op
   stub, whose `FT_New_Memory_Face` returns exactly `Unknown_File_Format`)
   survived inside `liblowlevel.a` and shadowed the port archive.
   **Fix:** delete the archive once so it is rebuilt without the stub
   (operational lesson: after `removefiles` in premake, delete the affected
   `.a` — the makefile never shrinks it). Engine-side, the stub now leaves
   the visual link by construction.
3. **`GL_INVALID_OPERATION` per frame once fonts loaded.** Text exercises
   `SetVertexBufferData`/`SetIndexBufferData`, which passed **client-side**
   pointers to `glVertexAttribPointer`/`glDrawElements`. WebGL2 has no
   client-side vertex/index arrays (the same class of issue as Spike 10's
   `glMapBuffer`). **Fix:** under `OS_EMSCRIPTEN`, stage the data in
   per-slot dynamic GL buffers (orphan + `glBufferSubData`, reusing the
   Spike-10-safe upload path) and hand GL offsets — mirroring the Vulkan
   backend's upload ring. Central in the GL backend, so it also unblocks
   the whole 2D path (console, GUI, debug overlays) for later phases.
4. **`Module.FS not exposed`** (test harness only) — the premake link does
   not export `FS`; in-page MEMFS introspection was skipped. The `.data`
   metadata + `dd` byte checks provided the evidence instead.

## Regression results

| Gate | Result |
|---|---|
| `bash wasm-libs/verify.sh` (mainland, 200 turns) | **REGRESSION OK (200/200)** |
| `bash wasm-libs/verify.sh verify2_commands.txt 501` (3-AI, 501 turns) | **REGRESSION OK (501/501)** |
| premake headless rebuild + replay | **200× `hash ok`, `Replay complete`, 0 mismatches** |
| Browser visual replay (SwiftShader) | runs with zero `hash MISMATCH` lines; text rendered every frame |

Text rendering is purely visual; every change is either premake-visual-only,
`OS_EMSCRIPTEN`-guarded rendering code, or the spike entry point. The
headless object set is byte-identical.

## Final verdict — **GO**

Minimum criterion met: readable text with a real 0 A.D. font over the
terrain in the browser. No reservations: the full runtime pipeline (real
`.ttf` → runtime FreeType rasterization → atlas → WebGL2 → pixels) works,
and determinism is untouched. This unlocks the GUI phase.

## Blockers for the human

None. Both pre-approved downloads were used and are now cached/local:

1. `git lfs pull --include="binaries/data/mods/mod/fonts/*.ttf"` — done
   (Latin `.ttf` set, ~5.6 MB; CJK `.otf` left as pointers, unneeded).
2. `-sUSE_FREETYPE=1` — done; FreeType 2.13.3 built once and cached in the
   emsdk port cache.

Operational notes (not blockers):

- The 8 `.ttf` in `wasm-libs/visual-assets/data/mods/mod/fonts/` are local
  only (gitignored, regenerable with the two commands in `BUILD_WASM.md`).
- After any future premake `removefiles`, delete the affected `.a` (see
  problem 2 above).
- Headless Chrome renders the replay slowly (SwiftShader); for a quick
  visual check, waiting for `Game started` + a few seconds of frames is
  enough — the text is drawn from the first frame.
