#!/usr/bin/env python3
"""Alinea rAF, replay, CPU y traza. Lee perfiles y trazas CDP comprimidos con gzip."""

import argparse
import bisect
from collections import Counter
import gzip
import json
import math
from pathlib import Path
import re


ASSET = (
    "CObjectManager::FindActorDef", "CCacheLoader::", "CVFSFile::Load",
    "CTextureManager::Load", "CLoader::Load", "wasmFetchAsset",
)
AI_SETUP = (
    "CCmpAIManager::StartComputation", "CAIWorker::UpdateGameState",
    "CAIWorker::UpdatePathfinder", "CAIWorker::UpdateTerritoryMap",
)
AI_RUN = ("CAIWorker::GetCommands", "CAIWorker::PerformComputation",
          "CAIWorker::WaitToFinishComputation", "CCmpAIManager::PushCommands")
RENDER = ("CRenderer::RenderFrame", "CGameView::Render", "Renderer::Backend::GL::",
          "SDL_GL_SwapWindow", "emscripten_webgl", "_emscripten_gl", "_glDraw")
WASM_INDEX = re.compile(r"^(?:wasm-function\[(\d+)\]|\$?func(\d+))(?:$|[: ])")
SYMBOL_ESCAPE = re.compile(r"\\([\da-fA-F]{2})")


def load(file):
    with (gzip.open(file, "rt") if file.suffix == ".gz" else file.open()) as stream:
        return json.load(stream)


def trace_events(file):
    # Chrome devuelve los eventos de CDP uno por línea. Una traza completa
    # puede ocupar varios GB si el árbol de objetos se carga entero en RAM.
    with gzip.open(file, "rt") as stream:
        if stream.readline().strip() != '{"traceEvents":[':
            raise ValueError(f"{file}: formato de traza CDP inesperado")
        for line in stream:
            line, closing, _ = line.partition('],"metadata":')
            if line.strip() == "]}":
                return
            if any(flag in line for flag in ('"ph":"M"', '"ph":"X"', '"blink.user_timing"')):
                yield json.loads(line.strip().removesuffix(","))
            if closing:
                return
    raise ValueError(f"{file}: traza CDP truncada")


def category(stack):
    def has(names):
        return any(any(fragment in function for fragment in names) for function in stack)

    if has(ASSET):
        return "assets"
    if has(AI_SETUP):
        return "preparación IA"
    if has(("CAIWorker::CAIPlayer::Run", "CAIPlayer::Run")):
        return "Petra HandleMessage"
    if has(("CAIWorker::PerformComputation",)) and has((
        "ScriptFunction::Call_<ScriptFunction::IgnoreResult_t, JS::PersistentRooted<JS::Value>>",
    )):
        return "IA compartida onUpdate"
    if has(AI_RUN):
        return "IA cálculo sin subdividir"
    if has(("CSimulation2::Update", "CSimulation2Impl::Update", "CTurnManager::Update")):
        return "resto simulación"
    if has(RENDER):
        return "renderer/WebGL"
    if has(("CGUI::", "CGUIManager::", "IGUIObject::", "PollSessionGesture")):
        return "GUI/probes"
    if stack[0] in ("(idle)", "(program)"):
        return stack[0]
    return "otro/sin clasificar"


def offset(data, external=None):
    brackets = data["clock"]["before"] + data["clock"]["after"]
    if any(b["origin"] != data["origin"] for b in brackets):
        raise ValueError("La navegación cambió entre las calibraciones")
    # performance.now() se cuantiza en Chrome. Ensanchamos 0,1 ms por extremo.
    low = max(b["low"] - 0.1 for b in brackets)
    high = min(b["high"] + 0.1 for b in brackets)
    if low > high:
        raise ValueError("Las calibraciones anterior y posterior no admiten un offset común")
    nav = {b["navigationStart"] for b in brackets if "navigationStart" in b}
    if external and external["origin"] == data["origin"]:
        nav.add(external["navigationStart"])
    if nav:
        if len(nav) != 1 or not low <= min(nav) <= high:
            raise ValueError("NavigationStart no coincide con la calibración")
        start = nav.pop()
        return start, start, 0.1
    return low, high, (high - low) / 2


def profile_samples(profile, symbols, shift):
    names, parents = {}, {}
    for node in profile["nodes"]:
        key = node["id"]
        name = node["callFrame"]["functionName"] or "(anónima)"
        match = WASM_INDEX.match(name)
        names[key] = symbols.get(next(g for g in match.groups() if g), name) if match else name
        for child in node.get("children", ()):
            parents[child] = key

    stacks = {}
    for node in names:
        chain = []
        key = node
        while key is not None:
            chain.append(names[key])
            key = parents.get(key)
        stacks[node] = chain

    if len(profile["samples"]) != len(profile["timeDeltas"]):
        raise ValueError("Número de muestras y deltas distinto")
    tick = profile["startTime"]
    series = []
    for node, delta in zip(profile["samples"], profile["timeDeltas"]):
        tick += delta
        stack = stacks[node]
        series.append((tick / 1000 - shift, category(stack), stack))
    # Con CPU y traza simultáneas CDP puede entregar deltas negativos.
    # Reconstruir primero cada instante con el delta firmado de su muestra.
    series.sort(key=lambda sample: sample[0])
    return series


