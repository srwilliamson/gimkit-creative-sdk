/**
 * The build menu: a small button in the Gimkit Creative editor that opens a panel where a
 * `.gkc` script (or a JSON map) is pasted, checked and built — in the page, with the SDK's own
 * parser, check and direct driver.
 *
 * Plain DOM with inline styles (no framework, no shadow root: the page's own "is the user
 * typing?" test must see a real <textarea>). Everything written into the panel goes through
 * textContent, never innerHTML.
 */

const Z = "2147483647";
const KEYS = { pos: "gkc_builder_pos", script: "gkc_builder_script", open: "gkc_builder_open", stop: "gkc_builder_stop" };
const COLORS = { bg: "rgba(14,17,25,.97)", line: "#2a3140", text: "#dfe6f5", dim: "#8b94aa", ok: "#7ee2a0", bad: "#ff8f8f", warn: "#ffd36b", accent: "#9fb4ff" };

const store = {
  get(key, fallback = "") {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode, full storage: the menu still works */
    }
  },
};

function el(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** `[2026-01-01T10:00:00.000Z] place Trigger…` → `place Trigger…` */
export const withoutStamp = (line) => String(line).replace(/^\[\d{4}-\d\d-\d\dT[\d:.]+Z\]\s?/, "");

/** How a log line is shown: ok, bad, warn or plain. */
export function lineKind(line) {
  const t = String(line).trimStart();
  if (t.startsWith("✓")) return "ok";
  if (t.startsWith("✗") || /^Validation failed/.test(t)) return "bad";
  if (t.startsWith("!")) return "warn";
  if (/^=== .* summary: /.test(t)) return /failed/.test(t) ? "bad" : "ok";
  return "plain";
}

/** What the status line says about the editor, and whether a build can start. */
export function describeStatus(s) {
  if (!s || s.reason === "no-editor") return { text: "No Gimkit Creative editor on this page", can: false, here: false };
  if (!s.ready) return { text: s.reason === "not-connected" ? "The editor is connecting…" : "The editor is loading…", can: false, here: true };
  if (s.connection === "lost" || s.offline) return { text: "The editor lost its connection to Gimkit — reload the page", can: false, here: true };
  if (s.phase && s.phase !== "preGame") return { text: "A game is running — end it (back to the editor) to build", can: false, here: true };
  const n = (v) => (Number.isFinite(v) ? v.toLocaleString("en-US") : "?");
  const c = s.counts || {};
  const m = s.memory || {};
  return { text: `Editor ready · ${n(c.devices)} device${c.devices === 1 ? "" : "s"}, ${n(c.wires)} wire${c.wires === 1 ? "" : "s"} · memory ${n(m.used)} / ${n(m.max)}`, can: true, here: true };
}

/** Is this page a Creative map the user edits (and not a game they merely joined)? */
export function isEditorPage(s) {
  if (!s || s.reason === "no-editor" || s.reason === "not-connected") return false;
  const p = s.permissions || {};
  return !!(s.isOwner || p.adding || p.editing);
}

/**
 * @param {object} opts
 * @param {{ status(): Promise<object>, check(text): Promise<object>, build(text, opts): Promise<object>, busy: boolean }} opts.builder
 * @param {(fn: (line: string) => void) => () => void} opts.onLogLine  subscribe to the SDK's log lines
 * @param {string} [opts.example]   a script for the "Example" button
 * @param {string} [opts.version]
 * @param {boolean} [opts.always]   show the button even when no editor is found (tests)
 */
export function mountBuilderMenu({ builder, onLogLine, example = "", version = "", always = false } = {}) {
  const root = el("div", `position:fixed;left:0;top:0;width:0;height:0;z-index:${Z};color-scheme:dark;font:500 12px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;color:${COLORS.text};`);
  root.id = "gkcBuilderRoot";

  // ---------------------------------------------------------------- the button
  const button = el(
    "div",
    `position:fixed;display:none;cursor:pointer;user-select:none;padding:6px 11px;border-radius:9px;background:${COLORS.bg};border:1px solid ${COLORS.line};box-shadow:0 2px 10px rgba(0,0,0,.5);font-weight:800;color:${COLORS.accent};`,
    "🧱 Build",
  );
  button.id = "gkcBuilderButton";
  button.title = "Build this map from a script (gimkit-creative-sdk)";

  const place = (x, y) => {
    const w = button.offsetWidth || 80;
    const h = button.offsetHeight || 30;
    const left = Math.max(4, Math.min(window.innerWidth - w - 4, x));
    const top = Math.max(4, Math.min(window.innerHeight - h - 4, y));
    button.style.left = `${left}px`;
    button.style.top = `${top}px`;
    return { left, top };
  };
  const savedPos = () => {
    try {
      const p = JSON.parse(store.get(KEYS.pos, "null"));
      if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) return p;
    } catch {
      /* fall through */
    }
    return null;
  };
  const home = () => {
    const p = savedPos();
    if (p) place(p.left, p.top);
    // Bottom-left, beside the editor's own corner button (Gimkit keeps one in each corner).
    else place(84, window.innerHeight - 50);
  };

  // ---------------------------------------------------------------- the panel
  const panel = el(
    "div",
    `position:fixed;display:none;flex-direction:column;gap:7px;width:min(520px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:hidden;box-sizing:border-box;padding:10px 11px;border-radius:12px;background:${COLORS.bg};border:1px solid ${COLORS.line};box-shadow:0 6px 28px rgba(0,0,0,.6);`,
  );
  panel.id = "gkcBuilderPanel";

  const head = el("div", "display:flex;align-items:center;gap:8px;");
  const title = el("div", `flex:1;font-weight:800;color:${COLORS.accent};`, "Build this map from a script");
  const ver = el("div", `color:${COLORS.dim};font-size:10px;`, version ? `gkc ${version}` : "");
  const close = el("div", `cursor:pointer;padding:0 6px;font-size:16px;line-height:18px;color:${COLORS.dim};`, "×");
  close.title = "Close";
  head.append(title, ver, close);

  const status = el("div", `color:${COLORS.dim};font-size:11px;`, "Looking for the editor…");
  status.id = "gkcBuilderStatus";

  const input = el(
    "textarea",
    `width:100%;height:230px;flex:0 1 auto;min-height:70px;max-height:55vh;resize:vertical;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid ${COLORS.line};background:#0b0e15;color:${COLORS.text};font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;tab-size:2;white-space:pre;outline:none;`,
  );
  input.id = "gkcBuilderInput";
  input.spellcheck = false;
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocapitalize", "off");
  input.placeholder = 'Paste a .gkc script here, for example:\n\nplace button "Go" at r0c0\nbutton "Go" transmits go\nplace text "Sign" at r0c1 { Text = Press the button }\nblocks "Sign" on go { text = "Pressed!" }';
  input.value = store.get(KEYS.script, "");

  const bar = el("div", "display:flex;align-items:center;gap:7px;flex-wrap:wrap;");
  const btnCss = (border, bg, color) => `cursor:pointer;user-select:none;padding:5px 13px;border-radius:7px;border:1px solid ${border};background:${bg};color:${color};font-weight:800;`;
  const check = el("div", btnCss("#3a4152", "#1f2330", COLORS.text), "Check");
  check.id = "gkcBuilderCheck";
  check.title = "Check the script without changing the map";
  const build = el("div", btnCss("#3a6a4a", "#15291c", COLORS.ok), "Build");
  build.id = "gkcBuilderBuild";
  build.title = "Check the script, then build it on this map (Ctrl+Enter)";
  const stopLabel = el("label", `display:flex;align-items:center;gap:4px;color:${COLORS.dim};cursor:pointer;user-select:none;`);
  const stop = el("input");
  stop.type = "checkbox";
  stop.id = "gkcBuilderStop";
  stop.checked = store.get(KEYS.stop, "1") === "1";
  stopLabel.append(stop, document.createTextNode("stop at the first failure"));
  const spacer = el("div", "flex:1;");
  const sample = el("div", `cursor:pointer;user-select:none;color:${COLORS.dim};text-decoration:underline;`, "Example");
  sample.id = "gkcBuilderExample";
  sample.title = "Put a small example script in the box";
  const clear = el("div", `cursor:pointer;user-select:none;color:${COLORS.dim};text-decoration:underline;`, "Clear log");
  bar.append(check, build, stopLabel, spacer);
  if (example) bar.append(sample);
  bar.append(clear);

  const out = el(
    "div",
    `flex:1 1 110px;min-height:84px;max-height:34vh;overflow:auto;padding:7px 8px;border-radius:8px;border:1px solid ${COLORS.line};background:#0b0e15;font:11px/1.45 ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;white-space:pre-wrap;word-break:break-word;`,
  );
  out.id = "gkcBuilderLog";

  panel.append(head, status, input, bar, out);
  root.append(button, panel);

  // ---------------------------------------------------------------- the log
  const LINE_COLOR = { ok: COLORS.ok, bad: COLORS.bad, warn: COLORS.warn, plain: COLORS.text };
  const say = (text, kind = lineKind(text)) => {
    const row = el("div", `color:${LINE_COLOR[kind] || COLORS.text};`, text);
    row.dataset.kind = kind;
    out.append(row);
    while (out.childNodes.length > 600) out.firstChild.remove();
    out.scrollTop = out.scrollHeight;
  };
  const wipe = () => out.replaceChildren();
  const hint = () => {
    if (!out.childNodes.length) say("Check tells you what the script would do. Build does it, then saves the map.", "plain");
  };

  // ---------------------------------------------------------------- showing and hiding
  let open = false;
  const fitPanel = () => {
    const b = button.getBoundingClientRect();
    const w = Math.min(520, window.innerWidth - 24);
    panel.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, b.left))}px`;
    // On the side of the button with more room, held by the edge next to the button: the panel
    // grows away from it as the log fills, and never past the window (the log scrolls instead).
    const above = b.top - 20;
    const below = window.innerHeight - b.bottom - 20;
    if (above >= below) {
      panel.style.top = "auto";
      panel.style.bottom = `${window.innerHeight - b.top + 8}px`;
      panel.style.maxHeight = `${Math.max(220, above)}px`;
    } else {
      panel.style.bottom = "auto";
      panel.style.top = `${b.bottom + 8}px`;
      panel.style.maxHeight = `${Math.max(220, below)}px`;
    }
  };
  const setOpen = (v) => {
    open = !!v;
    panel.style.display = open ? "flex" : "none";
    store.set(KEYS.open, open ? "1" : "0");
    if (open) {
      hint();
      fitPanel();
      refresh();
    }
  };

  // ---------------------------------------------------------------- the editor's state
  let last = null;
  let shown = false;
  const paint = () => {
    const d = describeStatus(last);
    status.textContent = d.text;
    status.style.color = d.can ? COLORS.ok : COLORS.dim;
    const idle = !builder.busy;
    for (const b of [check, build]) b.style.opacity = idle ? "1" : ".45";
    build.style.opacity = idle && d.can ? "1" : ".45";
  };
  async function refresh() {
    if (document.hidden) return;
    last = await builder.status();
    const here = always || isEditorPage(last);
    if (here !== shown) {
      shown = here;
      button.style.display = here ? "block" : "none";
      if (here) home();
      if (!here && open) setOpen(false);
      if (here && store.get(KEYS.open, "0") === "1" && !open) setOpen(true);
    }
    if (open) paint();
  }

  // ---------------------------------------------------------------- check and build
  const working = async (label, work) => {
    if (builder.busy) return;
    wipe();
    say(label, "plain");
    const off = onLogLine ? onLogLine((line) => say(withoutStamp(line))) : () => {};
    const t0 = Date.now();
    try {
      const pending = work();
      paint();
      await pending;
    } catch (err) {
      for (const line of String((err && err.message) || err).split("\n")) say(`✗ ${line}`, "bad");
    } finally {
      off();
      say(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`, "plain");
      await refresh();
      paint();
    }
  };

  const doCheck = () =>
    working("Checking…", async () => {
      const r = await builder.check(input.value);
      for (const e of r.errors) say(`✗ ${e}`, "bad");
      for (const w of r.warnings) say(`! ${w}`, "warn");
      if (r.unreadable) return;
      const max = last && last.memory && Number.isFinite(last.memory.max) ? last.memory.max : 100000;
      const memory = Number.isFinite(r.memory) ? `, about ${r.memory.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} map memory` : "";
      say(`${r.actions} action${r.actions === 1 ? "" : "s"}${memory}, ${r.errors.length} error(s), ${r.warnings.length} warning(s) — ${r.errors.length ? "FAIL" : "OK"}`, r.errors.length ? "bad" : "ok");
    });

  const doBuild = () =>
    working("Building…", async () => {
      const report = await builder.build(input.value, { stopOnFail: stop.checked });
      if (report && !report.failed.length && report.total) say("Built and saved. Running the same script again changes nothing.", "ok");
    });

  // ---------------------------------------------------------------- events
  check.addEventListener("click", doCheck);
  build.addEventListener("click", doBuild);
  clear.addEventListener("click", wipe);
  close.addEventListener("click", () => setOpen(false));
  stop.addEventListener("change", () => store.set(KEYS.stop, stop.checked ? "1" : "0"));
  sample.addEventListener("click", () => {
    if (input.value.trim() && input.value.trim() !== example.trim() && !window.confirm("Replace what is in the box with the example script?")) return;
    input.value = example;
    store.set(KEYS.script, input.value);
    input.focus();
  });

  let saveTimer = null;
  input.addEventListener("input", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.set(KEYS.script, input.value), 300);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      doBuild();
    } else if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // Two spaces, so indenting a block body does not jump out of the box.
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b, value } = input;
      input.value = `${value.slice(0, a)}  ${value.slice(b)}`;
      input.selectionStart = input.selectionEnd = a + 2;
      store.set(KEYS.script, input.value);
    } else if (e.key === "Escape") {
      input.blur();
    }
  });

  // What is typed or clicked in the menu is the menu's: the editor underneath must not act on it
  // (its hotkeys would open panels and move the view while a script is being typed).
  for (const type of ["keydown", "keyup", "keypress", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel", "pointerdown", "pointerup", "pointermove", "touchstart", "touchend", "paste", "copy", "cut"]) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }

  // The button: a click opens the panel, a drag moves the button (and the place is remembered).
  let drag = null;
  button.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const b = button.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, dx: e.clientX - b.left, dy: e.clientY - b.top, moved: false };
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.moved = true;
    place(e.clientX - drag.dx, e.clientY - drag.dy);
    if (open) fitPanel();
  });
  const drop = (e) => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    try {
      button.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (moved) {
      const b = button.getBoundingClientRect();
      store.set(KEYS.pos, JSON.stringify({ left: Math.round(b.left), top: Math.round(b.top) }));
    } else setOpen(!open);
  };
  button.addEventListener("pointerup", drop);
  button.addEventListener("pointercancel", () => {
    drag = null;
  });
  window.addEventListener("resize", () => {
    if (!shown) return;
    const b = button.getBoundingClientRect();
    place(b.left, b.top);
    if (open) fitPanel();
  });

  (document.body || document.documentElement).append(root);
  refresh();
  const timer = setInterval(refresh, 2000);

  return {
    root,
    open: () => setOpen(true),
    close: () => setOpen(false),
    refresh,
    remove() {
      clearInterval(timer);
      root.remove();
    },
  };
}
