/**
 * Which TYPE each property has, for building block code.
 *
 * The type decides what is built: `number({p})` needs no conversion for a Number property, a
 * text function gets "create text with" around a Number or True/False one, and `+` joins
 * text. So every part of the SDK that builds, counts, checks or plays block code has to agree
 * on it — the parser (which counts blocks), the check, the driver, the simulator, JSON maps.
 * This module is that one rule.
 *
 * THE RULE. A property has the type the map will hold when the script is done:
 *   - every way a script sets a type counts: a `property` line, `place property … { Property
 *     Type = … }`, an `option(s)` line that changes Property Type (or renames the property);
 *   - a later line overrides an earlier one, wherever the block code stands in the script
 *     (block code may come before the property it reads);
 *   - a property that is removed and not placed again has no known type — whether the line
 *     names the device, the property it holds, or only the spot it stands on;
 *   - a property that is renamed keeps its type under the new name;
 *   - where the script says nothing, the map's own Property device decides (until the script
 *     removes or renames that device: what is placed under the old name afterwards is new);
 *   - a property the script places without saying a type, and that the map does not hold yet,
 *     is what Gimkit makes of a new Property: Text.
 * One command at a time (gkc do, the REPL, map.do) the same steps are taken as the commands
 * come, so a property that was removed or retyped is not remembered as it was.
 */
import { findDevice, requireOption, coerceOptionValue, defaultOptions } from "./catalog.mjs";

const TYPE_OF_VALUE = { number: "Number", string: "Text", boolean: "True/False" };
const lower = (s) => String(s ?? "").toLowerCase();

/** A fresh state: nothing declared. */
export function newPropTypeState() {
  return {
    types: new Map(), // property name → "Number" | "Text" | "True/False", said by the script
    fallback: new Map(), // property name → type of a Property the script places without saying a type
    gone: new Set(), // property names the script removes (and does not place again)
    // What a command can call a Property device by (lower-case) → the property it holds: the
    // device's own name, and the property's name (a run finds the device by either).
    devices: new Map(),
    // Which of the keys of `devices` are a device's own NAME (the others are only the property a
    // device holds: a renamed property's old name must not go on meaning that device).
    named: new Set(),
    spots: new Map(), // where a line put a Property (its position) → the property, for a removal by position
    dropped: new Set(), // properties of the map that the script removed or renamed: the map's type no longer counts
    onMap: null, // property name → type of the map's own Property devices, when known (for a rename)
  };
}

/** Where a command points, as written — good enough to tell "the same spot" within one script. */
function spotKey(a) {
  // (A position the caller has worked out comes first: "r0c0" and "100,120" may be one spot.)
  if (Number.isFinite(a.x) && Number.isFinite(a.y)) return `${a.world ? "world " : ""}${a.x},${a.y}`;
  if (a.at !== undefined && a.at !== null && a.at !== "") return typeof a.at === "string" ? a.at.trim().toLowerCase().replace(/\s+/g, " ") : JSON.stringify(a.at);
  if (Number.isFinite(a.x) && Number.isFinite(a.y)) return `${a.world ? "world " : ""}${a.x},${a.y}`;
  return null;
}

/** The Property device's spec, or null when the catalog has none (a broken catalog must not stop a parse). */
function propertySpec() {
  try {
    return findDevice("property");
  } catch {
    return null;
  }
}

/**
 * What a command's options say about a Property's name and type: { name?, type? }.
 * `options` is what the parser gives: { label: value } (with the words as written in `raw`),
 * or the short commands' list [{ key, value }]. An option that cannot be read says nothing —
 * the check reports it.
 */
