/**
 * Direct executors: run SDK actions (place / property / button / trigger / text / option /
 * blocks / wire / remove / read …) through the DirectEditor — one or two editor messages
 * each, confirmed in the editor's own state — instead of clicking through the UI.
 *
 * A DirectRun holds what one run knows: which device each script name refers to, the
 * camera used to turn the script's screen positions into map coordinates, and the
 * property types declared by the script (for typing block code).
 */
import { requireDevice, findDevice as catalogDevice, displayOptionValue, optionsOfKind, optionHidden, defaultOptions, requireOption, coerceOptionValue } from "../catalog.mjs";
import { compileProgram, appendWorkspace, describeWorkspace, catalogBlockCap } from "../blockjson.mjs";
import { parseProgram, retypeProgram } from "../blocks.mjs";
import { newPropTypeState, stepPropTypes, resolvePropTypes } from "../proptypes.mjs";
import { DirectError, resolveWireEnds, newDeviceId, LITERAL_OPTION_TYPES } from "./editor.mjs";

/** How far (map pixels) from a script position a device may sit and still be "the device there". */
export const POSITION_TOLERANCE = 48;
/** Gimkit's device name limit. */
export const NAME_LIMIT = 64;

const KIND_TYPE = { property: "property", button: "button", trigger: "trigger", text: "textBillboard" };
const VALUE_TYPE = { Number: "number", Text: "string", "True/False": "boolean" };
const VALUE_TYPE_NAME = { number: "Number", string: "Text", boolean: "True/False" };
const DEFAULT_KEY = { number: "defaultValueNumber", string: "defaultValueText", boolean: "defaultValueBoolean" };
const MAP_NAMES = new Set(["map", "map options", "mapoptions", "map settings"]);

const lower = (s) => String(s ?? "").trim().toLowerCase();
const typeName = (id) => (catalogDevice(id) || { name: id }).name;

export class DirectRun {
  /**
   * @param {import("./editor.mjs").DirectEditor} editor
   * @param {object} [opts]
   * @param {import("playwright").Page|null} [opts.page]  only needed for click / press / screenshot
   * @param {string} [opts.outputDir]
   */
  constructor(editor, { page = null, outputDir = null } = {}) {
    this.editor = editor;
    this.page = page;
    this.outputDir = outputDir;
    this.ids = new Map(); // script name (lower) → device id
    this.camera = null;
    this.cameraAt = 0;
    this.cameraFrozen = false;
    this.propState = newPropTypeState(); // what the commands that ran said about property types (src/proptypes.mjs)
    this.rehearsal = false; // the editor is a stand-in: nothing on a page can be clicked or pictured
    this.memos = new WeakMap(); // action → what its first try decided (see memo)
  }

  /**
   * What an earlier try of this same action decided: the id of the device it places, the block
   * JSON it stores. The runner tries an action again when the editor did not confirm it in
   * time — and the first try may have arrived after all. Repeating exactly what the first try
   * sent means a retry can never do the thing twice.
   */
  memo(action) {
    let m = this.memos.get(action);
    if (!m) {
      m = {};
      this.memos.set(action, m);
    }
    return m;
  }

  /** The id of the device a placing action makes: chosen once, however often the action is tried. */
  deviceIdFor(action) {
    const m = this.memo(action);
    if (!m.deviceId) m.deviceId = newDeviceId(this.editor.random);
    return m.deviceId;
  }

  /** The camera that maps script screen positions onto the map. Frozen for the length of a run. */
  async getCamera() {
    if (!this.camera || (!this.cameraFrozen && Date.now() - this.cameraAt > 1500)) {
      this.camera = await this.editor.camera();
      this.cameraAt = Date.now();
    }
    return this.camera;
  }

  async freezeCamera() {
    this.camera = await this.editor.camera();
    this.cameraAt = Date.now();
    this.cameraFrozen = true;
    return this.camera;
  }

  unfreezeCamera() {
    this.cameraFrozen = false;
  }