def distribution(frames, column=0):
    gaps = sorted(b[column] - a[column] for a, b in zip(frames, frames[1:]))
    elapsed = frames[-1][column] - frames[0][column]
    quantiles = {f"p{p}": round(gaps[math.ceil(len(gaps) * p / 100) - 1], 2)
                 for p in (50, 95, 99)}
    long = [g for g in gaps if g >= 149.999999]
    return dict(n=len(gaps), segundos=round(elapsed / 1000, 3), **quantiles,
                max=round(gaps[-1], 2), ge150=len(long),
                exceso150_por_min=round(sum(g - 150 for g in long) * 60000 / elapsed, 1))


def trace_rows(file, name, shift, frames, extract):
    marks, threads, processes, candidates, metadata = {}, {}, {}, [], []
    begin = frames[0][1] + shift
    finish = frames[-1][1] + shift
    for e in trace_events(file):
        if e["name"] == "thread_name":
            threads[e["pid"], e["tid"]] = e["args"]["name"]
            metadata.append(e)
        elif e["name"] == "process_name":
            processes[e["pid"]] = e["args"]["name"]
            metadata.append(e)
        elif e.get("cat") == "blink.user_timing" and e["name"] in (name + "-inicio", name + "-fin"):
            marks[e["name"]] = e
        elif e.get("ph") == "X" and e.get("dur", 0) >= 1000:
            start = e["ts"] / 1000
            end = (e["ts"] + e["dur"]) / 1000
            if start < finish and end > begin:
                candidates.append(e)
    anchor = marks[name + "-inicio"]
    end = marks[name + "-fin"]
    skew = [round(event["ts"] / 1000 - shift - frame[1], 3)
            for event, frame in ((anchor, frames[0]), (end, frames[-1]))]
    main = (anchor["pid"], anchor["tid"])

    def select(pid, tid):
        key = (pid, tid)
        thread = threads.get(key, "")
        process = processes.get(pid, "")
        if key == main:
            return "principal"
        if "Compositor" in thread or "Viz" in thread:
            return "compositor"
        if "GPU" in process or "Gpu" in thread:
            return "GPU"
        if thread == "CrBrowserMain":
            return "navegador"
        return None

    rows = []
    selected = []
    for e in candidates:
        group = select(e["pid"], e["tid"])
        if group is not None:
            start = e["ts"] / 1000 - shift
            rows.append((start, start + e["dur"] / 1000, group, e["name"], e.get("tdur")))
            selected.append(e)
    if extract:
        extract.mkdir(parents=True, exist_ok=True)
        with gzip.open(extract / file.name, "wt", compresslevel=6) as stream:
            stream.write('{"traceEvents":[\n')
            events = [*metadata, *marks.values(), *selected]
            stream.write(",\n".join(json.dumps(e, separators=(",", ":")) for e in events))
            stream.write("\n]}\n")
    return rows, skew


