/* Spike 36. Gate the alpha's native Start Game button until the VFS group is ready. */
(() => {
  const group = "mainland-match";
  const canvas = Module.canvas;
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `
    <form method="dialog">
      <p role="status"></p>
      <progress aria-label="Recursos de Mainland Tiny"></progress>
      <div>
        <button type="button" hidden>Reintentar</button>
        <button>Volver a configuración</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const status = dialog.querySelector("p");
  const progress = dialog.querySelector("progress");
  const retry = dialog.querySelector('button[type="button"]');
  let pending;
  let failure;
  let ready = false;
  let button;
  let pressed = false;

  function prepare() {
    if (ready) return Promise.resolve();
    if (pending) return pending;
    failure = undefined;
    pending = Module.loadAssetGroup(group).then(
      stats => {
        ready = true;
        pending = undefined;
        console.log("SPIKE36: VFS visible " + Object.keys(stats.vfsProbes).length);
      },
      error => {
        pending = undefined;
        failure = error;
        console.warn("SPIKE36: descarga fallida " + error.message);
        throw error;
      }
    );
    return pending;
  }

  function startNative() {
    const rect = canvas.getBoundingClientRect();
    const clientX = rect.left + (button.left + button.right) / 2;
    const clientY = rect.top + (button.top + button.bottom) / 2;
    for (const [type, buttons] of [["mousemove", 0], ["mousedown", 1], ["mouseup", 0]]) {
      canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0, buttons }));
    }
  }

  function showFailure() {
    status.textContent = "Falló la descarga de recursos de Mainland Tiny.";
    progress.hidden = true;
    retry.hidden = false;
  }

  async function waitForMatch() {
    const request = {};
    waiting = request;
    retry.hidden = true;
    progress.hidden = false;
    status.textContent = "Preparando recursos de Mainland Tiny…";
    if (!dialog.open) dialog.showModal();
    try {
      await prepare();
      if (waiting !== request || !dialog.open) return;
      console.log("SPIKE36: Start Game liberado");
      dialog.close();
      startNative();
    } catch {
      if (waiting === request && dialog.open) showFailure();
    }
  }

  let waiting;
  dialog.addEventListener("close", () => { waiting = undefined; });
  retry.addEventListener("click", waitForMatch);

  Module.onAssetProgress = (label, done, total) => {
    if (label !== "group " + group) return;
    progress.max = total;
    progress.value = done;
  };
  Module.onAssetAttempt = stats => console.log("SPIKE36: preparación " + JSON.stringify(stats));

  const print = Module.print;
  Module.print = Module.printErr = line => {
    print(line);
    const marker = "gamesetup page ready; startGameButton ";
    if (line.includes(marker)) {
      button = JSON.parse(line.slice(line.indexOf(marker) + marker.length));
    }
    if (line.includes("first native CRenderer frame presented")) {
      setTimeout(() => prepare().catch(() => {}), 0);
    }
  };

  for (const type of ["mousedown", "mouseup"]) {
    document.addEventListener(type, event => {
      if (ready && !pressed || !button || event.target !== canvas || event.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const inside = x >= button.left && x <= button.right && y >= button.top && y <= button.bottom;
      if (type === "mousedown" && inside) pressed = true;
      if (!pressed) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (type === "mouseup") {
        pressed = false;
        if (!inside) return;
        console.log("SPIKE36: Start Game en espera");
        if (failure) {
          dialog.showModal();
          showFailure();
        } else {
          waitForMatch();
        }
      }
    }, true);
  }
})();
