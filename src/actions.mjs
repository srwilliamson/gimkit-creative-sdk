/**
 * High-level Gimkit Creative actions ("verbs"), UI mode.
 *
 * Every verb has two halves:
 *   steps(action)         → the primitive click recipe (for dry-run / docs)
 *   execute(page, action) → performs it by clicking through the editor
 *
 * This is the fallback driver. The default driver (src/direct/) sends the editor's own
 * messages instead of clicking; it is much faster and covers every device and option.
 *
 * Positions are screen coordinates in the editor viewport. Use the Layout
 * helper (layout.mjs) to convert grid rows/cols into coordinates.
 */
import { CONFIG, log, getViewport } from "./editor/config.mjs";
import {
  placeOneDevice,
  dismissDevicePanel,
  clickAt,
  prepareEditor,
} from "./editor/editor-actions.mjs";
import {
  configurePropertyDevice,
  configureButtonChannel,
  configureTriggerChannel,
  configureTextLabel,
  openDeviceForItem,
  openDeviceAt,
  readPropertyPanel,
  expectDevice,
  wrongDevicePanel,
} from "./editor/device-editor.mjs";
import { ensureBlockWorkspace, openBlocksTab, waitForBlocksList, countWorkspaceBlocks, buildProgramInWorkspace } from "./editor/block-code.mjs";
import { setDeviceOption } from "./editor/device-options.mjs";
import { parseProgram, formatProgram, estimateBlockCount, compileBlocks } from "./blocks.mjs";
import { allDevices, findDevice, findOptions, requireOption, coerceOptionValue, defaultOptions, defaultEvent, deviceTypeWords } from "./catalog.mjs";
import { LITERAL_OPTION_TYPES } from "./direct/editor.mjs";
// The whole module, not single names: this file only needs to know WHAT the direct driver
// can do (to say so in messages), and must keep loading whatever that list is called.
import * as directDriver from "./direct/actions.mjs";

/**
 * Every way to write a device type (lower-case) → its name in the editor. Built from the
 * catalog captured from the live editor (src/data/catalog.json): all 100 devices by name,
 * by id, and by a few short aliases.
 */
export const DEVICE_TYPES = deviceTypeWords();

const hasBlockCode = (d) => d.events.length > 0 || d.channelBlocks;

/** Device types that have block code (from the editor's own schema). */
export const BLOCK_DEVICES = new Set(allDevices().filter(hasBlockCode).map((d) => d.name));

/** Device types that have NO block code — `blocks` on them is an error. */
export const NO_BLOCKS_DEVICES = new Set(allDevices().filter((d) => !hasBlockCode(d)).map((d) => d.name));

