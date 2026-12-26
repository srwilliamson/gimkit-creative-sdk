/**
 * JSON map spec → actions: the map a `.gkc` script describes, written as data.
 *
 * {
 *   "name": "Welcome sign",                                 // a title for people; not used
 *   "layout": { "origin": [100, 120], "gap": [95, 68] },    // or { "fit": [rows, cols] }
 *   "remove": ["Old Trigger", { "at": "r5c0" }],            // devices to take out first
 *   "devices": [
 *     { "type": "lifecycle", "name": "Start", "at": "r0c0",
 *       "options": { "Event": "Game Start", "When event occurs, transmit on": "start" } },
 *     { "type": "property", "name": "visits", "at": "r0c1", "value": 0, "scope": "player" },
 *     { "type": "button",  "name": "Again", "at": "r1c0", "transmits": "again", "message": "Visit again" },
 *     { "type": "trigger", "name": "Count", "at": "r0c2", "receives": "start", "hidden": true, "delay": 1,
 *       "blocks": "property visits = {visits} + 1" },
 *     { "type": "text", "text": "Visits: 0", "at": [400, 300], "size": 32,
 *       "when": "On wire pulse", "blocks": ["text = \"Visits: \" + {visits}"] }
 *   ],
 *   "map": { "Game Clock": "Count Up" },                    // the map's own options
 *   "wires": [{ "from": "Count", "out": "Triggered", "to": "Visits: 0", "in": "Run wire pulse block" }],
 *   "unwire": [{ "from": "Again", "to": "Old Trigger" }],
 *   "then": ["screenshot built"]                            // any other .gkc command lines, run last
 * }
 *
 * Every device:  "type" (any Gimkit device), "name", a position, "options" (set when it is
 *   placed, by the labels the editor shows), "place": false (it is already in the map).
 * Position:      "at": "r1c2" (grid) | [400, 300] (screen) | "world 16000,16000" (map), or
 *                "grid": [row, col], "row" + "col", "x" + "y", "world": [x, y].
 * Property:      "value" (or "default"), "propertyType" (Number | Text | True/False), "scope".
 * Button:        "transmits" (or "channel"), "message", "hidden" / "visible".
 * Trigger:       "receives" (or "channel"), "hidden" / "visible", "delay", "max", "transmits".
 * Text:          "text", "size", "color".
 * Block code:    "blocks" (text, or a list of lines) with "on": "<channel>" or
 *                "when": "triggered" | "<event name>", and "append": true to keep what is there.
 *                Several block codes on one device: "blocks": [{ "on": "a", "code": "…" }, …].
 *
 * Keys named "comment" or "note", or starting with "_" or "//", are ignored (JSON has no comments).
 * Any other key that is not listed here is an error, so a typo cannot be skipped silently.
 * A setting is written once per device: as its own key ("delay": 2) or in "options"
 * ("Trigger Delay": 2), not both — otherwise it would be a guess which one is meant.
 *
 * The actions come out in a fixed order: layout → remove → place every device → set up
 * every device (in the order listed) → map options → unwire → wires → block code → "then".
 * They are the same actions the `.gkc` parser makes for the same commands, so the runner
 * treats both ways of writing a map alike.
 */
import { normalizeDeviceType } from "./actions.mjs";
import { parseProgram, lintProgram, retypeProgram } from "./blocks.mjs";
import { parseCommand, parseScript, DEVICE_OPTIONS } from "./commands.mjs";
import { findDevice, suggestDevices, requireOption, coerceOptionValue, closest } from "./catalog.mjs";
import { resolveWireEnds, resolveBlockEvent } from "./direct/editor.mjs";
import { declaredPropTypes, resolvePropTypes } from "./proptypes.mjs";

const TOP_KEYS = ["name", "layout", "place", "remove", "devices", "map", "wires", "unwire", "then"];
const LAYOUT_KEYS = ["origin", "gap", "fit"];
const POSITION_KEYS = ["at", "grid", "row", "col", "x", "y", "world"];
const BLOCK_KEYS = ["blocks", "on", "when", "append", "appendBlocks"];
const DEVICE_KEYS = ["type", "name", ...POSITION_KEYS, "place", "options", ...BLOCK_KEYS];
const CODE_KEYS = ["code", "on", "when", "append"];
const WIRE_KEYS = ["from", "out", "to", "in"];
const UNWIRE_KEYS = ["from", "to"];
const REMOVE_KEYS = ["name", "at"];

/** Device types with a command of their own in the .gkc language: display name → command. */
const COMMAND_OF = { Property: "property", Button: "button", Trigger: "trigger", Text: "text" };
/** The keys only that kind of device understands (its command's words are added from DEVICE_OPTIONS). */
const OWN_KEYS = {
  Property: ["value", "default", "propertyType", "scope"],
  Button: ["transmits", "channel"],
  Trigger: ["receives", "channel"],
  Text: ["text"],
};
/** The catalog option each command writes to, so its value can be checked like any option. */
const COMMAND_OPTION = { Button: "channel", Trigger: "triggerWhenReceivingOnChannel", Text: "text" };
const DEFAULT_OPTION = { Number: "defaultValueNumber", Text: "defaultValueText", "True/False": "defaultValueBoolean" };

const PROPERTY_TYPES = { number: "Number", text: "Text", "true/false": "True/False", boolean: "True/False", bool: "True/False" };
const PROPERTY_SCOPES = ["global", "player", "team"];
const TYPE_OF_VALUE = { number: "Number", string: "Text", boolean: "True/False" };
const EMPTY_VALUE = { Number: 0, Text: "", "True/False": false };
/** Gimkit's limit on a device name. */
const NAME_LIMIT = 64;

const POSITION_HELP = '"r1c2" (grid row 1, column 2), [400, 300] (screen x, y) or "world 16000,16000" (map x, y)';

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isInt = Number.isInteger;
const isCount = (v) => isInt(v) && v >= 0;
const isPair = (v, ok = isInt) => Array.isArray(v) && v.length === 2 && ok(v[0]) && ok(v[1]);
const isPlainValue = (v) => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
const isText = (v) => typeof v === "string" && v.trim() !== "";
/** JSON has no comments, so a few key names are set aside for notes and skipped. */
const isNote = (key) => /^(_|\/\/)/.test(key) || key === "comment" || key === "note";

