#!/usr/bin/env bash
# Spike 27 — caché DDS del arte de las cuatro escenas que el port recorre.
#
#   bash wasm-libs/gen_scene_art_assets.sh [lista]
#
# Mismo oráculo que gen_ui_cache.sh (spike 12) y gen_session_cache.sh (24B): el
# build WASM no lleva NVTT, así que CTextureManager sólo puede cargar texturas
# que ya tengan su DDS de archive-cache al lado en el VFS
# (<fichero>.png.cached.dds, CCacheLoader). ImageMagick es el codificador.
#
# La lista por defecto es spikes/27-arte-de-escena/arte-de-escena.txt, y no es
# un catálogo: es el cierre OBSERVADO —lo que la sonda del propio motor
# registró como ausente mientras se recorrían las cuatro escenas—, filtrado a
# lo que se decidió servir. Cada línea es «<mod>/<ruta dentro del mod>», que es
# como el overlay ordena los ficheros.
#
# Idempotente: sólo convierte lo que no está ya convertido.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODS="$ROOT/0ad/binaries/data/mods"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods"
LIST="${1:-$ROOT/spikes/27-arte-de-escena/arte-de-escena.txt}"

if [ ! -f "$LIST" ]; then
	echo "ERROR: no existe la lista $LIST" >&2
	exit 1
fi

mapfile -t ALL < <(grep -vE '^\s*(#|$)' "$LIST")
# Las entradas que terminan en «/» son directorios enteros, y los hay por dos
# razones distintas. Unos el motor los ENUMERA en vez de abrirlos por nombre
# (art/skeletons/, simulation/data/cheats/): son el punto ciego que ningún
# cierre declarado ve. Otros los elige en tiempo de EJECUCIÓN —el menú sortea su
# fondo en cada arranque, la animación del agua cicla por más fotogramas cuanto
# más dura la partida—, así que el elemento observado en una corrida no es el
# que pedirá la siguiente. En ambos casos servir sólo lo observado sería volver
# a un cierre declarado, esta vez disfrazado de medición.
ENTRIES=()
for rel in "${ALL[@]}"; do
	case "$rel" in
	*/)
		# Un directorio se expande a sus ficheros y cada uno se trata por su
		# extensión, igual que si estuviera escrito a mano en la lista.
		prefijo=""
		limpio="$rel"
		case "$rel" in raw:*) prefijo="raw:"; limpio="${rel#raw:}" ;; esac
		while IFS= read -r f; do
			ENTRIES+=("$prefijo${f#"$MODS/"}")
		done < <(find "$MODS/${limpio%/}" -type f | sort)
		;;
	*) ENTRIES+=("$rel") ;;
	esac
done

echo "=== 1/2 Comprobando los objetos de Git LFS (${#ENTRIES[@]} ficheros) ==="
missing=0
pointers=0
for rel in "${ENTRIES[@]}"; do
	src="$MODS/${rel#raw:}"
	if [ ! -f "$src" ]; then
		echo "  AUSENTE   $rel" >&2
		missing=$((missing + 1))
	elif head -c 60 "$src" | grep -q "git-lfs"; then
		echo "  PUNTERO   $rel" >&2
		pointers=$((pointers + 1))
	fi
done
if [ "$missing" -gt 0 ] || [ "$pointers" -gt 0 ]; then
	echo "ERROR: $missing ausentes y $pointers punteros de Git LFS sin resolver." >&2
	echo "Haz el pull selectivo de la guía del spike 27 (§ fase A) antes de seguir." >&2
	exit 1
fi

echo "=== 2/2 Codificando .cached.dds (DXT5, sin mipmaps) y copiando el resto ==="
converted=0
cached=0
plain=0
for rel in "${ENTRIES[@]}"; do
	case "$rel" in
	raw:*)
		# «raw:» sirve el fichero tal cual, sin convertir. El skybox se carga
		# con LoadFile directo y no por CCacheLoader, así que pide el .dds de
		# verdad y no su caché de archivo: convertirlo lo dejaría invisible.
		rel="${rel#raw:}"
		out="$OVERLAY/$rel"
		mkdir -p "$(dirname "$out")"
		cp "$MODS/$rel" "$out"
		plain=$((plain + 1))
		;;
	*.png | *.dds)
		# Como archive-cache, que es el único camino que CCacheLoader puede
		# seguir sin NVTT. El .dds fuente también se recodifica: el motor busca
		# «<fichero>.dds.cached.dds», no el fichero suelto.
		out="$OVERLAY/$rel.cached.dds"
		if [ -s "$out" ]; then
			cached=$((cached + 1))
			continue
		fi
		mkdir -p "$(dirname "$out")"
		magick "$MODS/$rel" -define dds:compression=dxt5 -define dds:mipmaps=0 "$out"
		converted=$((converted + 1))
		;;
	*)
		# Actores y demás XML: se sirven tal cual.
		out="$OVERLAY/$rel"
		mkdir -p "$(dirname "$out")"
		cp "$MODS/$rel" "$out"
		plain=$((plain + 1))
		;;
	esac
done

bytes=$(find "$OVERLAY" -name '*.cached.dds' -newermt '@0' -printf '%s\n' |
	paste -sd+ | bc)
printf 'arte de escena: %s ficheros (%s convertidos, %s ya estaban, %s copiados); %s bytes de DDS en el overlay\n' \
	"${#ENTRIES[@]}" "$converted" "$cached" "$plain" "$bytes"