  /** Map coordinates for an action's position (screen pixels unless `a.world`). Null without one. */
  async worldOf(a) {
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) return null;
    if (a.world) return { x: Math.round(a.x), y: Math.round(a.y) };
    const cam = await this.getCamera();
    return { x: Math.round(cam.x + a.x / cam.zoom), y: Math.round(cam.y + a.y / cam.zoom) };
  }

  remember(name, id) {
    if (name) this.ids.set(lower(name), id);
  }

  /** Forget every name of a device that is gone. */
  forget(id) {
    for (const [name, known] of [...this.ids]) if (known === id) this.ids.delete(name);
  }

  /** The devices of one type (all types when null) within reach of a map position, nearest first. */
  async devicesAt(pos, type = null) {
    if (!pos) return [];
    return (await this.editor.devices())
      .filter((d) => !type || d.type === type)
      .map((d) => ({ d, dist: Math.hypot(d.x - pos.x, d.y - pos.y) }))
      .filter((x) => x.dist <= POSITION_TOLERANCE)
      .sort((p, q) => p.dist - q.dist)
      .map((x) => x.d);
  }

  /**
   * The device a command means. A command that names its device means the device with that
   * name: one this run already resolved under it, else a device with that name in the map,
   * else (properties / texts) the device holding that property name / text. It never means
   * some other device that happens to sit at the command's position. Only a command without
   * a name is looked up by where it points.
   * `type` (a device type id) narrows every step. Throws when the name is ambiguous.
   */
  async find(a, { type = null, name = a.name } = {}) {
    const all = await this.editor.devices();
    const ofType = type ? all.filter((d) => d.type === type) : all;
    const pos = await this.worldOf(a);
    const nearest = (list) => {
      if (!pos || !list.length) return null;
      let best = null;
      for (const d of list) {
        const dist = Math.hypot(d.x - pos.x, d.y - pos.y);
        if (!best || dist < best.dist) best = { d, dist };
      }
      return best;
    };
    const pick = (list, what) => {
      if (list.length <= 1) return list[0] || null;
      const near = nearest(list);
      if (near && near.dist <= POSITION_TOLERANCE) return near.d;
      throw new DirectError(`${list.length} devices ${what} — give each a different name, or add "at <position>" to say which one`);
    };
    if (name) {
      const named = ofType.filter((d) => lower(d.name) === lower(name));
      const known = this.ids.get(lower(name));
      if (known) {
        // (A device reached earlier through the property it holds or the words it shows does not
        // take the name away from a device that is CALLED that — as the check reads it.)
        const d = ofType.find((x) => x.id === known);
        if (d && (lower(d.name) === lower(name) || !named.length)) return d;
      }
      const byName = pick(named, `are named "${name}"`);
      if (byName) return byName;
      if (!type || type === "property") {
        const byProp = pick(all.filter((d) => d.type === "property" && d.options.propertyName === name), `hold the property "${name}"`);
        if (byProp) return byProp;
      }
      if (!type || type === "textBillboard") {
        const byText = pick(all.filter((d) => d.type === "textBillboard" && d.options.text === name), `show the text "${name}"`);
        if (byText) return byText;
      }
      return null;
    }
    const near = nearest(ofType);
    if (near && near.dist <= POSITION_TOLERANCE) return near.d;
    return null;
  }

  async need(a, opts = {}) {
    const d = await this.find(a, opts);
    if (d) return d;
    const what = opts.type ? typeName(opts.type) : "device";
    const name = opts.name ?? a.name;
    throw new DirectError(`No ${what}${name ? ` named "${name}"` : Number.isFinite(a.x) ? ` at (${a.x},${a.y})` : ""} on the map — place it first`);
  }

  /**
   * The map's own Property devices: { types: property name → type, devices: the names a command
   * can call each device by (its own name, the property it holds) → that property }.
   */
  async mapProperties() {
    const types = new Map();
    const devices = new Map();
    const names = new Set(); // the keys of `devices` that are a device's own name
    for (const d of await this.editor.devices()) {
      if (d.type !== "property" || !d.options.propertyName) continue;
      types.set(d.options.propertyName, VALUE_TYPE_NAME[d.options.valueType] || "Number");
      devices.set(d.options.propertyName, d.options.propertyName);
      if (d.name) {
        devices.set(d.name, d.options.propertyName);
        names.add(d.name);
      }
    }
    return { types, devices, names };
  }

  /**
   * Property types for block code that no check has typed: what the commands of this session
   * said, over what the map holds now (src/proptypes.mjs).
   */
  async knownPropTypes() {
    return resolvePropTypes(this.propState, (await this.mapProperties()).types);
  }
}

/** Script option entries ([{ key, option, display, value }] or { label: value }) → { labelOrKey: value }. */
function optionChanges(options) {
  if (!options) return {};
  if (!Array.isArray(options)) return { ...options };
  const out = {};
  for (const o of options) out[o.option || o.display || o.label || o.key] = o.value;
  return out;
}

function showValues(device, values) {
  return Object.entries(values).map(([key, value]) => {
    const option = device.options.find((o) => o.key === key);
    return `${option ? option.label : key} = ${option ? displayOptionValue(option, value) : JSON.stringify(value)}`;
  });
}

/** Give a device its script name when it has none yet (so later runs find it by name). */
function nameFor(device, name) {
  if (!name || device.name) return undefined;
  return String(name).slice(0, NAME_LIMIT);
}

/** True when the command itself says where the device is (`at …`), not just a remembered spot. */
const saysWhere = (a) => a.at !== undefined && a.at !== null && a.at !== "" && Number.isFinite(a.x) && Number.isFinite(a.y);

/** The name a device answers to: its own, or for a Property the property it holds. */
/**
 * What a read found, in lines a person can read: the device, every setting that is not at
 * Gimkit's default, and its block codes.
 */
