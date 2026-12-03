// Spike 28 — el instrumento, inyectado por el driver y no por el arnés.
//
// La fase A compara tres arneses distintos (index.html con espejo de log,
// index-sinlog.html e index-medida.html). Si cada uno trajera su propio
// cronómetro, la comparación mediría también las diferencias entre los
// cronómetros. Este fichero es el instrumento único: el driver lo inyecta con
// Page.addScriptToEvaluateOnNewDocument, de modo que corre ANTES de cualquier
// script del documento —incluido el envoltorio de rAF de index-medida, que
// quedaría por debajo— y mide los tres exactamente igual.
//
// Qué mide, y por qué eso es un frame:
//   el bucle del motor es emscripten_set_main_loop(MainLoopIteration, 0, 0),
//   que en el navegador es un requestAnimationFrame. Envolver el callback da
//   la duración de la iteración entera del motor sin tocar una línea de C++.
export const INSTRUMENTO = `
(() => {
  if (window.__medida) return;
  const M = {
    origen: performance.now(),
    frames: [],
    longtasks: [],
    marcas: [],
  };
  window.__medida = M;
  const MAX = 60000;
  const raf = window.requestAnimationFrame.bind(window);
  let n = 0;
  window.requestAnimationFrame = function(cb) {
    return raf(function(ts) {
      const a = performance.now();
      try { cb(ts); }
      finally {
        const b = performance.now();
        if (M.frames.length < MAX) M.frames.push({ n: n++, t: a - M.origen, dur: b - a });
      }
    });
  };
  try {
    new PerformanceObserver(l => {
      for (const e of l.getEntries())
        M.longtasks.push({ t: e.startTime - M.origen, dur: e.duration });
    }).observe({ entryTypes: ['longtask'] });
  } catch (e) {}

  // El resumen se calcula en la página: mover decenas de miles de muestras por
  // CDP cuesta más que el frame que se está midiendo.
  window.__resumen = function(desde, hasta) {
    desde = desde === undefined ? 0 : desde;
    hasta = hasta === undefined ? Infinity : hasta;
    const sel = M.frames.filter(f => f.t >= desde && f.t <= hasta);
    if (sel.length < 2) return { n: sel.length };
    const dur = sel.map(f => f.dur).sort((a, b) => a - b);
    const per = [];
    for (let i = 1; i < sel.length; ++i) per.push(sel[i].t - sel[i - 1].t);
    per.sort((a, b) => a - b);
    const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
    const suma = a => a.reduce((x, y) => x + y, 0);
    const ventana = sel[sel.length - 1].t - sel[0].t;
    const lt = M.longtasks.filter(l => l.t >= desde && l.t <= hasta);
    return {
      n: sel.length,
      ventanaMs: ventana,
      fps: (sel.length - 1) / (ventana / 1000),
      cpuFrameMs: { media: suma(dur) / dur.length, p50: pct(dur, 0.5),
                    p95: pct(dur, 0.95), max: dur[dur.length - 1] },
      periodoMs: { media: suma(per) / per.length, p50: pct(per, 0.5),
                   p95: pct(per, 0.95), max: per[per.length - 1] },
      // Fracción del tiempo de pared gastada DENTRO del bucle del motor. Si es
      // ~1, el hilo principal está saturado por el propio frame; si es baja,
      // el frame espera por otra cosa (red, GC, compositor).
      ocupacion: suma(dur) / ventana,
      // Lo que corre en el hilo principal y NO es el bucle: carga de assets,
      // callbacks de fetch, recolección de basura.
      longtaskMsFuera: Math.max(0, suma(lt.map(l => l.dur)) - suma(dur)),
    };
  };

  // Cuántos frames lleva el motor: sirve para esperar «a que arranque» sin
  // depender de que el arnés escriba en la consola.
  window.__frames = () => M.frames.length;
  window.__ultimoT = () => M.frames.length ? M.frames[M.frames.length - 1].t : 0;
})();
`;