/** A value as it would look in the JSON file, shortened, for error messages. */
function show(value) {
  const text = value === undefined ? "nothing" : JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** Collects problems as "path: what is wrong and what to write instead". */
class Problems {
  constructor() {
    this.list = [];
  }

  add(path, message) {
    this.list.push(`${path}: ${message}`);
  }
}

/** Report every key of `obj` that is neither allowed nor a note. `owner` starts the sentence ("a wire has"). */
function checkKeys(obj, allowed, path, owner, problems, hintFor = () => "") {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key) || isNote(key)) continue;
    // A guess is only worth making for a real near-miss: "via" is not a typo of "in".
    const near = closest(key, allowed, 1).filter((k) => k.toLowerCase() === key.toLowerCase() || (k.length >= 4 && key.length >= 4));
    const guess = near.length ? ` — did you mean "${near[0]}"?` : ".";
    problems.add(path ? `${path}.${key}` : key, `${owner} no "${key}" key${guess}${hintFor(key)} Allowed: ${allowed.join(", ")}`);
  }
}

// ---------------------------------------------------------------- positions
/**
 * One position, in the text form the .gkc parser hands to the runner ("r1c2", "400,300",
 * "world 16000,16000"), or null when the value is not a position.
 */
function positionText(value) {
  if (typeof value === "string") {
    const s = value.trim();
    let m;
    if ((m = s.match(/^r(\d+)\s*c(\d+)$/i))) return `r${Number(m[1])}c${Number(m[2])}`;
    if ((m = s.match(/^(-?\d+)\s*,\s*(-?\d+)$/))) return `${Number(m[1])},${Number(m[2])}`;
    if ((m = s.match(/^world\s+(-?\d+)\s*,\s*(-?\d+)$/i))) return `world ${Number(m[1])},${Number(m[2])}`;
    return null;
  }
  if (isPair(value)) return `${value[0]},${value[1]}`;
  if (!isObject(value)) return null;
  const keys = Object.keys(value).filter((k) => !isNote(k)).sort().join(" ");
  if (keys === "col row" && isCount(value.row) && isCount(value.col)) return `r${value.row}c${value.col}`;
  if (keys === "x y" && isInt(value.x) && isInt(value.y)) return `${value.x},${value.y}`;
  if (keys === "world" && isPair(value.world)) return `world ${value.world[0]},${value.world[1]}`;
  return null;
}

/** The ways a device entry can say where it is: [keys involved, text form or null when malformed, how to write it]. */
function positionsGiven(d) {
  const ways = [];
  if ("at" in d) ways.push(["at", positionText(d.at), `${show(d.at)} is not a position — write ${POSITION_HELP}`]);
  if ("grid" in d) ways.push(["grid", isPair(d.grid, isCount) ? `r${d.grid[0]}c${d.grid[1]}` : null, `${show(d.grid)} is not a grid cell — write [row, column] with whole numbers from 0, e.g. "grid": [1, 2]`]);
  if ("row" in d || "col" in d) ways.push(["row" in d ? "row" : "col", isCount(d.row) && isCount(d.col) ? `r${d.row}c${d.col}` : null, `"row" and "col" go together and are whole numbers from 0, e.g. "row": 1, "col": 2`]);
  if ("x" in d || "y" in d) ways.push(["x" in d ? "x" : "y", isInt(d.x) && isInt(d.y) ? `${d.x},${d.y}` : null, `"x" and "y" go together and are whole numbers (screen pixels), e.g. "x": 400, "y": 300`]);
  if ("world" in d) ways.push(["world", isPair(d.world) ? `world ${d.world[0]},${d.world[1]}` : null, `${show(d.world)} is not a map position — write [x, y] with whole numbers, e.g. "world": [16000, 16000]`]);
  return ways;
}

/** Where a device entry says it is: { given, at }. `at` is null when nothing (valid) was given. */
function readPosition(d, path, problems) {
  const ways = positionsGiven(d);
  if (ways.length > 1) problems.add(path, `the position is given ${ways.length} times (${ways.map(([key]) => `"${key}"`).join(", ")}) — keep one of them`);
  for (const [key, text, help] of ways) if (text === null) problems.add(`${path}.${key}`, help);
  return { given: ways.length > 0, at: ways.length ? ways[0][1] : null };
}

// ---------------------------------------------------------------- the .gkc parser's own words
/** A name as a .gkc script would write it, or null when it cannot be written there. */
function gkcName(name) {
  if (/^[A-Za-z0-9_\-.]+$/.test(name)) return name;
  if (/[\r\n]/.test(name)) return null;
  if (!name.includes('"')) return `"${name}"`;
  return name.includes("'") ? null : `'${name}'`;
}

/** A property default as a .gkc script would write it, or null when it cannot be written there. */
function gkcValue(value) {
  if (typeof value === "string") return /[\r\n]/.test(value) ? null : !value.includes('"') ? `"${value}"` : value.includes("'") ? null : `'${value}'`;
  return /^(-?\d+(\.\d+)?|true|false)$/.test(String(value)) ? String(value) : null;
}

/**
 * The error the .gkc parser gives for the same mistake, so both ways of writing a map
 * say the same thing. `words` are the pieces of the command; when one of them cannot be
 * written in a .gkc script (or the parser accepts the line) the fallback text is used.
 */
function parserSays(words, fallback) {
  if (words.some((w) => w === null)) return fallback;
  try {
    parseCommand(words.join(" "));
  } catch (err) {
    return err.message;
  }
  return fallback;
}

// ---------------------------------------------------------------- options
/**
 * { "Label": value } → { changes, raw } shaped like the .gkc parser's `{ Label = value }`
 * body: `raw` holds each value as text, which is what a text option stores (the word
 * "No" stays "No", it does not become false). Null when there is nothing to set.
 */