def analyze(file, symbols, external, extract=None):
    data = load(file)
    frames = data["frames"]
    turns = data["turns"]
    if any(visibility != "visible" for _, visibility, _ in data["visibility"]):
        raise ValueError(f"{file}: pestaña oculta dentro de la ventana")
    if not turns or any(curr[1] != prev[1] + 1 for prev, curr in zip(turns, turns[1:])):
        raise ValueError(f"{file}: faltan marcas de turnos")
    if turns[0][1] < data["firstTurn"] or turns[-1][1] > data["lastTurn"]:
        raise ValueError(f"{file}: turnos fuera de la ventana")
    lo, hi, uncertainty = offset(data, external)
    shift = (lo + hi) / 2
    summary = {"name": data["name"], "mode": data["mode"], **distribution(frames),
               "turnos_en_ventana": [data.get("startTurn", turns[0][1]),
                                     data.get("endTurn", turns[-1][1])],
               "turnos_con_marca": len(turns),
               "offset_ms": round(shift, 3), "incertidumbre_ms": round(uncertainty, 3),
               "cadencia_callbacks": distribution(frames, 1),
               "visibilidad": data["visibility"]}
    peaks = []
    series = []
    traces = []
    if data["mode"] in ("cpu", "cpu-trace"):
        if not symbols:
            raise ValueError("Se requiere el mapa de símbolos verificado del WASM")
        profile = load(file.with_suffix(".cpuprofile.gz"))
        series = profile_samples(profile, symbols, shift)
        profile_bounds = [profile[p] / 1000 - shift for p in ("startTime", "endTime")]
        if profile_bounds[0] > frames[0][1] or profile_bounds[1] < frames[-1][1]:
            raise ValueError(f"{file}: el reloj del perfil no cubre ambos callbacks")
        if not series or sum(frames[0][1] <= t <= frames[-1][1] for t, _, _ in series) < 100:
            raise ValueError(f"{file}: no hay muestras de CPU suficientes en la ventana")
        summary["muestras_total_perfil"] = len(series)
        inversions = [delta for delta in profile["timeDeltas"] if delta < 0]
        if inversions:
            summary["deltas_negativos_perfil"] = len(inversions)
            summary["delta_negativo_min_us"] = min(inversions)
        summary["cpu_n_en_ventana"] = Counter(tag for t, tag, _ in series
                                             if frames[0][1] <= t < frames[-1][1])
        summary["perfil_rel_callbacks_ms"] = [round(profile_bounds[0] - frames[0][1], 2),
                                              round(profile_bounds[1] - frames[-1][1], 2)]
    if data["mode"] in ("trace", "cpu-trace"):
        trace_info = load(file.with_suffix(".trace-info.json"))
        if trace_info.get("dataLossOccurred"):
            raise ValueError(f"{file}: CDP perdió eventos en la traza")
        traces, summary["error_marcas_traza_ms"] = trace_rows(
            file.with_suffix(".trace.json.gz"), data["name"], shift, frames, extract)
        if max(map(abs, summary["error_marcas_traza_ms"])) > 10:
            raise ValueError(f"{file}: la traza y los callbacks no están alineados")

    times = [t for t, _, _ in series]
    turn_times = [t for t, _, _ in turns]
    for before, after in zip(frames, frames[1:]):
        gap = after[0] - before[0]
        start, end = before[1], after[1]
        if max(gap, end - start) < 149.999999:
            continue
        turn_left = bisect.bisect_left(turn_times, start)
        turn_right = bisect.bisect_left(turn_times, end)
        peak = {
            "rel_ms": round(start - frames[0][1], 2),
            "raf_ms": round(gap, 2), "callbacks_ms": round(end - start, 2),
            "retraso_raf_ms": [round(before[1] - before[0], 2), round(after[1] - after[0], 2)],
            "turno_anterior_en_ventana": turns[turn_left - 1][1] if turn_left else None,
            "turnos": [n for _, n, _ in turns[turn_left:turn_right]],
            "consola": [event for event in data["consoleEvents"] if start <= event[0] < end],
            "recursos": [r["name"] for r in data["resources"]
                         if r["startTime"] < end and r["responseEnd"] >= start],
        }
        if series:
            left, right = bisect.bisect_left(times, start), bisect.bisect_left(times, end)
            samples = series[left:right]
            # Cuenta muestras y huecos por separado. Una demora del muestreador
            # no aumenta el peso de la pila siguiente.
            peak["cpu_n"] = Counter(tag for _, tag, _ in samples)
            holes = [start, *(t for t, _, _ in samples), end]
            peak["cpu_hueco_max_ms"] = round(max(b - a for a, b in zip(holes, holes[1:])), 2)
            peak["cpu_hojas"] = Counter(stack[0] for _, _, stack in samples).most_common(7)
            common = Counter(tuple(stack) for _, _, stack in samples).most_common(3)
            peak["cpu_pilas"] = [{"n": count, "pila": stack} for stack, count in common]
        if traces:
            top = {}
            for group in ("principal", "GPU", "compositor", "navegador"):
                overlap = [(round(min(end, b) - max(start, a), 2), name,
                            round(tdur / 1000, 2) if tdur is not None else None)
                           for a, b, g, name, tdur in traces if g == group and a < end and b > start]
                top[group] = sorted(overlap, key=lambda row: -row[0])[:7]
            peak["traza"] = top
        peaks.append(peak)
    return summary, peaks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--symbols", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--extract-traces", type=Path, metavar="DIRECTORY",
                        help="exporta marcas y eventos de al menos 1 ms para auditar los picos")
    args = parser.parse_args()
    symbols = {}
    if args.symbols:
        lines = (gzip.open(args.symbols, "rt") if args.symbols.suffix == ".gz" else args.symbols.open())
        with lines:
            for line in lines:
                index, name = line.rstrip("\n").split(":", 1)
                symbols[index] = SYMBOL_ESCAPE.sub(lambda match: chr(int(match[1], 16)), name)
    anchor = args.directory / "ancla-navegacion.json"
    external = load(anchor) if anchor.exists() else None
    results = {}
    for file in sorted(args.directory.glob("*.json")):
        if not file.stem.endswith(("-base", "-cpu", "-traza", "-cpu-traza")):
            continue
        summary, peaks = analyze(file, symbols, external, args.extract_traces)
        results[file.stem] = {"resumen": summary, "picos": peaks}
        print(json.dumps(summary, ensure_ascii=False))
    if not results:
        parser.error("no hay ventanas de medición")
    if args.output:
        args.output.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
