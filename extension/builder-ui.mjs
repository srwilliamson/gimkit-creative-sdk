/**
 * The build menu: a small button in the Gimkit Creative editor that opens a panel where a
 * `.gkc` script (or a JSON map) is pasted, checked and built — in the page, with the SDK's own
 * parser, check and direct driver.
 *
 * The button sits beside the editor's own "+" (Add) button and is a copy of it, made from the
 * page's own element at run time — the same classes, so the same look, hover and press as
 * Gimkit gives its buttons, also after Gimkit restyles them — with another icon. Where that
 * button cannot be found, a plain button that can be dragged takes its place.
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

/**
 * Tab in a text box. Without a selection: two spaces at the caret. With one: every line it
 * touches gets two spaces in front (`back`: loses up to two). The change goes through the
 * browser's own editing (insertText), so Ctrl+Z takes it back; only where a browser has no
 * such command is the text set directly.
 */
export function indent(box, back = false) {
  const { selectionStart: a, selectionEnd: b, value } = box;
  const put = (from, to, text, selA, selB) => {
    box.setSelectionRange(from, to);
    let done = false;
    try {
      done = typeof document !== "undefined" && typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    } catch {
      done = false;
    }
    if (!done) {
      box.value = `${value.slice(0, from)}${text}${value.slice(to)}`;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }
    box.setSelectionRange(selA, selB);
  };
  if (a === b && !back) return put(a, b, "  ", a + 2, a + 2);
  // The whole lines the selection touches (a selection that ends at a line's start does not touch that line).
  const start = value.lastIndexOf("\n", a - 1) + 1;
  const last = b > a && value[b - 1] === "\n" ? b - 1 : b;
  const end = value.indexOf("\n", last) < 0 ? value.length : value.indexOf("\n", last);
  const lines = value.slice(start, end).split("\n");
  const changed = lines.map((l) => (back ? l.replace(/^ {1,2}|^\t/, "") : l.trim() ? `  ${l}` : l));
  const text = changed.join("\n");
  if (text === value.slice(start, end)) return undefined;
  const first = changed[0].length - lines[0].length;
  const selA = a === b ? Math.max(start, a + first) : start;
  const selB = a === b ? selA : start + text.length;
  return put(start, end, text, selA, selB);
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

/** The last line of a build in which nothing failed (and whose save, if one was needed, worked). */
export function doneLine(report) {
  if (report.saved !== true) return "Nothing to change: the map already holds all of this.";
  const appends = (report.warnings || []).some((w) => /uses append/.test(w));
  return appends ? "Built and saved. (This script appends block code: building it again adds those blocks again.)" : "Built and saved. Building the same script again changes nothing.";
}

/** What the status line says about the editor, and whether a build can start. */
export function describeStatus(s) {
  if (!s || s.reason === "no-editor") return { text: "No Gimkit Creative editor on this page", can: false, here: false };
  if (!s.ready) return { text: s.reason === "not-connected" ? "The editor is connecting…" : "The editor is loading…", can: false, here: true };
  if (s.connection === "reconnecting") return { text: "The editor is reconnecting to Gimkit — wait a moment", can: false, here: true };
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
 * The editor's own "Add" button: a `button.btn-pushable` whose icon is a plus (seen on the real
 * page: <button class="btn-pushable" aria-label="Add (E)"> with three spans — shadow, edge,
 * front — and <i class="fas fa-plus"> inside the front one). Of several, one that is labelled
 * "Add…" comes before any other plus button (a panel may have its own), then the one furthest
 * right and highest; a hidden one does not count.
 */
export function findAddButton(doc = document, except = null) {
  let best = null;
  for (const icon of doc.querySelectorAll("button.btn-pushable i.fa-plus")) {
    const b = icon.closest("button");
    if (!b || (except && except.contains(b))) continue;
    const r = b.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    const named = /^\s*add\b/i.test(b.getAttribute("aria-label") || "");
    const better = !best || (named && !best.named) || (named === best.named && (r.right > best.r.right + 1 || (Math.abs(r.right - best.r.right) <= 1 && r.top < best.r.top)));
    if (better) best = { b, r, named };
  }
  return best ? best.b : null;
}

/** Does the page's icon font have this icon? (An icon it lacks has no ::before content.) */
function hasIcon(cls) {
  const probe = el("i", "position:fixed;left:-99px;top:-99px;visibility:hidden;");
  probe.className = cls;
  (document.body || document.documentElement).append(probe);
  const content = getComputedStyle(probe, "::before").content;
  probe.remove();
  return !!content && content !== "none" && content !== "normal" && content !== '""';
}

/**
 * A copy of the editor's "Add" button with another icon: its wrapper (the page's button rules
 * hang on the wrapper's class) and the button with everything in it. Nothing of the page's is
 * changed, and the copy does nothing by itself — the page's click handling does not know it.
 */
export function copyOfAddButton(add, { label = "Build from a script", icon = "fa-terminal" } = {}) {
  const wrap = add.parentElement ? add.parentElement.cloneNode(false) : el("div");
  wrap.removeAttribute("id");
  // What a button inherits from where it stands (font, line height, colour) decides its size:
  // the copy stands elsewhere, so it is given what the original has.
  if (add.parentElement) {
    const from = getComputedStyle(add.parentElement);
    for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "textTransform", "textAlign", "color"]) wrap.style[k] = from[k];
    // A line height is handed down as a factor (1.5), but read back in pixels: turn it into the factor
    // again, or the 14px label inside would get the line height of the 16px text around it.
    const px = parseFloat(from.lineHeight);
    const size = parseFloat(from.fontSize);
    wrap.style.lineHeight = Number.isFinite(px) && size > 0 ? String(Math.round((px / size) * 1000) / 1000) : "normal";
  }
  const b = add.cloneNode(true);
  // The copy is the menu's: no ids of the page (they would be on the page twice), no handlers
  // written into the markup (onclick="…" would run the page's code for a click on the copy), not disabled.
  for (const node of [wrap, b, ...b.querySelectorAll("*")]) {
    for (const attr of [...node.attributes]) if (/^on/i.test(attr.name) || attr.name === "id" || attr.name === "name") node.removeAttribute(attr.name);
  }
  b.removeAttribute("disabled");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.type = "button";
  const i = b.querySelector("i.fa-plus");
  if (i) {
    if (hasIcon(i.className.replace(/\bfa-plus\b/, icon))) i.className = i.className.replace(/\bfa-plus\b/, icon);
    else {
      // No such icon in the page's font: the same idea in letters.
      i.className = "";
      i.textContent = ">_";
      i.style.cssText = "font:700 13px/1 ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-style:normal;letter-spacing:-1px;";
      // Letters make a line of another height than an icon does: hold the face of the button at
      // the height of the page's own, with the letters in its middle.
      const theirs = add.querySelector(".btn-front");
      const ours = b.querySelector(".btn-front");
      if (theirs && ours) {
        ours.style.boxSizing = "border-box";
        ours.style.height = `${theirs.getBoundingClientRect().height}px`;
        ours.style.display = "flex";
        ours.style.alignItems = "center";
        ours.style.justifyContent = "center";
      }
    }
  }
  wrap.append(b);
  return wrap;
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

  // Beside the editor's own "+": a copy of that button (see copyOfAddButton), kept in place by a
  // timer because the page moves and re-makes its buttons without telling anyone.
  const GAP = 8; // what Gimkit leaves between two of its buttons
  const dock = el("div", "position:fixed;display:none;");
  dock.id = "gkcBuilderDock";
  let docked = null; // { sign, wrap } of the copy now in the dock
  let mode = "none"; // "docked" | "floating" | "none"
  let dockSeen = false; // the "+" was found on this page at least once
  let shownSince = 0;
  const putInDock = (add) => {
    const sign = `${add.parentElement ? add.parentElement.className : ""}|${add.className}|${add.getAttribute("style") || ""}|${add.innerHTML}`;
    if (!docked || docked.sign !== sign) {
      const wrap = copyOfAddButton(add);
      wrap.querySelector("button").id = "gkcBuilderDockButton";
      dock.replaceChildren(wrap);
      docked = { sign, wrap };
    }
    dock.style.display = "block";
    // The copy's button exactly level with the page's, one gap to its left — measured, not assumed:
    // where the button sits inside its wrapper is the page's business.
    const r = add.getBoundingClientRect();
    const d = dock.getBoundingClientRect();
    const m = docked.wrap.querySelector("button").getBoundingClientRect();
    dock.style.left = `${Math.max(4, r.left - GAP - m.width - (m.left - d.left))}px`;
    dock.style.top = `${r.top - (m.top - d.top)}px`;
  };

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
  panel.tabIndex = -1; // a click on the log or the status line keeps the focus (and Ctrl+Enter) in the panel
  panel.style.outline = "none";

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
  root.append(button, dock, panel);

  // ---------------------------------------------------------------- the log
  const LINE_COLOR = { ok: COLORS.ok, bad: COLORS.bad, warn: COLORS.warn, plain: COLORS.text };
  const say = (text, kind = lineKind(text)) => {
    const row = el("div", `color:${LINE_COLOR[kind] || COLORS.text};`, text);
    row.dataset.kind = kind;
    out.append(row);
    // A long build writes more rows than are kept: the oldest PROGRESS rows go first, so that
    // every warning and every failure can still be read when it has ended.
    while (out.childNodes.length > 600) {
      const plain = [...out.childNodes].find((n) => n !== row && n.dataset && n.dataset.kind !== "warn" && n.dataset.kind !== "bad");
      (plain || out.firstChild).remove();
    }
    out.scrollTop = out.scrollHeight;
  };
  const wipe = () => out.replaceChildren();
  const hint = () => {
    if (!out.childNodes.length) say("Check looks for mistakes and adds up the map memory, without changing anything. Build checks, builds, then saves the map.", "plain");
  };

  // ---------------------------------------------------------------- showing and hiding
  const keysDown = new Set(); // keys whose press the menu kept (see the listeners further down)
  let open = false;
  const anchor = () => (mode === "docked" ? dock : button);
  const fitPanel = () => {
    const b = anchor().getBoundingClientRect();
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
  const setOpen = (v, { remember = true } = {}) => {
    open = !!v;
    // A closed panel must not keep the keyboard: the caret leaves the box, and keys are the editor's again.
    if (!open && document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
    if (!open) keysDown.clear();
    panel.style.display = open ? "flex" : "none";
    // (When the menu hides itself — the editor went away for a moment — the choice stays the person's.)
    if (remember) store.set(KEYS.open, open ? "1" : "0");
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
      shownSince = Date.now();
      if (!here && open) setOpen(false, { remember: false });
      layout();
      if (here && mode !== "none" && store.get(KEYS.open, "0") === "1" && !open) setOpen(true);
    }
    if (open) paint();
  }

  /** Put the button where it belongs: beside the editor's "+", or floating when there is none. */
  function layout() {
    if (!shown) {
      dock.style.display = "none";
      button.style.display = "none";
      mode = "none";
      return;
    }
    const add = findAddButton(document, root);
    if (add) {
      dockSeen = true;
      const was = mode;
      mode = "docked";
      button.style.display = "none";
      putInDock(add);
      if (was !== "docked") {
        if (open) fitPanel();
        else if (was === "none" && store.get(KEYS.open, "0") === "1") setOpen(true);
      }
      return;
    }
    if (dockSeen) {
      // The editor's own button is away (its Add panel is open): ours goes with it — unless our
      // panel is open, which then stays where it is with its button.
      mode = "docked";
      if (!open) dock.style.display = "none";
      return;
    }
    // No "+" on this page (yet). Give the editor a moment to draw its buttons before settling for
    // a button of our own; a test page has none and gets it at once.
    if (!always && Date.now() - shownSince < 4000) return;
    if (mode !== "floating") {
      mode = "floating";
      dock.style.display = "none";
      button.style.display = "block";
      home();
      if (store.get(KEYS.open, "0") === "1" && !open) setOpen(true);
    }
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
      if (!report || !report.total) return;
      if (report.saved === false) say("NOT saved: the map holds what was built, but Gimkit has not stored it. Press Build again (it sends the save even when nothing else changes), or reload the page to go back to the last saved map.", "bad");
      else if (!report.failed.length) say(doneLine(report), "ok");
      else if (report.saved === true) say("Not everything was built (see the ✗ lines) — what was built is saved.", "warn");
    });

  // ---------------------------------------------------------------- events
  check.addEventListener("click", () => {
    input.focus({ preventScroll: true });
    doCheck();
  });
  build.addEventListener("click", () => {
    input.focus({ preventScroll: true });
    doBuild();
  });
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
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      doBuild();
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      /* the panel builds */
    } else if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // Two spaces, so indenting a block body does not jump out of the box. Lines that are
      // selected are indented (Shift+Tab: taken back), never replaced.
      e.preventDefault();
      indent(input, e.shiftKey);
    } else if (e.key === "Escape") {
      input.blur();
    }
  });

  // What is typed or clicked in the menu is the menu's: the editor underneath must not act on it
  // (its hotkeys would open panels and move the view while a script is being typed).
  // Keys are the menu's only while the caret is in its panel: a key pressed with the focus on
  // the button beside the "+" is the editor's (its hotkeys and movement keys must keep working).
  // And the END of something the editor saw begin is the editor's too: a key held on the map and
  // let go in the box, a mouse button pressed on the map and let go over the panel — swallowing
  // those would leave the editor with a key or a button "still down".
  let pressInside = false; // a mouse / pointer / touch press that began in the menu
  for (const type of ["keydown", "keypress", "keyup"]) {
    root.addEventListener(type, (e) => {
      const mine = panel.contains(e.target);
      if (type === "keydown" && mine && !e.repeat) keysDown.add(e.code || e.key);
      if (type === "keyup") {
        if (!keysDown.delete(e.code || e.key)) return; // its press was the editor's
      } else if (!mine) return;
      e.stopPropagation();
    });
  }
  for (const type of ["mousedown", "pointerdown", "touchstart"]) {
    root.addEventListener(type, (e) => {
      pressInside = true;
      e.stopPropagation();
    });
  }
  for (const type of ["mouseup", "pointerup", "touchend"]) {
    root.addEventListener(type, (e) => {
      if (pressInside) e.stopPropagation();
      // (mouseup comes last of the three for one press; a touch ends with touchend.)
      if (type !== "pointerup") pressInside = false;
    });
  }
  for (const type of ["click", "dblclick", "contextmenu", "wheel", "pointermove", "paste", "copy", "cut"]) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }
  window.addEventListener("blur", () => keysDown.clear());
  // The caret left the panel: a key that went down in it will come up somewhere else, which is
  // not the menu's to keep. A press that began in the menu and ends outside it is over, too.
  panel.addEventListener("focusout", (e) => {
    if (!panel.contains(e.relatedTarget)) keysDown.clear();
  });
  for (const type of ["mouseup", "touchend", "pointercancel"]) {
    window.addEventListener(
      type,
      (e) => {
        if (!root.contains(e.target)) pressInside = false;
      },
      true,
    );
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
  // The copy beside the "+" is a real button: a click would leave the keyboard's focus on it,
    // and the editor's keys would go nowhere. It is not given the focus at all.
  dock.addEventListener("mousedown", (e) => e.preventDefault());
  dock.addEventListener("click", (e) => {
    e.preventDefault();
    if (document.activeElement && dock.contains(document.activeElement)) document.activeElement.blur();
    setOpen(!open);
    if (open) input.focus({ preventScroll: true });
  });
  window.addEventListener("resize", () => {
    if (!shown) return;
    if (mode === "floating") {
      const b = button.getBoundingClientRect();
      place(b.left, b.top);
    }
    layout();
    if (open) fitPanel();
  });

  (document.body || document.documentElement).append(root);
  refresh();
  const timer = setInterval(refresh, 2000);
  // The editor's "+" moves with the window and comes and goes with its panels: follow it.
  const follow = setInterval(() => {
    if (shown && !document.hidden) layout();
  }, 300);

  return {
    root,
    open: () => setOpen(true),
    close: () => setOpen(false),
    refresh,
    /** "docked" beside the editor's own button, "floating", or "none" while hidden. */
    get mode() {
      return mode;
    },
    remove() {
      clearInterval(timer);
      clearInterval(follow);
      root.remove();
    },
  };
}