function readOptions(value, path, problems) {
  if (value === undefined) return null;
  if (!isObject(value)) {
    problems.add(path, `must be a list of the editor's labels and their values, e.g. { "Trigger Delay": 2 } — got ${show(value)}`);
    return null;
  }
  const changes = {};
  const raw = {};
  Object.defineProperty(changes, "raw", { value: raw, enumerable: false });
  for (const [label, v] of Object.entries(value)) {
    if (!label.trim() || label === "raw" || label === "__proto__") problems.add(path, `${show(label)} is not an option — use the label the editor shows, e.g. "Trigger Delay"`);
    else if (!isPlainValue(v)) problems.add(path, `option "${label}" must be a number, text in quotes, or true/false — got ${show(v)}${Array.isArray(v) ? ' (write a list as one text: "a, b")' : ""}`);
    else {
      changes[label] = v;
      raw[label] = String(v);
    }
  }
  return Object.keys(changes).length ? { changes, raw } : null;
}

/**
 * Check labels and values against the device's real options (what the runner checks, with
 * the JSON path). `taken`: the options the entry's own keys already set (option key → spec
 * key); the same setting written twice in one entry would leave it to chance which wins.
 */
function checkOptions(device, changes, path, problems, taken = new Map()) {
  const setBy = new Map(); // option key → the name these options used for it
  for (const [label, value] of Object.entries(changes)) {
    try {
      const option = requireOption(device, label);
      if (taken.has(option.key)) problems.add(path, `option "${label}" sets what this entry's "${taken.get(option.key)}" key sets — write it as "${taken.get(option.key)}" only`);
      else if (setBy.has(option.key)) problems.add(path, `"${setBy.get(option.key)}" and "${label}" both set the ${device.name} option "${option.label}" — keep one`);
      else coerceOptionValue(device, option, value);
      if (!setBy.has(option.key)) setBy.set(option.key, label);
    } catch (err) {
      problems.add(path, err.message);
    }
  }
}

/** Check one value against the catalog option with this key (skipped when the catalog has no such key). */
function checkOptionByKey(device, key, value, path, problems) {
  const option = device.options.find((o) => o.key === key);
  if (!option) return;
  try {
    coerceOptionValue(device, option, value);
  } catch (err) {
    problems.add(path, err.message);
  }
}

// ---------------------------------------------------------------- the four devices with their own command
/**
 * The command words of a button / trigger / text (`hidden`, `delay 2`, `message "Go"`,
 * `size 24`) written as keys → the option list the .gkc parser builds for them.
 */
function readCommandWords(d, kind, path, problems) {
  const table = DEVICE_OPTIONS[kind] || {};
  const options = [];
  for (const key of Object.keys(d)) {
    // (hasOwn: a key such as "constructor" exists on every table without being one of its words.)
    const word = Object.hasOwn(table, key) ? table[key] : null;
    if (!word) continue;
    const value = d[key];
    const entry = { key, option: word.option, label: word.label, display: word.display, kind: word.kind };
    if (word.flag) {
      if (value !== true) {
        const opposite = Object.keys(table).find((k) => table[k].flag && table[k].option === word.option && table[k].value !== word.value);
        problems.add(`${path}.${key}`, `write "${key}": true or leave it out${opposite ? ` (the opposite is "${opposite}": true)` : ""} — got ${show(value)}`);
        continue;
      }
      options.push({ ...entry, value: word.value });
    } else if (word.kind === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) problems.add(`${path}.${key}`, `needs a number, e.g. "${key}": 2 — got ${show(value)}`);
      else options.push({ ...entry, value });
    } else if (word.kind === "text") {
      if (typeof value !== "string") problems.add(`${path}.${key}`, `needs text in quotes, e.g. "${key}": "…" — got ${show(value)}`);
      else options.push({ ...entry, value });
    } else if (!isPlainValue(value)) problems.add(`${path}.${key}`, `needs a number, text in quotes, or true/false — got ${show(value)}`);
    else options.push({ ...entry, value });
  }
  const seen = new Map();
  for (const o of options) {
    if (seen.has(o.option)) problems.add(`${path}.${o.key}`, `"${seen.get(o.option)}" already sets ${o.display} — keep one of them`);
    else seen.set(o.option, o.key);
  }
  return options;
}

/** The channel of a button ("transmits") or trigger ("receives"); "channel" is accepted for either. */
function readChannel(d, own, path, problems) {
  const keys = [own, "channel"].filter((k) => k in d);
  if (keys.length === 2) problems.add(`${path}.channel`, `"${own}" and "channel" mean the same thing here — keep "${own}"`);
  if (!keys.length) return undefined;
  if (isText(d[keys[0]])) return d[keys[0]];
  problems.add(`${path}.${keys[0]}`, `must be a channel name in quotes, e.g. "${keys[0]}": "go" — got ${show(d[keys[0]])}`);
  return undefined;
}