function readPropertyOptions(options, raw = null) {
  const spec = propertySpec();
  const out = {};
  if (!spec || !options || typeof options !== "object") return out;
  const entries = Array.isArray(options) ? options.map((o) => [o.key || o.option || o.display || o.label, o.value, null]) : Object.entries(options).map(([label, value]) => [label, value, raw && typeof raw[label] === "string" ? raw[label] : null]);
  const values = { ...defaultOptions(spec) };
  for (const [label, value, written] of entries) {
    if (typeof label !== "string") continue;
    let option;
    try {
      option = requireOption(spec, label, values);
    } catch {
      continue;
    }
    if (option.key === "propertyName") {
      const name = written ?? value;
      if (name !== undefined && name !== null && String(name) !== "") out.name = String(name);
    } else if (option.key === "valueType") {
      try {
        const stored = coerceOptionValue(spec, option, value);
        values.valueType = stored;
        if (TYPE_OF_VALUE[stored]) out.type = TYPE_OF_VALUE[stored];
      } catch {
        /* reported by the check */
      }
    }
  }
  return out;
}

/** The options of an `option` / `options` command as { label: value }. */
const changesOf = (a) => (a.changes && typeof a.changes === "object" ? a.changes : a.label !== undefined ? { [a.label]: a.value } : null);

/**
 * Take one command into account. Returns the same state (changed in place).
 * Commands that say nothing about a property's type change nothing.
 */
export function stepPropTypes(state, a) {
  if (!a || typeof a !== "object") return state;
  const declare = (name, type, device = name) => {
    state.types.set(name, type);
    state.fallback.delete(name);
    state.gone.delete(name);
    if (device) state.devices.set(lower(device), name);
    answersTo(name);
  };
  /** A device is also found by the property it holds (while no other device is called that). */
  const answersTo = (name) => {
    if (!state.devices.has(lower(name))) state.devices.set(lower(name), name);
  };
  /** Where this line put the property, for a later "remove at <that spot>" (a property stands on one spot). */
  const standsAt = (name) => {
    const spot = spotKey(a);
    if (!spot) return;
    for (const [k, v] of state.spots) if (v === name) state.spots.delete(k);
    state.spots.set(spot, name);
  };
  /**
   * The device that held `held` now holds `name`: its own names follow it; the old property's
   * name, by which it was only FOUND, no longer means it (a later line may use that name anew).
   */
  const holdsNow = (held, name) => {
    for (const [k, v] of [...state.devices]) {
      if (v !== held) continue;
      if (state.named.has(k)) state.devices.set(k, name);
      else state.devices.delete(k);
    }
    for (const [k, v] of state.spots) if (v === held) state.spots.set(k, name);
  };
  /** The type a property has so far: said by the script, else the map's own (unless the script took that device away). */
  const typeSoFar = (name) => state.types.get(name) || state.fallback.get(name) || (state.onMap && !state.dropped.has(name) ? state.onMap.get(name) : undefined);
  if (a.kind === "property" && typeof a.name === "string" && a.name) {
    const held = state.devices.get(lower(a.name));
    if (held !== undefined && held !== a.name) {
      // The device of that name held another property: a property line makes it hold this one.
      state.types.delete(held);
      state.fallback.delete(held);
      state.dropped.add(held);
      holdsNow(held, a.name);
    }
    // (A position on a property line only counts when the property is new: an existing one stays where it is.)
    if (held === undefined) {
      standsAt(a.name);
      state.named.add(lower(a.name)); // a new device, named after its property
    }
    declare(a.name, a.propertyType || "Number", held === undefined ? a.name : null);
  } else if (a.kind === "place" && a.deviceType === "Property") {
    const said = readPropertyOptions(a.options, a.raw || (a.options && a.options.raw) || null);
    const held = typeof a.name === "string" && a.name ? state.devices.get(lower(a.name)) : undefined;
    // A place line for a Property this script already has keeps it: only what the line says changes.
    const name = said.name || held || (typeof a.name === "string" ? a.name : "");
    if (!name) return state;
    if (held && held !== name) {
      // … { Property Name = other }: the device now holds another property.
      const type = said.type || typeSoFar(held);
      state.types.delete(held);
      state.fallback.delete(held);
      state.dropped.add(held);
      holdsNow(held, name);
      if (type) state.types.set(name, type);
    }
    if (typeof a.name === "string" && a.name) state.named.add(lower(a.name));
    standsAt(name);
    if (said.type) declare(name, said.type, a.name || name);
    else {
      state.gone.delete(name);
      state.devices.set(lower(a.name || name), name);
      answersTo(name);
      // No type said: it keeps the type it has; a NEW Property is what Gimkit starts one as.
      if (!state.types.has(name) && !state.fallback.has(name)) {
        const spec = propertySpec();
        state.fallback.set(name, (spec && TYPE_OF_VALUE[defaultOptions(spec).valueType]) || "Text");
      }
    }
  } else if (a.kind === "option" && typeof a.name === "string") {
    const held = state.devices.get(lower(a.name));
    if (held === undefined) return state;
    const said = readPropertyOptions(changesOf(a), a.raw || null);
    let name = held;
    if (said.name && said.name !== held) {
      // Renamed: the property keeps its type — the one the script said, else the one the map holds.
      const type = typeSoFar(held);
      state.types.delete(held);
      state.fallback.delete(held);
      state.dropped.add(held);
      name = said.name;
      if (type) state.types.set(name, type);
      state.gone.delete(name);
      holdsNow(held, name);
      answersTo(name);
    }
    if (said.type) declare(name, said.type, null);
  } else if (a.kind === "remove") {
    // By name (the device's, or the property it holds) — or by the spot a line of this script put it on.
    const held = typeof a.name === "string" && a.name ? state.devices.get(lower(a.name)) : state.spots.get(spotKey(a));
    if (held === undefined) return state;
    state.types.delete(held);
    state.fallback.delete(held);
    state.gone.add(held);
    state.dropped.add(held);
    for (const [k, v] of [...state.devices]) {
      if (v !== held) continue;
      state.devices.delete(k);
      state.named.delete(k);
    }
    for (const [k, v] of state.spots) if (v === held) state.spots.delete(k);
  }
  return state;
}

