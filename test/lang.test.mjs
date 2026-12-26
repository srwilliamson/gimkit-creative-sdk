/**
 * The language front end: the `.gkc` command language (src/commands.mjs) and the block
 * mini-language parser and linter (src/blocks.mjs).
 *
 * These tests cover the forms that are new or were never tested: option bodies, wires with
 * named connections, world coordinates, strict layout errors, comments, multi-line block
 * bodies and the line numbers of their errors, and every statement and expression form of
 * the block language. Expectations come from the header comments of the two modules, from
 * their error messages, and from what was measured in the real editor.
 */
import { group, test, assert } from "./harness.mjs";
import { parseCommand, parseScript } from "../src/commands.mjs";
import {
  BLOCK_CAP,
  PROP_REF_RE,
  parseExpression,
  parseProgram,
  lintProgram,
  formatProgram,
  estimateBlockCount,
  exprType,
  isTextExpr,
  retypeExpr,
  retypeProgram,
  walkExpr,
} from "../src/blocks.mjs";

// ---------------------------------------------------------------- helpers
/** The same data without keys that are set to undefined (they mean "not given"). */
const clean = (value) => JSON.parse(JSON.stringify(value));

/** A parsed action without the parts that are long and tested elsewhere. */
function plain(action) {
  const { ast, warnings, ...rest } = action;
  return rest;
}

/** The message of the error a command line gives. */
function commandError(line) {
  try {
    parseCommand(line);
  } catch (err) {
    return err.message;
  }
  assert.fail(`expected an error for: ${line}`);
}

/** The message of the error a whole script gives. */
function scriptError(source) {
  try {
    parseScript(source);
  } catch (err) {
    return err.message;
  }
  assert.fail(`expected an error for the script:\n${source}`);
}

/** The message of the error a block program gives. */
function programError(source, options) {
  try {
    parseProgram(source, options);
  } catch (err) {
    return err.message;
  }
  assert.fail(`expected an error for the block program:\n${source}`);
}

/** The message of the error an expression gives. */
function expressionError(source) {
  try {
    parseExpression(source);
  } catch (err) {
    return err.message;
  }
  assert.fail(`expected an error for the expression: ${source}`);
}

/** The statements of a block program (parsed with the linter on). */
const statements = (source, options) => parseProgram(source, options).statements;

/** The option words of a trigger / button / text command as { catalog option: value }. */
function words(action) {
  const out = {};
  for (const o of action.options || []) out[o.option] = o.value;
  return out;
}

// Short names for syntax-tree nodes, so the tables below stay readable.
const n = (value) => ["num", value];
const t = (value) => ["text", value];
const v = (name) => ["var", name];
const p = (name) => ["prop", name];
const yes = ["bool", true];
const no = ["bool", false];

// ================================================================ commands: place
group("commands: place");

const PLACE = [
  ['place trigger "T" at r1c2', { kind: "place", deviceType: "Trigger", name: "T", at: "r1c2" }],
  ["place trigger 'T' at r1c2", { kind: "place", deviceType: "Trigger", name: "T", at: "r1c2" }],
  ['PLACE Trigger "T" AT r1c2', { kind: "place", deviceType: "Trigger", name: "T", at: "r1c2" }],
  ['place   trigger   "T"   at   r1c2', { kind: "place", deviceType: "Trigger", name: "T", at: "r1c2" }],
  ["place trigger T at r0c0", { kind: "place", deviceType: "Trigger", name: "T", at: "r0c0" }],
  ["place trigger T", { kind: "place", deviceType: "Trigger", name: "T", at: null }],
  ["place property input1 at r1c0", { kind: "place", deviceType: "Property", name: "input1", at: "r1c0" }],
  // a device type of several words needs no quotes, also without a name
  ["place item granter at r3c3", { kind: "place", deviceType: "Item Granter", at: "r3c3" }],
  ['place item granter "Give" at r3c3', { kind: "place", deviceType: "Item Granter", name: "Give", at: "r3c3" }],
  ['place knockout manager "KO" at r0c0', { kind: "place", deviceType: "Knockout Manager", name: "KO", at: "r0c0" }],
  // any device at all: quote the type
  ['place "Damage Boost" "DB" at r4c4', { kind: "place", deviceType: "Damage Boost", name: "DB", at: "r4c4", quotedType: true }],
  // a name may contain the word "at"
  ['place trigger "Meet at noon" at r0c0', { kind: "place", deviceType: "Trigger", name: "Meet at noon", at: "r0c0" }],
  ['place trigger "at" at r0c0', { kind: "place", deviceType: "Trigger", name: "at", at: "r0c0" }],
];

for (const [line, expected] of PLACE) {
  test(line, () => {
    assert.deepEqual(clean(parseCommand(line)), expected);
  });
}

test("an unnamed device needs a position (it could never be found again)", () => {
  assert.match(commandError("place trigger"), /needs "at <pos>"/);
});

test("a name of several words must be quoted, and the error shows how", () => {
  assert.match(commandError("place trigger Forward Pass at r0c0"), /a device name with spaces must be quoted, e\.g\. place trigger "Forward Pass" at r0c0/);
});

test("forgetting the word \"at\" is explained as that, not as a quoting problem", () => {
  const message = commandError('place trigger "T" r0c0');
  assert.match(message, /\bat\b.*<pos>|needs "at|missing "at"/i, message);
  assert.doesNotMatch(message, /must be quoted/, "the name IS quoted; the message sends the reader the wrong way");
});

// ================================================================ commands: positions
group("commands: positions");

const POSITIONS = [
  ["r1c2", "r1c2"],
  ["100,200", "100,200"],
  ["-5,-6", "-5,-6"],
  ["world 16000,16000", "world 16000,16000"],
  ["world -100, 200", "world -100, 200"],
  ['"Other Device"', '"Other Device"'],
  ["Other", "Other"],
];

for (const [written, kept] of POSITIONS) {
  test(`place … at ${written}`, () => {
    assert.equal(parseCommand(`place trigger "T" at ${written}`).at, kept);
  });
}

test("every command that takes a position takes world coordinates", () => {
  assert.equal(parseCommand('property x = 5 at world 100,200').at, "world 100,200");
  assert.equal(parseCommand('trigger "T" receives go at world 100,200').at, "world 100,200");
  assert.equal(parseCommand('button "B" transmits go at world 100,200').at, "world 100,200");
  assert.equal(parseCommand('text "Hi" at world 100,200').at, "world 100,200");
  assert.equal(parseCommand('option "T" "Trigger Delay" = 2 at world 100,200').at, "world 100,200");
  assert.equal(parseCommand('options "T" at world 100,200 { Trigger Delay = 2 }').at, "world 100,200");
  assert.equal(parseCommand("remove at world 100,200").at, "world 100,200");
});

test("blocks … at world X,Y is a position like everywhere else", () => {
  // "at world X,Y" is one of the documented position forms; block code is the one command
  // that rejects it.
  const action = parseCommand('blocks "T" at world 100,200 { set A = 1 }');
  assert.match(String(action.at), /^world 100,\s*200$/);
});

// ================================================================ commands: option bodies
group("commands: place … { options }");

test("options in a body are kept as values and as the exact text written", () => {
  const action = parseCommand('place trigger "T" at r1c2 { Trigger Delay = 2; Max Triggers = 1 }');
  assert.deepEqual(action.options, { "Trigger Delay": 2, "Max Triggers": 1 });
  assert.deepEqual(action.raw, { "Trigger Delay": "2", "Max Triggers": "1" });
});

test("a label may be quoted, and may contain a comma", () => {
  const quoted = parseCommand('place lifecycle "Start" at r0c1 { Event = Game Starts; "When event occurs, transmit on" = start }');
  assert.deepEqual(quoted.options, { Event: "Game Starts", "When event occurs, transmit on": "start" });
  const bare = parseCommand('options "T" { When triggered, transmit on = go }');
  assert.deepEqual(bare.changes, { "When triggered, transmit on": "go" });
});

test("\"Label: value\" works like \"Label = value\"", () => {
  assert.deepEqual(parseCommand('options "T" { Text: hello world }').changes, { Text: "hello world" });
  assert.deepEqual(parseCommand('place text "X" at r0c0 { Visible On Game Start: No }').options, { "Visible On Game Start": false });
});

test("a quoted value keeps semicolons, braces and equals signs", () => {
  assert.deepEqual(parseCommand('place text "X" at r0c0 { Text = "a; b" ; Text Color = #ff0000 }').options, { Text: "a; b", "Text Color": "#ff0000" });
  assert.deepEqual(parseCommand('options "T" { Text = "x } y" }').changes, { Text: "x } y" });
  assert.deepEqual(parseCommand('options "T" { Text = a = b }').changes, { Text: "a = b" });
});

test("numbers, decimals and yes/no words become values; quoted numbers stay text", () => {
  assert.deepEqual(parseCommand('place trigger "T" at r0c0 { Trigger Delay = 1.5 }').options, { "Trigger Delay": 1.5 });
  assert.deepEqual(parseCommand('place trigger "T" at r0c0 { Trigger Delay = "2" }').options, { "Trigger Delay": "2" });
  assert.deepEqual(parseCommand('place trigger "T" at r0c0 { Visible In-Game = Yes }').options, { "Visible In-Game": true });
  assert.deepEqual(parseCommand('place trigger "T" at r0c0 { Visible In-Game = No }').options, { "Visible In-Game": false });
});

test("the exact text is kept next to the value, so a text option can store the word No", () => {
  // Measured in the editor: a text option set to No must hold the text "No", not false.
  const action = parseCommand('place text "X" at r0c0 { Text = No }');
  assert.equal(action.raw.Text, "No");
  assert.equal(parseCommand('options "X" { Text = 007 }').raw.Text, "007");
  assert.equal(parseCommand('options "X" { Text = Yes }').raw.Text, "Yes");
});

test("an empty body is the same as no body", () => {
  assert.deepEqual(parseCommand('place trigger "T" at r0c0 { }'), { kind: "place", deviceType: "Trigger", name: "T", at: "r0c0" });
});

test("a body spread over several lines (the documented lifecycle example)", () => {
  const actions = parseScript('place lifecycle "Start" at r0c1 {\n  Event = Game Starts\n  "When event occurs, transmit on" = start\n}\nplace trigger "T" at r0c0');
  assert.equal(actions.length, 2);
  assert.deepEqual(actions[0].options, { Event: "Game Starts", "When event occurs, transmit on": "start" });
  assert.equal(actions[0].line, 1);
  assert.equal(actions[1].line, 5, "the line after the body keeps its real line number");
});

test("mistakes in a body are named", () => {
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay = 1; Trigger Delay = 2 }'), /Option "Trigger Delay" is set twice/);
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay }'), /Cannot parse option "Trigger Delay".*expected: Label = value/);
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay = }'), /expected: Label = value/);
  assert.match(commandError('place trigger "T" at r0c0 { = 2 }'), /expected: Label = value/);
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay = 2 } extra'), /the \{ \.\.\. \} body must end with "\}"/);
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay = 2'), /the \{ \.\.\. \} body must end with "\}"/);
});

test("a colour in a multi-line body is a colour, not a comment", () => {
  // The one-line form works; the same option on its own line loses everything after "#".
  const oneLine = parseScript('place text "X" at r0c0 { Text Color = #ff0000 }');
  assert.deepEqual(oneLine[0].options, { "Text Color": "#ff0000" });
  const manyLines = parseScript('place text "X" at r0c0 {\n  Text Color = #ff0000\n}');
  assert.deepEqual(manyLines[0].options, { "Text Color": "#ff0000" });
});

test("a colour in a multi-line options body is a colour, not a comment", () => {
  const actions = parseScript('options "X" {\n  Text Color = #00ff00\n  Text = "Hello"\n}');
  assert.deepEqual(actions[0].changes, { "Text Color": "#00ff00", Text: "Hello" });
});

test("a mistake inside a multi-line body is reported on its own line", () => {
  const message = scriptError('place trigger "T" at r0c0\noptions "T" {\n  Trigger Delay = 2\n  Bogus Line\n}');
  assert.match(message, /^Line 4:/, message);
});

// ================================================================ commands: options / option
group("commands: options and option");

test("options \"name\" { … } changes several options at once", () => {
  const action = parseCommand('options "Forward Pass" { Trigger Delay = 2; Max Triggers = 1 }');
  assert.deepEqual(action, { kind: "option", name: "Forward Pass", changes: { "Trigger Delay": 2, "Max Triggers": 1 }, raw: { "Trigger Delay": "2", "Max Triggers": "1" }, at: null });
});

test("options takes a position before the body", () => {
  const action = parseCommand('options "T" at r1c1 { Trigger Delay = 2 }');
  assert.equal(action.at, "r1c1");
  assert.deepEqual(action.changes, { "Trigger Delay": 2 });
});

test("options with nothing to set, or with no body, is refused", () => {
  assert.match(commandError('options "T" { }'), /options "T" sets nothing/);
  assert.match(commandError('options "T"'), /expected: options "Device Name" \{ Label = value \.\.\. \}/);
});

test("option \"name\" \"Label\" = value changes one option", () => {
  assert.deepEqual(parseCommand('option "Forward Pass" "Trigger Delay" = 2'), {
    kind: "option",
    name: "Forward Pass",
    label: "Trigger Delay",
    value: 2,
    raw: { "Trigger Delay": "2" },
    at: null,
  });
});

test("option keeps the exact text next to the value", () => {
  const off = parseCommand('option "T" "When triggered, transmit on" = No');
  assert.equal(off.value, false);
  assert.equal(off.raw["When triggered, transmit on"], "No");
  const digits = parseCommand('option "T" "Max Triggers" = 0123');
  assert.equal(digits.value, 123);
  assert.equal(digits.raw["Max Triggers"], "0123");
  assert.equal(parseCommand('option "T" "X" = 1.50').raw.X, "1.50");
});

test("option values: numbers, switches, quoted text, empty text", () => {
  assert.equal(parseCommand('option "T" "X" = -3').value, -3);
  assert.equal(parseCommand('option "T" "X" = true').value, true);
  assert.equal(parseCommand('option "T" "X" = ""').value, "");
  assert.equal(parseCommand('option "T" "Text" = "Meet at the gate"').value, "Meet at the gate");
  assert.equal(parseCommand('option "T" "Text" = "Meet at the gate"').at, null, "\" at \" inside quotes is not a position");
});

test("option takes a position after the value", () => {
  const action = parseCommand('option "T" "Text" = "Meet at the gate" at r1c1');
  assert.equal(action.value, "Meet at the gate");
  assert.equal(action.at, "r1c1");
});

test("the label must be quoted, and the error shows both forms", () => {
  const message = commandError('option "T" Trigger Delay = 2');
  assert.match(message, /expected: option "Device Name" "Sidebar Label" = value \[at <pos>\]/);
  assert.match(message, /options "Device Name" \{ Label = value \.\.\. \}/);
  assert.match(commandError('option "T" "Trigger Delay" ='), /expected: option/);
});