/** A Property entry → { default, propertyType, scope, warning? }, with the .gkc parser's rules and words. */
function readProperty(d, name, path, problems) {
  const key = "default" in d && !("value" in d) ? "default" : "value";
  if ("value" in d && "default" in d) problems.add(`${path}.default`, `"value" and "default" mean the same thing — keep "value"`);
  let value = d[key];
  const word = gkcName(name || "x");
  if (value !== undefined && !isPlainValue(value)) {
    problems.add(`${path}.${key}`, `a property starts as a number, text in quotes, or true/false — got ${show(value)}`);
    value = undefined;
  } else if (typeof value === "number" && !isInt(value)) {
    // The server rounds a number default to a whole number without saying so (measured live).
    const scaled = Math.round(value * 100);
    problems.add(`${path}.${key}`, parserSays(["property", word, "=", gkcValue(value)], `Property default ${value} is not an integer — Gimkit stores whole numbers only. Scale it (e.g. ×100 → ${scaled}) and divide in block code.`));
    value = undefined;
  }
  // The value as a script would write it, for quoting the parser; "0" stands in when there is none to show.
  const sample = value === undefined ? "0" : gkcValue(value);
  const shown = sample === null ? "0" : sample;

  let type;
  if (d.propertyType !== undefined) {
    const wanted = String(d.propertyType).trim().toLowerCase();
    type = Object.hasOwn(PROPERTY_TYPES, wanted) ? PROPERTY_TYPES[wanted] : undefined;
    const asWord = isText(d.propertyType) && !/\s/.test(d.propertyType.trim()) ? d.propertyType.trim() : null;
    if (!type) problems.add(`${path}.propertyType`, parserSays(["property", word, "=", shown, "type", asWord], `Unknown property type ${show(d.propertyType)} — use Number, Text or True/False`));
  }
  let scope = "global";
  if (d.scope !== undefined) {
    const lower = String(d.scope).trim().toLowerCase();
    const asWord = isText(d.scope) && !/\s/.test(d.scope.trim()) ? d.scope.trim() : null;
    if (PROPERTY_SCOPES.includes(lower)) scope = lower;
    else problems.add(`${path}.scope`, parserSays(["property", word, "=", shown, "scope", asWord], `Unknown property scope ${show(d.scope)} — use global, player or team`));
  }

  const inferred = value === undefined ? type || "Number" : TYPE_OF_VALUE[typeof value];
  if (type && type !== inferred) {
    const said = parserSays(["property", word, "=", sample, "type", type], `Property default ${JSON.stringify(value)} is ${inferred} but type ${type} was requested`);
    problems.add(`${path}.propertyType`, `${said} — make "${key}" and "propertyType" agree, or leave "propertyType" out`);
  }
  const out = { default: value === undefined ? EMPTY_VALUE[inferred] : value, propertyType: inferred, scope, valueKey: key };
  if (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER) out.warning = `Default ${value} is beyond the exact integer range (±2^53); Gimkit will round it`;
  return out;
}

// ---------------------------------------------------------------- block code
/** "on" / "when" of a block code → the event the .gkc parser builds, or undefined for the device's own event. */
function readEvent(holder, path, problems) {
  if (holder.on !== undefined && holder.when !== undefined) problems.add(`${path}.when`, `"on" (a channel) and "when" (an event) cannot both be set — keep one`);
  if (holder.on !== undefined) {
    if (isText(holder.on)) return { kind: "channel", channel: holder.on };
    problems.add(`${path}.on`, `"on" must be a channel name in quotes, e.g. "on": "go" — got ${show(holder.on)}`);
  } else if (holder.when !== undefined) {
    if (isText(holder.when)) return holder.when.trim().toLowerCase() === "triggered" ? { kind: "triggered" } : { kind: "custom", label: holder.when };
    problems.add(`${path}.when`, `"when" must be an event name in quotes, e.g. "when": "triggered" — got ${show(holder.when)}`);
  }
  return undefined;
}

/** One block program (text, or a list of lines) → { program, ast, warnings }, or null with the problem reported. */
function readProgram(code, path, problems) {
  const lines = typeof code === "string" ? [code] : code;
  if (!Array.isArray(lines) || lines.some((l) => typeof l !== "string")) {
    problems.add(path, `block code is text, or a list of lines, e.g. "property score = {score} + 1" — got ${show(code)}`);
    return null;
  }
  const program = lines.join("\n").trim();
  if (!program) {
    problems.add(path, `the block program is empty — write at least one statement, e.g. "property score = {score} + 1"`);
    return null;
  }
  try {
    let ast;
    try {
      ast = parseProgram(program);
    } catch (err) {
      // Whether a program fits in 75 blocks depends on the types of its properties (number({p}) is
      // shorter for a Number property). Those are known later — checkCode and the runner count then.
      if (!/Program needs \d+ blocks/.test(err.message)) throw err;
      ast = parseProgram(program, { lint: false });
    }
    return { program, ast, warnings: lintProgram(ast).warnings };
  } catch (err) {
    problems.add(path, err.message);
    return null;
  }
}

/** "append" (or the older "appendBlocks") → true when the existing blocks are kept. */
function readAppend(holder, path, problems) {
  if (holder.append !== undefined && holder.appendBlocks !== undefined) problems.add(`${path}.appendBlocks`, `"append" and "appendBlocks" mean the same thing — keep "append"`);
  const key = holder.append !== undefined ? "append" : "appendBlocks";
  if (holder[key] === undefined) return false;
  if (typeof holder[key] !== "boolean") problems.add(`${path}.${key}`, `write "${key}": true to keep the existing blocks, or leave it out — got ${show(holder[key])}`);
  return holder[key] === true;
}

/**
 * The block codes of a device entry → [{ path, program, ast, warnings, clear, event }].
 * "blocks" is one program (text or lines, with the entry's own "on" / "when" / "append")
 * or a list of { code, on, when, append } when the device has several.
 */
function readCodes(d, path, problems) {
  const loose = ["on", "when", "append", "appendBlocks"].filter((k) => d[k] !== undefined);
  if (d.blocks === undefined) {
    for (const key of loose) problems.add(`${path}.${key}`, `"${key}" belongs to block code, and this entry has no "blocks"`);
    // Say so as well when the event itself is malformed, so one fix does not uncover the next error.
    readEvent(d, path, problems);
    return [];
  }
  const many = Array.isArray(d.blocks) && d.blocks.length > 0 && d.blocks.every(isObject);
  if (!many && !isObject(d.blocks)) {
    if (Array.isArray(d.blocks) && d.blocks.some(isObject)) {
      problems.add(`${path}.blocks`, `mixes lines of text with { … } entries — write either the lines of one program, or a list of { "on": "channel", "code": "…" }`);
      return [];
    }
    const built = readProgram(d.blocks, `${path}.blocks`, problems);
    const event = readEvent(d, path, problems);
    const clear = !readAppend(d, path, problems);
    return built ? [{ path: `${path}.blocks`, ...built, clear, event }] : [];
  }
  for (const key of loose) problems.add(`${path}.${key}`, `"${key}" goes inside the block code it belongs to: "blocks": [{ "${key === "appendBlocks" ? "append" : key}": …, "code": "…" }]`);
  const codes = [];
  for (const [i, entry] of (many ? d.blocks : [d.blocks]).entries()) {
    const at = many ? `${path}.blocks[${i}]` : `${path}.blocks`;
    checkKeys(entry, CODE_KEYS, at, "a block code has", problems);
    const built = readProgram(entry.code, `${at}.code`, problems);
    const event = readEvent(entry, at, problems);
    const clear = !readAppend(entry, at, problems);
    if (built) codes.push({ path: at, ...built, clear, event });
  }
  return codes;
}