// La instrumentación del camino GL, también inyectada: envuelve el contexto
// WebGL2 antes de que el glue de Emscripten lo pida.
//
//   'contar'  un ++ por llamada; el sobrecoste es despreciable
//   'medir'   además dos performance.now() por llamada
//
// La diferencia entre ambos modos es el coste del instrumento, que así queda
// medido en vez de supuesto.
export const INSTRUMENTO_GL = modo => `
(() => {
  if (window.__gl) return;
  const medir = ${JSON.stringify(modo)} === 'medir';
  const cuentas = Object.create(null), tiempos = Object.create(null);
  window.__gl = { modo: ${JSON.stringify(modo)}, cuentas, tiempos };
  // Se parchean los métodos EN EL PROTOTIPO, no el objeto que devuelve
  // getContext.
  //
  // El primer intento envolvía el contexto en un Object.create(ctx) y el motor
  // no llegaba a arrancar: los 3.903 assets cargaban, el arranque alcanzaba
  // «Init() done» y ahí moría con una excepción sin capturar. El glue de
  // Emscripten no trata su contexto como un objeto cualquiera —lo guarda, le
  // añade propiedades al habilitar extensiones y lo compara consigo mismo—, y
  // un objeto derivado deja de ser el mismo objeto.
  //
  // Parcheando el prototipo, el contexto que recibe el motor es exactamente el
  // que le devuelve el navegador: sólo cambian las funciones que hereda, y
  // 'this' sigue siendo el contexto real.
  for (const proto of [window.WebGL2RenderingContext && WebGL2RenderingContext.prototype,
                       window.WebGLRenderingContext && WebGLRenderingContext.prototype]) {
    if (!proto) continue;
    for (const nombre of Object.getOwnPropertyNames(proto)) {
      if (nombre === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, nombre);
      if (!desc || typeof desc.value !== 'function' || !desc.writable) continue;
      const f = desc.value;
      if (cuentas[nombre] !== undefined) continue;
      cuentas[nombre] = 0; tiempos[nombre] = 0;
      proto[nombre] = medir ?
        function() {
          const a = performance.now();
          try { return f.apply(this, arguments); }
          finally { tiempos[nombre] += performance.now() - a; cuentas[nombre]++; }
        } :
        function() { cuentas[nombre]++; return f.apply(this, arguments); };
    }
  }
  window.__resumenGL = () => JSON.stringify({
    getErrorNeutralizado: !!window.__sinGetError,
    modo: window.__gl.modo,
    llamadas: Object.fromEntries(Object.entries(cuentas).filter(e => e[1] > 0)),
    msPorMetodo: Object.fromEntries(Object.entries(tiempos).filter(e => e[1] > 0)
      .map(e => [e[0], Math.round(e[1] * 100) / 100])),
    totalLlamadas: Object.values(cuentas).reduce((a, b) => a + b, 0),
    totalMs: Object.values(tiempos).reduce((a, b) => a + b, 0),
  });
})();
`;

// La medida diferencial que cierra el spike: `glGetError()` sin ir al driver.
//
// El motor llama `ogl_WarnIfError()` después de casi cada operación GL, y esa
// macro sólo es un no-op bajo NDEBUG (lib/ogl.h) —que el build WASM no define
// a propósito, para espejar `build_engine.sh`—. En OpenGL nativo `glGetError`
// es barato; en WebGL obliga a sincronizar con el proceso GPU, y el perfil
// dice que ahí se va del 34 % al 87 % del frame según la escena.
//
// Devolver GL_NO_ERROR (0) sin llamar al driver es exactamente lo que el motor
// vería compilado con NDEBUG, y no toca ni el motor ni el build: convierte una
// hipótesis del perfil en un número. Sigue siendo MEDIR, no optimizar; el
// binario que se sirve no cambia.
//
// Lo que se pierde: si hubiera errores GL de verdad, dejarían de reportarse.
// No cambia lo que se dibuja.
export const INSTRUMENTO_SIN_GETERROR = `
(() => {
  if (window.__sinGetError) return;
  window.__sinGetError = { llamadas: 0 };
  for (const proto of [window.WebGL2RenderingContext && WebGL2RenderingContext.prototype,
                       window.WebGLRenderingContext && WebGLRenderingContext.prototype]) {
    if (!proto) continue;
    proto.getError = function() { window.__sinGetError.llamadas++; return 0; };
  }
})();
`;
