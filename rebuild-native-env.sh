#!/bin/bash
# rebuild-native-env.sh — Reconstruct the native 0 A.D. build environment
# from system -devel RPMs into a persistent sysroot (no sudo required).
#
# Usage: bash rebuild-native-env.sh
#
# This script is idempotent: it downloads RPMs if not cached, extracts if
# sysroot is missing, fixes .pc files, creates .so symlinks, strips private
# deps, creates a stub openal.pc (required by lowlevel even with --without-audio),
# and regenerates makefiles via Premake.
#
# After the script runs, compile from the gcc workspace:
#
#   cd 0ad/build/workspaces/gcc
#   make -j$(nproc) config=release \
#       CXXFLAGS="-isystem $(pwd)/../../../native-sysroot/usr/include" \
#       LDFLAGS="-L$(pwd)/../../../native-sysroot/usr/lib64"
#
# The frozen goldens (wasm-libs/hash-comparison/GOLDEN*_native.txt) are the
# test criteria. After compilation, verify with:
#
#   bash wasm-libs/verify.sh
#   bash wasm-libs/verify.sh verify2_commands.txt 501
#
# Expected output: REGRESSION OK (200/200) and REGRESSION OK (501/501).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SYSROOT="$SCRIPT_DIR/native-sysroot"
RPM_DIR="$SYSROOT/rpms"
PKGCONFIG_DIR="$SYSROOT/usr/lib64/pkgconfig"
LOG_FILE="$SYSROOT/build.log"

# Packages needed for a --without-audio --without-nvtt --without-lobby build.
# openal-devel omitted (lowlevel probes it unconditionally; stub .pc is created below).
PKGS=(
    libxml2-devel
    libuuid-devel
    SDL2-devel
    libpng-devel
    enet-devel
    libcurl-devel
    libicu-devel
    libsodium-devel
    fmt-devel
    boost-devel
    freetype-devel
    miniupnpc-devel
    zlib-ng-compat-devel
    libX11-devel
)