/** Can this device run this block code? The runner's own checks, reported with the JSON path. */
function checkCode(device, code, propTypes, problems) {
  if (!device.events.length && !device.channelBlocks) {
    problems.add(code.path, `a ${device.name} has no block code in Gimkit Creative — put the code on a Trigger that receives the channel instead`);
    return;
  }
  // A Trigger's one block code runs "when triggered"; "on <channel>" there names the channel that triggers it.
  const triggeredByChannel = device.options.some((o) => o.key === "triggerWhenReceivingOnChannel") && device.events.some((e) => e.type === "WHEN_TRIGGERED");
  const lint = lintProgram(retypeProgram(code.ast, propTypes), { propTypes, device: device.id });
  if (!(code.event && code.event.kind === "channel" && !device.channelBlocks && triggeredByChannel)) {
    try {
      resolveBlockEvent(device.id, code.event || null);
    } catch (err) {
      if (lint.setsText && !code.event) problems.add(code.path, `sets text but has no event — add "on": "<channel>" so the ${device.name} runs it when the channel fires`);
      else problems.add(code.path, err.message);
    }
  }
  for (const e of lint.errors) problems.add(code.path, e);
}

// ---------------------------------------------------------------- devices
/** The keys a device of this type understands, and which type each type-specific key belongs to. */
function keysFor(typeName) {
  const words = (name) => [...(OWN_KEYS[name] || []), ...Object.keys(DEVICE_OPTIONS[COMMAND_OF[name]] || {})];
  const owners = new Map();
  for (const name of Object.keys(COMMAND_OF)) for (const key of words(name)) owners.set(key, [...(owners.get(key) || []), name]);
  return { allowed: [...DEVICE_KEYS, ...words(typeName)], owners };
}

/**
 * Read one entry of "devices" → everything the actions need, or null when the entry is
 * not usable at all. Problems are reported on the way; the caller decides what to emit.
 */
