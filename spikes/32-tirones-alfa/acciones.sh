#!/usr/bin/env bash
set -euo pipefail

# Se ejecuta desde la raíz del wrapper y emite las acciones para medir.mjs.
modo=${1:-control}
case "$modo" in
  control|perfil|temprana) ;;
  *) printf 'Uso: %s [control|perfil|temprana]\n' "$0" >&2; exit 2 ;;
esac
qa=spikes/31-mainland-jugable/validacion-alfa
previo="$qa/chrome-predeterminado/reintento/acciones.txt"
sed -n '1,3p' "$previo"
cat <<'ACCIONES'
const instr = await import("../../32-tirones-alfa/captura.mjs"); const events=fs.readFileSync(path.join(output,"eventos.jsonl"),"utf8").trim().split("\n").map(JSON.parse); instr.exigirGPU(events.findLast(e=>e.label==="WebGL del lienzo")); globalThis.medicion = await instr.preparar({connect,evaluate,endpoint,send,output,record,turn})
ACCIONES
sed -n '4,8p;10p' "$previo"
cat <<'ACCIONES'
const {gameSpeed,settings}=JSON.parse((await readReplay()).split("\n")[0].slice(6)); if(gameSpeed!==1 || settings.AISeed!==0 || settings.VictoryConditions.join(",")!=="conquest") throw Error("Velocidad, semilla de IA o victoria inesperadas")
ACCIONES
sed -n '11p;13p' "$previo"
if [[ $modo == perfil ]]; then
  cat <<'ACCIONES'
await medicion.sample("inicio-cpu","cpu",30,71); await medicion.sample("inicio-traza","trace"); await replay()
ACCIONES
else
  cat <<'ACCIONES'
await medicion.sample("inicio-base","base",30,71); await replay()
ACCIONES
fi
if [[ $modo == temprana ]]; then
  printf '%s\n' 'medicion.close()'
  exit
fi
sed -n '14,15p' "$previo"
printf '%s\n' 'return await waitNear(520,400)'
sed -n '16,20p' "$previo"
cat <<'ACCIONES'
await click(35,667,"left","mantener la cámara en la base íbera"); await replay()
return record("umbral previo a volver a 1×",await waitNear(5780,2500,1800000))
ACCIONES
sed -n '28p' "$previo"
if [[ $modo == perfil ]]; then
  cat <<'ACCIONES'
await medicion.sample("avanzada-cpu","cpu",30,5880); await medicion.sample("avanzada-cpu-traza","cpu-trace")
ACCIONES
else
  cat <<'ACCIONES'
await medicion.sample("avanzada-base","base",30,5880)
ACCIONES
fi
cat <<'ACCIONES'
await replay(); await shot("19-fin-ventana-avanzada"); medicion.close()
ACCIONES
