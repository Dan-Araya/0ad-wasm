#!/usr/bin/env bash
set -euo pipefail

spike=spikes/42-pantalla-completa
package=build-premake-wasm/alpha-mainland-pantalla-completa
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-pantalla-completa.XXXXXX")
echo "Evidencia: $work"
chrome=$(command -v google-chrome)
mkdir "$work/browser-bin"
printf '#!/usr/bin/env bash\nexec %q --ozone-platform=x11 "$@"\n' "$chrome" > "$work/browser-bin/google-chrome"
chmod +x "$work/browser-bin/google-chrome"
export PATH="$work/browser-bin:$PATH"
export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-camera-probe'
export WASM_ROUTE="$spike/recorrido.mjs"
export WASM_ACTIONS=spikes/40-vista-adaptable/medir.txt
export WASM_FAST_DIAGNOSTIC=1
for visit in "${@:-fria}"; do
  profile="${WASM_PROFILE:-$work/chrome-$visit}"
  if [[ $visit == fallo ]]; then
    WASM_PROFILE="$profile" WASM_FAIL_ASSET=/icu/icudt68l.dat \
      bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18243 19443 "$visit"
  else
    WASM_PROFILE="$profile" bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18243 19443 "$visit"
  fi
done