function describeRead(spec, d, panel) {
  const defaults = defaultOptions(spec);
  const changed = [];
  let same = 0;
  const byLabel = new Map();
  for (const o of spec.options) byLabel.set(o.label, [...(byLabel.get(o.label) || []), o]);
  for (const [label, value] of Object.entries(panel.options)) {
    const base = label.replace(/ \(\d+\)$/, "");
    const twins = byLabel.get(base) || [];
    const o = twins.find((t) => !optionHidden(t, d.options)) || twins[0];
    // (A stepped number comes back from the editor as plain floating point: 0.7 at step 0.1 is
    // stored as 0.7000000000000001. That is the same setting.)
    const alike = (x, y) => (typeof x === "number" && typeof y === "number" ? Math.abs(x - y) < 1e-9 : JSON.stringify(x) === JSON.stringify(y));
    const atDefault = o && alike(d.options[o.key], defaults[o.key]);
    if (atDefault) same += 1;
    else changed.push(`  ${label} = ${value === "" ? '""' : value}`);
  }
  const lines = [`${spec.name}${d.name ? ` "${d.name}"` : ""} at world (${Math.round(d.x)}, ${Math.round(d.y)})`, ...changed];
  if (same) lines.push(`  (${changed.length ? `${same} other setting${same === 1 ? " is" : "s are"}` : `all ${same} settings are`} as Gimkit starts them — "gkc device ${spec.name.toLowerCase()}" lists them)`);
  for (const g of panel.blocks) lines.push(`  block code ${/^on /.test(g.event) ? `${g.event}` : `(${eventLabel(spec, g.event)})`}: ${g.pieces} block${g.pieces === 1 ? "" : "s"}`);
  if (!panel.blocks.length && (spec.events.length || spec.channelBlocks)) lines.push("  no block code");
  return lines;
}

/** The words Gimkit shows for a block event type ("WHEN_TRIGGERED" → "When triggered"). */
function eventLabel(spec, type) {
  const ev = spec.events.find((e) => e.type === type);
  return ev ? ev.name.replace(/\.\.\.$/, "") : String(type);
}

const answersTo = (d) => d.name || (d.type === "property" ? d.options.propertyName : "") || "";

/**
 * Configure the device a command means. When it is not on the map yet and the command
 * says where it goes (`property score = 0 at r0c1`), it is placed there first — unless
 * that spot already holds a device of this type: one without a name is taken over (it was
 * placed by hand or by clicks), one that answers to another name is an error.
 * `key` is the action as the runner holds it (a retry is recognised by it).
 */
async function configure(run, a, type, fixed, { name = a.name, find = null, key = a } = {}) {
  const spec = requireDevice(type);
  const changes = { ...fixed, ...optionChanges(a.options) };
  const memo = run.memo(key);
  let d = find ? await find() : await run.find(a, { type, name });
  if (!d) {
    if (!saysWhere(a)) {
      throw new DirectError(`No ${spec.name}${name ? ` named "${name}"` : ""} on the map — add "at <position>" to place it, or place it first`);
    }
    const pos = await run.worldOf(a);
    const [here] = await run.devicesAt(pos, type);
    const other = here && here.id !== memo.deviceId ? answersTo(here) : "";
    if (other) {
      throw new DirectError(`${spec.name} "${other}" is already at (${a.x},${a.y}) — ${name ? `"${name}"` : `this ${spec.name}`} needs a position of its own (to use that spot, remove "${other}" first)`);
    }
    d = here || null;
  }
  if (!d) {
    const pos = await run.worldOf(a);
    const { values, warnings } = run.editor.resolveOptions(type, changes, {}, a.raw);
    const made = await run.editor.placeDevice(type, { x: pos.x, y: pos.y, name: name ? String(name).slice(0, NAME_LIMIT) : "", options: values, id: run.deviceIdFor(key) });
    run.remember(name, made.id);
    return { ok: true, id: made.id, placed: true, changed: true, x: made.x, y: made.y, set: showValues(spec, values), detail: "placed", warnings };
  }
  // The device an earlier try of this very command placed (it arrived late): still "placed" by this command.
  const mine = memo.deviceId === d.id;
  const { values, warnings } = run.editor.resolveOptions(type, changes, d.options, a.raw);
  const r = await run.editor.updateDevice(d.id, { options: values, name: nameFor(d, name) });
  run.remember(name, d.id);
  if (mine) return { ok: true, id: d.id, placed: true, changed: true, x: d.x, y: d.y, set: showValues(spec, values), detail: "placed", warnings };
  return { ok: true, id: d.id, changed: r.changed, set: showValues(spec, values), detail: r.changed ? null : "already-set", warnings };
}

/**
 * The Text a text command means. A command that says where means the Text on that spot:
 * the one with this name or these words, else whichever Text is there (its words are
 * replaced) — so the same words at another position are another Text. A command that does
 * not say where finds the Text by its name, else by the words it shows.
 */
async function findText(run, a) {
  const type = "textBillboard";
  if (saysWhere(a)) {
    const here = await run.devicesAt(await run.worldOf(a), type);
    const mine = (d) => (a.name && lower(d.name) === lower(a.name)) || (a.text !== undefined && d.options.text === a.text);
    // The Text on that spot, or none: the same words at another position are another Text.
    // (A search for "the same sign somewhere else" was tried and taken out again: it changed
    // other signs that only shared a word or a name.)
    return here.find(mine) || here[0] || null;
  }
  return (await run.find(a, { type, name: a.name })) || (a.text !== a.name ? run.find(a, { type, name: a.text }) : null);
}

/** What a terrain command lacks, in words with the form to write — or null when it is complete. */
export function terrainIncomplete(a) {
  if (!a.clear && (typeof a.terrain !== "string" || !a.terrain.trim())) {
    return 'the name of the terrain is missing — write: terrain "Grass" 240,240 ("gkc catalog terrains" lists the names)';
  }
  if (a.x1 === undefined || a.x1 === null || a.y1 === undefined || a.y1 === null) {
    const form = a.clear ? "terrain clear 240,240" : `terrain "${a.terrain}" 240,240`;
    const code = a.clear ? "clearTerrain({ x: 240, y: 240 })" : `terrain("${a.terrain}", { x: 240, y: 240 })`;
    return `the position is missing — write the tile after it: ${form} (one tile) or ${form} to 249,243 (a box of tiles); in code: ${code}`;
  }
  return null;
}

