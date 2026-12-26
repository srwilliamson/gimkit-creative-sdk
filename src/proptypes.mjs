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
 *   - a property that is removed and not placed again has no known type;
 *   - where the script says nothing, the map's own Property device decides;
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
    devices: new Map(), // device name (lower-case) → the property it holds, for option / remove lines
  };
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
  };
  if (a.kind === "property" && typeof a.name === "string" && a.name) {
    declare(a.name, a.propertyType || "Number");
  } else if (a.kind === "place" && a.deviceType === "Property") {
    const said = readPropertyOptions(a.options, a.raw || (a.options && a.options.raw) || null);
    const held = typeof a.name === "string" && a.name ? state.devices.get(lower(a.name)) : undefined;
    // A place line for a Property this script already has keeps it: only what the line says changes.
    const name = said.name || held || (typeof a.name === "string" ? a.name : "");
    if (!name) return state;
    if (held && held !== name) {
      // … { Property Name = other }: the device now holds another property.
      const type = said.type || state.types.get(held) || state.fallback.get(held);
      state.types.delete(held);
      state.fallback.delete(held);
      if (type) state.types.set(name, type);
    }
    if (said.type) declare(name, said.type, a.name || name);
    else {
      state.gone.delete(name);
      state.devices.set(lower(a.name || name), name);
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
      const type = state.types.get(held) || state.fallback.get(held);
      state.types.delete(held);
      state.fallback.delete(held);
      name = said.name;
      if (type) state.types.set(name, type);
      state.gone.delete(name);
      state.devices.set(lower(a.name), name);
    }
    if (said.type) declare(name, said.type, a.name);
  } else if (a.kind === "remove" && typeof a.name === "string") {
    const held = state.devices.get(lower(a.name));
    if (held === undefined) return state;
    state.types.delete(held);
    state.fallback.delete(held);
    state.gone.add(held);
    state.devices.delete(lower(a.name));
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
 * @param {object} [opts.from]  a state to carry on from (one command at a time)
 */
export function declaredPropTypes(actions, { devices = null, from = null } = {}) {
  const state = from || newPropTypeState();
  for (const [device, name] of devices || []) if (!state.devices.has(lower(device))) state.devices.set(lower(device), name);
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
  for (const [name, type] of onMap || []) if (!state.gone.has(name)) out.set(name, type);
  for (const [name, type] of state.fallback) if (!out.has(name)) out.set(name, type);
  for (const [name, type] of state.types) out.set(name, type);
  return out;
}

/** A copy of a state (the check tries a command out before the session takes it). */
export function copyPropTypeState(state) {
  return { types: new Map(state.types), fallback: new Map(state.fallback), gone: new Set(state.gone), devices: new Map(state.devices) };
}