export function normalizeDeviceType(type) {
  if (!type) return null;
  const key = String(type).trim().toLowerCase().replace(/\s+/g, " ");
  if (Object.hasOwn(DEVICE_TYPES, key)) return DEVICE_TYPES[key];
  const known = findDevice(key);
  if (known) return known.name;
  // Unknown type: Title Case it; validation reports it with suggestions.
  return key.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function isKnownDeviceType(type) {
  return !!findDevice(type);
}

/**
 * The options an action carries, as a list of { label, labelPattern?, key, value }.
 * They are written two ways: `place trigger "T" { Delay = 2 }` gives an object of
 * sidebar label → value; `trigger "T" on go hidden delay 2` gives a list with a ready
 * label pattern for each.
 */
export function optionList(options, raw = null, deviceType = null) {
  if (!options) return [];
  if (Array.isArray(options)) {
    return options.map((o) => ({ label: o.display || o.key || o.option || o.label, labelPattern: o.label, key: o.key || o.display || o.option || o.label, value: o.value }));
  }
  // The values given so far decide which of several same-named options is meant (a Property's
  // "Default Value" after "Property Type = Text" is the text one), as with the direct driver.
  const device = deviceType ? findDevice(deviceType) : null;
  const values = device ? { ...defaultOptions(device) } : null;
  return Object.entries(options).map(([label, value]) => {
    const typed = writtenValue(deviceType, label, value, raw, values);
    if (device) {
      try {
        const option = requireOption(device, label, values);
        values[option.key] = coerceOptionValue(device, option, typed);
      } catch {
        /* reported by the check */
      }
    }
    return { label, key: label, value: typed };
  });
}

/**
 * The value to type for an option written in a script. A text or colour box gets the words
 * exactly as written (Yes stays "Yes", 007 stays "007", 001122 is a colour) — the same rule
 * the direct driver follows. When the device type is not known, the label decides: only if
 * every Gimkit option with that label is a text or colour box.
 */
export function writtenValue(deviceType, label, value, raw, values = null) {
  if (!raw || typeof raw[label] !== "string") return value;
  const device = deviceType ? findDevice(deviceType) : null;
  if (device) {
    // The device is known: the one option this label means, given its other settings.
    try {
      return LITERAL_OPTION_TYPES.has(requireOption(device, label, values || defaultOptions(device)).type) ? raw[label] : value;
    } catch {
      return value;
    }
  }
  const kinds = new Set();
  for (const d of allDevices()) for (const o of findOptions(d, label)) kinds.add(o.type);
  return kinds.size && [...kinds].every((t) => LITERAL_OPTION_TYPES.has(t)) ? raw[label] : value;
}

/** A value as the script wrote it (No, 007), for a command's own line. */
const shownValue = (a, label, value) => (a.raw && typeof a.raw[label] === "string" ? a.raw[label] : JSON.stringify(value));
/** What the click driver will type or choose, for the plan: text as typed, yes/no as the word written, a number as it is. */
const typedValue = (a, label, value) => (typeof value === "string" ? value : typeof value === "boolean" ? shownValue(a, label, value) : String(value));

function optionSteps(a) {
  return optionList(a.options, a.raw, a.deviceType || KIND_TYPE[a.kind] || null).map((o) => `Option "${o.label}" → ${typedValue(a, o.label, o.value)} (find label, drive the control below it; a value already there is kept, otherwise reopen and read back)`);
}

/** The device type a configuring command sets up. */
const KIND_TYPE = { button: "Button", trigger: "Trigger", text: "Text", property: "Property" };

export function describeEvent(event) {
  if (!event) return `Open the device's existing block code (or create one with its default event)`;
  if (event.kind === "channel") return `Block code for event "When receiving on channel" → channel "${event.channel}" (select existing entry or create it)`;
  if (event.kind === "triggered") return `Block code for event "When triggered" (select existing entry or create it)`;
  return `Block code for event "${event.label}" (select existing entry or create it)`;
}

const stepsFor = {
  property: (a) => [
    `Click the Property device at (${a.x}, ${a.y}) → settings sidebar opens`,
    `Click "All Options" tab`,
    `Property Type dropdown → "${a.propertyType || "Number"}"`,
    `Property Scope dropdown → "${a.scope || "global"}"`,
    `Property Name combobox → type "${a.name}" → Tab`,
    a.default != null ? `Default Value box → type "${a.default}" → Tab (real blur = Gimkit saves)` : null,
    `Escape, then re-open the device and read the sidebar back to verify it persisted`,
  ].filter(Boolean),
  button: (a) => [
    `Click the Button device at (${a.x}, ${a.y}) → sidebar`,
    `Click "All Options"`,
    `Under "When button pressed, transmit on" → open channel combobox`,
    `Type "${a.channel}" → pick/create the option → Tab`,
    `Escape, re-open, verify the channel chip reads "${a.channel}"`,
    ...optionSteps(a),
  ],
  trigger: (a) => [
    `Click the Trigger device at (${a.x}, ${a.y}) → sidebar`,
    `Click "All Options"`,
    `Under "When receiving on channel" → open channel combobox`,
    `Type "${a.channel}" → pick/create the option → Tab`,
    `Escape, re-open, verify the channel chip reads "${a.channel}"`,
    ...optionSteps(a),
  ],
  option: (a) => [
    `Click the device at (${a.x}, ${a.y}) → sidebar → "All Options"`,
    // One step per setting: an options { } command carries several.
    ...(a.changes ? optionList(a.changes, a.raw, a.deviceType || null) : [{ label: a.display || a.label, value: writtenValue(a.deviceType || null, a.label, a.value, a.raw) }]).flatMap(({ label, value }) => [
      `Find the label matching "${label}" → nearest control below it (select / switch / input)`,
      `Set it to ${typedValue(a, label, value)} with real clicks/typing → Tab`,
    ]),
    `Escape, re-open, read the control back and compare (skipped when the value was already there)`,
  ],
  place: (a) => [
    `Click (${a.x}, ${a.y}) once — if a device sidebar opens, something is already there (skip placement)`,
    `Escape any open device panel`,
    `Press E (or click + top-right) → Add menu`,
    `Click "Devices" category`,
    `Type "${a.deviceType}" in the Devices search box`,
    `Click the "${a.deviceType}" tile`,
    `Click the map at (${a.x}, ${a.y}) → device placed`,
    `Escape, then click (${a.x}, ${a.y}) again to verify a device sidebar opens`,
    ...optionSteps(a),
  ],
  text: (a) => [
    `Click the Text device at (${a.x}, ${a.y}) → sidebar`,
    `Click "All Options"`,
    `Click the text content box → Ctrl+A, Delete → type "${a.text}" → Tab (real blur = Gimkit saves)`,
    `Escape, re-open, verify the content reads "${a.text}"`,
    ...optionSteps(a),
  ],
  blocks: (a) => {
    const prog = parseProgram(a.ast || a.program);
    return [
      `Click the device at (${a.x}, ${a.y}) → sidebar`,
      `Click "Blocks" tab → list of block codes`,
      describeEvent(uiBlockEvent(a).event),
      a.clear !== false ? `Remove the existing blocks` : `Keep existing blocks; new chain goes after them`,
      `Compile the program offline to Gimkit's block JSON (${prog.statements.length} statements → ${estimateBlockCount(prog)} blocks)`,
      `Load those blocks into the open workspace`,
      `Escape to close (Gimkit autosaves the workspace)`,
      ...formatProgram(prog).split("\n").map((l) => `    | ${l}`),
    ].filter(Boolean);
  },
  read: (a) => [`Click device at (${a.x}, ${a.y})`, `Read Property sidebar fields`, `Escape`],
  click: (a) => [`Mouse click at (${a.x}, ${a.y})`],
  press: (a) => [`Keyboard press "${a.key}"`],
  wait: (a) => [`Wait ${a.ms} ms`],
  screenshot: (a) => [`Save screenshot → build-output/${a.name || "screenshot"}.png`],
  prepare: () => [`Verify editor is in build mode (not playtest)`, `Click empty map area to focus the canvas`],
  note: (a) => [`# ${a.text}`],
};

/**
 * Human-readable primitive plan for one action: the click recipe (UI mode, the default
 * here) or the editor messages the direct driver sends (mode "direct").
 */
export function describeAction(action, { mode = "ui" } = {}) {
  if (mode === "direct") {
    const steps = typeof directDriver.describeDirect === "function" ? directDriver.describeDirect(action) : null;
    if (steps) return steps;
  }
  const f = stepsFor[action.kind];
  return f ? f(action) : [`(${action.kind} is only available with the direct driver)`];
}

function optionLabel(a) {
  if (!a.options || !a.options.length) return "";
  // A word that says it all (hidden, visible) is shown alone; the others with their value.
  return ` [${a.options.map((o) => (o.value === true || o.value === false || /^(hidden|visible)$/i.test(String(o.key)) ? o.key : `${o.key}=${JSON.stringify(o.value)}`)).join(", ")}]`;
}

/** Short one-line label for logs. */
/** " at (x,y)" when the action has a position; nothing for a command that only names its device. */
function whereLabel(a) {
  return Number.isFinite(a.x) && Number.isFinite(a.y) ? ` at ${a.world ? "world " : ""}(${a.x},${a.y})` : "";
}

/** "tiles (240,240) to (249,243)", "tile (5,5)", or nothing when no tile was given. */
function tilesLabel(a) {
  if (a.x1 == null || a.y1 == null) return "";
  const one = a.x2 == null || a.y2 == null || (a.x2 === a.x1 && a.y2 === a.y1);
  return one ? ` tile (${a.x1},${a.y1})` : ` tiles (${a.x1},${a.y1}) to (${a.x2},${a.y2})`;
}

export function labelAction(a) {
  switch (a.kind) {
    case "place":
      return `place ${a.deviceType}${a.name ? ` "${a.name}"` : ""}${whereLabel(a)}`;
    case "property":
      return `property "${a.name}" = ${a.default ?? 0} (${a.propertyType || "Number"}, ${a.scope || "global"})${whereLabel(a)}`;
    case "button":
      return `button${a.name ? ` "${a.name}"` : ""} transmits "${a.channel}"${optionLabel(a)}${whereLabel(a)}`;
    case "trigger":
      return `trigger${a.name ? ` "${a.name}"` : ""} receives "${a.channel}"${optionLabel(a)}${whereLabel(a)}`;
    case "text":
      return `text "${a.text}"${optionLabel(a)}${whereLabel(a)}`;
    case "terrain":
      if (a.clear) return `terrain clear${tilesLabel(a)}${a.layer != null ? ` layer ${a.layer}` : ""}`;
      return `terrain ${a.terrain ? `"${a.terrain}"` : "(no terrain named)"}${tilesLabel(a)}${a.wall ? " wall" : ""}${a.layer != null ? ` layer ${a.layer}` : ""}`;
    case "layout":
      if (a.fitRows != null) return `layout fit ${a.fitRows} rows x ${a.fitCols} columns`;
      return `layout${a.originX != null ? ` origin ${a.originX},${a.originY}` : ""}${a.gapX != null ? ` gap ${a.gapX},${a.gapY}` : ""}`;
    case "option":
      // The value as the script wrote it (No, 007, 001122); a value that came without words (an API call) as it is.
      if (a.changes) return `options "${a.name}" { ${Object.entries(a.changes).map(([k, v]) => `${k} = ${shownValue(a, k, v)}`).join("; ")} }`;
      return `option "${a.name}" [${a.label}] = ${shownValue(a, a.label, a.value)}${whereLabel(a)}`;
    case "blocks":
      return `blocks on${a.name ? ` "${a.name}"` : ""}${a.event ? ` ${a.event.kind === "channel" ? `on "${a.event.channel}"` : a.event.kind === "triggered" ? "when triggered" : `when "${a.event.label}"`}` : ""}${whereLabel(a)} — ${parseProgram(a.ast || a.program).statements.length} statements${a.clear === false ? " (append)" : ""}`;
    case "read":
      return `read ${a.name ? `"${a.name}"` : "device"}${whereLabel(a)}`;
    case "wire":
      return `wire "${a.from}"${a.fromConnection ? ` (${a.fromConnection})` : ""} → "${a.to}"${a.toConnection ? ` (${a.toConnection})` : ""}`;
    case "unwire":
      return `unwire "${a.from}"${a.fromConnection ? ` (${a.fromConnection})` : ""} → "${a.to}"${a.toConnection ? ` (${a.toConnection})` : ""}`;
    case "remove":
      return `remove ${a.name ? `"${a.name}"` : `device${whereLabel(a)}`}`;
    case "click":
      return `click (${a.x},${a.y})`;
    case "press":
      return `press ${a.key}`;
    case "wait":
      return `wait ${a.ms}ms`;
    case "screenshot":
      return `screenshot ${a.name || "screenshot"}`;
    case "prepare":
      return `prepare editor`;
    case "note":
      return `# ${a.text}`;
    case "validate":
    case "run":
      return a.kind;
    default:
      // An action kind this table does not know: its own words if it came from a script.
      return a.source ? String(a.source) : `${a.kind || "unknown"} command`;
  }
}

// ---------------------------------------------------------------- executors
/** How the device of each command is opened: "property" expects a Property panel, the others take any device panel. */
const OPENS_AS = { property: "property", button: "button", trigger: "trigger", text: "text", blocks: "trigger", read: "property", option: "trigger" };

function itemFor(a) {
  // Shape expected by the device-editor primitives.
  return {
    type: OPENS_AS[a.kind] || "property",
    name: a.name || a.text || undefined,
    label: a.text,
    configureAt: { x: a.x, y: a.y },
    placeAt: { x: a.x, y: a.y },
  };
}

/**
 * True when clicking (x,y) opens any device sidebar. Leaves the panel closed — unless
 * `keepOpen` is set and a panel did open: then it stays open for the options that follow
 * (it is a freshly opened panel nothing was written into; see setDeviceOption).
 */
export async function deviceExistsAt(page, x, y, { keepOpen = false } = {}) {
  // openDeviceAt closes whatever is open before it clicks.
  const opened = await openDeviceAt(page, x, y, { anyDevice: true });
  if (!(keepOpen && opened)) await dismissDevicePanel(page);
  return opened;
}

/**
 * What went wrong with one option, in words. The short code stays first (logs and the
 * runner's "do not retry" list look for it); the labels the panel does have help spot a typo.
 */
export function optionProblem(r, label) {
  const seen = r.labels && r.labels.length ? ` (labels seen: ${r.labels.slice(0, 12).join(" | ")})` : "";
  if (r.reason === "label-not-found") {
    return `label-not-found: this device's panel shows no option called "${label}"${seen} — write the label as the panel shows it, or use the direct driver (run without --ui), which knows every option of every device`;
  }
  if (r.reason === "no-control-below-label") return `no-control-below-label: found "${label}" in the panel but no box, switch or dropdown under it${seen}`;
  return `${r.reason}${seen}`;
}

/** The options an action sets on its device, as a list (see optionList). */
const optionsOf = (a) => optionList(a.options, a.raw, a.deviceType || KIND_TYPE[a.kind] || null);

/**
 * Apply `a.options` one by one; stop at the first failure. Works for both ways options are
 * written (see optionList). The device is opened as "any device", not as a Property.
 *
 * `panelOpen`: the step before left the device's panel open, freshly opened and untouched.
 * Each option likewise hands the panel of its re-check on to the next one, so the same device
 * is not closed and opened again between two settings (see setDeviceOption).
 */
async function applyOptions(page, a, { panelOpen = false } = {}) {
  const applied = [];
  const item = itemFor(a.kind in OPENS_AS ? a : { ...a, kind: "option" });
  const list = optionsOf(a);
  let open = panelOpen;
  if (open && !list.length) await dismissDevicePanel(page); // nothing to hand it to
  for (let i = 0; i < list.length; i += 1) {
    const o = list[i];
    const r = await setDeviceOption(page, item, { label: o.label, labelPattern: o.labelPattern, value: o.value }, { panelOpen: open, keepOpen: i < list.length - 1 });
    open = !!r.open;
    applied.push({ key: o.key, ok: r.ok, read: r.read, label: r.label });
    if (!r.ok) return { ok: false, detail: `option-${o.key}:${optionProblem(r, o.label)}`, options: applied };
  }
  return { ok: true, options: applied };
}

const executors = {
  async prepare(page) {
    const r = await prepareEditor(page);
    await dismissDevicePanel(page);
    return { ok: !!(r?.ok || r?.state?.canPlace), state: r?.state };
  },

  async place(page, a) {
    // Options follow: the panel the check opens is handed on to them instead of being closed and opened again.
    const keepOpen = optionsOf(a).length > 0;
    // Placing on top of an existing device is a common re-run mistake: detect it first.
    const already = await deviceExistsAt(page, a.x, a.y, { keepOpen });
    const warnings = already ? [`a device is already at (${a.x},${a.y}); clicks cannot tell whether it is a ${a.deviceType} — the direct driver checks this`] : [];
    if (!already) {
      const picked = await placeOneDevice(page, a.deviceType, a.x, a.y);
      if (!picked) return { ok: false, detail: `device-type-not-found:${a.deviceType}` };
      await page.waitForTimeout(300);
      const present = await deviceExistsAt(page, a.x, a.y, { keepOpen });
      if (!present) return { ok: false, x: a.x, y: a.y, detail: "placed-but-not-found-at-position" };
    }
    // The options are set either way. A re-run used to report "already-present" and skip
    // them, so options that failed the first time were never set at all.
    const o = await applyOptions(page, a, { panelOpen: keepOpen });
    const where = already ? "the device was already there" : "placed";
    if (!o.ok) return { ok: false, x: a.x, y: a.y, detail: `${where}, but ${o.detail}`, options: o.options, warnings };
    return { ok: true, x: a.x, y: a.y, detail: already ? "already-present" : null, ...(o.options.length ? { options: o.options } : {}), ...(warnings.length ? { warnings } : {}) };
  },

  async property(page, a) {
    const r = await configurePropertyDevice(page, itemFor(a), a.default ?? 0, {
      propertyType: a.propertyType || "Number",
      scope: a.scope || "global",
    });
    return { ok: !!r.ok, detail: r.reason || null, panel: r.panel };
  },

  async button(page, a) {
    const r = await configureButtonChannel(page, itemFor(a), a.channel, { keepOpen: optionsOf(a).length > 0 });
    if (!r.ok) return { ok: false, detail: r.reason || null, read: r.read };
    const o = await applyOptions(page, a, { panelOpen: !!r.open });
    return { ok: o.ok, detail: o.detail || null, read: r.read, options: o.options };
  },

  async trigger(page, a) {
    const r = await configureTriggerChannel(page, itemFor(a), a.channel, { keepOpen: optionsOf(a).length > 0 });
    if (!r.ok) return { ok: false, detail: r.reason || null, read: r.read };
    const o = await applyOptions(page, a, { panelOpen: !!r.open });
    return { ok: o.ok, detail: o.detail || null, read: r.read, options: o.options };
  },

  async text(page, a) {
    const r = await configureTextLabel(page, itemFor(a), a.text, { keepOpen: optionsOf(a).length > 0 });
    if (!r.ok) return { ok: false, detail: r.reason || null, read: r.read };
    const o = await applyOptions(page, a, { panelOpen: !!r.open });
    return { ok: o.ok, detail: o.detail || null, read: r.read, options: o.options };
  },

  async option(page, a) {
    if (a.changes) {
      const done = [];
      const changes = optionList(a.changes, a.raw, a.deviceType || null);
      let open = false; // the panel of one setting's re-check is handed on to the next (see setDeviceOption)
      for (let i = 0; i < changes.length; i += 1) {
        const { label, value } = changes[i];
        const r = await setDeviceOption(page, itemFor(a), { label, value }, { panelOpen: open, keepOpen: i < changes.length - 1 });
        open = !!r.open;
        done.push(`${r.label || label} = ${r.read}`);
        if (!r.ok) return { ok: false, detail: `${label}: ${optionProblem(r, label)}`, read: done.join("; ") };
      }
      return { ok: true, read: done.join("; ") };
    }
    const r = await setDeviceOption(page, itemFor(a), { label: a.label, value: writtenValue(a.deviceType || null, a.label, a.value, a.raw) });
    return { ok: !!r.ok, detail: r.ok ? null : optionProblem(r, a.label), read: r.read, label: r.label };
  },

  async blocks(page, a) {
    const { event, warnings } = uiBlockEvent(a);
    const opened = await openDeviceForItem(page, itemFor(a));
    if (!opened.ok) return { ok: false, detail: `open-failed:${opened.method}` };
    if (!(await openBlocksTab(page))) {
      await dismissDevicePanel(page);
      return { ok: false, detail: "no-blocks-tab: this device shows no Blocks tab — it has no block code (put the code on a Trigger), or another device answered at this position" };
    }
    // (A fixed 500 ms stood here.) On as soon as the list of block codes is there and holds still.
    await waitForBlocksList(page, 500);
    const ws = await ensureBlockWorkspace(page, { event, deviceName: a.name });
    if (!ws.ok) {
      await dismissDevicePanel(page);
      return { ok: false, detail: blockWorkspaceProblem(ws, event), seen: ws.seen };
    }
    const before = await countWorkspaceBlocks(page);
    // Compiled offline to exactly the blocks Gimkit runs; the page only loads the result.
    const compiled = compileBlocks(typeof a.ast === "object" && a.ast ? a.ast : parseProgram(a.program, { lint: false }), { device: a.deviceType || null, propTypes: a.propTypes || null });
    const res = await buildProgramInWorkspace(page, compiled, { clear: a.clear !== false });
    await page.waitForTimeout(400);
    const after = await countWorkspaceBlocks(page);
    await dismissDevicePanel(page);
    const base = { built: res.built, expected: res.expected, blocksBefore: before, blocksAfter: after, workspace: ws.method, ...(warnings.length ? { warnings } : {}) };
    if (!res.ok) return { ok: false, detail: res.reason, errors: res.errors, ...base };
    return { ok: true, ...base };
  },

  async read(page, a) {
    // By clicking, only a Property's panel can be read back (its name, type, default, scope).
    const notProperty = `no Property opened at (${a.x},${a.y}) — the click driver can only read Property devices; the direct driver (run without --ui) reads any device`;
    if (!(await openDeviceAt(page, a.x, a.y))) return { ok: false, detail: `no-panel: ${notProperty}` };
    const panel = await readPropertyPanel(page);
    await dismissDevicePanel(page);
    return panel.ok ? { ok: true, panel } : { ok: false, detail: `no-panel: ${notProperty}`, panel };
  },

  async click(page, a) {
    await clickAt(page, a.x, a.y);
    return { ok: true };
  },

  async press(page, a) {
    await page.keyboard.press(a.key);
    await page.waitForTimeout(200);
    return { ok: true };
  },

  async wait(page, a) {
    await page.waitForTimeout(a.ms);
    return { ok: true };
  },

  async screenshot(page, a) {
    const fs = await import("fs");
    fs.mkdirSync(CONFIG.outputDir, { recursive: true });
    const file = `${CONFIG.outputDir}/${a.name || "screenshot"}.png`;
    await page.screenshot({ path: file });
    return { ok: true, file };
  },

  async note() {
    return { ok: true };
  },
};

/**
 * A Trigger's block code runs "when triggered", so `blocks "T" on go { … }` on a Trigger
 * means "the channel that triggers it": the block code to open is "When triggered", and
 * there is no "When receiving on channel" card to look for. Only decided when the device
 * type is known (the script placed it); otherwise the event is used as written.
 *
 * Returns { event, warnings }.
 */
export function uiBlockEvent(a) {
  const event = a.event || null;
  const spec = a.deviceType ? findDevice(a.deviceType) : null;
  // No event named, on a device that has an event of its own AND other block codes (an Item
  // Granter: "When item granted", a wire pulse, channels): the device's own event is meant, as with
  // the direct driver — not whichever block code happens to be there. A device with one kind of
  // block code only (a Trigger) keeps the plain path: open the one it has, or create it.
  if (!event && spec && (spec.channelBlocks || spec.events.length > 1)) {
    const own = defaultEvent(spec);
    if (own) return { event: own.type === "WHEN_TRIGGERED" ? { kind: "triggered" } : { kind: "custom", label: own.name.replace(/\.+$/, "") }, warnings: [] };
  }
  if (!event || event.kind !== "channel" || !spec || spec.channelBlocks) return { event, warnings: [] };
  const triggered = (spec.events || []).some((e) => e.type === "WHEN_TRIGGERED");
  const receives = (spec.options || []).some((o) => o.key === "triggerWhenReceivingOnChannel");
  if (!triggered || !receives) return { event, warnings: [] };
  return {
    event: { kind: "triggered" },
    warnings: [`a ${spec.name}'s block code runs when the ${spec.name} is triggered — make sure "${a.name || spec.name}" receives channel "${event.channel}" (clicks do not check this; the direct driver does)`],
  };
}

/** Why no block-code editor could be opened, in words. Keeps the short code first (logs and retries look for it). */
function blockWorkspaceProblem(ws, event) {
  const code = `${ws.reason || "no-block-workspace"}:${ws.method}`;
  if (ws.reason === "wrong-block-code") {
    return `${code} — the block code that opened is for channel "${ws.shows}", not "${event && event.channel}"; it was closed and nothing was changed`;
  }
  const what = !event ? "a block code" : event.kind === "channel" ? `a block code for channel "${event.channel}"` : event.kind === "triggered" ? 'the "When triggered" block code' : `the "${event.label}" block code`;
  return `${code} — could not open or create ${what} on this device ("gkc probe --at <position>" lists what its Blocks tab offers)`;
}

/** Verbs the click driver has a recipe for. */
export const UI_KINDS = Object.keys(executors);

/**
 * Verbs only the direct driver can do: everything it knows that has no click recipe here
 * (wires, removing a device — there is no reliable way to click those).
 */
export const DIRECT_ONLY = new Set(["wire", "unwire", "remove", ...(Array.isArray(directDriver.DIRECT_KINDS) ? directDriver.DIRECT_KINDS : [])].filter((kind) => !(kind in executors)));

const USE_DIRECT = "needs the direct driver — run without --ui (and without GKC_MODE=ui)";
const WHY_DIRECT = {
  wire: "wires cannot be drawn reliably by clicking",
  unwire: "wires cannot be removed reliably by clicking",
  remove: "a device cannot be deleted reliably by clicking",
};
/** Commands that click a device, so they need to know where it is on screen. */
const NEEDS_SPOT = new Set(["place", "property", "button", "trigger", "text", "blocks", "read", "option"]);
/** Names that mean the map's own options (same words the direct driver accepts). */
const MAP_NAMES = new Set(["map", "map options", "mapoptions", "map settings"]);

/**
 * Why the click driver cannot do this action, in words — or null when it can.
 * Whenever the answer is "use the other driver" the text contains "needs the direct driver"
 * (the runner does not retry those).
 */
/** The label of the first colour option a command sets (by Gimkit's tables), or null. */
function colourOption(a) {
  const labels = a.changes ? Object.keys(a.changes) : a.kind === "option" && a.label ? [a.label] : optionList(a.options).map((o) => o.label);
  const device = a.deviceType || KIND_TYPE[a.kind] || null;
  const spec = device ? findDevice(device) : null;
  for (const label of labels) {
    const kinds = new Set();
    for (const d of spec ? [spec] : allDevices()) for (const o of findOptions(d, label)) kinds.add(o.type);
    if (kinds.size && [...kinds].every((t) => t === "color")) return label;
  }
  return null;
}

export function uiSupport(action) {
  const a = action || {};
  if (DIRECT_ONLY.has(a.kind)) return `"${a.kind}" ${USE_DIRECT} — ${WHY_DIRECT[a.kind] || "there is no way to do it by clicking"}`;
  if (!(a.kind in executors)) return `"${a.kind}" is not a command the click driver knows — it can do: ${UI_KINDS.join(", ")}`;
  if (!NEEDS_SPOT.has(a.kind)) return null;
  const hasSpot = Number.isFinite(a.x) && Number.isFinite(a.y);
  if (a.kind === "option" && !hasSpot && MAP_NAMES.has(String(a.name || "").trim().toLowerCase())) {
    return `map options ${USE_DIRECT} — the map's own options are not a device that can be clicked`;
  }
  // Measured live: a colour is set with Gimkit's colour picker, not typed into a box — clicking
  // cannot set it (the nearest box under the label is another setting).
  const colour = colourOption(a);
  if (colour) return `the colour option "${colour}" ${USE_DIRECT} — a colour is picked in Gimkit's colour picker, which cannot be driven by clicks`;
  if (a.world) return `"at world X,Y" ${USE_DIRECT}, or give a screen position (at r#c# or at x,y)`;
  if (!hasSpot) {
    return `${a.kind}${a.name ? ` "${a.name}"` : ""} has no screen position — the click driver finds a device by where it is: add "at r#c#" or "at x,y", or place it earlier in the same script (the direct driver finds devices by name)`;
  }
  return null;
}

/** Execute one action against a live page by clicking. Never throws; returns { ok, ... }. */
/** Kinds of action that open a device which is already there, and so can check that it is the right kind. */
const OPENS_EXISTING = new Set(["button", "trigger", "text", "property", "option", "blocks"]);

export async function executeAction(page, action) {
  const problem = uiSupport(action);
  if (problem) return { ok: false, detail: problem };
  // Which kind of device the clicks of this action mean, when that is known: a panel of another
  // kind that answers at the same spot is turned away instead of being set up by mistake.
  const type = OPENS_EXISTING.has(action.kind) ? action.deviceType || KIND_TYPE[action.kind] || null : null;
  const device = type ? findDevice(type) : null;
  expectDevice(device ? device.name : null, device ? device.options.map((o) => o.label) : null);
  try {
    const r = await executors[action.kind](page, action);
    const wrong = wrongDevicePanel();
    if (r && !r.ok && wrong) {
      return {
        ...r,
        detail: `wrong-device: the panel that opens at (${wrong.at.x},${wrong.at.y}) shows ${wrong.shows.map((h) => `"${h}"`).join(", ")} — those are not a ${wrong.name}'s settings, so another device answers the click there. Move the two devices apart, or run without --ui: the direct driver does not go by clicks`,
      };
    }
    return r;
  } catch (err) {
    log(`  action error (${action.kind}): ${err.message}`);
    return { ok: false, detail: err.message };
  } finally {
    expectDevice(null);
  }
}

export { getViewport };