/** What to say about an action kind no driver knows. */
export function unknownCommand(kind) {
  const known = ["layout", ...Object.keys(executors)].join(", ");
  return kind ? `"${kind}" is not a command — the commands are: ${known}` : `This command does not say what to do — the commands are: ${known}`;
}

/**
 * A stored value as the editor shows it. Gimkit keeps a number it rounded to a step as plain
 * floating point (0.6 comes back as 0.6000000000000001): shown as the step's own decimals.
 */
function displayStored(option, value) {
  if (typeof value === "number" && option.step) return displayOptionValue(option, Number(value.toFixed((String(option.step).split(".")[1] || "").length)));
  return displayOptionValue(option, value);
}

const executors = {
  async prepare(run) {
    const s = await run.editor.requireEditable();
    return { ok: true, state: { phase: s.phase, memory: s.memory, devices: s.counts.devices } };
  },

  async place(run, a) {
    const spec = requireDevice(a.deviceType);
    const pos = await run.worldOf(a);
    if (!pos) throw new DirectError(`place ${spec.name}: needs a position`);
    const name = a.name ? String(a.name) : "";
    if (name.length > NAME_LIMIT) throw new DirectError(`Device name "${name}" is ${name.length} characters; Gimkit allows ${NAME_LIMIT}`);
    const all = await run.editor.devices();
    const { values, warnings } = run.editor.resolveOptions(spec.id, optionChanges(a.options), {}, a.raw);
    // An earlier try of this very command reached the server after all: the device is placed.
    const landed = all.find((d) => d.id === run.memo(a).deviceId);
    if (landed) {
      run.remember(name, landed.id);
      return { ok: true, id: landed.id, x: landed.x, y: landed.y, warnings };
    }
    if (name) {
      const sameName = all.filter((d) => lower(d.name) === lower(name));
      const other = sameName.find((d) => d.type !== spec.id);
      if (other) throw new DirectError(`A ${typeName(other.type)} named "${name}" is already on the map — pick another name for this ${spec.name}`);
      if (sameName.length > 1) throw new DirectError(`${sameName.length} ${spec.name} devices are already named "${name}" — names must be unique to be scripted`);
      if (sameName.length === 1) {
        // Re-running a script: the device exists. Make sure it is where the script says.
        const d = sameName[0];
        const moved = Math.hypot(d.x - pos.x, d.y - pos.y) > 1;
        const r = await run.editor.updateDevice(d.id, { x: pos.x, y: pos.y, options: values });
        run.remember(name, d.id);
        if (moved && !a.world) {
          warnings.push(`"${name}" was already on the map and has been moved to this position. A position without "world" is a place in the editor window, so it lands elsewhere on the map when the view was scrolled since the last run — write "at world x,y" to keep a device where it is`);
        }
        return { ok: true, id: d.id, x: pos.x, y: pos.y, detail: moved ? "already-present (moved)" : r.changed ? "already-present (options updated)" : "already-present", warnings };
      }
    }
    const here = all.filter((d) => d.type === spec.id && Math.hypot(d.x - pos.x, d.y - pos.y) <= POSITION_TOLERANCE);
    if (here.length && !name) {
      const r = await run.editor.updateDevice(here[0].id, { options: values });
      return { ok: true, id: here[0].id, x: here[0].x, y: here[0].y, detail: r.changed ? "already-present (options updated)" : "already-present", warnings };
    }
    // A device of this type under another name on that very spot (within a pixel): two devices
    // on one spot cannot be told apart, and after a rename the old one would stay hidden underneath.
    const onSpot = name ? here.find((d) => d.name && lower(d.name) !== lower(name) && Math.hypot(d.x - pos.x, d.y - pos.y) <= 1) : null;
    if (onSpot) {
      throw new DirectError(`${spec.name} "${answersTo(onSpot)}" is already at (${a.x},${a.y}) — "${name}" needs a position of its own (to use that spot, remove "${answersTo(onSpot)}" first)`);
    }
    if (here.length && name && !here[0].name) {
      // An unnamed device of this type already sits here (placed by hand or an older run): adopt it.
      await run.editor.updateDevice(here[0].id, { name, options: values });
      run.remember(name, here[0].id);
      return { ok: true, id: here[0].id, x: here[0].x, y: here[0].y, detail: "already-present (named)", warnings };
    }
    const fresh = spec.id === "property" && name && values.propertyName === undefined ? { ...values, propertyName: name } : values;
    const d = await run.editor.placeDevice(spec.id, { x: pos.x, y: pos.y, name, options: fresh, id: run.deviceIdFor(a) });
    run.remember(name, d.id);
    return { ok: true, id: d.id, x: d.x, y: d.y, warnings };
  },

  async property(run, a) {
    const valueType = VALUE_TYPE[a.propertyType || "Number"];
    if (!valueType) throw new DirectError(`Unknown property type "${a.propertyType}" — use Number, Text or True/False`);
    const fixed = { propertyName: a.name, valueType, propertyType: a.scope || "global" };
    if (a.default !== undefined && a.default !== null) fixed[DEFAULT_KEY[valueType]] = a.default;
    return configure(run, a, "property", fixed);
  },

  button(run, a) {
    return configure(run, a, "button", a.channel === undefined || a.channel === null ? {} : { channel: a.channel });
  },

  trigger(run, a) {
    return configure(run, a, "trigger", a.channel === undefined || a.channel === null ? {} : { triggerWhenReceivingOnChannel: a.channel });
  },

  async text(run, a) {
    // A Text device is found by where the command says it is, else by its name or the text
    // it shows (see findText); with a position and no Text there yet, it is placed.
    const taken = a.name ? run.ids.get(lower(a.name)) : null;
    const r = await configure(run, { ...a, name: undefined }, "textBillboard", { text: a.text }, { name: a.name, key: a, find: () => findText(run, a) });
    // The text's content also works as a name while no other device already has it.
    if (taken && taken !== r.id) run.remember(a.name, taken);
    if (a.text && !run.ids.has(lower(a.text))) run.remember(a.text, r.id);
    return r;
  },

  async option(run, a) {
    const changes = a.changes || { [a.label]: a.value };
    let d = await run.find(a);
    if (!d && MAP_NAMES.has(lower(a.name))) d = await run.editor.mapOptionsDevice({ id: run.deviceIdFor(a) });
    if (!d) throw new DirectError(`No device${a.name ? ` named "${a.name}"` : Number.isFinite(a.x) ? ` at (${a.x},${a.y})` : ""} on the map — place it first`);
    const spec = requireDevice(d.type);
    const { values, warnings } = run.editor.resolveOptions(d.type, changes, d.options, a.raw);
    const r = await run.editor.updateDevice(d.id, { options: values });
    run.remember(a.name, d.id);
    const shown = showValues(spec, values);
    return { ok: true, id: d.id, changed: r.changed, set: shown, read: shown.join("; "), label: Object.keys(values).join(", "), detail: r.changed ? null : "already-set", warnings };
  },

  async blocks(run, a) {
    const d = await run.need(a);
    const spec = requireDevice(d.type);
    if (!spec.events.length && !spec.channelBlocks) {
      throw new DirectError(`A ${spec.name} has no block code in Gimkit Creative — put the code on a Trigger (runs when triggered) and have this device trigger it`);
    }
    const warnings = [];
    let event = a.event || null;
    // "on <channel>" for a device whose block code runs "when triggered" (a Trigger): the
    // code runs when the device is triggered, so the device must receive that channel.
    const receive = spec.options.find((o) => o.key === "triggerWhenReceivingOnChannel");
    if (event && event.kind === "channel" && !spec.channelBlocks && receive && spec.events.some((e) => e.type === "WHEN_TRIGGERED")) {
      const current = d.options.triggerWhenReceivingOnChannel || "";
      if (current && current !== event.channel) {
        throw new DirectError(`${spec.name} "${d.name || a.name}" is triggered by channel "${current}", so its block code cannot run on "${event.channel}" — a ${spec.name} has one block code ("when triggered"); use another ${spec.name} for "${event.channel}"`);
      }
      if (!current) {
        await run.editor.updateDevice(d.id, { options: { triggerWhenReceivingOnChannel: event.channel } });
        warnings.push(`${spec.name} "${d.name || a.name}" now receives "${event.channel}" (its block code runs when it is triggered)`);
      }
      event = { kind: "triggered" };
    }
    const existing = await run.editor.grids(d.id);
    let target;
    try {
      target = run.editor.resolveEvent(d.type, event);
    } catch (err) {
      // No event named, and this device type has no event of its own to mean (its block codes run
      // on channels): then the one block code it has is the one meant.
      if (event || existing.length !== 1) throw err;
      target = { triggerType: existing[0].triggerType, triggerValue: existing[0].triggerValue, label: "its existing block code" };
    }

    // The check types a script's block code with the whole script in view (a property may be
    // declared further down); a command that comes without that goes by what is known now.
    const propTypes = a.propTypes instanceof Map ? a.propTypes : await run.knownPropTypes();
    const program = retypeProgram(typeof a.ast === "object" && a.ast ? a.ast : parseProgram(a.program, { lint: false }), propTypes);
    const compiled = compileProgram(program, { device: d.type, propTypes });
    if (compiled.errors.length) throw new DirectError(compiled.errors.join("; "), { errors: compiled.errors });
    warnings.push(...compiled.warnings);

    const what = `block code of "${d.name || a.name || spec.name}" (${target.label})`;
    const { grid, created } = await run.editor.ensureCodeGrid(d.id, target, what);
    let json = compiled.json;
    let pieces = compiled.pieces;
    const memo = run.memo(a);
    if (a.clear === false) {
      // Appending twice adds the blocks twice, so what to store is worked out once. A retry (the
      // first save was not confirmed in time, but may have arrived) stores that same JSON again.
      const earlier = memo.append;
      if (earlier && earlier.gridId === grid.gridId && (grid.json === earlier.json || (grid.json || "") === earlier.base)) {
        ({ json, pieces } = earlier);
      } else {
        if (grid.json) {
          const merged = appendWorkspace(grid.json, compiled.workspace);
          json = JSON.stringify(merged);
          pieces = describeWorkspace(merged).pieces;
          const cap = catalogBlockCap();
          if (pieces > cap) throw new DirectError(`Appending makes ${pieces} blocks; Gimkit allows ${cap} per block code — split it across triggers`);
        }
        memo.append = { gridId: grid.gridId, base: grid.json || "", json, pieces };
      }
    }
    // When an earlier try already sent this save, finding it stored now is this command's doing.
    const sentBefore = memo.saving === json;
    if (grid.json !== json) memo.saving = json;
    const saved = await run.editor.setCodeGrid(d.id, grid.gridId, json, what);
    const changed = saved.changed || sentBefore;
    run.remember(a.name, d.id);
    return {
      ok: true,
      id: d.id,
      gridId: grid.gridId,
      event: target.label,
      built: compiled.pieces,
      expected: compiled.pieces,
      blocksAfter: pieces,
      created,
      changed,
      detail: changed ? `${pieces} blocks, ${target.label}` : "already-set",
      warnings,
    };
  },

  async wire(run, a) {
    const from = await run.need({ name: a.from, x: a.x, y: a.y, world: a.world }, { name: a.from });
    const to = await run.need({ name: a.to }, { name: a.to });
    const ends = resolveWireEnds(requireDevice(from.type), requireDevice(to.type), a.fromConnection, a.toConnection);
    const r = await run.editor.placeWire({ from: from.id, to: to.id, fromConnection: ends.out.id, toConnection: ends.inn.id });
    return {
      ok: true,
      id: r.wire.id,
      detail: `${ends.out.name} → ${ends.inn.name}${r.replaced ? ` (replaced ${r.replaced.out} → ${r.replaced.in})` : r.created ? "" : " (already wired)"}`,
      warnings: [
        ...(ends.assumed.length ? [`wire "${a.from}" → "${a.to}": uses ${ends.assumed.join(" and ")} — name the connection to choose another`] : []),
        ...(r.replaced ? [`wire "${a.from}" → "${a.to}": Gimkit keeps one wire from a device to another, so this replaced the wire ${r.replaced.out} → ${r.replaced.in}`] : []),
      ],
    };
  },

  async terrain(run, a) {
    const incomplete = terrainIncomplete(a);
    if (incomplete) throw new DirectError(incomplete[0].toUpperCase() + incomplete.slice(1));
    const box = { x1: a.x1, y1: a.y1, x2: a.x2 ?? a.x1, y2: a.y2 ?? a.y1 };
    if (a.clear) {
      const r = await run.editor.clearTerrain({ ...box, layer: a.layer ?? null });
      return { ok: true, detail: r.removed ? `${r.removed} tile(s) removed` : "no tiles there" };
    }
    const r = await run.editor.fillTerrain(a.terrain, { ...box, ...(a.layer !== undefined ? { layer: a.layer } : {}), wall: !!a.wall });
    return { ok: true, detail: r.placed ? `${r.placed} tile(s) placed${r.replaced ? ` (${r.replaced} replaced)` : ""}${r.unchanged ? `, ${r.unchanged} already there` : ""}` : "already there" };
  },

  async unwire(run, a) {
    const from = await run.need({ name: a.from }, { name: a.from });
    const to = await run.need({ name: a.to }, { name: a.to });
    // Gimkit keeps one wire from a device to another.
    let wires = (await run.editor.wires()).filter((w) => w.startDevice === from.id && w.endDevice === to.id);
    if (a.fromConnection || a.toConnection) {
      // The command names the wire's connections: only a wire that has them is removed.
      const fromSpec = requireDevice(from.type);
      const toSpec = requireDevice(to.type);
      let ends;
      try {
        ends = resolveWireEnds(fromSpec, toSpec, a.fromConnection, a.toConnection);
      } catch (err) {
        throw new DirectError(err.message.replace(/^wire: /, "unwire: "));
      }
      const fits = (w) => (!a.fromConnection || (w.startConnection ?? undefined) === ends.out.id) && (!a.toConnection || (w.endConnection ?? undefined) === ends.inn.id);
      const others = wires.filter((w) => !fits(w));
      wires = wires.filter(fits);
      if (!wires.length && others.length) {
        const nameOf = (list, id) => (id === undefined || id === null ? "Wire Repeater" : (list.find((c) => c.id === id) || { name: id }).name);
        const has = others.map((w) => `"${nameOf(fromSpec.wires.out, w.startConnection)}" → "${nameOf(toSpec.wires.in, w.endConnection)}"`).join(" and ");
        const asked = [a.fromConnection ? `"${ends.out.name}"` : "any output", a.toConnection ? `"${ends.inn.name}"` : "any input"].join(" → ");
        throw new DirectError(`unwire: the wire from "${a.from}" to "${a.to}" connects ${has}, not ${asked}, so nothing was removed — name those connections, or write unwire "${a.from}" -> "${a.to}" to remove the wire whatever it connects`);
      }
    }
    for (const w of wires) await run.editor.removeWire(w.id);
    return { ok: true, detail: wires.length ? `${wires.length} wire(s) removed` : "no wire there" };
  },

  async remove(run, a) {
    const d = await run.find(a);
    if (!d) return { ok: true, detail: "not on the map" };
    await run.editor.removeDevice(d.id);
    run.forget(d.id);
    // (Which property went with it, for the types later block code is built with.)
    const held = d.type === "property" && d.options && d.options.propertyName ? { property: d.options.propertyName } : {};
    return { ok: true, id: d.id, detail: `removed ${typeName(d.type)}`, ...held };
  },

  async read(run, a) {
    const d = await run.need(a);
    const spec = requireDevice(d.type);
    // Options under the labels the editor shows. Several options can share a label (a Property
    // has a "Default Value" for each Property Type): the editor shows the ones that fit the
    // device's other settings, so those are listed and their hidden twins are left out.
    const byLabel = new Map();
    for (const o of spec.options) byLabel.set(o.label, [...(byLabel.get(o.label) || []), o]);
    const options = {};
    for (const [label, twins] of byLabel) {
      const shown = twins.length === 1 ? twins : twins.filter((o) => !optionHidden(o, d.options));
      const list = (shown.length ? shown : twins.slice(0, 1)).filter((o) => d.options[o.key] !== undefined);
      list.forEach((o, i) => {
        options[i ? `${label} (${i + 1})` : label] = displayStored(o, d.options[o.key]);
      });
    }
    const grids = (await run.editor.grids(d.id)).map((g) => ({ event: g.triggerType === "channel_radio" ? `on ${g.triggerValue}` : g.triggerType, ...describeWorkspace(g.json) }));
    const panel = { ok: true, id: d.id, type: spec.name, name: d.name, x: d.x, y: d.y, options, blocks: grids };
    if (d.type === "property") {
      const vt = d.options.valueType;
      Object.assign(panel, { propertyName: d.options.propertyName, propertyType: VALUE_TYPE_NAME[vt], scope: d.options.propertyType, default: d.options[DEFAULT_KEY[vt]] });
    }
    return { ok: true, panel, lines: describeRead(spec, d, panel) };
  },

  async wait(run, a) {
    await new Promise((r) => setTimeout(r, a.ms));
    return { ok: true };
  },

  async click(run, a) {
    if (!run.page && run.rehearsal) return { ok: true, detail: "not done in a rehearsal" };
    if (!run.page) throw new DirectError("click needs a browser page");
    await run.page.mouse.click(a.x, a.y);
    return { ok: true };
  },

  async press(run, a) {
    if (!run.page && run.rehearsal) return { ok: true, detail: "not done in a rehearsal" };
    if (!run.page) throw new DirectError("press needs a browser page");
    await run.page.keyboard.press(a.key);
    return { ok: true };
  },

  async screenshot(run, a) {
    if (!run.page && run.rehearsal) return { ok: true, detail: "not done in a rehearsal" };
    if (!run.page) throw new DirectError("screenshot needs a browser page");
    const fs = await import("fs");
    const path = await import("path");
    fs.mkdirSync(run.outputDir, { recursive: true });
    const file = path.join(run.outputDir, `${a.name || "screenshot"}.png`);
    await run.page.screenshot({ path: file });
    return { ok: true, file };
  },

  async note() {
    return { ok: true };
  },
};