group("commands: map options");

test("map options are set with the device name \"map\"", () => {
  assert.deepEqual(parseCommand('option map "Game Clock" = "Count Up"'), { kind: "option", name: "map", label: "Game Clock", value: "Count Up", raw: { "Game Clock": "Count Up" }, at: null });
  assert.deepEqual(parseCommand("options map { Game Clock = Count Up; Teams = Free For All }").changes, { "Game Clock": "Count Up", Teams: "Free For All" });
  assert.equal(parseCommand('options "map settings" { Teams = Free For All }').name, "map settings");
  assert.equal(parseCommand('options "Map Options" { Teams = Free For All }').name, "Map Options");
});

// ================================================================ commands: wire
group("commands: wire and unwire");

const WIRES = [
  ['wire "A" -> "B"', { kind: "wire", from: "A", to: "B" }],
  ["wire 'A' -> 'B'", { kind: "wire", from: "A", to: "B" }],
  ["wire A to B", { kind: "wire", from: "A", to: "B" }],
  ['wire "A" → "B"', { kind: "wire", from: "A", to: "B" }],
  ['connect "A" -> "B"', { kind: "wire", from: "A", to: "B" }],
  ['wire "Run NN" -> "Forward Pass"', { kind: "wire", from: "Run NN", to: "Forward Pass" }],
  ['wire "A" -> "B" "Deactivate trigger"', { kind: "wire", from: "A", to: "B", toConnection: "Deactivate trigger" }],
  ['wire "A" "Button pressed" -> "B"', { kind: "wire", from: "A", to: "B", fromConnection: "Button pressed" }],
  ['wire "Run NN" "Button pressed" -> "Forward Pass" "Deactivate trigger"', { kind: "wire", from: "Run NN", to: "Forward Pass", fromConnection: "Button pressed", toConnection: "Deactivate trigger" }],
  ['unwire "A" -> "B"', { kind: "unwire", from: "A", to: "B" }],
  ["unwire A to B", { kind: "unwire", from: "A", to: "B" }],
  ['disconnect "A" -> "B"', { kind: "unwire", from: "A", to: "B" }],
];

for (const [line, expected] of WIRES) {
  test(line, () => {
    assert.deepEqual(parseCommand(line), expected);
  });
}

for (const bad of ['wire "A" ->', 'wire "A" "B"', 'wire "A" -> "B" Deactivate', 'wire "A" -> "B" "x" "y"', 'unwire "A"']) {
  test(`${bad} is refused with the expected form`, () => {
    assert.match(commandError(bad), /expected: wire "From Device" \["output name"\] -> "To Device" \["input name"\]/);
  });
}

test("unwire with connection names removes that one wire, not every wire between the two", () => {
  // Two devices can be joined by several wires (trigger → activate and trigger → deactivate).
  // Naming the connections must not be silently ignored.
  const action = parseCommand('unwire "A" "Triggered" -> "B" "Deactivate trigger"');
  assert.equal(action.kind, "unwire");
  assert.equal(action.fromConnection, "Triggered");
  assert.equal(action.toConnection, "Deactivate trigger");
});

// ================================================================ commands: remove
group("commands: remove");

const REMOVES = [
  ['remove "Old Trigger"', { kind: "remove", name: "Old Trigger", at: null }],
  ["remove Old", { kind: "remove", name: "Old", at: null }],
  ['delete device "X"', { kind: "remove", name: "X", at: null }],
  ["remove at r1c1", { kind: "remove", at: "r1c1" }],
  ["remove at 100,200", { kind: "remove", at: "100,200" }],
  ["remove at world 100,200", { kind: "remove", at: "world 100,200" }],
  ["remove device at r0c0", { kind: "remove", at: "r0c0" }],
  ['remove "X" at r1c1', { kind: "remove", name: "X", at: "r1c1" }],
];

for (const [line, expected] of REMOVES) {
  test(line, () => {
    assert.deepEqual(clean(parseCommand(line)), expected);
  });
}

test("remove with an unquoted name of several words is refused", () => {
  assert.match(commandError("remove Old Trigger"), /expected: remove "Device Name" {2}or {2}remove at <pos>/);
  assert.match(commandError('remove ""'), /expected: remove/);
});

// ================================================================ commands: property
group("commands: property");

const PROPERTIES = [
  ["property score = 0", { name: "score", default: 0, propertyType: "Number", scope: "global", at: null }],
  ["property x = -3", { name: "x", default: -3, propertyType: "Number", scope: "global", at: null }],
  ["property x = 1.0", { name: "x", default: 1, propertyType: "Number", scope: "global", at: null }],
  ['property title = "hi"', { name: "title", default: "hi", propertyType: "Text", scope: "global", at: null }],
  ["property title = 'single'", { name: "title", default: "single", propertyType: "Text", scope: "global", at: null }],
  ['property title = ""', { name: "title", default: "", propertyType: "Text", scope: "global", at: null }],
  ["property done = true", { name: "done", default: true, propertyType: "True/False", scope: "global", at: null }],
  ["property done = false", { name: "done", default: false, propertyType: "True/False", scope: "global", at: null }],
  ["property done = TRUE", { name: "done", default: true, propertyType: "True/False", scope: "global", at: null }],
  ['property "my prop" = "hi"', { name: "my prop", default: "hi", propertyType: "Text", scope: "global", at: null }],
  ['property "weight1-1" = -80 at r2c0', { name: "weight1-1", default: -80, propertyType: "Number", scope: "global", at: "r2c0" }],
  ['property title = "hi" type Text scope player', { name: "title", default: "hi", propertyType: "Text", scope: "player", at: null }],
  ["property n = 5 scope player", { name: "n", default: 5, propertyType: "Number", scope: "player", at: null }],
  ["property n = 5 scope Player", { name: "n", default: 5, propertyType: "Number", scope: "player", at: null }],
  ["property n = 5 scope team", { name: "n", default: 5, propertyType: "Number", scope: "team", at: null }],
  ["property n = 5 type number scope team", { name: "n", default: 5, propertyType: "Number", scope: "team", at: null }],
  ["property done = false type true/false", { name: "done", default: false, propertyType: "True/False", scope: "global", at: null }],
  ["property n = 5 at r1c1", { name: "n", default: 5, propertyType: "Number", scope: "global", at: "r1c1" }],
  // text that looks like other syntax stays text
  ['property x = "a at b"', { name: "x", default: "a at b", propertyType: "Text", scope: "global", at: null }],
  ['property x = "#ff0000"', { name: "x", default: "#ff0000", propertyType: "Text", scope: "global", at: null }],
  // other spellings of the command
  ["prop x = 5", { name: "x", default: 5, propertyType: "Number", scope: "global", at: null }],
  ["set property x = 5", { name: "x", default: 5, propertyType: "Number", scope: "global", at: null }],
];

for (const [line, expected] of PROPERTIES) {
  test(line, () => {
    assert.deepEqual(parseCommand(line), { kind: "property", ...expected });
  });
}

test("a default that is not a whole number is refused, with the way around it", () => {
  const message = commandError("property x = 0.5");
  assert.match(message, /Property default 0\.5 is not an integer/);
  assert.match(message, /Gimkit stores whole numbers only/);
  assert.match(message, /×100 → 50/);
  assert.match(commandError("property x = -2.5"), /is not an integer/);
});

test("a default and a requested type that disagree are refused", () => {
  assert.match(commandError('property x = "a" type number'), /Property default "a" is Text but type Number was requested/);
  assert.match(commandError("property x = 5 type text"), /Property default 5 is Number but type Text was requested/);
  assert.match(commandError("property x = 1 type boolean"), /is Number but type True\/False was requested/);
});

test("an unknown type or scope is refused with the allowed words", () => {
  assert.match(commandError("property x = 5 type Banana"), /Unknown property type "Banana".*use Number, Text or True\/False/);
  assert.match(commandError("property x = 5 scope everyone"), /Unknown property scope "everyone".*use global, player or team/);
});

test("a default must be a literal; a computed value points to block code", () => {
  const message = commandError("property x = abc");
  assert.match(message, /the default must be a literal \(number, "text", true\/false\)/);
  assert.match(message, /blocks "Trigger" \{ property x = \.\.\. \}/);
  assert.match(commandError("property x = {a} + 1"), /the default must be a literal/);
});

test("a property needs a default, and a name with spaces needs quotes", () => {
  assert.match(commandError("property n"), /expected: property <name> = <value> \[type Number\|Text\|True\/False\] \[scope global\|player\|team\] \[at <pos>\]/);
  assert.match(commandError("property n type text"), /expected: property <name> = <value>/);
  assert.match(commandError("property my prop = 5"), /a property name with spaces must be quoted: property "my prop" = \.\.\./);
});

test("a number too large to be exact gives a warning, not a silent change", () => {
  const action = parseCommand("property x = 9007199254740993");
  assert.match(action.warning, /9007199254740993 is beyond the exact integer range/);
});

test("a malformed number is an error, not a Text property", () => {
  // "1.2.3" and "5." are typing mistakes in a number. Making a Text property that holds
  // "1.2.3" hides the mistake until the arithmetic on it fails in the game.
  assert.throws(() => parseCommand("property x = 1.2.3"), /number|literal/i);
  assert.throws(() => parseCommand("property x = 5."), /number|literal/i);
});

// ================================================================ commands: trigger / button / text
group("commands: trigger, button and text option words");

test("trigger: the documented option words map to the catalog options", () => {
  const action = parseCommand('trigger "Step" receives go hidden delay 2 max 1');
  assert.equal(action.kind, "trigger");
  assert.equal(action.name, "Step");
  assert.equal(action.channel, "go");
  assert.deepEqual(words(action), { visibleInGame: "No", triggerDelay: 2, maxTriggers: 1 });
});

const TRIGGER_WORDS = [
  ["hidden", { visibleInGame: "No" }],
  ["invisible", { visibleInGame: "No" }],
  ["visible", { visibleInGame: "Yes" }],
  ["delay 2", { triggerDelay: 2 }],
  ["delay 1.5", { triggerDelay: 1.5 }],
  ["max 1", { maxTriggers: 1 }],
  ["transmits done", { channelToTrigger: "done" }],
  ['transmits "all done"', { channelToTrigger: "all done" }],
  // a channel name is text: the word Yes stays the text "Yes"
  ["transmits Yes", { channelToTrigger: "Yes" }],
  ["transmits 007", { channelToTrigger: "007" }],
];

for (const [written, expected] of TRIGGER_WORDS) {
  test(`trigger … ${written}`, () => {
    assert.deepEqual(words(parseCommand(`trigger "T" receives go ${written}`)), expected);
  });
}

for (const verb of ["receives go", "listens to go", "<- go", "on channel go", 'receives "go"']) {
  test(`trigger "T" ${verb}`, () => {
    const action = parseCommand(`trigger "T" ${verb}`);
    assert.deepEqual(action, { kind: "trigger", name: "T", channel: "go", at: null });
  });
}

test("trigger: a channel of several words is quoted, and a position may follow the words", () => {
  assert.equal(parseCommand('trigger "T" receives "two words"').channel, "two words");
  const action = parseCommand('trigger "T" receives go hidden at r1c1');
  assert.equal(action.at, "r1c1");
  assert.deepEqual(words(action), { visibleInGame: "No" });
});

test("trigger: mistakes in the option words are named", () => {
  assert.match(commandError('trigger "T" receives go delay abc'), /Option "delay" needs a number.*got "abc"/);
  assert.match(commandError('trigger "T" receives go delay'), /Option "delay" needs a value/);
  const unknown = commandError('trigger "T" receives go bogus');
  assert.match(unknown, /Unknown trigger option "bogus"/);
  assert.match(unknown, /allowed: hidden, invisible, visible, delay, max, transmits/);
  assert.match(unknown, /option "trigger name" "Sidebar Label" = value/);
  assert.match(commandError('trigger "T"'), /expected: trigger "Name" receives <channel>/);
});

test("trigger: the same setting given twice is refused", () => {
  // An options body refuses a label that is set twice; the short words should not quietly
  // let the last one win.
  assert.throws(() => parseCommand('trigger "T" receives go hidden visible'), /twice|both|conflict/i);
  assert.throws(() => parseCommand('trigger "T" receives go delay 2 delay 3'), /twice|both|conflict/i);
});

for (const verb of ["transmits go", "sends go", "-> go", "transmits on channel go", 'transmits "go"']) {
  test(`button "B" ${verb}`, () => {
    assert.deepEqual(parseCommand(`button "B" ${verb}`), { kind: "button", name: "B", channel: "go", at: null });
  });
}

test("button: message, hidden, visible and a position", () => {
  const action = parseCommand('button "Run NN" transmits nn-forward message "Run the network" hidden');
  assert.equal(action.channel, "nn-forward");
  assert.deepEqual(words(action), { guiMessage: "Run the network", visibleInGame: "No" });
  assert.equal(parseCommand('button "Run NN" transmits nn-forward at r7c2').at, "r7c2");
  assert.deepEqual(words(parseCommand('button "B" transmits go visible')), { visibleInGame: "Yes" });
});

test("button: the message is text, whatever it looks like", () => {
  assert.deepEqual(words(parseCommand('button "B" transmits go message Yes')), { guiMessage: "Yes" });
  assert.deepEqual(words(parseCommand('button "B" transmits go message 007')), { guiMessage: "007" });
});

test("button: mistakes are named", () => {
  const unknown = commandError('button "B" transmits go size 3');
  assert.match(unknown, /Unknown button option "size".*allowed: message, hidden, visible/);
  assert.match(commandError('button "B" transmits go message'), /Option "message" needs a value/);
  assert.match(commandError('button "B"'), /expected: button "Name" transmits <channel> \[message "\.\.\."\] \[at <pos>\]/);
});

test("text: the content is also the name the device is found by", () => {
  const action = parseCommand('text "=== XOR ===" size 32 at r0c0');
  assert.equal(action.kind, "text");
  assert.equal(action.text, "=== XOR ===");
  assert.equal(action.name, "=== XOR ===");
  assert.equal(action.at, "r0c0");
  assert.deepEqual(words(action), { fontSize: 32 });
});

test("text: quoted content keeps \" at \", \"#\" and \"//\"", () => {
  assert.equal(parseCommand('text "Hello at noon # really" at r0c0').text, "Hello at noon # really");
  assert.equal(parseCommand('text "Hello at noon # really" at r0c0').at, "r0c0");
  assert.equal(parseCommand('text "a // b"').text, "a // b");
});

test("text: unquoted content of several words, size and colour", () => {
  assert.equal(parseCommand("text Hello world at r0c0").text, "Hello world");
  assert.deepEqual(words(parseCommand('text "Hi" size 32 color #ff0000')), { fontSize: 32, color: "#ff0000" });
  assert.deepEqual(words(parseCommand('text "Hi" color red')), { color: "red" });
});

