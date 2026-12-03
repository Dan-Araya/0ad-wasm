#!/usr/bin/env bash
# Generate the measured visual closure for Spike 24A's command-probe unit.
#
# Entity 151 in the frozen Mainland start is:
#   units/iber/support_civilian
#   phenotype=female, actor seed=151
#
# The actor RNG resolves that seed to the fourth dress texture and first
# female-head texture.  The renderer materializes the selected shoulder-hair
# head plus one deterministic cached head variation.  At capture turn 50 the
# AI has selected the carry-meat movement variant, so its idle/walk clips and
# the preceding slaughter/gather clips are part of the observed closure too.
# We keep the real actor and every variant XML it includes, but only archive
# payloads exercised by this stable entity.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MOD="$ROOT/0ad/binaries/data/mods/mod"
PUBLIC="$ROOT/0ad/binaries/data/mods/public"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods"
TMP="$(mktemp -d /tmp/0ad-wasm-unit-151.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

MESHES=(
	"skeletal/new/f_dress.dae"
	"props/new/dudette_head_a.dae"
	"props/new/head_female_d.dae"
	"props/helmet/old/iberian_02.dae"
)
ANIMATIONS=(
	"biped/citizen/idle_relax_f.dae"
	"biped/citizen/idle_relax_f_long.dae"
	"biped/citizen/idle_relax_f_short.dae"
	"biped/citizen/walk_relax_f.dae"
	"biped/citizen/run.dae"
	"biped/gatherer/idle_carry_meat_f.dae"
	"biped/gatherer/carry_meat_f.dae"
	"biped/gatherer/slaughter.dae"
	"biped/gatherer/gather_meat.dae"
)
LFS_TEXTURES=(
	"skeletal/iber/dress_female_01_04.png"
	"props/head/achae_fem_a.dds"
	"props/helmet/old/iber_02.dds"
)
VARIANTS=(
	"biped/female_base_walk.xml"
	"biped/female_carry_food.xml"
	"biped/female_carry_meat.xml"
	"biped/female_carry_wood.xml"
	"biped/female_carry_stone.xml"
	"biped/female_carry_metal.xml"
	"biped/approach_tree.xml"
	"biped/approach_grain.xml"
	"biped/approach_fruit.xml"
	"biped/approach_meat.xml"
	"biped/approach_rock.xml"
	"biped/approach_ore.xml"
	"biped/approach_ruins.xml"
	"biped/approach_praise.xml"
	"biped/attack_capture.xml"
	"biped/attack_melee_female.xml"
	"biped/attack_slaughter.xml"
	"biped/female_death.xml"
	"biped/death_infantry.xml"
	"biped/base_death_infantry.xml"
	"biped/female_gather_tree.xml"
	"biped/female_gather_grain.xml"
	"biped/female_gather_fruit.xml"
	"biped/female_gather_meat.xml"
	"biped/female_gather_rock.xml"
	"biped/female_gather_ore.xml"
	"biped/female_gather_ruins.xml"
	"biped/gather_praise.xml"
	"biped/female_build.xml"
	"biped/female_build_farm.xml"
)

echo "=== 1/6 Checking the sixteen selective Git LFS objects ==="
for asset in "${MESHES[@]}"; do
	source="$PUBLIC/art/meshes/$asset"
	if head -c 80 "$source" | grep -q "git-lfs"; then
		echo "ERROR: $source is still a Git LFS pointer." >&2
		exit 1
	fi
done
for asset in "${ANIMATIONS[@]}"; do
	source="$PUBLIC/art/animation/$asset"
	if head -c 80 "$source" | grep -q "git-lfs"; then
		echo "ERROR: $source is still a Git LFS pointer." >&2
		exit 1
	fi
done
for asset in "${LFS_TEXTURES[@]}"; do
	source="$PUBLIC/art/textures/skins/$asset"
	if head -c 80 "$source" | grep -q "git-lfs"; then
		echo "ERROR: $source is still a Git LFS pointer." >&2
		exit 1
	fi
done

echo "=== 2/6 Converting four meshes and nine animations ==="
MINI_MOD="$TMP/mod"
for asset in "${MESHES[@]}"; do
	install -Dm644 "$PUBLIC/art/meshes/$asset" "$MINI_MOD/art/meshes/$asset"
done
for asset in "${ANIMATIONS[@]}"; do
	install -Dm644 "$PUBLIC/art/animation/$asset" "$MINI_MOD/art/animation/$asset"
done
mkdir -p "$TMP/data/0ad/mods" "$TMP/cache" "$TMP/config" "$TMP/state/0ad/log"
(
	cd "$ROOT/0ad"
	XDG_DATA_HOME="$TMP/data" XDG_CACHE_HOME="$TMP/cache" \
		XDG_CONFIG_HOME="$TMP/config" XDG_STATE_HOME="$TMP/state" \
		./binaries/system/pyrogenesis -mod=mod -mod=public \
		-archivebuild="$MINI_MOD" -archivebuild-output="$TMP/unit-151.zip"
)
mkdir -p "$TMP/unpacked"
unzip -q "$TMP/unit-151.zip" -d "$TMP/unpacked"
for asset in "${MESHES[@]}"; do
	install -Dm644 "$TMP/unpacked/art/meshes/$asset.cached.pmd" \
		"$OVERLAY/public/art/meshes/$asset.cached.pmd"
