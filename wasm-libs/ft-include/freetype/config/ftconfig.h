/* wasm32 shim for the Fedora freetype-devel biarch wrapper.
 *
 * The sysroot's freetype/config/ftconfig.h dispatches on <bits/wordsize.h>
 * (glibc-only; musl/Emscripten has no such header) to ftconfig-32.h or
 * ftconfig-64.h, and the x86_64 RPM only ships the -64 variant anyway.
 * That variant is the stock, fully generic UNIX ftconfig: it deduces all
 * integer sizes from <limits.h> (freetype/config/integer-types.h), so it is
 * correct for wasm32 too. Include it directly.
 *
 * This directory (wasm-libs/ft-include) must come BEFORE the sysroot's
 * freetype2 directory in the include path so this file wins the
 * <freetype/config/ftconfig.h> lookup; everything else falls through to the
 * sysroot. See extern_lib_defs.freetype in 0ad/build/premake/emscripten5.lua.
 */

#ifndef WASM_FTCONFIG_SHIM_H_
#define WASM_FTCONFIG_SHIM_H_

#include <freetype/config/ftconfig-64.h>

#endif /* WASM_FTCONFIG_SHIM_H_ */