function readDevice(d, path, placeAll, catalog, problems) {
  if (!isObject(d)) {
    problems.add(path, `a device is written as { "type": "trigger", "name": "Gate", "at": "r0c0" } — got ${show(d)}`);
    return null;
  }
  if (!isText(d.type) || !/^[A-Za-z][A-Za-z0-9 /'-]*$/.test(d.type.trim())) {
    problems.add(`${path}.type`, `every device needs a "type" (the device's name in Gimkit, e.g. "trigger", "item granter") — got ${show(d.type)}`);
    return null;
  }
  const typeName = normalizeDeviceType(d.type);
  const device = findDevice(typeName);
  const kind = COMMAND_OF[typeName] || null;
  const { allowed, owners } = keysFor(typeName);
  checkKeys(d, allowed, path, `${typeName} devices have`, problems, (key) => (owners.has(key) ? ` "${key}" belongs to ${owners.get(key).join(" / ")} devices.` : ` For any other setting use "options": { "<label in the editor>": value }.`));
  if (catalog && !device) {
    const near = suggestDevices(d.type);
    problems.add(`${path}.type`, `"${d.type}" is not a Gimkit Creative device${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} ("gkc devices" lists them all)`);
  }
  if (device && device.id === "mapOptions") problems.add(`${path}.type`, `the map's own options are not a device to place — set them with the top-level "map": { "Game Clock": "Count Up" }`);

  if (d.name !== undefined && !isText(d.name)) problems.add(`${path}.name`, `a name is text in quotes, e.g. "name": "Gate" — got ${show(d.name)}`);
  const name = isText(d.name) ? d.name : undefined;
  if (name && name.length > NAME_LIMIT) problems.add(`${path}.name`, `the name is ${name.length} characters; Gimkit allows ${NAME_LIMIT}`);
  if (d.place !== undefined && typeof d.place !== "boolean") problems.add(`${path}.place`, `write "place": false for a device that is already in the map, or leave it out — got ${show(d.place)}`);
  const placed = typeof d.place === "boolean" ? d.place : placeAll;

  if (d.text !== undefined && kind === "text" && !isText(d.text)) problems.add(`${path}.text`, `"text" is what the device shows, in quotes, e.g. "text": "Hello" — got ${show(d.text)}`);
  const text = kind === "text" && isText(d.text) ? d.text : undefined;
  // A Text device goes by what it shows when it has no name (as `text "Hello"` does in a script).
  const refName = name ?? text;
  // …but Gimkit's name limit is shorter than a text can be: a long text is placed unnamed and found by position.
  const placeName = name ?? (text !== undefined && text.length <= NAME_LIMIT ? text : undefined);

  const position = readPosition(d, path, problems);
  const options = readOptions(d.options, `${path}.options`, problems);
  const codes = readCodes(d, path, problems);
  const entry = { path, typeName, device, kind, placed, refName, placeName, at: position.at, options, codes, command: null };
  // Commands on a device this spec places under a name find it by that name, like script lines after a `place`.
  const at = placed && placeName !== undefined ? null : position.at;
  entry.commandAt = at;

  if (kind === "property") {
    const p = readProperty(d, name, path, problems);
    entry.command = { kind: "property", name, default: p.default, propertyType: p.propertyType, scope: p.scope, at, ...(p.warning ? { warning: p.warning } : {}) };
    entry.valueKey = p.valueKey;
  } else if (kind === "button" || kind === "trigger") {
    const own = kind === "button" ? "transmits" : "receives";
    const words = readCommandWords(d, kind, path, problems);
    const channel = readChannel(d, own, path, problems);
    entry.ownKey = own in d ? own : "channel";
    if (channel !== undefined) entry.command = { kind, name, channel, at, ...(words.length ? { options: words } : {}) };
    else if (words.length && !(own in d) && !("channel" in d)) problems.add(`${path}.${words[0].key}`, `"${words[0].key}" is set together with the ${typeName}'s channel — add "${own}": "<channel>", or put it in "options": { "${words[0].display}": … }`);
  } else if (kind === "text") {
    const words = readCommandWords(d, kind, path, problems);
    // A Text that is already in the map keeps what it shows unless "text" says otherwise.
    const content = text ?? (placed ? name : undefined);
    entry.ownKey = text !== undefined ? "text" : "name";
    if (content !== undefined) entry.command = { kind: "text", text: content, name: refName, at, ...(words.length ? { options: words } : {}) };
    else if (d.text === undefined && placed) problems.add(`${path}.text`, `a Text device needs "text": "what it shows"`);
    else if (words.length && d.text === undefined) problems.add(`${path}.${words[0].key}`, `"${words[0].key}" is set together with "text" — add "text": "…", or put it in "options": { "${words[0].display}": … }`);
  }

  const needsName = entry.command || codes.length || (!placed && options);
  // (A name that is there but malformed has been reported above.)
  const nameless = d.name === undefined && refName === undefined;
  if (kind === "property" && d.name === undefined) problems.add(`${path}.name`, `a Property needs a "name" — it is the name block code uses: {name}`);
  else if (!placed && nameless) problems.add(`${path}.name`, `a device that is not placed by this spec ("place": false) is found by its name — add "name": "…"`);
  else if (needsName && nameless) problems.add(`${path}.name`, `this ${typeName} needs a "name" so the steps that set it up can find it`);
  if (placed && !position.given) problems.add(path, `needs a position — add "at": ${POSITION_HELP}${refName === undefined ? "" : ' (or "place": false when it is already in the map)'}`);
  return entry;
}

/** The catalog options an entry's own keys set (through its command): option key → the spec key that sets it. */
function setByOwnKeys(entry) {
  const c = entry.command;
  if (!c) return new Map();
  if (c.kind === "property") return new Map([["propertyName", "name"], ["valueType", "propertyType"], ["propertyType", "scope"], ...Object.values(DEFAULT_OPTION).map((key) => [key, entry.valueKey])]);
  // What a Text shows is always written as "text", also when this entry let it default to the name.
  const own = c.kind === "text" ? "text" : entry.ownKey;
  return new Map([[COMMAND_OPTION[entry.typeName], own], ...(c.options || []).map((o) => [o.option, o.key])]);
}

/** Catalog checks for one device entry: option labels and values, the command's own values, block events. */
function checkDevice(entry, propTypes, problems) {
  const { device, path } = entry;
  if (!device) return;
  if (entry.options) checkOptions(device, entry.options.changes, `${path}.options`, problems, setByOwnKeys(entry));
  const c = entry.command;
  if (c && c.kind === "property") {
    checkOptionByKey(device, DEFAULT_OPTION[c.propertyType], c.default, `${path}.${entry.valueKey}`, problems);
  } else if (c) {
    checkOptionByKey(device, COMMAND_OPTION[entry.typeName], c.kind === "text" ? c.text : c.channel, `${path}.${entry.ownKey}`, problems);
    for (const o of c.options || []) checkOptionByKey(device, o.option, o.value, `${path}.${o.key}`, problems);
  }
  for (const code of entry.codes) checkCode(device, code, propTypes, problems);
}

/** Two devices with one name, or two placed on one spot, cannot be told apart by later steps. */
function checkClashes(entries, problems) {
  const names = new Map();
  const spots = new Map();
  for (const e of entries) {
    const lower = e.refName === undefined ? null : e.refName.toLowerCase();
    if (lower !== null && names.has(lower)) problems.add(`${e.path}.name`, `duplicate device name "${e.refName}" (${names.get(lower)} has it too) — give each device its own name so later steps hit the right one`);
    else if (lower !== null) names.set(lower, e.path);
    if (!e.placed || e.at === null) continue;
    if (spots.has(e.at)) problems.add(e.path, `shares its position ${e.at} with ${spots.get(e.at)} — give each device its own spot`);
    else spots.set(e.at, e.path);
  }
}

function readDevices(spec, catalog, problems, typesFor) {
  if (spec.place !== undefined && typeof spec.place !== "boolean") problems.add("place", `write "place": false when every device is already in the map, or leave it out — got ${show(spec.place)}`);
  if (spec.devices === undefined) return [];
  if (!Array.isArray(spec.devices)) {
    problems.add("devices", `must be a list of devices: "devices": [ { "type": "trigger", "name": "Gate", "at": "r0c0" } ] — got ${show(spec.devices)}`);
    return [];
  }
  const entries = spec.devices.map((d, i) => readDevice(d, `devices[${i}]`, spec.place !== false, catalog, problems)).filter(Boolean);
  checkClashes(entries, problems);
  if (catalog) {
    // Block code is typed with the properties this spec declares — anywhere in it, as the runner does.
    const propTypes = typesFor(entries);
    for (const e of entries) checkDevice(e, propTypes, problems);
  }
  return entries;
}

// ---------------------------------------------------------------- the rest of the spec
function readLayout(layout, problems) {
  if (layout === undefined) return null;
  if (!isObject(layout)) {
    problems.add("layout", `must look like { "origin": [100, 120], "gap": [95, 68] } or { "fit": [rows, columns] } — got ${show(layout)}`);
    return null;
  }
  checkKeys(layout, LAYOUT_KEYS, "layout", "the layout has", problems);
  const a = { kind: "layout" };
  const pair = (key, ok, help) => {
    if (layout[key] === undefined) return null;
    if (isPair(layout[key], ok)) return layout[key];
    problems.add(`layout.${key}`, `${help} — got ${show(layout[key])}`);
    return null;
  };
  const origin = pair("origin", isInt, `must be [x, y] in screen pixels (whole numbers), e.g. "origin": [100, 120]`);
  const gap = pair("gap", (n) => isInt(n) && n >= 1, `must be [x, y] with whole numbers of at least 1, e.g. "gap": [95, 68]`);
  const fit = pair("fit", (n) => isInt(n) && n >= 1, `must be [rows, columns] with at least 1 of each, e.g. "fit": [10, 3]`);
  if (origin) Object.assign(a, { originX: origin[0], originY: origin[1] });
  if (gap) Object.assign(a, { gapX: gap[0], gapY: gap[1] });
  if (fit) Object.assign(a, { fitRows: fit[0], fitCols: fit[1] });
  if (layout.fit !== undefined && (layout.origin !== undefined || layout.gap !== undefined)) problems.add("layout.fit", `"fit" works out the origin and gap itself — use it on its own, or leave it out`);
  else if (!LAYOUT_KEYS.some((k) => layout[k] !== undefined)) problems.add("layout", `is empty — write "origin": [100, 120] and/or "gap": [95, 68], or "fit": [rows, columns], or leave "layout" out`);
  return Object.keys(a).length > 1 ? a : null;
}

/** { "name": …, "at": … } of "remove" → its action (none when the entry says nothing usable). */
function readRemoveEntry(item, path, problems) {
  checkKeys(item, REMOVE_KEYS, path, "a remove entry has", problems);
  if (item.name !== undefined && !isText(item.name)) problems.add(`${path}.name`, `a name is text in quotes — got ${show(item.name)}`);
  const at = item.at === undefined ? null : positionText(item.at);
  if (item.at !== undefined && at === null) problems.add(`${path}.at`, `${show(item.at)} is not a position — write ${POSITION_HELP}`);
  if (item.name === undefined && item.at === undefined) {
    problems.add(path, `says nothing to remove — write "name": "<device>" or "at": "r5c0"`);
    return [];
  }
  return [{ kind: "remove", name: isText(item.name) ? item.name : undefined, at, source: path }];
}

function readRemoves(list, problems) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    problems.add("remove", `must be a list of device names (or positions): "remove": ["Old Trigger", { "at": "r5c0" }] — got ${show(list)}`);
    return [];
  }
  const out = [];
  for (const [i, item] of list.entries()) {
    const path = `remove[${i}]`;
    if (isText(item)) out.push({ kind: "remove", name: item, at: null, source: path });
    else if (!isObject(item)) problems.add(path, `write the device's name in quotes, or { "at": "r5c0" } — got ${show(item)}`);
    else out.push(...readRemoveEntry(item, path, problems));
  }
  return out;
}

