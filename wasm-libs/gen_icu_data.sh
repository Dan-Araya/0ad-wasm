#!/usr/bin/env bash
# Builds the host ICU 68.2 packaging tool and emits the filtered common-data
# archive consumed by the visual WASM target (Spike 15).
#
# Emscripten's -sUSE_ICU=1 port links libicu_stubdata.a. The engine registers
# this generated package with udata_setCommonData before constructing L10n.
# The output is regenerable and intentionally gitignored; the versioned input
# is icu-data-files.txt.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EMSDK_ROOT="${EMSDK:-$HOME/emsdk}"
EMSCRIPTEN_ROOT="$EMSDK_ROOT/upstream/emscripten"
PORT_SOURCE="$EMSCRIPTEN_ROOT/cache/ports/icu/icu/source"
FULL_DATA="$PORT_SOURCE/data/in/icudt68l.dat"
HOST_ROOT="$ROOT/wasm-libs/icu-host-build"
HOST_SOURCE="$HOST_ROOT/source"
HOST_BUILD="$HOST_ROOT/build"
ICUPKG="$HOST_BUILD/bin/icupkg"
EXTRACTED_DATA="$HOST_BUILD/data/out/build/icudt68l"
FILE_LIST="$ROOT/wasm-libs/icu-data-files.txt"
OUTPUT="$ROOT/wasm-libs/visual-assets/icu/icudt68l.dat"

if [ ! -s "$FULL_DATA" ]; then
	echo "ERROR: ICU 68.2 port data not found at $FULL_DATA" >&2
	echo "Build the Emscripten ICU port (-sUSE_ICU=1) first." >&2
	exit 1
fi

if [ ! -x "$ICUPKG" ] || [ ! -d "$EXTRACTED_DATA" ]; then
	echo "=== 1/3 Building the native ICU 68.2 packaging tool ==="
	mkdir -p "$HOST_ROOT"
	if [ ! -d "$HOST_SOURCE" ]; then
		cp -a "$PORT_SOURCE" "$HOST_SOURCE"
	fi

	# emsdk downloads icu4c-68_2-src.zip, whose Unix build files use CRLF and
	# lose their executable bits. Normalize only files rg recognizes as text;
	# the 28 MiB source .dat remains byte-identical.
	{ rg -lU --null '\r$' "$HOST_SOURCE" || true; } |
		xargs -0 -r sed -i 's/\r$//'
	chmod +x \
		"$HOST_SOURCE/configure" \
		"$HOST_SOURCE/install-sh" \
		"$HOST_SOURCE/mkinstalldirs" \
		"$HOST_SOURCE/config.guess" \
		"$HOST_SOURCE/config.sub"

	mkdir -p "$HOST_BUILD"
	if [ ! -f "$HOST_BUILD/Makefile" ]; then
		(
			cd "$HOST_BUILD"
			bash ../source/runConfigureICU Linux/gcc \
				--disable-shared --enable-static \
				--disable-tests --disable-samples --disable-extras \
				--disable-icuio --disable-layoutex \
				--with-data-packaging=archive
		)
	fi
	gmake -C "$HOST_BUILD" -j"$(nproc)"
else
	echo "=== 1/3 Reusing the native ICU 68.2 packaging tool ==="
fi

echo "=== 2/3 Filtering the ICU common-data package ==="
mkdir -p "$(dirname "$OUTPUT")"
TEMP_OUTPUT="$(mktemp --suffix=.dat "$OUTPUT.tmp.XXXXXX")"
trap 'rm -f "$TEMP_OUTPUT"' EXIT

"$ICUPKG" --toc_prefix icudt68l \
	-a "$FILE_LIST" -s "$EXTRACTED_DATA" new "$TEMP_OUTPUT"

# Check both directions: every requested item entered the package and no
# implicit extra item slipped in. icupkg already validates resource aliases.
diff -u \
	<(sed -e '/^[[:space:]]*#/d' -e '/^[[:space:]]*$/d' "$FILE_LIST" | sort) \
	<("$ICUPKG" --auto_toc_prefix -l "$TEMP_OUTPUT" | sort)

install -m 0644 "$TEMP_OUTPUT" "$OUTPUT"
rm -f "$TEMP_OUTPUT"
trap - EXIT

echo "=== 3/3 Result ==="
ls -lh "$FULL_DATA" "$OUTPUT"
echo
echo "Done. Re-link the visual target so /icu/icudt68l.dat enters pyrogenesis.data."