test("text: mistakes are named", () => {
  assert.match(commandError('text "Hi" size big'), /Option "size" needs a number.*got "big"/);
  assert.match(commandError('text ""'), /missing content/);
  assert.match(commandError('text "Hi" bogus 3'), /Unknown text option "bogus".*allowed: size, color/);
});

// ================================================================ commands: layout
group("commands: layout");

const LAYOUTS = [
  ["layout origin 100,120", { kind: "layout", originX: 100, originY: 120 }],
  ["layout gap 110,80", { kind: "layout", gapX: 110, gapY: 80 }],
  ["layout origin 72,72 gap 95,68", { kind: "layout", originX: 72, originY: 72, gapX: 95, gapY: 68 }],
  ["layout gap 30,40 origin 10,20", { kind: "layout", originX: 10, originY: 20, gapX: 30, gapY: 40 }],
  ["layout origin -500,-600", { kind: "layout", originX: -500, originY: -600 }],
  ["LAYOUT ORIGIN 1,2", { kind: "layout", originX: 1, originY: 2 }],
  ["layout fit 10x3", { kind: "layout", fitRows: 10, fitCols: 3 }],
  ["layout fit 10 x 3", { kind: "layout", fitRows: 10, fitCols: 3 }],
  ["layout fit 10,3", { kind: "layout", fitRows: 10, fitCols: 3 }],
  ["layout fit 10 rows x 3 cols", { kind: "layout", fitRows: 10, fitCols: 3 }],
  ["layout fit 10 x 3 columns", { kind: "layout", fitRows: 10, fitCols: 3 }],
];

for (const [line, expected] of LAYOUTS) {
  test(line, () => {
    assert.deepEqual(parseCommand(line), expected);
  });
}

// A layout line that is half understood would put every device in the wrong place, so
// anything not understood is an error that quotes the part it could not read.
const LAYOUT_ERRORS = [
  ["layout origin 100 120", /did not understand "origin 100 120"/],
  ["layout gpa 110,80", /did not understand "gpa 110,80"/],
  ["layout gap 95.5,68", /did not understand "gap 95\.5,68"/],
  ["layout origin 1.5,2", /did not understand "origin 1\.5,2"/],
  ["layout gap -5,10", /did not understand "gap -5,10"/],
  ["layout banana", /did not understand "banana"/],
  ["layout origin 1,2 origin 3,4", /did not understand "origin 3,4"/],
  ["layout origin 1,2 banana", /did not understand "banana"/],
  ["layout fit 3", /did not understand "fit 3"/],
  ["layout gap 0,10", /gaps must be at least 1/],
  ["layout fit 0x3", /fit needs at least 1 row and 1 column/],
  ["layout fit 2x2 origin 1,2", /"fit" works out the origin and gap itself; use it on its own/],
];

for (const [line, pattern] of LAYOUT_ERRORS) {
  test(`${line} is refused`, () => {
    const message = commandError(line);
    assert.match(message, /^Cannot parse layout command/);
    assert.match(message, pattern);
  });
}

test("a layout error shows the forms that work", () => {
  assert.match(commandError("layout banana"), /use "layout origin X,Y gap X,Y" or "layout fit ROWSxCOLS"/);
});