/** "wires" / "unwire" → wire / unwire actions. A wire may name its connections ("out", "in"). */
function readWires(list, key, problems) {
  if (list === undefined) return [];
  const unwire = key === "unwire";
  const example = unwire ? `{ "from": "Run", "to": "Gate" }` : `{ "from": "Run", "to": "Gate" } (with "out" / "in" to name the connections)`;
  if (!Array.isArray(list)) {
    problems.add(key, `must be a list: "${key}": [ ${example} ] — got ${show(list)}`);
    return [];
  }
  const out = [];
  list.forEach((w, i) => {
    const path = `${key}[${i}]`;
    if (!isObject(w)) return problems.add(path, `write ${example} — got ${show(w)}`);
    checkKeys(w, unwire ? UNWIRE_KEYS : WIRE_KEYS, path, unwire ? "an unwire entry has" : "a wire has", problems, (k) => (unwire && WIRE_KEYS.includes(k) ? ` Unwiring removes every wire between the two devices, whatever its connections.` : ""));
    const ends = ["from", "to"].map((end) => {
      if (isText(w[end])) return w[end];
      problems.add(`${path}.${end}`, `needs the name of the device the wire ${end === "from" ? "starts at" : "ends at"}, in quotes — got ${show(w[end])}`);
      return null;
    });
    const a = { kind: unwire ? "unwire" : "wire", from: ends[0], to: ends[1] };
    for (const [k, field] of unwire ? [] : [["out", "fromConnection"], ["in", "toConnection"]]) {
      if (w[k] === undefined) continue;
      if (isText(w[k])) a[field] = w[k];
      else problems.add(`${path}.${k}`, `is the connection's name in the editor, in quotes, e.g. "${k}": "${k === "out" ? "Button pressed" : "Trigger"}" — got ${show(w[k])}`);
    }
    if (ends[0] !== null && ends[1] !== null) out.push({ ...a, source: path });
    return null;
  });
  return out;
}

/** Wires between devices this spec describes: do both ends have that connection? (The runner's check, with the path.) */
function checkWires(wires, entries, problems) {
  const types = new Map(entries.filter((e) => e.refName !== undefined && e.device).map((e) => [e.refName.toLowerCase(), e.device]));
  for (const w of wires) {
    const from = types.get(w.from.toLowerCase());
    const to = types.get(w.to.toLowerCase());
    if (!from || !to) continue; // a device that is not in this spec is assumed to be in the map already
    try {
      resolveWireEnds(from, to, w.fromConnection, w.toConnection);
    } catch (err) {
      problems.add(w.source, err.message.replace(/^wire: /, ""));
    }
  }
}

/** "then": .gkc command lines for whatever a spec has no key for (screenshot, wait, read …), run last. */
function readThen(value, problems, propTypes = null) {
  if (value === undefined) return [];
  const lines = typeof value === "string" ? [value] : value;
  if (!Array.isArray(lines) || lines.some((l) => typeof l !== "string")) {
    problems.add("then", `must be a list of .gkc command lines, e.g. ["screenshot built", "wait 500"] — got ${show(value)}`);
    return [];
  }
  const out = [];
  lines.forEach((text, i) => {
    try {
      // The line numbers would count inside this one entry, not in the JSON file: leave them out.
      // (propTypes: what the whole spec says about its properties, the lines of "then" included.)
      for (const { line: _line, ...action } of parseScript(text, { propTypes })) {
        out.push({ ...action, source: `then[${i}]` });
      }
    } catch (err) {
      problems.add(`then[${i}]`, err.message.replace(/^Line 1: /, ""));
    }
  });
  return out;
}