log()  { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG_FILE"; }
abort() { log "FATAL: $*"; exit 1; }

# ── step 0: prerequisites ──────────────────────────────────────────────
log "=== rebuild-native-env.sh ==="
log "Sysroot: $SYSROOT"
log "RPM cache: $RPM_DIR"

command -v dnf     >/dev/null 2>&1 || abort "dnf not found"
command -v rpm2cpio >/dev/null 2>&1 || abort "rpm2cpio not found"
command -v cpio    >/dev/null 2>&1 || abort "cpio not found"

mkdir -p "$RPM_DIR" "$SYSROOT"
:> "$LOG_FILE"

# ── step 1: download -devel RPMs (skip if already cached) ───────────────
log "Step 1: Downloading ${#PKGS[@]} -devel packages..."

missing=()
for pkg in "${PKGS[@]}"; do
    if ! ls "$RPM_DIR/${pkg}"-[0-9]*.rpm 2>/dev/null | grep -q .; then
        missing+=("$pkg")
    fi
done

if [ ${#missing[@]} -gt 0 ]; then
    dnf download --destdir="$RPM_DIR" --arch=x86_64 "${missing[@]}" \
        2>&1 | tee -a "$LOG_FILE" || abort "dnf download failed"
else
    log "  All RPMs already cached; skipping download."
fi

downloaded=$(find "$RPM_DIR" -name '*.rpm' | wc -l)
log "  $downloaded RPMs in cache."

# ── step 2: extract into sysroot ────────────────────────────────────────
# RPM paths start with ./usr/..., so extract into $SYSROOT directly
log "Step 2: Extracting RPMs into $SYSROOT ..."

for rpm in "$RPM_DIR"/*.rpm; do
    name=$(rpm -qp --qf '%{NAME}' "$rpm" 2>/dev/null || basename "$rpm")
    # Skip re-extraction if headers already exist (idempotent)
    if [ -d "$SYSROOT/usr/include" ] && [ "$(find "$SYSROOT/usr/include" -type d | wc -l)" -gt 3 ]; then
        log "  Skipping (headers exist)"
        break
    fi
    rpm2cpio "$rpm" | (cd "$SYSROOT" && cpio -idm 2>>"$LOG_FILE") \
        || abort "Extraction failed for $(basename "$rpm")"
done
log "  Extraction complete."

# ── step 3: create openal stub .pc ──────────────────────────────────────
# The lowlevel module unconditionally probes openal even with --without-audio.
# Provide a stub so premake doesn't fail on the pkg-config check.
log "Step 3: Creating openal.pc stub..."
cat > "$PKGCONFIG_DIR/openal.pc" << 'PCEOF'
prefix=/usr
exec_prefix=${prefix}
libdir=${exec_prefix}/lib64
includedir=${prefix}/include

Name: OpenAL
Description: OpenAL stub (audio disabled)
Version: 1.23.1
Libs: -L${libdir} -lopenal
Cflags: -I${includedir}
PCEOF
sed -i "s|^prefix=/usr$|prefix=$SYSROOT/usr|" "$PKGCONFIG_DIR/openal.pc"
sed -i 's|^exec_prefix\s*=\s*/usr$|exec_prefix=${prefix}|g' "$PKGCONFIG_DIR/openal.pc"
log "  Done."

# ── step 4: comprehensive .pc fixup ─────────────────────────────────────
# Many .pc files have hardcoded exec_prefix, libdir, includedir. Fix them
# all so pkg-config returns paths rooted in the sysroot.
log "Step 4: Fixing .pc paths..."

fix_count=0
for pc in "$PKGCONFIG_DIR"/*.pc; do
    n=0
    # prefix (with or without spaces around =)
    grep -qE '^prefix\s*=\s*/usr$' "$pc" 2>/dev/null \
        && sed -i "s|^prefix\s*=\s*/usr$|prefix=$SYSROOT/usr|" "$pc" \
        && ((n++)) || true

    # exec_prefix → ${prefix}
    grep -qE '^exec_prefix\s*=\s*/usr$' "$pc" 2>/dev/null \
        && sed -i "s|^exec_prefix\s*=\s*/usr$|exec_prefix=\${prefix}|" "$pc" \
        && ((n++)) || true

    # libdir → ${exec_prefix}/lib64
    grep -qE '^libdir\s*=\s*/usr/lib64$' "$pc" 2>/dev/null \
        && sed -i "s|^libdir\s*=\s*/usr/lib64$|libdir=\${exec_prefix}/lib64|" "$pc" \
        && ((n++)) || true

    # sharedlibdir
    grep -qE '^sharedlibdir\s*=\s*/usr/lib64$' "$pc" 2>/dev/null \
        && sed -i "s|^sharedlibdir\s*=\s*/usr/lib64$|sharedlibdir=\${exec_prefix}/lib64|" "$pc" \
        && ((n++)) || true

    # includedir=/usr/include → ${prefix}/include
    if grep -qE '^includedir\s*=\s*/usr/include$' "$pc" 2>/dev/null; then
        sed -i "s|^includedir\s*=\s*/usr/include$|includedir=\${prefix}/include|" "$pc"
        ((n++)) || true
    # includedir=/usr/include/sub → ${prefix}/include/sub
    elif grep -qE '^includedir\s*=\s*/usr/include/' "$pc" 2>/dev/null; then
        old=$(grep -oP '^includedir\s*=\s*\K/usr/include/\S+' "$pc" 2>/dev/null || true)
        if [ -n "$old" ]; then
            subdir="${old#/usr/include/}"
            sed -i "s|^includedir\s*=\s*/usr/include/$subdir$|includedir=\${prefix}/include/$subdir|" "$pc"
            ((n++)) || true
        fi
    fi

    # Hardcoded -L/usr/lib64 → -L${libdir} in Libs line
    grep -qP '^Libs:.*-L/usr/lib64' "$pc" 2>/dev/null \
        && sed -i 's|-L/usr/lib64|-L${libdir}|g' "$pc" \
        && ((n++)) || true

    # Hardcoded -I/usr/include → -I${includedir} in Cflags line
    grep -qP '^Cflags:.*-I/usr/include' "$pc" 2>/dev/null \
        && sed -i 's|-I/usr/include|-I${includedir}|g' "$pc" \
        && ((n++)) || true

    fix_count=$((fix_count + n))
done
log "  Applied $fix_count fixes across .pc files."

# ── step 5: symlink system .so files into sysroot ───────────────────────
log "Step 5: Creating symlinks to system shared libraries..."

so_count=0
for so_link in "$SYSROOT"/usr/lib64/lib*.so; do
    if [ -L "$so_link" ]; then
        target=$(readlink "$so_link")
        if [ -n "$target" ] && [[ "$target" != /* ]] \
            && [ ! -e "$SYSROOT/usr/lib64/$target" ]; then
            if [ -e "/usr/lib64/$target" ] || [ -L "/usr/lib64/$target" ]; then
                ln -sf "/usr/lib64/$target" "$SYSROOT/usr/lib64/$target" 2>/dev/null \
                    && ((so_count++)) || true
            fi
        fi
    fi
done
log "  Created $so_count .so symlinks."

# ── step 6: strip Requires.private / Libs.private ────────────────────────
log "Step 6: Stripping Requires.private/Libs.private..."

for pc in "$PKGCONFIG_DIR"/*.pc; do
    grep -qE '^(Requires\.private|Libs\.private):' "$pc" 2>/dev/null \
        && sed -i '/^Requires\.private:/d; /^Libs\.private:/d' "$pc" \
        || true
done
log "  Done."

# ── step 7: verify pkg-config resolution ─────────────────────────────────
log "Step 7: Verifying pkg-config resolution..."
export PKG_CONFIG_PATH="$PKGCONFIG_DIR"

all_ok=true
for pkg in sdl2 libxml-2.0 freetype2 zlib libpng icu-i18n libsodium libenet libcurl x11 fmt; do
    if pkg-config --exists "$pkg" 2>/dev/null; then
        log "  $pkg: OK"
    else
        log "  $pkg: MISSING"
        all_ok=false
    fi
done

$all_ok || abort "Some pkg-config modules not found."

# ── step 8: regenerate makefiles via Premake ─────────────────────────────
log "Step 8: Regenerating native makefiles..."
export PKG_CONFIG_PATH="$PKGCONFIG_DIR"

cd "$SCRIPT_DIR/0ad/build/workspaces"
./update-workspaces.sh --without-audio --without-nvtt --without-lobby --without-pch --without-atlas \
    2>&1 | tail -5 | tee -a "$LOG_FILE"

cd gcc
# Verify the generated makefile references the sysroot
if grep -q "native-sysroot" pyrogenesis.make; then
    log "Makefiles regenerated (sysroot paths confirmed)."
else
    abort "Generated makefiles do not reference the sysroot!"
fi

# ── summary ────────────────────────────────────────────────────────────
log ""
log "=== Sysroot and makefiles ready ==="
log ""
log "Next: compile and verify"
log ""
log "  cd $SCRIPT_DIR/0ad/build/workspaces/gcc"
log "  make -j\$(nproc) config=release \\"
log "      CXXFLAGS=\"-isystem $SYSROOT/usr/include\" \\"
log "      LDFLAGS=\"-L$SYSROOT/usr/lib64\""
log ""
log "Then verify against goldens:"
log "  cd $SCRIPT_DIR"
log "  bash wasm-libs/verify.sh"
log "  bash wasm-libs/verify.sh verify2_commands.txt 501"