test("a command word on its own explains how to use it", () => {
  // "Unknown command" is wrong for a word that IS a command; the reader needs the form.
  assert.match(commandError("layout"), /layout origin X,Y|layout fit/);
  assert.match(commandError("remove"), /remove "Device Name"/);
  assert.match(commandError("blocks"), /blocks "/);
});

// ================================================================ commands: comments
group("commands: comments");

test("whole-line and trailing comments are dropped, and line numbers stay true", () => {
  const actions = parseScript('# a comment\nplace trigger "T" at r0c0 # trailing\n// another\n\nplace button "B" at r0c1 // trailing');
  assert.equal(actions.length, 2);
  assert.deepEqual([actions[0].line, actions[1].line], [2, 5]);
  assert.equal(actions[0].at, "r0c0");
  assert.equal(actions[1].at, "r0c1");
  assert.equal(actions[0].source, 'place trigger "T" at r0c0', "the source text is the line without its comment");
});

test("a script of only comments and blank lines is empty", () => {
  assert.deepEqual(parseScript("   \n\n# only comments\n// here\n"), []);
  assert.deepEqual(parseScript(""), []);
});

test("\"#\" and \"//\" inside quotes are text", () => {
  const actions = parseScript('text "#1 player" at r0c0\ntext "a // b # c" at r0c1\nplace trigger "T#1" at r0c2\noption "X" "Text" = "Hello # world"');
  assert.equal(actions[0].text, "#1 player");
  assert.equal(actions[1].text, "a // b # c");
  assert.equal(actions[2].name, "T#1");
  assert.equal(actions[3].value, "Hello # world");
});

test("a colour like #ff0000 is a value; a comment after it is still a comment", () => {
  const actions = parseScript('option "X" "Text Color" = #ff0000\noption "X" "Text Color" = #ff0000 # red\ntext "Hi" color #00ff00 // green');
  assert.equal(actions[0].value, "#ff0000");
  assert.equal(actions[1].value, "#ff0000");
  assert.deepEqual(words(actions[2]), { color: "#00ff00" });
});

test("the \"//\" of a web address is not a comment", () => {
  const actions = parseScript('option "P" "Image" = https://example.com/a.png\noption "P" "Image" = https://example.com/a.png // the image');
  assert.equal(actions[0].value, "https://example.com/a.png");
  assert.equal(actions[1].value, "https://example.com/a.png");
});

test("comments inside a multi-line options body", () => {
  const actions = parseScript('options "T" {\n  Trigger Delay = 2   # seconds\n  Max Triggers = 1    // once\n}');
  assert.deepEqual(actions[0].changes, { "Trigger Delay": 2, "Max Triggers": 1 });
});

test("text with \"#\" or a web address inside a multi-line options body stays whole", () => {
  assert.deepEqual(parseScript('place text "X" at r0c0 {\n  Text = "#1 fan"\n}')[0].options, { Text: "#1 fan" });
  assert.deepEqual(parseScript('place text "X" at r0c0 {\n  Text = Visit http://example.com/a now\n}')[0].options, { Text: "Visit http://example.com/a now" });
});

test("comments inside a blocks body, also ones that contain braces", () => {
  const source = ['blocks "T" {', "  # was: if A > 1 {", "  set A = 1   # end }", "  // } old", '  broadcast "x # y"', "}", 'place trigger "After" at r0c0'].join("\n");
  const actions = parseScript(source);
  assert.equal(actions.length, 2);
  assert.deepEqual(actions[0].ast.statements, [
    { op: "setVar", name: "A", expr: n(1) },
    { op: "broadcast", channel: "x # y" },
  ]);
  assert.equal(actions[1].line, 7);
});

test("text inside a blocks body keeps \"#\", \"//\" and braces in property names", () => {
  const actions = parseScript('blocks "T" {\n  set A = {a#b}\n  set U = "http://a//b"\n  broadcast "#1 player"\n}');
  assert.deepEqual(actions[0].ast.statements, [
    { op: "setVar", name: "A", expr: p("a#b") },
    { op: "setVar", name: "U", expr: t("http://a//b") },
    { op: "broadcast", channel: "#1 player" },
  ]);
});

test("a comment after a one-line blocks command", () => {
  const actions = parseScript('blocks "T": set A = 1 # one-liner comment\nblocks "T": broadcast "#1 player"');
  assert.equal(actions[0].program, "set A = 1");
  assert.deepEqual(actions[1].ast.statements, [{ op: "broadcast", channel: "#1 player" }]);
});

test("a \"#\" stuck to the end of a line is still a comment, or the error says what is wrong", () => {
  // Today this fails with advice about quoting a device name, which is not the problem.
  let actions;
  try {
    actions = parseScript('place trigger "T" at r0c0 #nospace');
  } catch (err) {
    assert.doesNotMatch(err.message, /must be quoted/, `misleading error: ${err.message}`);
    return;
  }
  assert.equal(actions[0].at, "r0c0");
});

// ================================================================ commands: blocks headers
group("commands: blocks headers");

const HEADERS = [
  ['blocks "T" { set A = 1 }', { name: "T", at: null, clear: true }],
  ['blocks "T": set A = 1', { name: "T", at: null, clear: true }],
  ["blocks T { set A = 1 }", { name: "T", at: null, clear: true }],
  ['blocks "Forward Pass" { set A = 1 }', { name: "Forward Pass", at: null, clear: true }],
  ['blocks "T" append { set A = 1 }', { name: "T", at: null, clear: false }],
  ['blocks "T" replace { set A = 1 }', { name: "T", at: null, clear: true }],
  ['blocks "T" on go { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "channel", channel: "go" } }],
  ['blocks "T" on nn-done { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "channel", channel: "nn-done" } }],
  ['blocks "T" on "my channel" { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "channel", channel: "my channel" } }],
  ['blocks "T" on channel go { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "channel", channel: "go" } }],
  ['blocks "T" when receiving on channel go { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "channel", channel: "go" } }],
  ['blocks "T" when triggered { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "triggered" } }],
  ['blocks "T" when "Button Pressed" { set A = 1 }', { name: "T", at: null, clear: true, event: { kind: "custom", label: "Button Pressed" } }],
  ['blocks "T" at r1c1 { set A = 1 }', { name: "T", at: "r1c1", clear: true }],
  ['blocks "T" at "Other Device" { set A = 1 }', { name: "T", at: '"Other Device"', clear: true }],
  ['blocks "T" at 100, 200 on go append { set A = 1 }', { name: "T", at: "100,200", clear: false, event: { kind: "channel", channel: "go" } }],
  ['blocks "T" on go append: set A = 1', { name: "T", at: null, clear: false, event: { kind: "channel", channel: "go" } }],
];

for (const [line, expected] of HEADERS) {
  test(line, () => {
    const action = plain(parseCommand(line));
    assert.deepEqual(action, { kind: "blocks", ...expected, program: "set A = 1" });
  });
}

test("a blocks action carries the parsed program", () => {
  const action = parseCommand('blocks "T" { set A = 1; set B = A + 1 }');
  assert.deepEqual(action.ast.statements, [
    { op: "setVar", name: "A", expr: n(1) },
    { op: "setVar", name: "B", expr: ["+", v("A"), n(1)] },
  ]);
  assert.deepEqual(action.warnings, []);
});

const HEADER_ERRORS = [
  ['blocks "T" at { set A = 1 }', /"at" needs a position/],
  ['blocks "T" on { set A = 1 }', /"on" needs a channel name/],
  ['blocks "T" when { set A = 1 }', /"when" needs an event, e\.g\. when triggered/],
  ['blocks "T" bogus { set A = 1 }', /unexpected "bogus" in the header.*expected \[at <pos>\] \[on <channel> \| when triggered\] \[append\]/],
  ['blocks "T" { }', /blocks "T" has an empty program/],
  ['blocks "T" { set A = 1 } extra', /the program body must end with "\}"/],
  ['blocks "T" when wire pulse { set A = 1 }', /unexpected "pulse" in the header/],
];

for (const [line, pattern] of HEADER_ERRORS) {
  test(`${line} is refused`, () => {
    assert.match(commandError(line), pattern);
  });
}

test("a block code runs on one event: naming two is refused", () => {
  // Today the last one silently wins and the channel is forgotten.
  assert.throws(() => parseCommand('blocks "T" on go when triggered { set A = 1 }'), /both|one event|already/i);
});

test("a mistake in the block program is reported with the device name", () => {
  assert.match(commandError('blocks "Forward Pass" { set A = B }'), /^blocks "Forward Pass": Variable "B" is read before it is set/);
});

// ================================================================ commands: multi-line blocks bodies
group("commands: multi-line blocks bodies");

test("the body may span lines, hold blank lines and nested braces", () => {
  const source = ['blocks "Forward Pass" {', "  set A = {input1}", "", "  if A > 1 {", "    broadcast go", "  } else {", "    property output1 = A", "  }", "}"].join("\n");
  const actions = parseScript(source);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].line, 1);
  assert.deepEqual(actions[0].ast.statements, [
    { op: "setVar", name: "A", expr: p("input1") },
    { op: "if", cond: ["cmp", ">", v("A"), n(1)], then: [{ op: "broadcast", channel: "go" }], else: [{ op: "setProp", prop: "output1", expr: v("A") }] },
  ]);
});

test("the body may start on the header line and end on the last statement line", () => {
  const actions = parseScript('blocks "T" { set A = 1\n  set B = 2 }');
  assert.equal(actions[0].ast.statements.length, 2);
});

test("multi-line bodies with on <channel>, when <event> and append", () => {
  const source = ['blocks "Result" on nn-done {', '  text = "done"', "}", 'blocks "Zone A" when triggered {', "  broadcast go", "}", 'blocks "Forward Pass" append {', "  broadcast more", "}"].join("\n");
  const actions = parseScript(source);
  assert.deepEqual(actions.map((a) => a.line), [1, 4, 7]);
  assert.deepEqual(actions[0].event, { kind: "channel", channel: "nn-done" });
  assert.deepEqual(actions[1].event, { kind: "triggered" });
  assert.equal(actions[2].clear, false);
  assert.equal(actions[0].clear, true, "without append the new code replaces the old");
});

test("commands after a body keep their real line numbers", () => {
  const actions = parseScript('blocks "T" {\n  set A = 1\n}\nplace trigger "T" at r0c0');
  assert.equal(actions[1].line, 4);
});

test("a body that never closes is reported on the line where it opens", () => {
  assert.match(scriptError('place trigger "T" at r0c0\nblocks "T" {\n  set A = 1'), /^Line 2: unclosed "\{"/);
});

// The line in an error must be the line in the FILE, so the person can jump to it.
const BODY_ERRORS = [
  // [script lines, the line the mistake is on, what the message must contain]
  [['place trigger "T" at r0c0', "", 'blocks "T" {', "  set A = 1", "", "  frobnicate x", "}"], 6, /Cannot parse block statement starting with "frobnicate"/],
  [['blocks "T" {', "  set A = 1", "}", "", 'blocks "T" on go {', "  set B = 2", "  bad line here", "}"], 7, /starting with "bad"/],
  [['place trigger "T" at r0c0', 'blocks "T" {', "  set A = 1", "  if A > 1 {", "    set B = 2 +", "  }", "}"], 5, /Expression is incomplete/],
  [['blocks "T" {', "  # a comment line", "  // another", "  set A = 1 2", "}"], 4, /Unexpected "2" after statement/],
  [['blocks "T" {', "  set A = round(1, 2)", "}"], 2, /round\(\) takes exactly 1 argument/],
];

for (const [lines, line, pattern] of BODY_ERRORS) {
  test(`a syntax error on line ${line} of ${lines.length} is reported as Line ${line}`, () => {
    const message = scriptError(lines.join("\n"));
    assert.match(message, new RegExp(`^Line ${line}:`), message);
    assert.match(message, pattern);
  });
}

test("Windows line endings do not shift the line number", () => {
  const message = scriptError('place trigger "T" at r0c0\r\nblocks "T" {\r\n  set A = 1\r\n  frobnicate x\r\n}\r\n');
  assert.match(message, /^Line 4:/, message);
});

test("an error inside a body is not also reported with a line number of the body alone", () => {
  // The parser counts lines from the start of the body; that number must not leak out next
  // to the real one.
  const message = scriptError('place trigger "T" at r0c0\n\nblocks "T" {\n  set A = 1\n\n  frobnicate x\n}');
  assert.doesNotMatch(message, /\(line [1-5]:/, message);
});

test("an unknown command is reported on its own line", () => {
  assert.match(scriptError('place trigger "T" at r0c0\nfrobnicate\nplace button "B" at r0c1'), /^Line 2: Unknown command: "frobnicate"/);
  assert.match(scriptError('place trigger "T" at r0c0 {\n\n  Trigger Delay = 2\n\n}\nfrobnicate'), /^Line 6: Unknown command/);
});

test("a meaning error (a variable never set) is reported on the line of that statement", () => {
  const message = scriptError('place trigger "T" at r0c0\nblocks "T" {\n  set A = 1\n  set C = B\n}');
  assert.match(message, /Variable "B" is read before it is set/);
  assert.match(message, /^Line 4:/, message);
});

test("a type error is reported on the line of that statement", () => {
  const message = scriptError('blocks "T" {\n  set A = 1\n  set B = 2\n  set C = "a" - 1\n}');
  assert.match(message, /used in arithmetic/);
  assert.match(message, /^Line 4:/, message);
});

test("an unclosed quote is reported on its line, with the column in that line", () => {
  const message = scriptError('place trigger "T" at r0c0\nblocks "T" {\n  set A = 1\n  set B = "unclosed\n}');
  assert.match(message, /Unclosed string/);
  assert.match(message, /^Line 4:/, message);
  // `  set B = "unclosed` — the quote is the 11th character of that line.
  assert.match(message, /column 11\b/, message);
});

test("a character the language does not know is reported on its line", () => {
  const message = scriptError('blocks "T" {\n  set A = 1\n  set B = 2 @ 3\n}');
  assert.match(message, /Unexpected character "@"/);
  assert.match(message, /^Line 3:/, message);
});

// ================================================================ commands: block code needs no device at parse time
group("commands: block code for the other player");

test("\"other\" player blocks are accepted in a script for a Knockout Manager", () => {
  // other.name, other property … exist on Knockout Manager, Tag Zone and Player Proximity.
  // A script is parsed before any device is known, so parsing must not refuse them.
  const actions = parseScript('place knockout manager "KO" at r0c0\nblocks "KO" { other property deaths = 1 }');
  assert.equal(actions.length, 2);
  assert.deepEqual(actions[1].ast.statements, [{ op: "setProp", prop: "deaths", expr: n(1), other: true }]);
});

test("other.name is accepted in a script for a Tag Zone", () => {
  const actions = parseScript('place tag zone "Tag" at r0c0\nblocks "Tag" when "On player tags someone..." { set N = other.name }');
  assert.deepEqual(actions[1].ast.statements, [{ op: "setVar", name: "N", expr: ["other", "name"] }]);
});

test("a block program is parsed the same with or without knowing the device", () => {
  assert.doesNotThrow(() => parseProgram("set N = other.name"));
  assert.doesNotThrow(() => parseProgram("other property deaths = 1"));
  assert.doesNotThrow(() => parseProgram('set X = other.prop("score")'));
});

// ================================================================ commands: small ones
group("commands: the rest");

test("wait, click, press, screenshot, prepare, note", () => {
  assert.deepEqual(parseCommand("wait 500"), { kind: "wait", ms: 500 });
  assert.deepEqual(parseCommand("wait 1.5s"), { kind: "wait", ms: 1500 });
  assert.match(commandError("wait 1.5"), /milliseconds must be whole \(or use seconds: wait 1\.5s\)/);
  assert.deepEqual(parseCommand("click 100,200"), { kind: "click", x: 100, y: 200 });
  assert.deepEqual(parseCommand("press e"), { kind: "press", key: "e" });
  assert.deepEqual(parseCommand("press ctrl+z"), { kind: "press", key: "Control+z" });
  assert.deepEqual(clean(parseCommand("screenshot after-place")), { kind: "screenshot", name: "after-place" });
  assert.deepEqual(parseCommand("prepare"), { kind: "prepare" });
  assert.deepEqual(parseCommand("note hello there"), { kind: "note", text: "hello there" });
});

test("an unknown command is refused by name", () => {
  assert.match(commandError("frobnicate"), /Unknown command: "frobnicate"/);
});

test("read takes a position like remove does", () => {
  const action = parseCommand("read at r1c1");
  assert.equal(action.at, "r1c1");
  assert.ok(!action.name, `"at r1c1" was taken as a device name: ${JSON.stringify(action.name)}`);
});

test("every example in the command language's own header comment parses", () => {
  const examples = [
    "layout origin 72,72 gap 95,68",
    'place trigger "Forward Pass" at r6c0',
    "place property input1 at r1c0",
    "place item granter at r3c3",
    'place "Damage Boost" "DB" at r4c4',
    "property input1 = 0",
    'property "weight1-1" = -80 at r2c0',
    'property title = "hi" type Text scope player',
    'button "Run NN" transmits nn-forward at r7c2',
    'button "Run NN" transmits nn-forward message "Run the network"',
    'trigger "Forward Pass" receives nn-forward',
    'trigger "Step" receives go hidden delay 2 max 1',
    'text "=== XOR ===" size 32 at r0c0',
    'option "Forward Pass" "Trigger Delay" = 2',
    'blocks "Forward Pass" {\n  set A = {input1}\n  property output1 = A\n}',
    'blocks "Set input1=1": property input1 = 1',
    'blocks "Forward Pass" append { broadcast go }',
    'blocks "Result" on nn-done { text = "done" }',
    'blocks "Zone A" when triggered { broadcast go }',
    'place lifecycle "Start" at r0c1 {\n  Event = Game Starts\n  "When event occurs, transmit on" = start\n}',
    'options "Forward Pass" { Trigger Delay = 2; Max Triggers = 1 }',
    'option map "Game Clock" = "Count Up"',
    'wire "Run NN" -> "Forward Pass"',
    'wire "Run NN" "Button pressed" -> "Forward Pass" "Deactivate trigger"',
    'unwire "Run NN" -> "Forward Pass"',
    'remove "Old Trigger"',
    "wait 500",
    "wait 1.5s",
    "click 100,200",
    "press e",
    "screenshot after-place",
    "prepare",
  ];
  const actions = parseScript(examples.join("\n"));
  assert.equal(actions.length, examples.length);
});

// ================================================================ blocks: expressions
group("blocks: values");

const VALUES = [
  ["1", n(1)],
  ["-1", n(-1)],
  ["1.5", n(1.5)],
  [".5", n(0.5)],
  ["true", yes],
  ["false", no],
  ['"hi"', t("hi")],
  ["'hi'", t("hi")],
  ['""', t("")],
  ['"a\\"b"', t('a"b')],
  ['"it\'s"', t("it's")],
  ['"été ✓"', t("été ✓")],
  ["A", v("A")],
  ["total_1", v("total_1")],
  ["{score}", p("score")],
  ["{my prop}", p("my prop")],
  ["{weight1-1}", p("weight1-1")],
  ["{Score ✓}", p("Score ✓")],
  ["prop(x)", p("x")],
  ['prop("a b")', p("a b")],
  ["property(x)", p("x")],
  ["get(x)", p("x")],
];

for (const [source, tree] of VALUES) {
  test(`${source}`, () => {
    assert.deepEqual(parseExpression(source), tree);
  });
}

group("blocks: operators and precedence");

const OPERATORS = [
  ["1 + 2", ["+", n(1), n(2)]],
  ["1 - 2", ["-", n(1), n(2)]],
  ["2 * 3", ["*", n(2), n(3)]],
  ["6 / 2", ["/", n(6), n(2)]],
  ["7 % 2", ["%", n(7), n(2)]],
  ["2 ^ 3", ["^", n(2), n(3)]],
  // * / % bind tighter than + -
  ["1 + 2 * 3", ["+", n(1), ["*", n(2), n(3)]]],
  ["1 * 2 + 3", ["+", ["*", n(1), n(2)], n(3)]],
  ["1 + 6 / 2", ["+", n(1), ["/", n(6), n(2)]]],
  ["1 + 7 % 2", ["+", n(1), ["%", n(7), n(2)]]],
  ["(1 + 2) * 3", ["*", ["+", n(1), n(2)], n(3)]],
  // same level: left to right
  ["1 - 2 - 3", ["-", ["-", n(1), n(2)], n(3)]],
  ["8 / 4 / 2", ["/", ["/", n(8), n(4)], n(2)]],
  ["1 - 2 + 3", ["+", ["-", n(1), n(2)], n(3)]],
  // ^ binds tightest and groups to the right
  ["2 * 3 ^ 2", ["*", n(2), ["^", n(3), n(2)]]],
  ["2 ^ 3 ^ 2", ["^", n(2), ["^", n(3), n(2)]]],
  ["-2 ^ 2", ["neg", ["^", n(2), n(2)]]],
  ["(-2) ^ 2", ["^", n(-2), n(2)]],
  // unary minus
  ["2 * -3", ["*", n(2), n(-3)]],
  ["-A", ["neg", v("A")]],
  ["-{score}", ["neg", p("score")]],
  ["1 - -1", ["-", n(1), n(-1)]],
  // comparisons sit below arithmetic
  ["1 < 2", ["cmp", "<", n(1), n(2)]],
  ["1 <= 2", ["cmp", "<=", n(1), n(2)]],
  ["1 > 2", ["cmp", ">", n(1), n(2)]],
  ["1 >= 2", ["cmp", ">=", n(1), n(2)]],
  ["1 == 2", ["cmp", "==", n(1), n(2)]],
  ["1 = 2", ["cmp", "==", n(1), n(2)]],
  ["1 != 2", ["cmp", "!=", n(1), n(2)]],
  ["1 <> 2", ["cmp", "!=", n(1), n(2)]],
  ["1 + 2 < 3 * 4", ["cmp", "<", ["+", n(1), n(2)], ["*", n(3), n(4)]]],
  // not < and < or
  ["true and false", ["and", yes, no]],
  ["true or false", ["or", yes, no]],
  ["not true", ["not", yes]],
  ["true && false", ["and", yes, no]],
  ["true || false", ["or", yes, no]],
  ["!true", ["not", yes]],
  ["true or false and true", ["or", yes, ["and", no, yes]]],
  ["true and false or true", ["or", ["and", yes, no], yes]],
  ["not true and false", ["and", ["not", yes], no]],
  ["not (true and false)", ["not", ["and", yes, no]]],
  ["not 1 < 2", ["not", ["cmp", "<", n(1), n(2)]]],
  ["1 < 2 and 2 < 3", ["and", ["cmp", "<", n(1), n(2)], ["cmp", "<", n(2), n(3)]]],
  ["A > 1 and B == 0", ["and", ["cmp", ">", v("A"), n(1)], ["cmp", "==", v("B"), n(0)]]],
  // a real line from a neural-network build
  ["{bias1} + A * {weight1-1}", ["+", p("bias1"), ["*", v("A"), p("weight1-1")]]],
  ["({H1}*{w31} + H2*{w32}) / 100 + {bias3}", ["+", ["/", ["+", ["*", p("H1"), p("w31")], ["*", v("H2"), p("w32")]], n(100)], p("bias3")]],
];

for (const [source, tree] of OPERATORS) {
  test(`${source}`, () => {
    assert.deepEqual(parseExpression(source), tree);
  });
}

test("a chained comparison is refused and the fix is shown", () => {
  assert.match(expressionError("1 < 2 < 3"), /Chained comparisons are not supported — write "a < b and b < c"/);
});

group("blocks: functions");

const FUNCTIONS = [
  ["round(1.5)", ["round", n(1.5)]],
  ["floor(1.5)", ["floor", n(1.5)]],
  ["ceil(1.5)", ["ceil", n(1.5)]],
  ["abs(-1)", ["abs", n(-1)]],
  ["sqrt(4)", ["sqrt", n(4)]],
  ["neg(1)", ["neg", n(1)]],
  ["ln(1)", ["ln", n(1)]],
  ["log10(1)", ["log10", n(1)]],
  ["exp(1)", ["exp", n(1)]],
  ["pow10(1)", ["pow10", n(1)]],
  ["sin(1)", ["sin", n(1)]],
  ["cos(1)", ["cos", n(1)]],
  ["tan(1)", ["tan", n(1)]],
  ["asin(1)", ["asin", n(1)]],
  ["acos(1)", ["acos", n(1)]],
  ["atan(1)", ["atan", n(1)]],
  ["random(1, 6)", ["random", n(1), n(6)]],
  ["text(5)", ["tostr", n(5)]],
  ['number("5")', ["tonum", t("5")]],
  ['len("abc")', ["len", t("abc")]],
  ["commas(1000)", ["commas", n(1000)]],
  ['substr("abc", 1, 2)', ["substr", t("abc"), n(1), n(2)]],
  ['charat("abc", 1)', ["charat", t("abc"), n(1)]],
  ['firstchar("abc")', ["firstchar", t("abc")]],
  ['lastchar("abc")', ["lastchar", t("abc")]],
  ['randomchar("abc")', ["randomchar", t("abc")]],
  ['indexof("abc", "b")', ["indexof", t("abc"), t("b")]],
  ['lastindexof("abc", "b")', ["lastindexof", t("abc"), t("b")]],
  ["iseven(2)", ["is", "even", n(2)]],
  ["isodd(2)", ["is", "odd", n(2)]],
  ["isprime(2)", ["is", "prime", n(2)]],
  ["iswhole(2)", ["is", "whole", n(2)]],
  ["ispositive(2)", ["is", "positive", n(2)]],
  ["isnegative(2)", ["is", "negative", n(2)]],
  ["divisible(4, 2)", ["divisible", n(4), n(2)]],
  ["teamscore(1)", ["teamscore", n(1)]],
  ["islive()", ["game", "live"]],
  ["isassignment()", ["game", "assignment"]],
  ["gametime()", ["game", "seconds"]],
  ["player.name", ["player", "name"]],
  ["player.id", ["player", "id"]],
  ["player.team", ["player", "team"]],
  ["player.score", ["player", "score"]],
  ["player.health", ["player", "health"]],
  ["player.shield", ["player", "shield"]],
  ["other.name", ["other", "name"]],
  ["other.id", ["other", "id"]],
  ["other.team", ["other", "team"]],
  ['other.prop("x")', ["otherprop", t("x")]],
  // device value blocks by their short name, or by the block's own name
  ["minutes()", ["call", "get_minutes"]],
  ["seconds()", ["call", "get_seconds"]],
  ["timeleft()", ["call", "get_time_left_formatted"]],
  ["get_minutes()", ["call", "get_minutes"]],
  ["playercount()", ["call", "get_player_count"]],
  // functions nest and mix with operators
  ["round({score} / 2) + 1", ["+", ["round", ["/", p("score"), n(2)]], n(1)]],
  ["abs(A - B) < 0.5", ["cmp", "<", ["abs", ["-", v("A"), v("B")]], n(0.5)]],
];

for (const [source, tree] of FUNCTIONS) {
  test(`${source}`, () => {
    assert.deepEqual(parseExpression(source), tree);
  });
}

group("blocks: text and +");

const JOINS = [
  ['"a" + 1', ["join", t("a"), n(1)]],
  ['1 + "a"', ["join", n(1), t("a")]],
  ['"a" + "b" + "c"', ["join", ["join", t("a"), t("b")], t("c")]],
  // numbers before the text are added first, numbers after it are appended
  ['1 + 2 + "a"', ["join", ["+", n(1), n(2)], t("a")]],
  ['"a" + 1 + 2', ["join", ["join", t("a"), n(1)], n(2)]],
  ['"XOR = " + {net_output}', ["join", t("XOR = "), p("net_output")]],
  ['player.name + 1', ["join", ["player", "name"], n(1)]],
  ['A + "x"', ["join", v("A"), t("x")]],
  ['text(5) + 1', ["join", ["tostr", n(5)], n(1)]],
  // with no text in sight, + is addition
  ["{p} + 1", ["+", p("p"), n(1)]],
  ["A + B", ["+", v("A"), v("B")]],
  ["player.score + 1", ["+", ["player", "score"], n(1)]],
];

for (const [source, tree] of JOINS) {
  test(`${source}`, () => {
    assert.deepEqual(parseExpression(source), tree);
  });
}

test("a property known to be Text makes + a join; a Number property keeps it addition", () => {
  assert.deepEqual(retypeExpr(["+", p("p"), n(1)], { p: "Text" }), ["join", p("p"), n(1)]);
  assert.deepEqual(retypeExpr(["+", p("p"), p("q")], { p: "Text", q: "Number" }), ["join", p("p"), p("q")]);
  assert.deepEqual(retypeExpr(["+", p("p"), p("q")], { p: "Number", q: "Number" }), ["+", p("p"), p("q")]);
  assert.deepEqual(statements('set A = {p} + "x"', { propTypes: { p: "Text" } })[0].expr, ["join", p("p"), t("x")]);
});

test("exprType tells numbers, text and true/false apart", () => {
  assert.equal(exprType(n(1)), "number");
  assert.equal(exprType(t("a")), "text");
  assert.equal(exprType(yes), "bool");
  assert.equal(exprType(["join", t("a"), n(1)]), "text");
  assert.equal(exprType(["cmp", "<", n(1), n(2)]), "bool");
  assert.equal(exprType(["player", "name"]), "text");
  assert.equal(exprType(["player", "score"]), "number");
  assert.equal(exprType(["tostr", n(1)]), "text");
  assert.equal(exprType(["tonum", t("1")]), "number");
  assert.equal(exprType(["len", t("a")]), "number");
  assert.equal(exprType(["game", "live"]), "bool");
  assert.equal(exprType(["game", "seconds"]), "number");
  // A property or variable can hold anything unless its type is known.
  assert.equal(exprType(p("x")), null);
  assert.equal(exprType(v("A")), null);
  assert.equal(exprType(p("x"), { x: "Number" }), "number");
  assert.equal(exprType(p("x"), { x: "Text" }), "text");
  assert.equal(exprType(p("x"), { x: "True/False" }), "bool");
});

test("isTextExpr and walkExpr", () => {
  assert.equal(isTextExpr(t("a")), true);
  assert.equal(isTextExpr(n(1)), false);
  assert.equal(isTextExpr(p("x")), false);
  assert.equal(isTextExpr(p("x"), { x: "Text" }), true);
  assert.equal(isTextExpr(["player", "name"]), true);
  const seen = [];
  walkExpr(["+", p("a"), ["*", v("B"), n(2)]], (e) => seen.push(e[0]));
  assert.deepEqual(seen, ["+", "prop", "*", "var", "num"]);
});

test("PROP_REF_RE finds {property} references in text", () => {
  assert.deepEqual("x {a} y {b c} {} { d} {e=f} {weight1-1}".match(PROP_REF_RE), ["{a}", "{b c}", "{weight1-1}"]);
});

group("blocks: expression errors");

const EXPRESSION_ERRORS = [
  // prop() takes a NAME, never a computed value
  ["prop(x + 1)", /prop\(\) takes one property name — write \{name\}, or quote it: prop\("weight1-1"\)/],
  ["prop(1)", /prop\(\) takes one property name/],
  ["prop(weight1-1)", /prop\(\) takes one property name — write \{name\}, or quote it/],
  ["prop({x} + 1)", /prop\(\) takes one property name/],
  ["prop()", /prop\(\) takes exactly 1 argument/],
  // wrong number of arguments
  ["round()", /round\(\) takes exactly 1 argument/],
  ["round(1, 2)", /round\(\) takes exactly 1 argument/],
  ["random(1)", /random\(\) takes exactly 2 arguments/],
  ["divisible(4)", /divisible\(\) takes exactly 2 arguments/],
  // things Gimkit has no block for
  ["max(1, 2)", /max\(\) has no Gimkit block\. Use an if instead/],
  ["min(1, 2)", /min\(\) has no Gimkit block\. Use an if instead/],
  ["frob(1)", /Unknown function frob\(\) — known: round floor ceil/],
  ["player.bogus", /Unknown player field "bogus" — use player\.name, \.id, \.team, \.score, \.health or \.shield/],
  ["other.bogus", /Unknown other field "bogus" — use other\.name, \.id, \.team or \.prop\("name"\)/],
  // malformed input
  ["1.2.3", /Bad number "1\.2\.3"/],
  ["1 2", /Trailing tokens in expression: "2"/],
  ["(1", /Expected "\)" to close the parenthesis/],
  ["1)", /Trailing tokens in expression: "\)"/],
  ["", /Expression is incomplete/],
  ["1 +", /Expression is incomplete/],
  ["* 2", /Unexpected "\*" in expression/],
  ["@", /Unexpected character "@"/],
  ["if", /Unexpected keyword "if" inside an expression/],
  ['"unclosed', /Unclosed string/],
];

for (const [source, pattern] of EXPRESSION_ERRORS) {
  test(`${JSON.stringify(source)} is refused`, () => {
    assert.match(expressionError(source), pattern);
  });
}

test("scientific notation is refused with a message about the number", () => {
  // "1e5" reads as a number to most people; "Trailing tokens: e5" does not say what to write.
  assert.match(expressionError("1e5"), /number|100000/i);
});

// ================================================================ blocks: statements
group("blocks: statements");

const STATEMENTS = [
  // variables
  ["set A = 1", [{ op: "setVar", name: "A", expr: n(1) }]],
  ["let A = 1", [{ op: "setVar", name: "A", expr: n(1) }]],
  ["A = 1", [{ op: "setVar", name: "A", expr: n(1) }]],
  ["var A = 5", [{ op: "setVar", name: "A", expr: n(5) }]],
  ["var A", [{ op: "declare", name: "A" }]],
  ["declare A", [{ op: "declare", name: "A" }]],
  ["set A = 1; set B = 2", [{ op: "setVar", name: "A", expr: n(1) }, { op: "setVar", name: "B", expr: n(2) }]],
  ["set A = 1\nset B = A", [{ op: "setVar", name: "A", expr: n(1) }, { op: "setVar", name: "B", expr: v("A") }]],
  // change by
  ["set A = 1\nA += 1", [{ op: "setVar", name: "A", expr: n(1) }, { op: "change", name: "A", expr: n(1) }]],
  ["set A = 1\nA -= 2", [{ op: "setVar", name: "A", expr: n(1) }, { op: "change", name: "A", expr: n(-2) }]],
  ["set A = 1\nchange A by 3", [{ op: "setVar", name: "A", expr: n(1) }, { op: "change", name: "A", expr: n(3) }]],
  ["set A = 1\nchange A by {step}", [{ op: "setVar", name: "A", expr: n(1) }, { op: "change", name: "A", expr: p("step") }]],
  // += with text is a join, because "change by" only adds numbers
  ['set A = "x"\nA += "y"', [{ op: "setVar", name: "A", expr: t("x") }, { op: "setVar", name: "A", expr: ["join", v("A"), t("y")] }]],
  // properties
  ["property score = 1", [{ op: "setProp", prop: "score", expr: n(1) }]],
  ["prop score = 1", [{ op: "setProp", prop: "score", expr: n(1) }]],
  ["set property score = 1", [{ op: "setProp", prop: "score", expr: n(1) }]],
  ["property {my prop} = 1", [{ op: "setProp", prop: "my prop", expr: n(1) }]],
  ['property "my prop" = 1', [{ op: "setProp", prop: "my prop", expr: n(1) }]],
  ["property my-prop = 1", [{ op: "setProp", prop: "my-prop", expr: n(1) }]],
  ["property {weight1-1} = 1", [{ op: "setProp", prop: "weight1-1", expr: n(1) }]],
  ['property label = "hello"', [{ op: "setProp", prop: "label", expr: t("hello") }]],
  ["property done = true", [{ op: "setProp", prop: "done", expr: yes }]],
  ["property score += 10", [{ op: "setProp", prop: "score", expr: ["+", p("score"), n(10)] }]],
  ["property score -= 1", [{ op: "setProp", prop: "score", expr: ["-", p("score"), n(1)] }]],
  // round(...) as the whole value uses the round block directly
  ["property score = round({score} / 2)", [{ op: "setPropRound", prop: "score", expr: ["/", p("score"), n(2)] }]],
  ["property score = round(1.5) + 1", [{ op: "setProp", prop: "score", expr: ["+", ["round", n(1.5)], n(1)] }]],
  // set text
  ['text = "hi"', [{ op: "setText", expr: t("hi") }]],
  ['set text = "hi"', [{ op: "setText", expr: t("hi") }]],
  ['settext "hi"', [{ op: "setText", expr: t("hi") }]],
  ['settext("hi")', [{ op: "setText", expr: t("hi") }]],
  ['text = "XOR = " + {net}', [{ op: "setText", expr: ["join", t("XOR = "), p("net")] }]],
  ["text = 5", [{ op: "setText", expr: n(5) }]],
  // broadcast
  ["broadcast go", [{ op: "broadcast", channel: "go" }]],
  ['broadcast "nn-done"', [{ op: "broadcast", channel: "nn-done" }]],
  ['broadcast "go now"', [{ op: "broadcast", channel: "go now" }]],
  ["broadcast go-now", [{ op: "broadcast", channel: "go-now" }]],
  ["broadcast on go", [{ op: "broadcast", channel: "go" }]],
  ["broadcast on channel go", [{ op: "broadcast", channel: "go" }]],
  ['broadcast ("a")', [{ op: "broadcast", channel: "a" }]],
  ['broadcast ("room-" + {n})', [{ op: "broadcast", expr: ["join", t("room-"), p("n")] }]],
  ['broadcast "room-" + {n}', [{ op: "broadcast", expr: ["join", t("room-"), p("n")] }]],
  ["broadcast (5)", [{ op: "broadcast", expr: ["tostr", n(5)] }]],
  ["broadcast ({ch})", [{ op: "broadcast", expr: ["tostr", p("ch")] }]],
  // activity feed
  ['feed("hi")', [{ op: "feed", target: "everyone", expr: t("hi") }]],
  ['feedall("hi")', [{ op: "feed", target: "everyone", expr: t("hi") }]],
  ['feed_player("hi")', [{ op: "feed", target: "player", expr: t("hi") }]],
  ['feed_host("hi")', [{ op: "feed", target: "host", expr: t("hi") }]],
  ['feed("Score: " + {score})', [{ op: "feed", target: "everyone", expr: ["join", t("Score: "), p("score")] }]],
  // any block by name
  ['notify("Title", "Body")', [{ op: "block", name: "send_custom_notification", args: [{ expr: t("Title") }, { expr: t("Body") }] }]],
  ['block "Send Notification" "Title", "Body"', [{ op: "block", name: "Send Notification", args: [{ expr: t("Title") }, { expr: t("Body") }] }]],
  ['block "Send Notification" title = "T", content = "C"', [{ op: "block", name: "Send Notification", args: [{ key: "title", expr: t("T") }, { key: "content", expr: t("C") }] }]],
  ['objective("Win")', [{ op: "block", name: "set_assignment_objective", args: [{ expr: t("Win") }] }]],
  ["percent(50)", [{ op: "block", name: "set_percentage_complete", args: [{ expr: n(50) }] }]],
  ["addpercent(5)", [{ op: "block", name: "increment_percentage_complete", args: [{ expr: n(5) }] }]],
  // nothing at all
  ["", []],
  ["# just a comment", []],
  ["// c\n# d", []],
  ["   \n\n  ", []],
];

for (const [source, expected] of STATEMENTS) {
  test(`${JSON.stringify(source)}`, () => {
    assert.deepEqual(clean(statements(source)), expected);
  });
}

test("relu X is short for: if X < 0 then set X = 0", () => {
  assert.deepEqual(statements("set H1 = -3\nrelu H1"), [
    { op: "setVar", name: "H1", expr: n(-3) },
    { op: "if", cond: ["cmp", "<", v("H1"), n(0)], then: [{ op: "setVar", name: "H1", expr: n(0) }] },
  ]);
  assert.match(programError("relu 5"), /relu needs a variable name, found "5"/);
  assert.match(programError("relu {p}"), /relu needs a variable name, found \{p\}/);
});

test("statement blocks of a device, given the device", () => {
  assert.deepEqual(statements("grant()", { device: "Item Granter" }), [{ op: "block", name: "grant", args: [] }]);
  assert.deepEqual(statements("grant(5)", { device: "Item Granter" }), [{ op: "block", name: "grant_custom", args: [{ expr: n(5) }] }]);
  assert.deepEqual(statements("damage(10)", { device: "Damager" }), [{ op: "block", name: "damage_custom", args: [{ expr: n(10) }] }]);
  assert.deepEqual(statements('header("H")', { device: "Popup" }), [{ op: "block", name: "set_header", args: [{ expr: t("H") }] }]);
  assert.deepEqual(statements('content("C")', { device: "Popup" }), [{ op: "block", name: "set_content", args: [{ expr: t("C") }] }]);
  assert.deepEqual(statements('textcolor("#00FF00")', { device: "Text" }), [{ op: "block", name: "set_text_color", args: [{ expr: t("#00FF00") }] }]);
  assert.deepEqual(statements("other property deaths = 1", { device: "Knockout Manager" }), [{ op: "setProp", prop: "deaths", expr: n(1), other: true }]);
});

test("the example in the block language's own header comment works", () => {
  // src/blocks.mjs documents:  block "Add Activity Feed Item For All Players" "Hello"
  assert.doesNotThrow(() => parseProgram('block "Add Activity Feed Item For All Players" "Hello"'));
});

test("broadcast {name} sends on the channel named by the property, like {name} everywhere else", () => {
  // "{name} = Property device" is the rule of the language. Here the braces are dropped and
  // the code broadcasts on a channel literally called "ch".
  const [statement] = statements("broadcast {ch}");
  assert.notDeepEqual(statement, { op: "broadcast", channel: "ch" });
  assert.deepEqual(statement, { op: "broadcast", expr: ["tostr", p("ch")] });
});

group("blocks: statement errors");

const STATEMENT_ERRORS = [
  ["frobnicate x", /Cannot parse block statement starting with "frobnicate"/],
  ["1 + 2", /Expected a statement but found "1"/],
  ["round(1.5)", /round\(\) is a value, not a statement — use it in an expression/],
  ["{p} = 1", /Cannot assign to \{p\} like that — write "property p = <expr>"/],
  ["broadcast", /broadcast needs a channel name/],
  ["set A = 1 set B = 2", /Unexpected "set" after statement — missing operator, newline or ";"\?/],
  ['set A = 1\nA -= "a"', /Cannot subtract text from "A"/],
  ["grant(1, 2)", /grant\(\) takes no argument, or the amount/],
  ['block "No Such Block" 1', /No Gimkit block is called "No Such Block"/],
  ['block "Get Property" "x"', /"Get Property" is a value block, not a statement — use it inside an expression/],
  ['notify("Title")', /is missing content/],
];

for (const [source, pattern] of STATEMENT_ERRORS) {
  test(`${JSON.stringify(source)} is refused`, () => {
    assert.match(programError(source), pattern);
  });
}

test("an error names the line of the program it is on", () => {
  assert.match(programError("set A = 1\nset B = 2\nfrobnicate x"), /\(line 3: "frobnicate x"\)/);
  assert.match(programError("set A = 1\n\n\nset B = (1"), /\(line 4:/);
});

// ================================================================ blocks: if / else
group("blocks: if and else");

const cond = ["cmp", ">", v("A"), n(1)];
const go = { op: "broadcast", channel: "go" };
const stop = { op: "broadcast", channel: "stop" };

const IFS = [
  ["if A > 1 then broadcast go", [{ op: "if", cond, then: [go] }]],
  ["if A > 1 { broadcast go }", [{ op: "if", cond, then: [go] }]],
  ["if A > 1 {\n  broadcast go\n}", [{ op: "if", cond, then: [go] }]],
  ["if A > 1 then broadcast go else broadcast stop", [{ op: "if", cond, then: [go], else: [stop] }]],
  ["if A > 1 { broadcast go } else { broadcast stop }", [{ op: "if", cond, then: [go], else: [stop] }]],
  // "else" may start the next line
  ["if A > 1 {\n  broadcast go\n}\nelse {\n  broadcast stop\n}", [{ op: "if", cond, then: [go], else: [stop] }]],
  ["if A > 1 { }", [{ op: "if", cond, then: [] }]],
  ["if A > 1 { broadcast go; broadcast stop }", [{ op: "if", cond, then: [go, stop] }]],
  // else if chains
  [
    "if A > 1 { broadcast go } else if A < 0 { broadcast stop }",
    [{ op: "if", cond, then: [go], else: [{ op: "if", cond: ["cmp", "<", v("A"), n(0)], then: [stop] }] }],
  ],
  [
    "if A > 1 { broadcast go } else if A < 0 { broadcast stop } else { broadcast zero }",
    [{ op: "if", cond, then: [go], else: [{ op: "if", cond: ["cmp", "<", v("A"), n(0)], then: [stop], else: [{ op: "broadcast", channel: "zero" }] }] }],
  ],
  // an else belongs to the nearest if
  [
    "if A > 1 then if A > 2 then broadcast go else broadcast stop",
    [{ op: "if", cond, then: [{ op: "if", cond: ["cmp", ">", v("A"), n(2)], then: [go], else: [stop] }] }],
  ],
  [
    "if A > 1 { if A > 2 { broadcast go } else { broadcast stop } }",
    [{ op: "if", cond, then: [{ op: "if", cond: ["cmp", ">", v("A"), n(2)], then: [go], else: [stop] }] }],
  ],
  // conditions of every kind
  ["if A > 1 and B == 0 { broadcast go }", [{ op: "if", cond: ["and", cond, ["cmp", "==", v("B"), n(0)]], then: [go] }]],
  ["if not (A > 1) { broadcast go }", [{ op: "if", cond: ["not", cond], then: [go] }]],
  ["if true { broadcast go }", [{ op: "if", cond: yes, then: [go] }]],
  ["if {flag} { broadcast go }", [{ op: "if", cond: p("flag"), then: [go] }]],
  ["if islive() { broadcast go }", [{ op: "if", cond: ["game", "live"], then: [go] }]],
  ["if iseven(A) { broadcast go }", [{ op: "if", cond: ["is", "even", v("A")], then: [go] }]],
];

for (const [source, expected] of IFS) {
  test(source.replace(/\n/g, " ⏎ "), () => {
    // `var` declarations keep the linter quiet about A and B; they are not part of the test.
    const all = statements(`var A\nvar B\n${source}`);
    assert.deepEqual(all.slice(2), expected);
  });
}

const IF_ERRORS = [
  ["var A\nif A > 1", /if needs "then <statement>" or a "\{ \.\.\. \}" body, found end of program/],
  ["var A\nif A > 1 broadcast go", /if needs "then <statement>" or a "\{ \.\.\. \}" body, found "broadcast"/],
  ["else broadcast go", /"else" without a matching if/],
  ["then broadcast go", /"then" without an if/],
  ["var A\nif A > 1 { broadcast go", /Missing closing "\}"/],
  ["var A\nif A > 1 { broadcast go } }", /Unexpected "\}" with no matching "\{"/],
  ['if "x" { broadcast go }', /needs true\/false but got text/],
];

for (const [source, pattern] of IF_ERRORS) {
  test(`${JSON.stringify(source)} is refused`, () => {
    assert.match(programError(source), pattern);
  });
}

// ================================================================ blocks: lint
group("blocks: mistakes the linter catches");

test("a variable read before it is set", () => {
  const message = programError("set A = B");
  assert.match(message, /Variable "B" is read before it is set in "set A = B"/);
  assert.match(message, /did you mean the property \{B\}\? \(or declare it: var B\)/);
  assert.match(programError("set A = A + 1"), /Variable "A" is read before it is set/);
  assert.doesNotThrow(() => parseProgram("var A\nset B = A"), "a declared variable may be read");
  assert.doesNotThrow(() => parseProgram("set A = 1\nset B = A"));
});

test("a bare word with a dash is arithmetic, and the linter says so", () => {
  // weight1-1 outside braces is "weight1 minus 1".
  assert.match(programError("set A = weight1-1"), /Variable "weight1" is read before it is set/);
  assert.doesNotThrow(() => parseProgram("set A = {weight1-1}"));
});

test("two variables that differ only by capital letters", () => {
  const message = programError("set h1 = 1\nset H1 = 2");
  assert.match(message, /Variables "h1" and "H1" differ only by capital letters/);
  assert.match(message, /Gimkit treats them as one variable; pick one spelling/);
  assert.match(programError("var Total\nset total = 1"), /differ only by capital letters/);
  assert.match(programError("set a = 1\nif a > 0 { set A = 2 }"), /differ only by capital letters/);
  assert.doesNotThrow(() => parseProgram("set h1 = 1\nset h1 = 2"));
  // A property and a variable live in different places, so the same letters are fine.
  assert.doesNotThrow(() => parseProgram("set score = {Score}"));
});

test("\"%\" with a random number or the game time on either side", () => {
  const explain = /"%" is built from blocks that read each side twice \(a - b \* floor\(a \/ b\)\)/;
  const fix = /store it in a variable first: set R = random\(1, 6\), then use R % 2/;
  for (const source of ["set A = 7 % random(1, 3)", "set A = random(1, 6) % 2", "set A = gametime() % 60", "set A = 60 % gametime()", "set A = (1 + random(1, 6)) % 2", "set A = round(gametime() / 2) % 2"]) {
    const message = programError(source);
    assert.match(message, explain, source);
    assert.match(message, fix, source);
  }
});

test("\"%\" is fine once the changing value is in a variable", () => {
  assert.doesNotThrow(() => parseProgram("set R = random(1, 6)\nset A = R % 2"));
  assert.doesNotThrow(() => parseProgram("set T = gametime()\nset A = T % 60"));
  assert.doesNotThrow(() => parseProgram("set A = {score} % 3"));
  assert.doesNotThrow(() => parseProgram("set A = player.score % 3"));
});

test("dividing or taking a remainder by a literal zero", () => {
  assert.match(programError("set A = 7 % 0"), /Modulo by zero/);
  assert.match(programError("set A = 7 / 0"), /Division by zero/);
});

test("text used where a number is needed", () => {
  assert.match(programError('set A = "a" - 1'), /Text "a" used in arithmetic.*use number\(x\) to convert/);
  assert.match(programError('set A = "a" * 2'), /Text "a" used in arithmetic/);
  assert.match(programError('set A = round("x")'), /Text "x" used in arithmetic/);
  assert.match(programError('set A = "a" < "b"'), /Ordering comparison on text/);
  assert.match(programError('set A = "a" == 1'), /Comparing text with number.*same type only/);
  assert.match(programError("set A = {p} - 1", { propTypes: { p: "Text" } }), /Text \{p\} used in arithmetic/);
});

test("a Text property joined with + is accepted when the parser is told its type", () => {
  // In a real build the types are applied first (retypeProgram), so {label} + 1 is a join
  // and the program runs. parseProgram given the same types checks before applying them
  // and refuses the program with advice ("use number(x)") that is wrong for a join.
  assert.doesNotThrow(() => parseProgram("set A = {p} + 1", { propTypes: { p: "Text" } }));
  assert.deepEqual(lintProgram(retypeProgram(parseProgram("set A = {p} + 1", { lint: false }), { p: "Text" }), { propTypes: { p: "Text" } }).errors, []);
});

test("true/false used where a number is needed, and the other way round", () => {
  assert.match(programError("set A = true + 1"), /A true\/false value is used in arithmetic/);
  assert.match(programError("set A = 1 and 2"), /and needs true\/false operands.*compare first, e\.g\. A > 0 and B > 0/);
  assert.match(programError("set A = not 5"), /not needs a true\/false operand/);
});

test("\"text = …\" only on a device that shows text", () => {
  assert.match(programError('text = "x"', { device: "Trigger" }), /"text = …" needs a Text or Game Overlay device, not Trigger/);
  assert.match(programError('text = "x"', { device: "Counter" }), /needs a Text or Game Overlay device, not Counter/);
  assert.match(programError('if true { text = "x" }', { device: "Button" }), /needs a Text or Game Overlay device/);
  assert.doesNotThrow(() => parseProgram('text = "x"', { device: "Text" }));
  assert.doesNotThrow(() => parseProgram('text = "x"', { device: "Game Overlay" }));
  // With no device known (a script is parsed before devices exist) it cannot be judged yet.
  assert.doesNotThrow(() => parseProgram('text = "x"'));
});

test("a device block on the wrong device names the right one", () => {
  assert.match(programError("grant()", { device: "Trigger" }), /"Grant Player Selected Item" is only available in block code on Item Granter, not on Trigger/);
  assert.match(programError("set M = minutes()", { device: "Trigger" }), /"Get Minutes" is only available in block code on Countdown, not on Trigger/);
  assert.match(programError("set N = other.name", { device: "Trigger" }), /only available in block code on .*Knockout Manager.*not on Trigger/);
});

test("an unknown device type is refused", () => {
  assert.match(programError("set A = 1", { device: "Bogus" }), /Unknown device type "Bogus"/);
});

test("blocks that Gimkit never runs are refused", () => {
  assert.match(programError('block "controls_repeat_ext" 3'), /is not in Gimkit's block toolbox — a block code containing it never runs/);
  assert.match(programError('set A = "x"\nblock "text_append" A'), /is not in Gimkit's block toolbox/);
});

test("a colour block needs a real colour, written out", () => {
  assert.match(programError('textcolor("red")', { device: "Text" }), /needs a color like "#ff0000"/);
  assert.match(programError("textcolor({c})", { device: "Text" }), /is a fixed setting and needs a literal value/);
});

test("an error about the other player uses words a person would write", () => {
  // "setProp" is the parser's internal name for the statement.
  const message = programError("other property deaths = 1", { device: "Trigger" });
  assert.doesNotMatch(message, /setProp|getProp/, message);
});

test("one mistake gives one error", () => {
  const program = parseProgram("set N = other.name", { lint: false });
  const { errors } = lintProgram(program, { device: "Trigger" });
  assert.equal(errors.length, 1, errors.join("\n"));
});

test("lintProgram reports what a program reads, writes and sends", () => {
  const program = parseProgram('set A = {score} + 1\nproperty lives = A\nbroadcast go\nbroadcast ("room-" + {n})\ntext = player.name', { lint: false });
  const report = lintProgram(program);
  assert.deepEqual(report.errors, []);
  assert.deepEqual([...report.propsRead].sort(), ["n", "score"]);
  assert.deepEqual([...report.propsWritten], ["lives"]);
  assert.deepEqual([...report.channelsBroadcast], ["go"]);
  assert.equal(report.dynamicBroadcast, true, "a computed channel cannot be listed, only flagged");
  assert.equal(report.setsText, true);
  assert.equal(report.usesPlayer, true);
  assert.equal(report.blockEstimate, 17);
});

test("lintProgram returns the errors instead of throwing", () => {
  const report = lintProgram(parseProgram("set A = B", { lint: false }));
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0], /Variable "B" is read before it is set/);
});

test("a number beyond the exact integer range is a warning", () => {
  const report = lintProgram(parseProgram("set A = 99999999999999999999", { lint: false }));
  assert.deepEqual(report.errors, []);
  assert.equal(report.warnings.length, 1);
  assert.match(report.warnings[0], /beyond Gimkit's exact integer range/);
});

// ================================================================ blocks: the 75-block cap
group("blocks: the 75-block limit");

/** `count` copies of a statement, one per line. */
const times = (count, statement) => Array.from({ length: count }, () => statement).join("\n");

test("the limit is 75", () => {
  assert.equal(BLOCK_CAP, 75);
});

test("exactly 75 blocks is allowed", () => {
  // set A = 1 is two blocks; property p = 1 is three: 36 × 2 + 3 = 75.
  const source = `${times(36, "set A = 1")}\nproperty p = 1`;
  const program = parseProgram(source);
  assert.equal(estimateBlockCount(program), 75);
});

test("76 blocks is an error that says how many, the limit, and what to do", () => {
  const message = programError(times(38, "set A = 1"));
  assert.match(message, /Program needs 76 blocks; Gimkit allows 75 per block code/);
  assert.match(message, /silently discards the whole edit above that/);
  assert.match(message, /split it across triggers/);
});

test("the limit counts every block, not every statement", () => {
  // 13 statements, but each "%" alone is 8 blocks.
  assert.match(programError(times(9, "set A = {a} % 3")), /Program needs \d+ blocks/);
  assert.doesNotThrow(() => parseProgram(times(13, "broadcast go")));
});

test("a program in a script is refused at 76 blocks, on the line of the blocks command", () => {
  const message = scriptError(`place trigger "T" at r0c0\nblocks "T" {\n${times(38, "  set A = 1")}\n}`);
  assert.match(message, /^Line 2: blocks "T": Program needs 76 blocks/);
});

test("a program that fits once its property is known to be a Number is not refused early", () => {
  // number({p}) is 2 blocks fewer when p is a Number property (the compiler leaves out the
  // conversion). The script below declares p as a Number, compiles to exactly 75 blocks and
  // would be accepted by Gimkit — but the parser counts 77 because it has not looked at the
  // property yet.
  const body = `${times(36, "  set A = 1")}\n  set B = number({p})`;
  assert.doesNotThrow(() => parseScript(`property p = 0\nplace trigger "T" at r0c0\nblocks "T" {\n${body}\n}`));
});

// ================================================================ blocks: formatProgram
group("blocks: writing a program back as text");

const ROUND_TRIPS = [
  "set A = 1 - (2 - 3)",
  "set A = 2 ^ 3 ^ 2",
  "set A = (2 ^ 3) ^ 2",
  "set A = -(2 ^ 2)",
  "set A = -1 - -1",
  "set A = (1 + 2) * 3",
  "set A = 1 + 2 * 3",
  'set A = "it\'s"',
  'set A = "a\\"b"',
  'set A = "a\\\\b"',
  'set A = ""',
  "set A = not (true and false)",
  "set A = (not true) and false",
  "set A = true or false and true",
  "set A = {p} % 3",
  "set A = 1\nA -= 2",
  "set A = 1\nchange A by {step}",
  "var A",
  "property {a b} = 1",
  "property {weight1-1} += 2",
  "property score = round({score} / 2)",
  'broadcast "x y"',
  'broadcast ("a" + {n})',
  'text = "XOR = " + {net}',
  'text = ""',
  "set A = 1\nif A > 1 { broadcast go }",
  "set A = 1\nif A > 1 { } else { broadcast x }",
  "set A = 1\nif A > 2 { broadcast a } else if A > 1 { broadcast b } else { broadcast c }",
  "set A = 1\nrelu A",
  'feed("x")',
  'feed_player("x")',
  'feed_host("x")',
  "other property deaths = 1",
  'set A = other.prop("x")',
  'set A = player.name + ": " + player.score',
  'set A = substr("abc", 1, 2)',
  "set A = iseven(2) or divisible(4, 2)",
  "set A = random(1, 6)",
  'set A = number("5") + len("abc")',
  'block "Send Notification" title = "T", content = "C"',
  'notify("T", "C")',
];

for (const source of ROUND_TRIPS) {
  test(`${JSON.stringify(source)} survives format → parse`, () => {
    const first = parseProgram(source, { lint: false });
    const written = formatProgram(first);
    const second = parseProgram(written, { lint: false });
    assert.deepEqual(clean(second.statements), clean(first.statements), `formatted as:\n${written}`);
  });
}

test("formatting twice gives the same text", () => {
  for (const source of ROUND_TRIPS) {
    const once = formatProgram(parseProgram(source, { lint: false }));
    const twice = formatProgram(parseProgram(once, { lint: false }));
    assert.equal(twice, once, source);
  }
});

test("a negative number raised to a power keeps its parentheses", () => {
  // (-2) ^ 2 is 4. Written back as "-2 ^ 2" it parses as -(2 ^ 2), which is -4.
  const first = parseProgram("set A = (-2) ^ 2", { lint: false });
  const written = formatProgram(first);
  const second = parseProgram(written, { lint: false });
  assert.deepEqual(second.statements, first.statements, `formatted as: ${written}`);
});

test("formatProgram indents nested bodies", () => {
  const text = formatProgram(parseProgram("set A = 1\nif A > 1 { if A > 2 { broadcast a } }", { lint: false }));
  assert.equal(text, 'set A = 1\nif A > 1 {\n  if A > 2 {\n    broadcast "a"\n  }\n}');
});

// ================================================================ commands: found while fixing the reported bugs
group("commands: a position ends the line");

test("words after a position are refused, not taken as part of a device name", () => {
  // `at r1c2 extra` used to be kept as the position "r1c2 extra"; only the run refused it.
  const message = commandError('place trigger "T" at r1c2 extra');
  assert.match(message, /did not understand "extra" after the position r1c2/);
  assert.match(commandError('trigger "T" receives go at r1c1 hidden'), /put "hidden" before "at r1c1"/);
  assert.match(commandError('text "Hi" at 100,200 size 3'), /did not understand "size 3" after the position 100,200/);
  assert.match(commandError("remove at r1c1 now"), /did not understand "now" after the position r1c1/);
});

test("a comment stuck to a position says that the # needs a space", () => {
  const message = scriptError('place trigger "T" at r0c0 #nospace');
  assert.match(message, /^Line 1: /);
  assert.match(message, /A comment needs a space after the #: {2}# nospace/);
});

test("a position that is written out wins over a device name without quotes", () => {
  assert.deepEqual(clean(parseCommand("text Meet at noon at r0c0")), { kind: "text", text: "Meet at noon", name: "Meet at noon", at: "r0c0" });
  assert.deepEqual(clean(parseCommand("place trigger at at r0c0")), { kind: "place", deviceType: "Trigger", name: "at", at: "r0c0" });
  // an apostrophe in plain words is not the start of a quoted text
  assert.equal(parseCommand("text Don't stop at r0c0").at, "r0c0");
});

test("a device name without quotes is still a position after a name or a quoted text", () => {
  assert.equal(parseCommand('place trigger "T" at Other Device').at, "Other Device");
  assert.equal(parseCommand('text "Hi" at Other').at, "Other");
  assert.equal(parseCommand('option "T" "Trigger Delay" = 2 at Other').at, "Other");
  assert.equal(parseCommand('option "T" "Text" = "Meet" at Other').at, "Other");
});

test("free text that contains \" at \" is not silently split into a value and a position", () => {
  // option "P" "Header Text" = Meet at the gate  was read as the value "Meet" at the device "the gate".
  const option = commandError('option "P" "Header Text" = Meet at the gate');
  assert.match(option, /cannot tell whether "at the gate" belongs to the value or is a position/);
  assert.match(option, /option "P" "Header Text" = "Meet at the gate"/, "the message shows the line to write");
  const text = commandError("text Meet at noon");
  assert.match(text, /cannot tell whether "at noon" belongs to the words to show or is a position/);
  assert.match(text, /text "Meet at noon"/);
  // in quotes there is nothing to guess
  assert.deepEqual(clean(parseCommand('option "P" "Header Text" = "Meet at the gate"')), { kind: "option", name: "P", label: "Header Text", value: "Meet at the gate", raw: { "Header Text": "Meet at the gate" }, at: null });
});

test("plain words keep an \" at \" that is not followed by exactly a position", () => {
  assert.deepEqual(clean(parseCommand("text Meet at 5,5 sharp")), { kind: "text", text: "Meet at 5,5 sharp", name: "Meet at 5,5 sharp", at: null });
  assert.equal(parseCommand('option "T" "Text" = Meet at 5,5 sharp').value, "Meet at 5,5 sharp");
  // nothing stands before "at", so it cannot be a position
  assert.deepEqual(clean(parseCommand('option "Sign" "Text" = at home')), { kind: "option", name: "Sign", label: "Text", value: "at home", raw: { Text: "at home" }, at: null });
  // … and a position that IS the last thing on the line still is one
  assert.equal(parseCommand('option "T" "Game Clock" = Count Up at r1c1').at, "r1c1");
  assert.equal(parseCommand('option "T" "Game Clock" = Count Up at r1c1').value, "Count Up");
});

test("forgetting \"at\" before a position is named, with or without a device name", () => {
  assert.match(commandError('place trigger "T" r0c0'), /missing "at" before the position r0c0: write place trigger "T" at r0c0/);
  assert.match(commandError('place trigger "T" world 100,200'), /missing "at" before the position world 100,200/);
  assert.match(commandError("place trigger 100,200"), /missing "at" before the position 100,200: write place trigger at 100,200/);
  assert.match(commandError('place trigger "T" oops'), /did not understand "oops" after the name "T"/);
  // a device may still be called r0c0, in quotes
  assert.equal(parseCommand('place trigger "r0c0"').name, "r0c0");
});

group("commands: option bodies, line by line");

test("two options joined by a comma are refused, with the line to write", () => {
  // options "T" { A = 1, B = 2 } used to set A to the text "1, B = 2".
  const message = commandError('options "T" { Trigger Delay = 1, Max Triggers = 2 }');
  assert.match(message, /looks like two options on one line/);
  assert.match(message, /Trigger Delay = 1; Max Triggers = 2/);
  assert.match(commandError('place trigger "T" at r0c0 { Trigger Delay = 1, Max Triggers = 2 }'), /looks like two options on one line/);
});

test("a comma that belongs to a label or a value is left alone", () => {
  assert.deepEqual(parseCommand('options "T" { When triggered, transmit on = go }').changes, { "When triggered, transmit on": "go" });
  assert.deepEqual(parseCommand('options "T" { Text = Hello, world }').changes, { Text: "Hello, world" });
  assert.deepEqual(parseCommand('options "T" { Text = "a, b = c" }').changes, { Text: "a, b = c" });
  assert.deepEqual(parseCommand('options "T" { Text = 1,000 = a lot }').changes, { Text: "1,000 = a lot" });
});

test("an option set twice in a body is reported on the line of the second, with both values", () => {
  const message = scriptError('place trigger "T" at r0c0\noptions "T" {\n  Trigger Delay = 1\n  Max Triggers = 3\n  Trigger Delay = 2\n}');
  assert.match(message, /^Line 5: Option "Trigger Delay" is set twice \(1 and 2\)/, message);
});

test("a mistake in a place body is reported on its own line and quotes that line, not the header", () => {
  const message = scriptError('layout origin 100,120\nplace trigger "T" at r0c0 {\n  Trigger Delay = 2\n\n  Max Triggers\n}');
  assert.match(message, /^Line 5: Cannot parse option "Max Triggers"/, message);
  assert.doesNotMatch(message, /place trigger/, "the header line is not the line of the mistake");
  // on one line, the line of the mistake IS the command
  assert.match(scriptError('place trigger "T" at r0c0 { Max Triggers }'), /^Line 1: Cannot parse option "Max Triggers" in "place trigger "T" at r0c0 \{ Max Triggers \}"/);
});

test("in an options body a line that starts with # is a comment; a value that starts with # is a value", () => {
  const actions = parseScript('place text "X" at r0c0 {\n  #first the colour\n  Text Color = #00ff00   # green\n  Text = #winning\n}');
  assert.deepEqual(actions[0].options, { "Text Color": "#00ff00", Text: "#winning" });
});

test("a body that is never closed says so without calling it a blocks body", () => {
  const message = scriptError('place trigger "T" at r0c0 {\n  Trigger Delay = 2\n');
  assert.match(message, /^Line 1: unclosed "\{" — the \{ on this line is never closed/);
  assert.doesNotMatch(message, /blocks/);
});

group("commands: repeated words");

test("a word given twice names both values", () => {
  assert.match(commandError('trigger "T" receives go delay 2 delay 3'), /"delay" is given twice \(2 and 3\)/);
  assert.match(commandError('trigger "T" receives go hidden visible'), /"hidden" and "visible" are both given.*Visible In-Game/);
  assert.match(commandError('trigger "T" receives go hidden hidden'), /"hidden" is given twice/);
  assert.match(commandError('button "B" transmits go message "a" message "b"'), /"message" is given twice \("a" and "b"\)/);
  assert.match(commandError('text "Hi" size 1 size 2'), /"size" is given twice \(1 and 2\)/);
});

test("a blocks header with two events, two positions or two modes names both", () => {
  assert.match(commandError('blocks "T" on go when triggered { set A = 1 }'), /two events are given \(on go and when triggered\).*runs on one event/);
  assert.match(commandError('blocks "T" when triggered when "Button Pressed" { set A = 1 }'), /two events are given \(when triggered and when "Button Pressed"\)/);
  assert.match(commandError('blocks "T" at r1c1 at r2c2 { set A = 1 }'), /the position is given twice \(at r1c1 and at r2c2\)/);
  assert.match(commandError('blocks "T" append replace { set A = 1 }'), /"append" and "replace" are both given/);
});

group("commands: wire, read and blocks positions, exactly");

test("unwire keeps the connection names exactly as wire does", () => {
  assert.deepEqual(parseCommand('unwire "A" "Triggered" -> "B" "Deactivate trigger"'), { kind: "unwire", from: "A", to: "B", fromConnection: "Triggered", toConnection: "Deactivate trigger" });
  assert.deepEqual(parseCommand('unwire "A" "Triggered" -> "B"'), { kind: "unwire", from: "A", to: "B", fromConnection: "Triggered" });
  assert.deepEqual(parseCommand('disconnect "A" -> "B" "Trigger"'), { kind: "unwire", from: "A", to: "B", toConnection: "Trigger" });
});

const READS = [
  // a name alone has NO "at": the device is looked up by its name on the map
  ['read "Gate"', { kind: "read", name: "Gate" }],
  ["read Gate", { kind: "read", name: "Gate" }],
  ["read property score", { kind: "read", name: "score" }],
  ['read "property"', { kind: "read", name: "property" }],
  ["read at r1c1", { kind: "read", at: "r1c1" }],
  ["read at 100,200", { kind: "read", at: "100,200" }],
  ["read at world 100,200", { kind: "read", at: "world 100,200" }],
  ['read "Gate" at r1c1', { kind: "read", name: "Gate", at: "r1c1" }],
  ['read "Gate" at world 100,200', { kind: "read", name: "Gate", at: "world 100,200" }],
  // a position without the word "at" is still a position, not a name
  ["read r1c1", { kind: "read", at: "r1c1" }],
];

for (const [line, expected] of READS) {
  test(line, () => {
    assert.deepEqual(parseCommand(line), expected);
  });
}

test("read with nothing to read, or with words it cannot place, shows the form", () => {
  assert.match(commandError("read"), /expected: read "Device Name" {2}or {2}read at <pos>/);
  assert.match(commandError('read "T" "U"'), /expected: read "Device Name"/);
});

test("blocks … at world X,Y keeps the same position text as place", () => {
  assert.equal(parseCommand('blocks "T" at world 100,200 { set A = 1 }').at, "world 100,200");
  assert.equal(parseCommand('blocks "T" at world -100, 200 on go { set A = 1 }').at, "world -100,200");
  assert.match(commandError('blocks "T" at nowhere { set A = 1 }'), /bad position "nowhere".*a position is r1c2, 100,200, world 100,200 or "Device Name"/);
});

test("every command word on its own shows how the command is written", () => {
  for (const [word, form] of [["place", /place <device type> "Name" at <pos>/], ["property", /property <name> = <value>/], ["button", /button "Name" transmits <channel>/], ["trigger", /trigger "Name" receives <channel>/], ["text", /text "Hello"/], ["option", /option "Device Name" "Sidebar Label" = value/], ["options", /options "Device Name" \{ Label = value/], ["wire", /wire "From Device"/], ["unwire", /unwire "From Device"/], ["click", /click X,Y/], ["press", /press <key>/]]) {
    const message = commandError(word);
    assert.match(message, form, word);
    assert.doesNotMatch(message, /Unknown command/, word);
  }
});

test("a number that is not written out in full is refused as a property default", () => {
  assert.match(commandError("property x = 1e5"), /a number is written out in full: write 100000, not 1e5/);
  assert.match(commandError("property x = .5"), /Property default \.5 is not a number/);
  const message = commandError("property x = 1.2.3");
  assert.match(message, /Property default 1\.2\.3 is not a number/);
  assert.match(message, /in quotes to store it as text: "1\.2\.3"/);
});

// ================================================================ commands: block bodies, line by line
group("commands: mistakes in a blocks body, each on its own line");

test("several mistakes are each reported with their own line", () => {
  const message = scriptError('place trigger "T" at r0c0\nblocks "T" {\n  set A = 1\n  set C = B\n\n  set D = "a" - 1\n}');
  const lines = message.split("\n");
  assert.equal(lines.length, 2, message);
  assert.match(lines[0], /^Line 4: blocks "T": Variable "B" is read before it is set in "set C = B"/);
  assert.match(lines[1], /^Line 6: blocks "T": Text "a" used in arithmetic in "set D = "a" - 1"/);
});

test("a mistake inside an if body is reported on the line of the statement inside", () => {
  const message = scriptError('blocks "T" {\n  set A = 1\n  if A > 1 {\n    set B = 2\n    set C = D\n  }\n}');
  assert.match(message, /^Line 5: blocks "T": Variable "D" is read before it is set in "set C = D"/, message);
});

test("a mistake in a one-statement body written as {statement} is on its line too", () => {
  const message = scriptError('blocks "T" {\n  set A = 1\n  if A > 1 {frobnicate x}\n}');
  assert.match(message, /^Line 3: .*starting with "frobnicate"/, message);
  assert.match(programError("set A = 1\nif A > 1 {frobnicate x}"), /\(line 2: "frobnicate x"\)/);
});

test("the column of a tokenizer error is the column in the file line, also on the command's own line", () => {
  // `   blocks "T": set A = "oops` — the quote is the 24th character of the line.
  const oneLine = scriptError('   blocks "T": set A = "oops');
  assert.match(oneLine, /^Line 1: blocks "T": Unclosed string starting at column 24 \("set A = "oops"\)/, oneLine);
  const inBody = scriptError('blocks "T" {\n  set A = 1\n  set B = 2 ~ 3\n}');
  assert.match(inBody, /^Line 3: blocks "T": Unexpected character "~" at column 13 \("set B = 2 ~ 3"\)/, inBody);
});

test("alone, a block program counts lines and columns from its own first line", () => {
  assert.match(programError('set A = 1\n  set B = "oops'), /Unclosed string starting at column 11 \(line 2: "set B = "oops"\)/);
  assert.match(programError("set A = 1\nset B = 2 ~ 3"), /Unexpected character "~" at column 11 \(line 2: "set B = 2 ~ 3"\)/);
  assert.match(programError("set A = 1\nset B = 1.2.3"), /Bad number "1\.2\.3".*\(line 2: "set B = 1\.2\.3"\)/);
});

test("the lint report gives the line of each message", () => {
  const report = lintProgram(parseProgram("set A = 1\nset C = B\nif A > 1 {\n  set D = E\n}", { lint: false }));
  assert.equal(report.errors.length, 2);
  assert.deepEqual(report.errorLines, [2, 4]);
  // a program that is too long is about the whole program, not about one line
  const long = lintProgram(parseProgram(times(38, "set A = 1"), { lint: false }));
  assert.deepEqual(long.errorLines, [null]);
  // a statement that was built, not written, has no line
  assert.deepEqual(lintProgram({ statements: [{ op: "setVar", name: "A", expr: v("B") }] }).errorLines, [null]);
});

test("property types known while a script is read only count blocks; the types are judged later", () => {
  // The runner checks every block code again with all the properties of the script. Parsing
  // must not stop at a type mismatch (it would hide every other problem of the script).
  const script = 'property label = "x"\nplace trigger "T" at r0c0\nblocks "T" { set A = {label} - 1 }';
  assert.doesNotThrow(() => parseScript(script));
  const [, , blocks] = parseScript('property label = "x"\nplace trigger "T" at r0c0\nblocks "T" { set A = {label} + 1 }');
  assert.deepEqual(blocks.ast.statements, [{ op: "setVar", name: "A", expr: ["+", p("label"), n(1)] }], "the tree is left untyped for the runner");
});

test("the block count takes property types when they are given", () => {
  const program = parseProgram("set B = number({p})", { lint: false });
  assert.equal(estimateBlockCount(program), 5);
  assert.equal(estimateBlockCount(program, { p: "Number" }), 3);
  assert.equal(estimateBlockCount(program, new Map([["p", "Text"]])), 5);
  // still refused when it does not fit even with the types
  const body = `${times(37, "  set A = 1")}\n  set B = number({p})`;
  assert.match(scriptError(`property p = 0\nplace trigger "T" at r0c0\nblocks "T" {\n${body}\n}`), /^Line 3: blocks "T": Program needs 77 blocks/);
});

test("a property declared further down the script counts too, as it does when the script is built", () => {
  const body = `${times(36, "  set A = 1")}\n  set B = number({p})`;
  assert.doesNotThrow(() => parseScript(`place trigger "T" at r0c0\nblocks "T" {\n${body}\n}\nproperty p = 0`));
  // a Text property does not make the program shorter
  assert.match(scriptError(`place trigger "T" at r0c0\nblocks "T" {\n${body}\n}\nproperty p = "5"`), /^Line 2: blocks "T": Program needs 77 blocks/);
  // With no declaration in the script the property may be one the map holds — as a Number, the
  // program fits. That is not for the parser to refuse: the check counts again with the map's
  // properties (test/proptypes.test.mjs).
  assert.doesNotThrow(() => parseScript(`place trigger "T" at r0c0\nblocks "T" {\n${body}\n}`));
});

// ================================================================ blocks: messages in the person's own words
group("blocks: messages quote what was written");

test("an error quotes the statement as it was written, not as the parser writes it back", () => {
  // The quoted statement used to be rebuilt from the syntax tree: set C = ("a" - 1).
  assert.match(programError('set C = "a" - 1'), /Text "a" used in arithmetic in "set C = "a" - 1"/);
  assert.match(programError("set A   =   B"), /in "set A {3}= {3}B"/);
  // relu is short for an if; the message must not show an if nobody wrote
  const relu = programError("relu A");
  assert.match(relu, /Variable "A" is read before it is set in "relu A"/);
  assert.doesNotMatch(relu, /if A < 0/);
  // of a statement that spans lines, the first line is quoted
  assert.match(programError("set A = 1\nif A > B {\n  broadcast go\n}"), /in "if A > B \{"/);
});

test("a statement that was built, not written, is still described", () => {
  const report = lintProgram({ statements: [{ op: "setVar", name: "A", expr: ["+", v("B"), n(1)] }] });
  assert.match(report.errors[0], /Variable "B" is read before it is set in "set A = \(B \+ 1\)"/);
});

test("a variable read with other capitals than it was set with points to the variable, not to a property", () => {
  const message = programError("set a = 1\nset B = A");
  assert.match(message, /Variable "A" is read in "set B = A", but the variable that was set is spelled "a"/);
  assert.doesNotMatch(message, /did you mean the property/);
  // with no such variable the property is still the best guess
  assert.match(programError("set a = 1\nset B = C"), /did you mean the property \{C\}/);
});

test("\"change by\" on a variable that was never set is allowed: Gimkit starts it at 0", () => {
  // Measured in a live game (docs/PROTOCOL.md, section 3): "change X by 1" on an unset
  // variable gives 1 — unlike set A = A + 1, which reads a variable that has no value.
  assert.doesNotThrow(() => parseProgram("C += 1\nproperty vcount = C"));
  assert.match(programError("set C = C + 1"), /Variable "C" is read before it is set/);
});

test("letters stuck to a number are refused with what to write", () => {
  assert.match(programError("set A = 1e5"), /A number is written out in full: write 100000, not 1e5/);
  assert.match(programError("set A = 1.5e3"), /write 1500, not 1\.5e3/);
  assert.match(programError("set A = 1e-5"), /write 0\.00001, not 1e-5/);
  assert.match(programError("set A = 2x"), /"2x" is not a number.*for 2 times x write 2 \* x/);
  // a channel or a property may still be named with a leading digit
  assert.deepEqual(statements("broadcast 2fast"), [{ op: "broadcast", channel: "2fast" }]);
  assert.deepEqual(statements("property 2x = 1"), [{ op: "setProp", prop: "2x", expr: n(1) }]);
});

test("a very large or very small number is written back in full, so it can be read again", () => {
  const first = parseProgram("set A = 1000000000000000000000000\nset B = 0.0000001\nset C = -1500000000000000000000", { lint: false });
  const written = formatProgram(first);
  assert.equal(written, "set A = 1000000000000000000000000\nset B = 0.0000001\nset C = -1500000000000000000000");
  assert.deepEqual(parseProgram(written, { lint: false }).statements, first.statements);
});

test("broadcast {name} with more after it is one computed channel", () => {
  assert.deepEqual(statements('broadcast {room} + "-open"'), [{ op: "broadcast", expr: ["join", p("room"), t("-open")] }]);
  assert.deepEqual(statements("other broadcast {ch}", { device: "Knockout Manager" }), [{ op: "broadcast", expr: ["tostr", p("ch")], other: true }]);
  const report = lintProgram(parseProgram("broadcast {ch}", { lint: false }));
  assert.deepEqual(report.propsRead, ["ch"]);
  assert.equal(report.dynamicBroadcast, true);
  assert.deepEqual(report.channelsBroadcast, []);
});

test("parseProgram given property types returns the typed program", () => {
  assert.deepEqual(statements("set A = {p} + 1", { propTypes: { p: "Text" } }), [{ op: "setVar", name: "A", expr: ["join", p("p"), n(1)] }]);
  assert.deepEqual(statements("set A = {p} + 1", { propTypes: { p: "Number" } }), [{ op: "setVar", name: "A", expr: ["+", p("p"), n(1)] }]);
  assert.deepEqual(lintProgram(parseProgram("set A = {p} + 1", { lint: false }), { propTypes: new Map([["p", "Text"]]) }).errors, []);
});

test("an error about the other player says what to write, once", () => {
  const message = programError("other property deaths = 1", { device: "Trigger" });
  assert.match(message, /"other property name = value" \(the other player\) is only available in block code on Player Proximity \/ Knockout Manager, not on Trigger/);
  assert.equal(message.split("\n").length, 1, message);
  assert.match(programError('set X = other.prop("score")', { device: "Tag Zone" }), /"other\.prop\("name"\)" \(the other player\) is only available in block code on Player Proximity \/ Knockout Manager, not on Tag Zone/);
});

group("commands: what an error carries besides its message");

/** The list of problems on the error a whole script gives. */
function scriptProblems(source) {
  try {
    parseScript(source);
  } catch (err) {
    return err.problems;
  }
  assert.fail(`expected an error for the script:\n${source}`);
}

test("a script error lists its problems, each with its line", () => {
  let caught;
  try {
    parseScript('place trigger "T" at r0c0\nblocks "T" {\n  set A = 1\n  set C = B\n\n  set D = "a" - 1\n}');
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "expected an error");
  assert.equal(caught.problems.length, 2);
  assert.match(caught.problems[0], /^Line 4: blocks "T": Variable "B"/);
  assert.match(caught.problems[1], /^Line 6: blocks "T": Text "a"/);
  assert.equal(caught.message, caught.problems.join("\n"));
  // one problem is the usual case
  let single;
  try {
    parseScript('place trigger "T" at r0c0\nfrobnicate');
  } catch (err) {
    single = err;
  }
  assert.deepEqual(single.problems, ['Line 2: Unknown command: "frobnicate"']);
  assert.deepEqual(scriptProblems('place trigger "T" at r0c0 {\n  Trigger Delay = 2'), ['Line 1: unclosed "{" — the { on this line is never closed. Put a } on a line of its own after the last line that belongs inside']);
});

test("parseProgram can read a program where it stands in a larger text", () => {
  const text = 'blocks "T" {\n  set A = 1\n  set B = A\n}';
  const from = text.indexOf("{") + 1;
  const to = text.lastIndexOf("}");
  assert.deepEqual(parseProgram(text, { from, to }).statements, [
    { op: "setVar", name: "A", expr: n(1) },
    { op: "setVar", name: "B", expr: v("A") },
  ]);
  // lines in a message count from the first line of the whole text
  const broken = 'blocks "T" {\n  set A = 1\n  frobnicate\n}';
  assert.match(programError(broken, { from: broken.indexOf("{") + 1, to: broken.lastIndexOf("}") }), /\(line 3: "frobnicate"\)/);
});

test("appended code that reads a variable under another spelling gets a warning, as other unset reads do", () => {
  const report = lintProgram(parseProgram("set B = Score", { lint: false }), { appended: true, known: ["score"] });
  assert.deepEqual(report.errors, []);
  assert.match(report.warnings[0], /the variable that was set is spelled "score"/);
});

test("a property name that cannot stand in braces is written back in quotes", () => {
  // found by feeding the parser damaged scripts: property zlo}g = 1 came back as {zlo}g}
  for (const source of ['property "a}b" = 1', "property zlo}g = {zlog} + 1", 'set A = prop("a=b")', 'property "a;b" += 1']) {
    const first = parseProgram(source, { lint: false });
    const written = formatProgram(first);
    assert.deepEqual(parseProgram(written, { lint: false }).statements, first.statements, `formatted as: ${written}`);
  }
  assert.equal(formatProgram(parseProgram('property "a}b" = prop("c=d")', { lint: false })), 'property "a}b" = prop("c=d")');
  // names that fit in braces are written as before
  assert.equal(formatProgram(parseProgram("property {weight1-1} = {a b}", { lint: false })), "property {weight1-1} = {a b}");
});

test("a word that cannot be an option's name is refused in plain words", () => {
  assert.match(commandError('options "T" { raw = 1 }'), /"raw" is not the name of an option/);
  assert.match(commandError('options "T" { __proto__ = 1 }'), /"__proto__" is not the name of an option/);
  assert.match(commandError('trigger "T" receives go constructor'), /Unknown trigger option "constructor"/);
});