// ---------------------------------------------------------------- spec → actions
function deviceActions(entries) {
  const places = [];
  const setup = [];
  const codes = [];
  for (const e of entries) {
    const opts = e.options ? { options: e.options.changes, raw: e.options.raw } : {};
    if (e.placed) places.push({ kind: "place", deviceType: e.typeName, name: e.placeName, at: e.at, ...opts, source: e.path });
    if (e.command) setup.push({ ...e.command, source: e.path });
    // Options of a device that is already in the map are set the way `options "Name" { … }` sets them.
    if (!e.placed && e.options) setup.push({ kind: "option", name: e.refName, changes: e.options.changes, raw: e.options.raw, at: e.commandAt, source: `${e.path}.options` });
    for (const c of e.codes) codes.push({ kind: "blocks", name: e.refName, at: e.commandAt, clear: c.clear, program: c.program, ast: c.ast, warnings: c.warnings, ...(c.event ? { event: c.event } : {}), source: c.path });
  }
  return { places, setup, codes };
}

/**
 * Read the whole spec once: every problem found, and the actions it stands for. Reading
 * and checking in one pass means a key can never be accepted by the check and then
 * skipped by the expansion (or the other way round).
 * `catalog`: also check device types, option labels and values, wire connections and
 * block events against Gimkit's own tables.
 */
function readSpec(spec, { catalog }) {
  const problems = new Problems();
  if (!isObject(spec)) {
    problems.add("spec", `a map spec is a JSON object: { "devices": [ { "type": "trigger", "name": "Gate", "at": "r0c0" } ] } — got ${show(spec)}`);
    return { errors: problems.list, actions: [] };
  }
  checkKeys(spec, TOP_KEYS, "", "a map spec has", problems);
  if (spec.name !== undefined && typeof spec.name !== "string") problems.add("name", `the map's title is text in quotes — got ${show(spec.name)}`);
  const layout = readLayout(spec.layout, problems);
  const removes = readRemoves(spec.remove, problems);
  // The types block code is built with: everything the spec says about its properties, in the
  // order its commands run — removals, devices, then the lines of "then" (src/proptypes.mjs).
  // A line of "then" may declare or retype a property that block code above it reads.
  let specTypes = new Map();
  const typesFor = (list) => {
    const { places, setup } = deviceActions(list);
    const later = [];
    for (const text of typeof spec.then === "string" ? [spec.then] : Array.isArray(spec.then) ? spec.then : []) {
      if (typeof text !== "string") continue;
      try {
        later.push(...parseScript(text));
      } catch {
        /* reported when the line is read, below */
      }
    }
    specTypes = resolvePropTypes(declaredPropTypes([...removes, ...places, ...setup, ...later]));
    return specTypes;
  };
  const entries = readDevices(spec, catalog, problems, typesFor);
  if (!catalog || !entries.length) typesFor(entries);
  const mapOptions = readOptions(spec.map, "map", problems);
  const unwires = readWires(spec.unwire, "unwire", problems);
  const wires = readWires(spec.wires, "wires", problems);
  const then = readThen(spec.then, problems, specTypes);
  if (catalog) {
    const mapDevice = findDevice("mapOptions");
    if (mapOptions && mapDevice) checkOptions(mapDevice, mapOptions.changes, "map", problems);
    checkWires(wires, entries, problems);
  }
  if (!["devices", "remove", "map", "wires", "unwire", "then"].some((k) => spec[k] !== undefined)) {
    problems.add("devices", `missing — a map spec needs a list of devices: "devices": [ { "type": "trigger", "name": "Gate", "at": "r0c0" } ]`);
  }

  const { places, setup, codes } = deviceActions(entries);
  const actions = [
    ...(layout ? [{ ...layout, source: "layout" }] : []),
    ...removes,
    ...places,
    ...setup,
    ...(mapOptions ? [{ kind: "option", name: "map", changes: mapOptions.changes, raw: mapOptions.raw, at: null, source: "map" }] : []),
    ...unwires,
    ...wires,
    ...codes,
    ...then,
  ];
  return { errors: problems.list, actions };
}

/** Which driver will run the spec when the caller does not say: the click driver only when GKC_MODE asks for it. */
function driverMode(mode) {
  return String(mode ?? process.env.GKC_MODE ?? "").toLowerCase() === "ui" ? "ui" : "direct";
}

/**
 * Everything wrong with a spec, as a list of "<where in the JSON>: <what to write instead>"
 * (empty when it is fine). With the direct driver (the default) device types, option
 * labels and values, wire connections and block events are checked against Gimkit's own
 * tables too; the click driver (`mode: "ui"`) matches labels loosely in the editor, so
 * there those are left to the runner, which warns.
 */
export function validateSpec(spec, { mode } = {}) {
  return readSpec(spec, { catalog: driverMode(mode) === "direct" }).errors;
}

/**
 * The actions a spec stands for — the same objects the `.gkc` parser makes for the same
 * commands, plus `source` (where in the JSON each came from). Throws when the spec is
 * malformed, so a broken spec can never turn into half a map.
 */
export function specToActions(spec) {
  const { errors, actions } = readSpec(spec, { catalog: false });
  if (errors.length) throw new Error(`Invalid map spec:\n - ${errors.join("\n - ")}`);
  return actions;
}

/**
 * Text of a .json file → the spec object. Accepts the invisible mark some Windows editors
 * put at the start of a file (a BOM), and says where the JSON is broken.
 */
export function parseSpecText(text) {
  try {
    return JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new Error(`The map spec is not valid JSON: ${err.message} — check for a missing or extra comma, quotes around every key, and no // comments (use a "comment" key instead)`);
  }
}