export const DIRECT_KINDS = Object.keys(executors);

/** Execute one action through the direct driver. Never throws; returns { ok, detail, ... }. */
export async function executeDirect(run, action) {
  const kind = action ? action.kind : null;
  const fn = typeof kind === "string" && Object.hasOwn(executors, kind) ? executors[kind] : null;
  if (!fn) return { ok: false, detail: unknownCommand(kind) };
  try {
    const r = await fn(run, action);
    // A command that ran may have said something about a property's type (a property line, a
    // place or options line with Property Type, a remove): the next block code is built with it.
    // (A removal that names no device — by position — is told by the property the removed device held.)
    if (r && r.ok && run && run.propState) stepPropTypes(run.propState, kind === "remove" && r.property ? { kind: "remove", name: r.property } : action);
    return r;
  } catch (err) {
    return { ok: false, detail: err.message, retry: !!err.timedOut, ...(err.errors ? { errors: err.errors } : {}) };
  }
}

/** One-line plan of what the direct driver sends for an action (for dry runs). */
export function describeDirect(a) {
  const at = Number.isFinite(a.x) ? ` at ${a.world ? "map" : "screen"} (${a.x}, ${a.y})` : "";
  // Options under the names the editor shows ("Trigger Delay"), not the stored keys ("triggerDelay").
  const shown = (o) => (Array.isArray(o) ? Object.fromEntries(o.map((e) => [e.display || e.label || e.option || e.key, e.value])) : optionChanges(o));
  // …with the values as the run stores them: an option that holds text (a channel, a message, a
  // Text property's default) keeps the words as written — 007 stays "007", 001 stays "001".
  const written = a.raw || (a.options && !Array.isArray(a.options) && a.options.raw) || (a.changes && a.changes.raw) || null;
  // (The map's own settings are a device of a known kind, whether or not a script "places" it.)
  const kindOfDevice = a.deviceType || KIND_TYPE[a.kind] || (a.kind === "option" && MAP_NAMES.has(lower(a.name)) ? "mapOptions" : null);
  const device = kindOfDevice ? catalogDevice(kindOfDevice) : null;
  const opts = (o) => {
    const values = device ? { ...defaultOptions(device) } : null;
    return Object.entries(shown(o)).map(([k, v]) => {
      let stored = v;
      if (device && written && typeof written[k] === "string") {
        try {
          const option = requireOption(device, k, values);
          if (LITERAL_OPTION_TYPES.has(option.type)) stored = written[k];
          values[option.key] = coerceOptionValue(device, option, stored);
        } catch {
          /* reported by the check */
        }
      } else if (device) {
        try {
          const option = requireOption(device, k, values);
          values[option.key] = coerceOptionValue(device, option, v);
        } catch {
          /* reported by the check */
        }
      } else if (written && typeof written[k] === "string" && String(v) !== written[k]) {
        // A device this script does not place: what kind of option this is (text, or a number / a
        // switch) is only known on the map, so the plan shows the words as they are written —
        // an option that holds text stores exactly those.
        return `${k} = ${written[k]} (as written)`;
      }
      return `${k} = ${JSON.stringify(stored)}`;
    });
  };
  // A configuring command that says where the device goes places it when it is not on the map yet.
  const how = saysWhere(a) ? `(placed${at} if it is not on the map yet, else updated)` : "(update)";
  switch (a.kind) {
    case "place":
      return [`PLACE_DEVICE ${a.deviceType}${a.name ? ` named "${a.name}"` : ""}${at} with its default options${opts(a.options).length ? ` + ${opts(a.options).join(", ")}` : ""} (skipped if it is already there)`];
    case "property":
      return [`PLACE_DEVICE ${how} Property "${a.name}": Property Name = "${a.name}", Property Type = ${a.propertyType || "Number"}, Default Value = ${JSON.stringify(a.default ?? 0)}, Property Scope = ${a.scope || "global"}`];
    case "button":
      return [`PLACE_DEVICE ${how} Button "${a.name}": When button pressed, transmit on = "${a.channel}"${opts(a.options).map((s) => `, ${s}`).join("")}`];
    case "trigger":
      return [`PLACE_DEVICE ${how} Trigger "${a.name}": Trigger when receiving on = "${a.channel}"${opts(a.options).map((s) => `, ${s}`).join("")}`];
    case "text":
      return [`PLACE_DEVICE ${how} Text${saysWhere(a) ? "" : at}: Text = ${JSON.stringify(a.text)}${opts(a.options).map((s) => `, ${s}`).join("")}`];
    case "option":
      return [`PLACE_DEVICE (update) "${a.name}": ${opts(a.changes || { [a.label]: a.value }).join(", ")}`];
    case "blocks": {
      const ev = !a.event ? "its event" : a.event.kind === "channel" ? `channel "${a.event.channel}"` : a.event.kind === "triggered" ? "when triggered" : `"${a.event.label || a.event.kind}"`;
      let pieces = "?";
      try {
        // Counted with the types the check found, as the run builds it (a text function on a Number property is one block more).
        const types = a.propTypes instanceof Map ? a.propTypes : null;
        const ast = typeof a.ast === "object" && a.ast ? a.ast : parseProgram(a.program, { lint: false });
        pieces = compileProgram(types ? retypeProgram(ast, types) : ast, { propTypes: types }).pieces;
      } catch {
        /* reported by validation */
      }
      return [`CREATE_CODE_GRID on "${a.name}" for ${ev} (if missing)`, `JOIN_CODE_GRID → SET_CODE_GRID_JSON (${pieces} blocks${a.clear === false ? ", appended to the existing code" : ""}) → LEAVE_CODE_GRID`];
    }
    case "wire":
      return [`PLACE_WIRE "${a.from}"${a.fromConnection ? ` (${a.fromConnection})` : ""} → "${a.to}"${a.toConnection ? ` (${a.toConnection})` : ""}`];
    case "unwire":
      return [`REMOVE_WIRE "${a.from}"${a.fromConnection ? ` (${a.fromConnection})` : ""} → "${a.to}"${a.toConnection ? ` (${a.toConnection})` : ""}`];
    case "terrain": {
      if (terrainIncomplete(a)) return [`(nothing can be sent: ${terrainIncomplete(a)})`];
      const n = (Math.abs((a.x2 ?? a.x1) - a.x1) + 1) * (Math.abs((a.y2 ?? a.y1) - a.y1) + 1);
      const where = n === 1 ? `tile (${a.x1}, ${a.y1})` : `tiles (${a.x1}, ${a.y1}) to (${a.x2}, ${a.y2})`;
      if (a.clear) return [`REMOVE_TERRAIN for every tile at ${where}${a.layer !== undefined ? ` on layer ${a.layer}` : " on every layer"}`];
      return [`PLACE_TERRAIN × ${n}: "${a.terrain}" ${a.wall ? "wall" : "floor"} on layer ${a.layer ?? 3} at ${where} (tiles already like that are skipped; others are removed first)`];
    }
    case "remove":
      return [`REMOVE_DEVICE "${a.name || ""}"${at}`];
    case "read":
      return [`Read the device${a.name ? ` "${a.name}"` : ""}${at} from the editor's state`];
    case "prepare":
      return ["Check the editor is connected and in edit mode"];
    default:
      return null;
  }
}

/** Channel-holding options of a device type, split into ones that send and ones that listen. */
export function channelOptions(deviceType) {
  const spec = catalogDevice(deviceType);
  if (!spec) return { sends: [], listens: [] };
  const sends = [];
  const listens = [];
  for (const o of optionsOfKind(spec, "channel")) {
    if (/receiv/i.test(o.label)) listens.push(o);
    else sends.push(o);
  }
  return { sends, listens };
}