/**
 * The state after a whole list of commands, in order.
 * @param {object[]} actions
 * @param {object} [opts]
 * @param {Iterable<[string, string]>} [opts.devices]  device name → property name of the Property
 *        devices already on the map, so that `options "P" { Property Type = … }` and `remove "P"`
 *        are understood for a property the script did not place itself
 * @param {Iterable<[string, string]>} [opts.types]  property name → type of those devices, so
 *        that a property the script renames keeps the type the map holds
 * @param {object} [opts.from]  a state to carry on from (one command at a time)
 */
export function declaredPropTypes(actions, { devices = null, names = null, types = null, from = null } = {}) {
  const state = from || newPropTypeState();
  if (!state.named) state.named = new Set();
  if (types) state.onMap = new Map(types);
  // (names: which of those keys are a device's own name; without it every key counts as one.)
  for (const [device, name] of devices || []) {
    if (state.devices.has(lower(device))) continue;
    state.devices.set(lower(device), name);
    if (!names || [...names].some((n) => lower(n) === lower(device))) state.named.add(lower(device));
  }
  for (const a of actions || []) stepPropTypes(state, a);
  return state;
}

/**
 * The types to build with: what the script says, else what the map holds, else Gimkit's
 * starting type for a Property the script places without saying one.
 * @param {object} state                              from declaredPropTypes / stepPropTypes
 * @param {Iterable<[string, string]>} [onMap]        property name → type of the map's own Property devices
 * @returns {Map<string, string>}
 */
export function resolvePropTypes(state, onMap = null) {
  const out = new Map();
  for (const [name, type] of onMap || []) if (!state.gone.has(name) && !state.dropped.has(name)) out.set(name, type);
  for (const [name, type] of state.fallback) if (!out.has(name)) out.set(name, type);
  for (const [name, type] of state.types) out.set(name, type);
  return out;
}

/** A copy of a state (the check tries a command out before the session takes it). */
export function copyPropTypeState(state) {
  return {
    types: new Map(state.types),
    fallback: new Map(state.fallback),
    gone: new Set(state.gone),
    devices: new Map(state.devices),
    named: new Set(state.named || []),
    spots: new Map(state.spots || []),
    dropped: new Set(state.dropped || []),
    onMap: state.onMap ? new Map(state.onMap) : null,
  };
}