done
for asset in "${ANIMATIONS[@]}"; do
	install -Dm644 "$TMP/unpacked/art/animation/$asset.cached.psa" \
		"$OVERLAY/public/art/animation/$asset.cached.psa"
done

echo "=== 3/6 Encoding the selected skin textures ==="
TEXTURE_OUT="$OVERLAY/public/art/textures/skins"
mkdir -p "$TEXTURE_OUT/skeletal/iber" "$TEXTURE_OUT/props/head" \
	"$TEXTURE_OUT/props/helmet/old"
magick "$PUBLIC/art/textures/skins/skeletal/iber/dress_female_01_04.png" \
	-define dds:compression=dxt5 -define dds:mipmaps=8 \
	"$TEXTURE_OUT/skeletal/iber/dress_female_01_04.png.cached.dds"
# These source DDS files already contain BC3/DXT5 mip chains.  The runtime
# cache format is DDS too, so copying preserves their authored alpha channel.
install -Dm644 "$PUBLIC/art/textures/skins/props/head/achae_fem_a.dds" \
	"$TEXTURE_OUT/props/head/achae_fem_a.dds.cached.dds"
install -Dm644 "$PUBLIC/art/textures/skins/props/helmet/old/iber_02.dds" \
	"$TEXTURE_OUT/props/helmet/old/iber_02.dds.cached.dds"
# The normal/specular defaults are shared with the grass closure, but generate
# them here as well so this script is independently reproducible.
magick "$PUBLIC/art/textures/skins/default_norm.png" \
	-define dds:compression=dxt5 -define dds:mipmaps=1 \
	"$TEXTURE_OUT/default_norm.png.cached.dds"
magick "$PUBLIC/art/textures/skins/null_black.dds" \
	-define dds:compression=dxt1 -define dds:mipmaps=3 \
	"$TEXTURE_OUT/null_black.dds.cached.dds"

echo "=== 4/6 Installing the real actors and their variant grammar ==="
install -Dm644 "$MOD/art/actors/actor.rng" "$OVERLAY/mod/art/actors/actor.rng"
install -Dm644 "$PUBLIC/art/actors/units/iberians/citizen_female.xml" \
	"$OVERLAY/public/art/actors/units/iberians/citizen_female.xml"
install -Dm644 "$PUBLIC/art/actors/props/units/heads/new/head_achae_fem_1.xml" \
	"$OVERLAY/public/art/actors/props/units/heads/new/head_achae_fem_1.xml"
install -Dm644 "$PUBLIC/art/actors/props/units/helmets/iber_helmet_02.xml" \
	"$OVERLAY/public/art/actors/props/units/helmets/iber_helmet_02.xml"
for variant in "${VARIANTS[@]}"; do
	install -Dm644 "$PUBLIC/art/variants/$variant" \
		"$OVERLAY/public/art/variants/$variant"
done

echo "=== 5/6 Installing materials and the main model shader ==="
for material in player_trans_norm_spec.xml objectcolor_norm_spec.xml objectcolor.xml; do
	install -Dm644 "$PUBLIC/art/materials/$material" \
		"$OVERLAY/public/art/materials/$material"
done
install -Dm644 "$PUBLIC/shaders/effects/model.xml" \
	"$OVERLAY/public/shaders/effects/model.xml"
for shader in model_common.xml model_common.vs model_common.fs model_common.h; do
	install -Dm644 "$PUBLIC/shaders/glsl/$shader" \
		"$OVERLAY/public/shaders/glsl/$shader"
done

echo "=== 6/6 Verifying the measured closure ==="
expected=(
	"$OVERLAY/public/art/actors/units/iberians/citizen_female.xml"
	"$OVERLAY/public/art/meshes/skeletal/new/f_dress.dae.cached.pmd"
	"$OVERLAY/public/art/animation/biped/citizen/idle_relax_f.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/citizen/idle_relax_f_long.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/citizen/idle_relax_f_short.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/citizen/walk_relax_f.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/citizen/run.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/gatherer/idle_carry_meat_f.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/gatherer/carry_meat_f.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/gatherer/slaughter.dae.cached.psa"
	"$OVERLAY/public/art/animation/biped/gatherer/gather_meat.dae.cached.psa"
	"$OVERLAY/public/art/textures/skins/skeletal/iber/dress_female_01_04.png.cached.dds"
	"$OVERLAY/public/shaders/effects/model.xml"
)
for asset in "${expected[@]}"; do
	test -s "$asset" || { echo "ERROR: missing generated asset $asset" >&2; exit 1; }
done

echo "Unit 151 overlay generated:"
find "$OVERLAY" -type f \( -path '*/art/actors/units/iberians/*' \
	-o -path '*/art/actors/props/units/heads/new/*' \
	-o -path '*/art/actors/props/units/helmets/*' \
	-o -path '*/art/variants/biped/*' \
	-o -path '*/art/meshes/skeletal/new/*' \
	-o -path '*/art/meshes/props/new/*' \
	-o -path '*/art/meshes/props/helmet/old/*' \
	-o -path '*/art/animation/biped/citizen/*' \
	-o -path '*/art/animation/biped/gatherer/*' \
	-o -path '*/art/textures/skins/skeletal/iber/*' \
	-o -path '*/art/textures/skins/props/head/*' \
	-o -path '*/art/textures/skins/props/helmet/old/*' \) \
	-printf '  %P %s bytes\n' | sort
