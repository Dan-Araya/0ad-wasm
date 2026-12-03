#!/usr/bin/env bash
set -euo pipefail

# Ejecutar desde la raíz del wrapper en un display libre.
scratch=$(mktemp -d)
export DISPLAY="${WASM_X11_DISPLAY:-:97}"
export XAUTHORITY="$scratch/xauth"
export GDK_BACKEND=x11
unset WAYLAND_DISPLAY
touch "$XAUTHORITY"
xauth add "$DISPLAY" . "$(mcookie)"

Xvnc "$DISPLAY" -auth "$XAUTHORITY" -geometry 1440x900 -depth 24 \
  -nolisten tcp -rfbport -1 -rfbunixpath "$scratch/vnc.sock" -SecurityTypes None \
  >"$scratch/xvnc.log" 2>&1 &
xvnc=$!
wm=
cleanup() {
  if [[ -n $wm ]]; then kill "$wm" 2>/dev/null || true; fi
  kill "$xvnc" 2>/dev/null || true
}
trap cleanup EXIT

for _ in {1..60}; do
  if xprop -root >/dev/null 2>&1; then break; fi
  kill -0 "$xvnc" || { cat "$scratch/xvnc.log"; exit 1; }
  sleep .25
done
xprop -root >/dev/null

dbus-run-session -- mutter --x11 --sm-disable >"$scratch/mutter.log" 2>&1 &
wm=$!
wm_ready=0
for _ in {1..60}; do
  if xprop -root _NET_SUPPORTING_WM_CHECK | rg -q 'window id'; then wm_ready=1; break; fi
  kill -0 "$wm" || break
  sleep .25
done
if [[ $wm_ready == 0 ]]; then cat "$scratch/mutter.log"; exit 1; fi

chrome=$(command -v google-chrome)
mkdir "$scratch/bin"
printf '#!/usr/bin/env bash\nexec %q --enable-unsafe-swiftshader --ignore-gpu-blocklist --disable-gpu-vsync "$@"\n' "$chrome" \
  > "$scratch/bin/google-chrome"
chmod +x "$scratch/bin/google-chrome"
export PATH="$scratch/bin:$PATH"
bash spikes/42-pantalla-completa/correr.sh "$@"
