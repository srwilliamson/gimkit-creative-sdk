/**
 * The JSON map spec (src/spec.mjs):
 *   - what a valid spec turns into,
 *   - every way a spec is rejected, with the place in the JSON and what to write instead,
 *   - that a spec and the .gkc script that says the same thing give the same actions and
 *     build the same map,
 *   - that every file in examples/ checks and rehearses cleanly.
 *
 * Ported from the spec section of the old single-file suite. Changed on purpose since
 * then: a device's "options" are set when it is placed (one message instead of two), the
 * devices are set up in the order they are listed, unknown keys are errors, and an
 * unknown device or option is rejected here (with its place in the JSON) instead of
 * later by the runner.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import { GkcMap, parseScript, parseCommand, Layout } from "../src/index.mjs";
import { specToActions, validateSpec, parseSpecText } from "../src/spec.mjs";
import { findDevice } from "../src/catalog.mjs";

// ------------------------------------------------------------------ helpers
const example = (name) => fs.readFileSync(fromRoot("examples", name), "utf8");
const exampleFiles = () => fs.readdirSync(fromRoot("examples")).filter((f) => /\.(gkc|json)$/.test(f)).sort();
const kinds = (actions) => actions.map((a) => a.kind);
const only = (actions, kind) => actions.filter((a) => a.kind === kind);
/** A spec with one device, for tests about a single entry. */
const one = (device, rest = {}) => ({ devices: [device], ...rest });
const trigger = (extra = {}) => ({ type: "trigger", name: "T", at: "r0c0", ...extra });

/**
 * An action without the details that say where it was written: the line number, the
 * source text, and the indentation inside a block program (the program's meaning is in
 * `ast`, which is compared as it is). The literal option texts hang off the options
 * object where deepEqual does not look, so they are put where it does.
 */
function bare(action) {
  const { line: _line, source: _source, ...rest } = action;
  if (typeof rest.program === "string") rest.program = rest.program.split("\n").map((l) => l.trim()).join("\n");
  for (const key of ["options", "changes"]) if (rest[key] && !Array.isArray(rest[key])) rest[`${key}.raw`] = rest[key].raw;
  return rest;
}
const bareList = (actions) => actions.map(bare);

/** The actions of a file in examples/, whichever way it is written. */
function actionsOf(file) {
  if (file.endsWith(".json")) {
    const spec = parseSpecText(example(file));
    assert.deepEqual(validateSpec(spec), [], file);
    return specToActions(spec);
  }
  return parseScript(example(file));
}

/** A script and a spec that say the same thing give the same list of actions. */
function assertTwins(script, spec) {
  assert.deepEqual(validateSpec(spec), []);
  assert.deepEqual(bareList(specToActions(spec)), bareList(parseScript(script)));
}

/**
 * A script's actions in the order a spec gives them: a script may set its devices up in
 * any order, a spec always goes place → set up (in placement order) → wires → block code.
 */
function inSpecOrder(actions) {
  const placedAt = new Map();
  for (const a of actions) if (a.kind === "place") placedAt.set(a.name, placedAt.size);
  const phase = (a) => ({ layout: 0, remove: 1, place: 2, property: 3, button: 3, trigger: 3, text: 3, option: 3, unwire: 5, wire: 6, blocks: 7 })[a.kind] ?? 8;
  const byDevice = (a) => ([3, 7].includes(phase(a)) ? placedAt.get(a.name) : 0);
  return actions
    .map((a, i) => ({ a, i }))
    .sort((p, q) => phase(p.a) - phase(q.a) || byDevice(p.a) - byDevice(q.a) || p.i - q.i)
    .map((p) => p.a);
}

/** Run actions against the offline stand-in editor and describe the map that results (without its random ids). */
async function build(actions) {
  const map = GkcMap.rehearse({ verbose: false });
  const report = await map.runner.run(actions);
  assert.deepEqual(report.failed, [], JSON.stringify(report.failed));
  assert.equal(report.skipped, 0);
  const devices = await map.editor.devices();
  const nameOf = new Map(devices.map((d) => [d.id, d.name || `${d.type} at ${d.x},${d.y}`]));
  const sorted = (list) => list.map((x) => JSON.stringify(x)).sort();
  return {
    devices: sorted(devices.map((d) => ({ name: d.name, type: d.type, x: d.x, y: d.y, options: d.options }))),
    wires: sorted((await map.editor.wires()).map((w) => ({ from: nameOf.get(w.startDevice), out: w.startConnection, to: nameOf.get(w.endDevice), in: w.endConnection }))),
    codes: sorted((await map.editor.grids()).map((g) => ({ device: nameOf.get(g.deviceId), event: g.triggerType, channel: g.triggerValue, json: g.json }))),
  };
}
const optionsOf = (built, name) => JSON.parse(built.devices.find((d) => JSON.parse(d).name === name)).options;

/** The spec is rejected, with a message that starts with `path` and matches `pattern`. Returns the message. */
function rejected(spec, path, pattern, opts) {
  const errors = validateSpec(spec, opts);
  const hit = errors.find((e) => e.startsWith(`${path}: `) && pattern.test(e));
  assert.ok(hit, `no error at "${path}" matching ${pattern} in:\n${errors.join("\n") || "(no errors)"}`);
  return hit;
}

/** Register one test per row: [what is wrong, the spec, where the error points, what it says]. */
function rejections(rows, { shape = true } = {}) {
  for (const [title, spec, path, pattern] of rows) {
    test(title, () => {
      rejected(spec, path, pattern);
      if (shape) {
        // A malformed spec must never turn into actions, whoever forgot to check it first.
        assert.throws(() => specToActions(spec), /Invalid map spec:/);
      } else {
        // Checked against Gimkit's tables: the click driver matches labels loosely, so there the runner decides.
        assert.ok(!validateSpec(spec, { mode: "ui" }).some((e) => e.startsWith(`${path}: `) && pattern.test(e)), "should be left to the runner in ui mode");
        assert.ok(Array.isArray(specToActions(spec)));
      }
    });
  }
}

// ------------------------------------------------------------------ valid specs
group("spec: what a valid spec turns into");

test("the counter example expands in a fixed order: layout → place all → set up each device → block code", () => {
  const spec = parseSpecText(example("counter.map.json"));
  assert.deepEqual(validateSpec(spec), []);
  const actions = specToActions(spec);
  assert.deepEqual(kinds(actions), ["layout", "place", "place", "place", "place", "property", "button", "trigger", "text", "blocks"]);
  assert.deepEqual(only(actions, "place").map((a) => [a.deviceType, a.name, a.at]), [
    ["Property", "clicks", "r0c0"],
    ["Button", "Click Me", "r0c1"],
    ["Trigger", "Count", "r0c2"],
    ["Text", "Press the button!", "r1c0"],
  ]);
});

test("the whole order: layout → remove → place → set up → map options → unwire → wires → block code → then", () => {
  const actions = specToActions({
    then: ["screenshot built"],
    wires: [{ from: "B", to: "T" }],
    unwire: [{ from: "B", to: "Old" }],
    map: { "Game Clock": "Count Up" },
    devices: [
      { type: "trigger", name: "T", at: "r0c1", receives: "go", blocks: "set A = 1" },
      { type: "button", name: "B", at: "r0c0", transmits: "go" },
    ],
    remove: ["Old"],
    layout: { fit: [2, 2] },
  });
  assert.deepEqual(kinds(actions), ["layout", "remove", "place", "place", "trigger", "button", "option", "unwire", "wire", "blocks", "screenshot"]);
});

test("every action says where in the JSON it came from", () => {
  const actions = specToActions({
    layout: { origin: [100, 120] },
    remove: ["Old"],
    devices: [trigger({ receives: "go", options: { "Trigger Delay": 1 }, blocks: [{ code: "set A = 1" }, { on: "x", code: "set B = 2" }] }), { type: "trigger", name: "There", place: false, options: { "Max Triggers": 2 } }],
    map: { "Game Clock": "Off" },
    wires: [{ from: "T", to: "There" }],
    then: ["wait 100"],
  });
  assert.deepEqual(actions.map((a) => a.source), ["layout", "remove[0]", "devices[0]", "devices[0]", "devices[1].options", "map", "wires[0]", "devices[0].blocks[0]", "devices[0].blocks[1]", "then[0]"]);
  assert.ok(actions.every((a) => a.line === undefined), "a line number would be read as a line of a script");
});

test("layout: origin and gap, or fit — only what was written is set", () => {
  assert.deepEqual(bare(specToActions({ layout: { origin: [100, 120], gap: [95, 68] }, devices: [] })[0]), parseCommand("layout origin 100,120 gap 95,68"));
  assert.deepEqual(bare(specToActions({ layout: { gap: [50, 40] }, devices: [] })[0]), parseCommand("layout gap 50,40"));
  assert.deepEqual(bare(specToActions({ layout: { fit: [10, 3] }, devices: [] })[0]), parseCommand("layout fit 10x3"));
  assert.deepEqual(specToActions({ devices: [] }), [], "no layout key, no layout action: the runner's safe default (100,120) applies");
});

test("a position can be written many ways; the runner gets the text a script would give it", () => {
  const at = (device) => specToActions(one({ type: "zone", ...device }))[0].at;
  assert.equal(at({ at: "r1c2" }), "r1c2");
  assert.equal(at({ at: " R1 C2 " }), "r1c2");
  assert.equal(at({ at: { row: 1, col: 2 } }), "r1c2");
  assert.equal(at({ grid: [1, 2] }), "r1c2");
  assert.equal(at({ row: 1, col: 2 }), "r1c2");
  assert.equal(at({ at: [400, 300] }), "400,300");
  assert.equal(at({ at: "400, 300" }), "400,300");
  assert.equal(at({ at: { x: 400, y: 300 } }), "400,300");
  assert.equal(at({ x: 400, y: 300 }), "400,300");
  assert.equal(at({ at: "world 16000,16000" }), "world 16000,16000");
  assert.equal(at({ at: { world: [16000, 16000] } }), "world 16000,16000");
  assert.equal(at({ world: [16000, 16000] }), "world 16000,16000");
  // …and those texts are positions to the runner's layout.
  const L = new Layout();
  assert.deepEqual(L.resolve("r1c2"), L.grid(1, 2));
  assert.deepEqual(L.resolve("400,300"), { x: 400, y: 300 });
  assert.deepEqual(L.resolve("world 16000,16000"), { x: 16000, y: 16000, world: true });
});

test("the device type is normalised before anything is decided (aliases, case, spacing)", () => {
  for (const type of ["property", "Property", " PROPERTY "]) {
    const spec = one({ type, name: "clicks", at: "r0c0", value: 3 });
    assert.deepEqual(validateSpec(spec), [], type);
    assert.deepEqual(kinds(specToActions(spec)), ["place", "property"], type);
  }
  for (const type of ["text", "Text", "label", "sign", "text device"]) {
    assert.deepEqual(kinds(specToActions(one({ type, text: "Hi", at: "r0c0" }))), ["place", "text"], type);
  }
  assert.equal(specToActions(one({ type: "item granter", at: "r0c0" }))[0].deviceType, "Item Granter");
  assert.equal(specToActions(one({ type: "itemGranter", at: "r0c0" }))[0].deviceType, "Item Granter");
});

test("property: value or default, the type follows the value, the scope is lower-cased", () => {
  const prop = (extra) => only(specToActions(one({ type: "property", name: "p", at: "r0c0", ...extra })), "property")[0];
  assert.deepEqual(bare(prop({ value: 5 })), { kind: "property", name: "p", default: 5, propertyType: "Number", scope: "global", at: null });
  assert.deepEqual(bare(prop({ default: -80 })), { kind: "property", name: "p", default: -80, propertyType: "Number", scope: "global", at: null });
  assert.deepEqual(bare(prop({ value: "hi", scope: "Player" })), { kind: "property", name: "p", default: "hi", propertyType: "Text", scope: "player", at: null });
  assert.deepEqual(bare(prop({ value: true, propertyType: "boolean", scope: "team" })), { kind: "property", name: "p", default: true, propertyType: "True/False", scope: "team", at: null });
  assert.equal(prop({ value: 1, propertyType: "number" }).propertyType, "Number");
  assert.equal(prop({ value: "", propertyType: "text" }).default, "");
});

test("property: with no value it starts empty for its type", () => {
  const prop = (extra) => only(specToActions(one({ type: "property", name: "p", at: "r0c0", ...extra })), "property")[0];
  assert.deepEqual([prop({}).default, prop({}).propertyType], [0, "Number"]);
  assert.deepEqual([prop({ propertyType: "Text" }).default, prop({ propertyType: "Text" }).propertyType], ["", "Text"]);
  assert.deepEqual([prop({ propertyType: "True/False" }).default, prop({ propertyType: "True/False" }).propertyType], [false, "True/False"]);
});

test("property: a number too big to be exact carries the parser's warning", () => {
  const action = only(specToActions(one({ type: "property", name: "p", at: "r0c0", value: 2 ** 60 })), "property")[0];
  assert.match(action.warning, /beyond the exact integer range/);
  assert.match(parseCommand(`property p = ${2 ** 60}`).warning, /beyond the exact integer range/);
});

test("options are set when the device is placed, with each value's text kept for text options", () => {
  const [place] = specToActions(one({ type: "lifecycle", name: "Start", at: "r0c0", options: { Event: "Game Start", "When event occurs, transmit on": "start" } }));
  assert.deepEqual(place.options, { Event: "Game Start", "When event occurs, transmit on": "start" });
  assert.deepEqual(place.raw, { Event: "Game Start", "When event occurs, transmit on": "start" });
  // Like the script parser: the texts also hang off the options object, out of sight of loops over the labels.
  assert.deepEqual(place.options.raw, place.raw);
  assert.deepEqual(Object.keys(place.options), ["Event", "When event occurs, transmit on"]);
  const [typed] = specToActions(one(trigger({ options: { "Trigger Delay": 1.5, "Visible In-Game": false, "When triggered, transmit on": "No" } })));
  assert.deepEqual(typed.options, { "Trigger Delay": 1.5, "Visible In-Game": false, "When triggered, transmit on": "No" });
  assert.deepEqual(typed.raw, { "Trigger Delay": "1.5", "Visible In-Game": "false", "When triggered, transmit on": "No" });
});

test("empty options change nothing", () => {
  const [place] = specToActions(one(trigger({ options: {} })));
  assert.equal("options" in place, false);
  assert.equal("raw" in place, false);
});

test("button, trigger and text: the command words of a script are keys", () => {
  const spec = {
    devices: [
      { type: "button", name: "Run", at: "r0c0", transmits: "go", message: "Press me", hidden: true },
      { type: "trigger", name: "Gate", at: "r0c1", receives: "go", visible: true, delay: 2, max: 1, transmits: "done" },
      { type: "text", text: "Score: ?", at: "r0c2", size: 24, color: "#ff0000" },
    ],
  };
  assert.deepEqual(validateSpec(spec), []);
  const [button, gate, text] = specToActions(spec).slice(3).map(bare);
  assert.deepEqual(button, parseCommand('button "Run" transmits go message "Press me" hidden'));
  assert.deepEqual(gate, parseCommand('trigger "Gate" receives go visible delay 2 max 1 transmits done'));
  assert.deepEqual(text, parseCommand('text "Score: ?" size 24 color #ff0000'));
  assert.deepEqual(gate.options.map((o) => [o.key, o.option, o.value]), [["visible", "visibleInGame", "Yes"], ["delay", "triggerDelay", 2], ["max", "maxTriggers", 1], ["transmits", "channelToTrigger", "done"]]);
});

test('"channel" works for a button\'s or a trigger\'s channel', () => {
  const actions = specToActions({ devices: [{ type: "button", name: "B", at: "r0c0", channel: "go" }, { type: "trigger", name: "T", at: "r0c1", channel: "go" }] });
  assert.deepEqual(actions.slice(2).map((a) => [a.kind, a.channel]), [["button", "go"], ["trigger", "go"]]);
});

test("a button or trigger with no channel, and any other device, is only placed", () => {
  const actions = specToActions({ devices: [{ type: "button", name: "B", at: "r0c0" }, { type: "trigger", name: "T", at: "r0c1" }, { type: "zone", at: "r0c2" }] });
  assert.deepEqual(kinds(actions), ["place", "place", "place"]);
  assert.deepEqual(bare(actions[2]), parseCommand("place zone at r0c2"), "an unnamed device is placed exactly as a script places it");
});

test("text: what it shows is its name unless it has one of its own", () => {
  const plain = specToActions(one({ type: "text", text: "Hello", at: "r0c0", on: "go", blocks: 'text = "x"' }));
  assert.deepEqual(plain.map((a) => [a.kind, a.name]), [["place", "Hello"], ["text", "Hello"], ["blocks", "Hello"]]);
  assert.equal(plain[1].text, "Hello");
  const named = specToActions(one({ type: "text", name: "Title", text: "Hello", at: "r0c0", on: "go", blocks: 'text = "x"' }));
  assert.deepEqual(named.map((a) => [a.kind, a.name]), [["place", "Title"], ["text", "Title"], ["blocks", "Title"]]);
  assert.equal(named[1].text, "Hello");
  const nameOnly = specToActions(one({ type: "text", name: "Title", at: "r0c0" }));
  assert.deepEqual([nameOnly[1].text, nameOnly[1].name], ["Title", "Title"], "a new Text with only a name shows its name");
});

test("text: a text longer than a device name may be is placed unnamed and found by its position", async () => {
  const long = "This sign explains the whole game in one long sentence, far past sixty-four characters.";
  const spec = one({ type: "text", text: long, at: "r0c0", size: 20 });
  assert.deepEqual(validateSpec(spec), []);
  const [place, text] = specToActions(spec);
  assert.deepEqual([place.name, place.at], [undefined, "r0c0"]);
  assert.deepEqual([text.text, text.at], [long, "r0c0"]);
  const built = await build(specToActions(spec));
  assert.equal(built.devices.length, 1);
  assert.equal(JSON.parse(built.devices[0]).options.text, long);
});

test("block code: text or lines, replace or append, on a channel or an event", () => {
  const code = (extra) => only(specToActions(one(trigger(extra))), "blocks")[0];
  assert.deepEqual(bare(code({ blocks: "set A = 1" })), bare(parseCommand('blocks "T" { set A = 1 }')));
  assert.equal(code({ blocks: ["set A = 1", "set B = A + 1"] }).program, "set A = 1\nset B = A + 1");
  assert.equal(code({ blocks: "set A = 1" }).clear, true);
  assert.equal(code({ blocks: "set A = 1", append: true }).clear, false);
  assert.equal(code({ blocks: "set A = 1", appendBlocks: true }).clear, false, "the older key still works");
  assert.equal(code({ blocks: "set A = 1" }).event, undefined);
  assert.deepEqual(code({ blocks: "set A = 1", on: "go" }).event, { kind: "channel", channel: "go" });
  assert.deepEqual(code({ blocks: "set A = 1", when: "triggered" }).event, { kind: "triggered" });
  assert.deepEqual(code({ blocks: "set A = 1", when: "Triggered" }).event, { kind: "triggered" });
  assert.deepEqual(code({ blocks: "set A = 1", when: "On wire pulse" }).event, { kind: "custom", label: "On wire pulse" });
  assert.deepEqual(code({ blocks: "set A = 1" }).warnings, []);
  assert.ok(Array.isArray(code({ blocks: "set A = 1" }).ast.statements));
});

test("block code: a device can have several, each with its own event", () => {
  const spec = one({ type: "text", text: "Out", at: "r0c0", blocks: [{ on: "a", code: 'text = "a"' }, { on: "b", code: ['text = "b"'], append: true }, { when: "On wire pulse", code: 'text = "w"' }] });
  assert.deepEqual(validateSpec(spec), []);
  const codes = only(specToActions(spec), "blocks");
  assert.deepEqual(codes.map((c) => [c.name, c.event, c.clear]), [
    ["Out", { kind: "channel", channel: "a" }, true],
    ["Out", { kind: "channel", channel: "b" }, false],
    ["Out", { kind: "custom", label: "On wire pulse" }, true],
  ]);
  const single = only(specToActions(one({ type: "text", text: "Out", at: "r0c0", blocks: { on: "a", code: 'text = "a"' } })), "blocks");
  assert.deepEqual(single.map((c) => c.event), [{ kind: "channel", channel: "a" }]);
});

test('"place": false — the devices are already in the map: nothing is placed, each is found by name', () => {
  const spec = {
    place: false,
    devices: [
      { type: "property", name: "score", value: 1 },
      { type: "trigger", name: "Gate", receives: "go", options: { "Trigger Delay": 2 }, blocks: "set A = 1" },
      { type: "text", name: "Sign", on: "go", blocks: 'text = "x"' },
      { type: "button", name: "New", at: "r0c0", place: true, transmits: "go" },
    ],
  };
  assert.deepEqual(validateSpec(spec), []);
  const actions = specToActions(spec);
  assert.deepEqual(actions.map((a) => [a.kind, a.name]), [["place", "New"], ["property", "score"], ["trigger", "Gate"], ["option", "Gate"], ["button", "New"], ["blocks", "Gate"], ["blocks", "Sign"]]);
  assert.deepEqual(bare(actions[3]), bare(parseCommand('options "Gate" { Trigger Delay = 2 }')));
  assert.ok(!kinds(actions).includes("text"), "a Text that is already there keeps what it shows unless \"text\" is given");
});

test('"place": false with a position hands the position to every command, as "at" does in a script', () => {
  const actions = specToActions(one({ type: "trigger", name: "Far", place: false, at: [400, 300], receives: "go", options: { "Max Triggers": 2 }, blocks: "set A = 1" }));
  assert.deepEqual(actions.map((a) => [a.kind, a.at]), [["trigger", "400,300"], ["option", "400,300"], ["blocks", "400,300"]]);
});

test("map options, wires, unwire and remove", () => {
  const spec = {
    remove: ["Old Trigger", { at: "r5c0" }, { name: "Older", at: [10, 20] }],
    devices: [{ type: "button", name: "Run", at: "r0c0" }, { type: "trigger", name: "Gate", at: "r0c1" }],
    map: { "Game Clock": "Count Up", "Countdown Duration": 5 },
    wires: [{ from: "Run", to: "Gate" }, { from: "Run", out: "Button pressed", to: "Gate", in: "Deactivate trigger" }],
    unwire: [{ from: "Run", to: "Elsewhere" }],
  };
  assert.deepEqual(validateSpec(spec), []);
  const actions = bareList(specToActions(spec));
  assert.deepEqual(actions.slice(0, 3), [parseCommand('remove "Old Trigger"'), parseCommand("remove at r5c0"), parseCommand('remove "Older" at 10,20')]);
  assert.deepEqual(actions[5], bare(parseCommand("options map { Game Clock = Count Up; Countdown Duration = 5 }")));
  assert.deepEqual(actions.slice(6), [parseCommand('unwire "Run" -> "Elsewhere"'), parseCommand('wire "Run" -> "Gate"'), parseCommand('wire "Run" "Button pressed" -> "Gate" "Deactivate trigger"')]);
});

test('"then" takes any .gkc command lines and runs them last', () => {
  const actions = specToActions({ devices: [trigger()], then: ["screenshot built", "wait 1.5s", 'blocks "T" {\n  set A = 1\n}', "# just a remark"] });
  assert.deepEqual(bareList(actions.slice(1, 3)), [parseCommand("screenshot built"), parseCommand("wait 1.5s")]);
  assert.deepEqual([actions[3].kind, actions[3].name, actions[3].program], ["blocks", "T", "set A = 1"]);
  assert.equal(actions.length, 4, "a comment line is not an action");
  assert.deepEqual(bareList(specToActions({ then: "prepare" })), [parseCommand("prepare")], "one line needs no list");
});

test("notes are skipped: comment, note, and keys starting with _ or //", () => {
  const spec = {
    comment: "what this map is for",
    _todo: ["later"],
    "// why": "because",
    layout: { note: "clear of the toolbar", origin: [100, 120] },
    devices: [{ type: "trigger", name: "T", at: "r0c0", note: "the gate", _id: 7, blocks: { comment: "counts", code: "set A = 1" } }],
    wires: [{ from: "T", to: "T2", "//": "later" }],
    remove: [{ name: "Old", comment: "left over" }],
  };
  assert.deepEqual(validateSpec(spec), []);
  assert.deepEqual(kinds(specToActions(spec)), ["layout", "remove", "place", "wire", "blocks"]);
});

test("a spec that only changes what is already there needs no devices", () => {
  assert.deepEqual(validateSpec({ map: { "Game Clock": "Off" } }), []);
  assert.deepEqual(validateSpec({ remove: ["Old"] }), []);
  assert.deepEqual(validateSpec({ then: ["screenshot now"] }), []);
  assert.deepEqual(validateSpec({ devices: [] }), []);
});

test("parseSpecText reads a file that starts with a BOM (what Windows PowerShell writes)", () => {
  const text = `\uFEFF${JSON.stringify({ devices: [trigger()] })}`;
  assert.throws(() => JSON.parse(text), "plain JSON.parse is what trips on it");
  assert.deepEqual(parseSpecText(text), { devices: [trigger()] });
  assert.deepEqual(parseSpecText(example("counter.map.json")).devices.length, 4);
});

test("parseSpecText says what is wrong with broken JSON, in plain words", async () => {
  const err = await errorOf(() => parseSpecText('{ "devices": [ { "type": "trigger", } ] }'));
  assert.match(err.message, /^The map spec is not valid JSON: /);
  assert.match(err.message, /comma/);
  assert.match((await errorOf(() => parseSpecText('{ // my map\n "devices": [] }'))).message, /"comment" key/);
});

// ------------------------------------------------------------------ the old suite's spec tests
group("spec: ported from the old single-file suite");

test("validateSpec catches missing position and duplicate names", () => {
  const errors = validateSpec({ devices: [{ type: "property", name: "a" }, { type: "button", name: "a", at: "r0c0" }] });
  assert.ok(errors.some((e) => /^devices\[0\]: needs a position/.test(e)), errors.join("\n"));
  assert.ok(errors.some((e) => /^devices\[1\]\.name: duplicate device name "a"/.test(e)), errors.join("\n"));
  assert.equal(errors.length, 2, errors.join("\n"));
});

test("on/when events, options, and validation of those keys", () => {
  const spec = {
    devices: [
      { type: "trigger", name: "T", at: "r0c0", receives: "go", blocks: "set A = 1", options: { "Visible In-Game": false, "Trigger Delay": 2 } },
      { type: "text", text: "Out", at: "r1c0", on: "done", blocks: 'text = "x"' },
      { type: "zone", name: "Z", at: "r2c0", when: "triggered", blocks: "set A = 1" },
    ],
  };
  // Changed on purpose: Gimkit's own tables say a Zone has no block code, so the default
  // (direct) driver refuses it up front; the click driver still leaves that to the editor.
  assert.deepEqual(validateSpec(spec, { mode: "ui" }), []);
  assert.deepEqual(validateSpec(spec).map((e) => e.slice(0, e.indexOf(": "))), ["devices[2].blocks"]);
  const actions = specToActions(spec);
  // Changed on purpose: the options are set when the device is placed, not by a step of their own.
  assert.deepEqual(only(actions, "option"), []);
  assert.deepEqual(actions[0].options, { "Visible In-Game": false, "Trigger Delay": 2 });
  const blocks = only(actions, "blocks");
  assert.equal(blocks[0].event, undefined);
  assert.deepEqual(blocks[1].event, { kind: "channel", channel: "done" });
  assert.equal(blocks[1].name, "Out");
  assert.deepEqual(blocks[2].event, { kind: "triggered" });
  rejected(one(trigger({ options: [1] })), "devices[0].options", /must be a list of the editor's labels and their values/);
  rejected(one(trigger({ on: 5 })), "devices[0].on", /"on" must be a channel name/);
});

test("counter.map.json dry-run via runSpec", async () => {
  const map = GkcMap.dryRun({ verbose: false });
  const report = await map.runSpec(parseSpecText(example("counter.map.json")));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.equal(report.total, 10);
  assert.equal(report.dryRun, true);
});

test("hello.gkc and counter.map.json still validate cleanly", async () => {
  const hello = await GkcMap.dryRun({ verbose: false }).check(example("hello.gkc"));
  assert.deepEqual(hello.errors, [], hello.errors.join("\n"));
  const counter = await GkcMap.dryRun({ verbose: false }).runner.validate(specToActions(parseSpecText(example("counter.map.json"))));
  assert.deepEqual(counter.errors, [], counter.errors.join("\n"));
});

// ------------------------------------------------------------------ rejections: the shape of the spec
group("spec: rejected — the spec itself");

rejections([
  ["not an object: null", null, "spec", /a map spec is a JSON object.*got null/],
  ["not an object: a list", [], "spec", /a map spec is a JSON object/],
  ["not an object: text", "devices", "spec", /got "devices"/],
  ["nothing to do", {}, "devices", /missing — a map spec needs a list of devices/],
  ["devices is not a list (finding 9: used to crash)", { devices: { a: 1 } }, "devices", /must be a list of devices.*got \{"a":1\}/],
  ["a device is null (finding 9: used to crash)", { devices: [null] }, "devices[0]", /a device is written as \{ "type".*got null/],
  ["a device is text", { devices: ["trigger"] }, "devices[0]", /a device is written as/],
  ["unknown top-level key, with a guess", { devices: [], wirez: [] }, "wirez", /a map spec has no "wirez" key — did you mean "wires"\? Allowed: name, layout, place, remove, devices, map, wires, unwire, then/],
  ["unknown top-level key, no guess", { devices: [], zzz: 1 }, "zzz", /no "zzz" key\. Allowed: name, layout/],
  ["name is not text", { name: 5, devices: [] }, "name", /title is text in quotes — got 5/],
  ["place is not true/false", { place: "no", devices: [] }, "place", /write "place": false when every device is already in the map/],
]);

test("a guess is only offered for a near-miss", () => {
  assert.doesNotMatch(rejected({ wires: [{ from: "A", to: "B", via: 1 }] }, "wires[0].via", /no "via" key/), /did you mean/);
  assert.match(rejected(one(trigger({ Hidden: true })), "devices[0].Hidden", /no "Hidden" key/), /did you mean "hidden"\?/);
});

group("spec: rejected — layout, remove, map, wires, then");

rejections([
  ["layout is not an object", { layout: [100, 120], devices: [] }, "layout", /must look like \{ "origin": \[100, 120\], "gap": \[95, 68\] \} or \{ "fit"/],
  ["layout has an unknown key", { layout: { orign: [1, 2] }, devices: [] }, "layout.orign", /the layout has no "orign" key — did you mean "origin"\? Allowed: origin, gap, fit/],
  ["layout is empty", { layout: {}, devices: [] }, "layout", /is empty — write "origin"/],
  ["origin is not two whole numbers", { layout: { origin: [100.5, 120] }, devices: [] }, "layout.origin", /must be \[x, y\] in screen pixels.*got \[100\.5,120\]/],
  ["origin is not a pair", { layout: { origin: "100,120" }, devices: [] }, "layout.origin", /e\.g\. "origin": \[100, 120\]/],
  ["a gap below 1", { layout: { gap: [0, 68] }, devices: [] }, "layout.gap", /whole numbers of at least 1/],
  ["fit with no rows", { layout: { fit: [0, 3] }, devices: [] }, "layout.fit", /\[rows, columns\] with at least 1 of each/],
  ["fit together with a gap", { layout: { fit: [3, 3], gap: [50, 50] }, devices: [] }, "layout.fit", /"fit" works out the origin and gap itself — use it on its own/],
  ["remove is not a list", { remove: "Old" }, "remove", /must be a list of device names.*"remove": \["Old Trigger"/],
  ["a remove entry is a number", { remove: [5] }, "remove[0]", /write the device's name in quotes, or \{ "at": "r5c0" \} — got 5/],
  ["a remove entry says nothing", { remove: [{}] }, "remove[0]", /says nothing to remove — write "name"/],
  ["a remove entry with an unknown key", { remove: [{ device: "Old" }] }, "remove[0].device", /a remove entry has no "device" key\. Allowed: name, at/],
  ["a remove entry with a bad name", { remove: [{ name: 5 }] }, "remove[0].name", /a name is text in quotes — got 5/],
  ["a remove entry with a bad position", { remove: [{ at: "over there" }] }, "remove[0].at", /"over there" is not a position — write "r1c2"/],
  ["map is not an object", { map: ["Game Clock"] }, "map", /must be a list of the editor's labels and their values/],
  ["a map option with a list for a value", { map: { "Game Clock": ["Off"] } }, "map", /option "Game Clock" must be a number, text in quotes, or true\/false — got \["Off"\]/],
  ["wires is not a list", { wires: { from: "A", to: "B" } }, "wires", /must be a list: "wires": \[ \{ "from": "Run", "to": "Gate" \}/],
  ["a wire is text", { wires: ["A -> B"] }, "wires[0]", /write \{ "from": "Run", "to": "Gate" \}.*got "A -> B"/],
  ["a wire with no start", { wires: [{ to: "B" }] }, "wires[0].from", /needs the name of the device the wire starts at.*got nothing/],
  ["a wire with a bad end", { wires: [{ from: "A", to: 7 }] }, "wires[0].to", /the device the wire ends at, in quotes — got 7/],
  ["a wire with an unknown key", { wires: [{ from: "A", to: "B", output: "x" }] }, "wires[0].output", /a wire has no "output" key\. Allowed: from, out, to, in/],
  ["a wire connection that is not text", { wires: [{ from: "A", to: "B", out: 1 }] }, "wires[0].out", /the connection's name in the editor, in quotes, e\.g\. "out": "Button pressed" — got 1/],
  ["unwire is not a list", { unwire: "all" }, "unwire", /must be a list: "unwire"/],
  ["unwire with a connection", { unwire: [{ from: "A", to: "B", out: "x" }] }, "unwire[0].out", /an unwire entry has no "out" key\. Unwiring removes every wire between the two devices.*Allowed: from, to/],
  ["then is not lines", { then: [5] }, "then", /must be a list of \.gkc command lines, e\.g\. \["screenshot built", "wait 500"\]/],
  ["then has a line the script parser rejects", { then: ["screenshot ok", "frobnicate 5"] }, "then[1]", /Unknown command: "frobnicate 5"/],
]);

test("a line in \"then\" is rejected with the script parser's own words", async () => {
  const fromParser = (await errorOf(() => parseScript("wait soon"))).message.replace(/^Line 1: /, "");
  assert.equal(rejected({ then: ["wait soon"] }, "then[0]", /wait/), `then[0]: ${fromParser}`);
});

group("spec: rejected — a device entry");

rejections([
  ["no type", one({ name: "T", at: "r0c0" }), "devices[0].type", /every device needs a "type".*got nothing/],
  ["a type that is not a word", one({ type: "9lives", at: "r0c0" }), "devices[0].type", /every device needs a "type"/],
  ["a type that is a number", one({ type: 5, at: "r0c0" }), "devices[0].type", /got 5/],
  ["a misspelled key, with a guess", one(trigger({ recieves: "go" })), "devices[0].recieves", /Trigger devices have no "recieves" key — did you mean "receives"\?.*Allowed: type, name, at,.*receives, channel, hidden/],
  ["a made-up key points at options", one(trigger({ cooldown: 3 })), "devices[0].cooldown", /no "cooldown" key\. For any other setting use "options": \{ "<label in the editor>": value \}/],
  ["a script word that belongs to another device", one(trigger({ size: 32 })), "devices[0].size", /Trigger devices have no "size" key\. "size" belongs to Text devices\./],
  ["a button cannot receive (finding 9: was dropped silently)", one({ type: "button", name: "B", at: "r0c0", receives: "go" }), "devices[0].receives", /Button devices have no "receives" key\. "receives" belongs to Trigger devices\./],
  ["a property key on another device (finding 9: \"prop\" is the Prop device)", one({ type: "prop", name: "clicks", at: "r0c0", value: 5.5 }), "devices[0].value", /Prop devices have no "value" key\. "value" belongs to Property devices\./],
  ["text on a device that is not a Text", one(trigger({ text: "hi" })), "devices[0].text", /"text" belongs to Text devices/],
  ["a name that is not text", one({ type: "trigger", name: 7, at: "r0c0" }), "devices[0].name", /a name is text in quotes, e\.g\. "name": "Gate" — got 7/],
  ["a name longer than Gimkit allows", one({ type: "trigger", name: "x".repeat(65), at: "r0c0" }), "devices[0].name", /the name is 65 characters; Gimkit allows 64/],
  ["place is not true/false", one(trigger({ place: "no" })), "devices[0].place", /write "place": false for a device that is already in the map/],
  ["a device to place without a position", one({ type: "trigger", name: "T" }), "devices[0]", /needs a position — add "at": "r1c2" \(grid row 1, column 2\), \[400, 300\].*or "place": false/],
  ["at is not a position", one(trigger({ at: "top left" })), "devices[0].at", /"top left" is not a position — write "r1c2"/],
  ["at with half numbers", one(trigger({ at: [1.5, 2] })), "devices[0].at", /\[1\.5,2\] is not a position/],
  ["at is another device's name (a spec gives each device its own spot)", { devices: [trigger(), { type: "button", name: "B", at: "T" }] }, "devices[1].at", /"T" is not a position/],
  ["grid is not a cell", one({ type: "trigger", name: "T", grid: [1] }), "devices[0].grid", /\[1\] is not a grid cell — write \[row, column\]/],
  ["a row without a column", one({ type: "trigger", name: "T", row: 1 }), "devices[0].row", /"row" and "col" go together/],
  ["x without y", one({ type: "trigger", name: "T", x: 400 }), "devices[0].x", /"x" and "y" go together/],
  ["world is not a pair", one({ type: "trigger", name: "T", world: "16000,16000" }), "devices[0].world", /is not a map position — write \[x, y\]/],
  ["the position given twice", one(trigger({ grid: [0, 0] })), "devices[0]", /the position is given 2 times \("at", "grid"\) — keep one of them/],
  ["two devices with one name (case does not tell them apart)", { devices: [trigger(), { type: "button", name: "t", at: "r0c1" }] }, "devices[1].name", /duplicate device name "t" \(devices\[0\] has it too\)/],
  ["a text that shows another device's name", { devices: [trigger({ name: "Hello" }), { type: "text", text: "Hello", at: "r0c1" }] }, "devices[1].name", /duplicate device name "Hello"/],
  ["two devices on one spot", { devices: [trigger(), { type: "button", name: "B", grid: [0, 0] }] }, "devices[1]", /shares its position r0c0 with devices\[0\] — give each device its own spot/],
  ["a device that is not placed and has no name", one({ type: "trigger", place: false, at: "r0c0" }), "devices[0].name", /is found by its name — add "name"/],
  ["a button with a channel but no name", one({ type: "button", at: "r0c0", transmits: "go" }), "devices[0].name", /this Button needs a "name" so the steps that set it up can find it/],
  ["block code on a device with no name", one({ type: "zone", at: "r0c0", blocks: "set A = 1" }), "devices[0].name", /this Zone needs a "name"/],
  ["options are not an object", one(trigger({ options: [1] })), "devices[0].options", /must be a list of the editor's labels and their values, e\.g\. \{ "Trigger Delay": 2 \} — got \[1\]/],
  ["an option value that is a list", one(trigger({ options: { "Max Triggers": [1] } })), "devices[0].options", /option "Max Triggers" must be a number, text in quotes, or true\/false — got \[1\] \(write a list as one text: "a, b"\)/],
  ["an option value that is null", one(trigger({ options: { "Max Triggers": null } })), "devices[0].options", /option "Max Triggers" must be a number.*got null/],
  ["an option with no label", one(trigger({ options: { "": 1 } })), "devices[0].options", /"" is not an option — use the label the editor shows/],
  ["an option label that cannot be kept (it would vanish without a word)", JSON.parse('{ "devices": [{ "type": "trigger", "name": "T", "at": "r0c0", "options": { "__proto__": 1 } }] }'), "devices[0].options", /"__proto__" is not an option/],
  ["a key every object has built in is still an unknown key", one(trigger({ constructor: 1 })), "devices[0].constructor", /Trigger devices have no "constructor" key/],
  ["a property type every object has built in is still unknown", one({ type: "property", name: "p", at: "r0c0", value: 0, propertyType: "constructor" }), "devices[0].propertyType", /constructor/],
]);

group("spec: rejected — property, button, trigger, text");

const property = (extra) => one({ type: "property", name: "clicks", at: "r0c0", ...extra });

rejections([
  ["a property with no name", one({ type: "property", at: "r0c0", value: 0 }), "devices[0].name", /a Property needs a "name"/],
  ["value and default together", property({ value: 1, default: 2 }), "devices[0].default", /"value" and "default" mean the same thing — keep "value"/],
  ["a value that is a list", property({ value: [1] }), "devices[0].value", /a property starts as a number, text in quotes, or true\/false — got \[1\]/],
  ["a value that is null", property({ default: null }), "devices[0].default", /a property starts as a number.*got null/],
  ["a number that is not whole", property({ value: 5.5 }), "devices[0].value", /5\.5/],
  ["a number that is not whole, written as default", property({ default: -0.25 }), "devices[0].default", /-0\.25/],
  ["an unknown property type", property({ value: 0, propertyType: "Integer" }), "devices[0].propertyType", /Integer/],
  ["a property type that is not text", property({ value: 0, propertyType: 5 }), "devices[0].propertyType", /Unknown property type 5 — use Number, Text or True\/False/],
  ["an unknown scope (finding 9: was accepted on a \"prop\")", property({ value: 0, scope: "bogus" }), "devices[0].scope", /bogus/],
  ["a text value with type Number (finding 9: was accepted)", property({ value: "abc", propertyType: "Number" }), "devices[0].propertyType", /make "value" and "propertyType" agree, or leave "propertyType" out/],
  ["a number value with type Text", property({ default: 0, propertyType: "Text" }), "devices[0].propertyType", /make "default" and "propertyType" agree/],
  ["transmits and channel together", one({ type: "button", name: "B", at: "r0c0", transmits: "go", channel: "go" }), "devices[0].channel", /"transmits" and "channel" mean the same thing here — keep "transmits"/],
  ["a channel that is not text", one({ type: "button", name: "B", at: "r0c0", transmits: 5 }), "devices[0].transmits", /must be a channel name in quotes, e\.g\. "transmits": "go" — got 5/],
  ["an empty channel", one(trigger({ receives: " " })), "devices[0].receives", /must be a channel name in quotes, e\.g\. "receives": "go"/],
  ["a script word without the channel it goes with (button)", one({ type: "button", name: "B", at: "r0c0", message: "Hi" }), "devices[0].message", /"message" is set together with the Button's channel — add "transmits": "<channel>", or put it in "options": \{ "Button Message": … \}/],
  ["a script word without the channel it goes with (trigger)", one(trigger({ delay: 2 })), "devices[0].delay", /add "receives": "<channel>", or put it in "options": \{ "Trigger Delay": … \}/],
  ["hidden: false", one(trigger({ receives: "go", hidden: false })), "devices[0].hidden", /write "hidden": true or leave it out \(the opposite is "visible": true\) — got false/],
  ["hidden and visible together", one(trigger({ receives: "go", hidden: true, visible: true })), "devices[0].visible", /"hidden" already sets Visible In-Game — keep one of them/],
  ["a delay in quotes", one(trigger({ receives: "go", delay: "2" })), "devices[0].delay", /needs a number, e\.g\. "delay": 2 — got "2"/],
  ["a message that is not text", one({ type: "button", name: "B", at: "r0c0", transmits: "go", message: 5 }), "devices[0].message", /needs text in quotes.*got 5/],
  ["a new Text with nothing to show", one({ type: "text", at: "r0c0" }), "devices[0].text", /a Text device needs "text": "what it shows"/],
  ["a text that is not text", one({ type: "text", text: 5, at: "r0c0" }), "devices[0].text", /"text" is what the device shows, in quotes.*got 5/],
  ["a text size on a Text that is already there, with no text", one({ type: "text", name: "Sign", place: false, size: 30 }), "devices[0].size", /"size" is set together with "text" — add "text": "…", or put it in "options": \{ "Text Size": … \}/],
]);

test("property mistakes get the same error the .gkc parser gives", async () => {
  const parserSays = async (line) => (await errorOf(() => parseScript(line))).message.replace(/^Line 1: /, "");
  assert.equal(rejected(property({ value: 5.5 }), "devices[0].value", /./), `devices[0].value: ${await parserSays("property clicks = 5.5")}`);
  assert.equal(rejected(property({ value: 0, propertyType: "Integer" }), "devices[0].propertyType", /./), `devices[0].propertyType: ${await parserSays("property clicks = 0 type Integer")}`);
  assert.equal(rejected(property({ value: 0, scope: "bogus" }), "devices[0].scope", /./), `devices[0].scope: ${await parserSays("property clicks = 0 scope bogus")}`);
  assert.ok(rejected(property({ value: "abc", propertyType: "Number" }), "devices[0].propertyType", /./).startsWith(`devices[0].propertyType: ${await parserSays('property clicks = "abc" type Number')}`));
  const spaced = one({ type: "property", name: "my score", at: "r0c0", value: 0.5 });
  assert.equal(rejected(spaced, "devices[0].value", /./), `devices[0].value: ${await parserSays('property "my score" = 0.5')}`);
});

test("a number default must be whole because the server rounds it (measured live)", () => {
  const message = rejected(property({ value: 2.5 }), "devices[0].value", /./);
  assert.match(message, /not an integer/);
  assert.match(message, /whole numbers/);
  assert.match(message, /250/, "says what to write instead: the number scaled ×100");
  for (const value of [0, -80, 103, 99999999999]) assert.deepEqual(validateSpec(property({ value })), [], String(value));
});

test("a mistake the script could not even write still gets a plain message", () => {
  assert.match(rejected(one({ type: "property", name: 'a "b" \'c\'', at: "r0c0", value: 1.5 }), "devices[0].value", /./), /Property default 1\.5 is not an integer — Gimkit stores whole numbers only\. Scale it \(e\.g\. ×100 → 150\)/);
  assert.match(rejected(property({ value: 0, scope: "every one" }), "devices[0].scope", /./), /Unknown property scope "every one" — use global, player or team/);
});

group("spec: rejected — block code");

rejections([
  ["on and when together", one(trigger({ blocks: "set A = 1", on: "go", when: "triggered" })), "devices[0].when", /"on" \(a channel\) and "when" \(an event\) cannot both be set — keep one/],
  ["on is not a channel name", one(trigger({ blocks: "set A = 1", on: 5 })), "devices[0].on", /"on" must be a channel name in quotes, e\.g\. "on": "go" — got 5/],
  ["when is not an event name", one(trigger({ blocks: "set A = 1", when: true })), "devices[0].when", /"when" must be an event name in quotes, e\.g\. "when": "triggered" — got true/],
  ["on with no block code", one(trigger({ on: "go" })), "devices[0].on", /"on" belongs to block code, and this entry has no "blocks"/],
  ["append with no block code", one(trigger({ append: true })), "devices[0].append", /"append" belongs to block code/],
  ["block code that is a number", one(trigger({ blocks: 5 })), "devices[0].blocks", /block code is text, or a list of lines.*got 5/],
  ["block code with nothing in it", one(trigger({ blocks: "  " })), "devices[0].blocks", /the block program is empty — write at least one statement/],
  ["block code with no lines", one(trigger({ blocks: [] })), "devices[0].blocks", /the block program is empty/],
  ["a program that does not parse", one(trigger({ blocks: "set A = 5 +" })), "devices[0].blocks", /Expression is incomplete/],
  ["a program that reads a variable it never set", one(trigger({ blocks: "set A = B" })), "devices[0].blocks", /Variable "B" is read before it is set/],
  ["append is not true/false", one(trigger({ blocks: "set A = 1", append: "yes" })), "devices[0].append", /write "append": true to keep the existing blocks, or leave it out — got "yes"/],
  ["append and appendBlocks together", one(trigger({ blocks: "set A = 1", append: true, appendBlocks: true })), "devices[0].appendBlocks", /"append" and "appendBlocks" mean the same thing — keep "append"/],
  ["lines mixed with { } entries", one(trigger({ blocks: ["set A = 1", { code: "set B = 2" }] })), "devices[0].blocks", /mixes lines of text with \{ … \} entries/],
  ["a block code entry with an unknown key", one(trigger({ blocks: [{ code: "set A = 1", event: "go" }] })), "devices[0].blocks[0].event", /a block code has no "event" key\. Allowed: code, on, when, append/],
  ["a block code entry with no code", one(trigger({ blocks: [{ on: "go" }] })), "devices[0].blocks[0].code", /block code is text, or a list of lines.*got nothing/],
  ["a block code entry that does not parse", one(trigger({ blocks: [{ code: "set A = 1" }, { on: "x", code: "set = 1" }] })), "devices[0].blocks[1].code", /./],
  ["on next to a list of block codes", one(trigger({ on: "go", blocks: [{ code: "set A = 1" }] })), "devices[0].on", /"on" goes inside the block code it belongs to: "blocks": \[\{ "on": …, "code": "…" \}\]/],
]);

test("a program is rejected with the block parser's own words", async () => {
  const fromParser = (await errorOf(() => parseScript('blocks "T" { set A = B }'))).message.replace(/^Line 1: blocks "T": /, "");
  assert.equal(rejected(one(trigger({ blocks: "set A = B" })), "devices[0].blocks", /./), `devices[0].blocks: ${fromParser}`);
});

// ------------------------------------------------------------------ rejections: against Gimkit's own tables
group("spec: rejected — checked against what Gimkit really has");

rejections(
  [
    ["a device type Gimkit does not have, with guesses", one({ type: "trigerr", name: "T", at: "r0c0" }), "devices[0].type", /"trigerr" is not a Gimkit Creative device — did you mean "Trigger".*"gkc devices" lists them all/],
    ["an option label the device does not have", one(trigger({ options: { "Triger Delay": 2 } })), "devices[0].options", /Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/],
    ["an option value out of range", one(trigger({ options: { "Trigger Delay": 500 } })), "devices[0].options", /Trigger option "Trigger Delay": 500 is above the maximum 120/],
    ["an option value that is not one of the choices", one({ type: "lifecycle", name: "L", at: "r0c0", options: { Event: "Game Begins" } }), "devices[0].options", /Lifecycle option "Event": "Game Begins" is not one of its choices/],
    ["a number option Gimkit would round (measured live: step 1 turns 22.5 into 23 without a word)", one({ type: "text", text: "Hi", at: "r0c0", options: { "Text Size": 22.5 } }), "devices[0].options", /Gimkit keeps this in steps of 1, so 22\.5 would be stored as 23 — write 23/],
    ["the same number written as a script word", one({ type: "text", text: "Hi", at: "r0c0", size: 22.5 }), "devices[0].size", /Gimkit keeps this in steps of 1, so 22\.5 would be stored as 23/],
    ["a property default slipped in through options (it would dodge the whole-number rule)", one({ type: "property", name: "p", at: "r0c0", options: { "Default Value": 2.5 } }), "devices[0].options", /option "Default Value" sets what this entry's "value" key sets — write it as "value" only/],
    ["a property's scope written as an option", one({ type: "property", name: "p", at: "r0c0", value: 1, options: { "Property Scope": "team" } }), "devices[0].options", /option "Property Scope" sets what this entry's "scope" key sets/],
    ["one setting written twice: a script word and the option it stands for", one(trigger({ receives: "go", hidden: true, options: { "Visible In-Game": true } })), "devices[0].options", /option "Visible In-Game" sets what this entry's "hidden" key sets — write it as "hidden" only/],
    ["one setting written twice: the channel", one({ type: "button", name: "B", at: "r0c0", channel: "go", options: { "When button pressed, transmit on": "x" } }), "devices[0].options", /sets what this entry's "channel" key sets/],
    ["one setting written twice: what a Text shows", one({ type: "text", name: "Sign", at: "r0c0", options: { Text: "x" } }), "devices[0].options", /option "Text" sets what this entry's "text" key sets — write it as "text" only/],
    ["a channel that is too long, written as \"channel\"", one(trigger({ channel: "c".repeat(101) })), "devices[0].channel", /101 characters, the limit is 100/],
    ["a delay out of range, written as a script word", one(trigger({ receives: "go", delay: 500 })), "devices[0].delay", /Trigger option "Trigger Delay": 500 is above the maximum 120/],
    ["a text size out of range", one({ type: "text", text: "Hi", at: "r0c0", size: 9999 }), "devices[0].size", /Text option "Text Size": 9999 is above the maximum 144/],
    ["a colour that is not one", one({ type: "text", text: "Hi", at: "r0c0", color: "reddish" }), "devices[0].color", /"reddish" is not a color — use #rrggbb or a name/],
    ["a channel longer than Gimkit allows", one(trigger({ receives: "c".repeat(101) })), "devices[0].receives", /101 characters, the limit is 100/],
    ["a text longer than Gimkit allows", one({ type: "text", name: "Sign", text: "t".repeat(257), at: "r0c0" }), "devices[0].text", /257 characters, the limit is 256/],
    ["a property default beyond Gimkit's range", property({ value: 999999999999 }), "devices[0].value", /is above the maximum 99999999999/],
    ["a map option that does not exist", { map: { "Game Clok": "Off" } }, "map", /Map Options has no option "Game Clok" — did you mean "Game Clock"\?/],
    ["a map option value that is not a choice", { map: { "Game Clock": "Sideways" } }, "map", /"Sideways" is not one of its choices \(choices: Off, Count Down, Count Up\)/],
    ["block code on a device that has none", one({ type: "lifecycle", name: "L", at: "r0c0", blocks: "set A = 1" }), "devices[0].blocks", /a Lifecycle has no block code in Gimkit Creative — put the code on a Trigger/],
    ["an event the device does not have", one(trigger({ when: "On wire pulse", blocks: "set A = 1" })), "devices[0].blocks", /Trigger has no block event "On wire pulse" — it has: when "When triggered"/],
    ["a Text that sets its text with no event to run on", one({ type: "text", text: "Out", at: "r0c0", blocks: 'text = "x"' }), "devices[0].blocks", /sets text but has no event — add "on": "<channel>"/],
    ["a block code among several with a bad event", one({ type: "text", text: "Out", at: "r0c0", blocks: [{ on: "a", code: 'text = "a"' }, { when: "nothing", code: 'text = "b"' }] }), "devices[0].blocks[1]", /Text has no block event "nothing"/],
    ["block code that writes text into a Number property", { devices: [{ type: "property", name: "score", at: "r0c0", value: 0 }, trigger({ at: "r0c1", blocks: 'property score = "ten"' })] }, "devices[1].blocks", /Property "score" is Number but .* assigns a text value/],
    ["a wire from an output the device does not have", { devices: [{ type: "button", name: "B", at: "r0c0" }, trigger({ at: "r0c1" })], wires: [{ from: "B", out: "Clicked", to: "T" }] }, "wires[0]", /Button has no output "Clicked" — its outputs: "Button pressed"/],
    ["a wire into an input the device does not have", { devices: [{ type: "button", name: "B", at: "r0c0" }, trigger({ at: "r0c1" })], wires: [{ from: "B", to: "T", in: "Explode" }] }, "wires[0]", /Trigger has no input "Explode" — its inputs: "Trigger"/],
    ["a wire from a device with no outputs", { devices: [{ type: "text", text: "Hi", at: "r0c0" }, trigger({ at: "r0c1" })], wires: [{ from: "Hi", to: "T" }] }, "wires[0]", /a Text cannot start a wire \(it has no outputs\)/],
  ],
  { shape: false },
);

test("the map's own options are not a device to place", () => {
  assert.match(rejected(one({ type: "map options", at: "r0c0" }), "devices[0].type", /./), /set them with the top-level "map": \{ "Game Clock": "Count Up" \}/);
});

test("a wire to a device this spec does not describe is left alone (it may already be in the map)", () => {
  assert.deepEqual(validateSpec({ devices: [{ type: "button", name: "B", at: "r0c0" }], wires: [{ from: "B", to: "Somewhere Else", in: "Anything" }] }), []);
});

test("a Trigger's block code may name the channel that triggers it", () => {
  assert.deepEqual(validateSpec(one(trigger({ receives: "go", on: "go", blocks: "set A = 1" }))), []);
});

test("the click driver is chosen with mode or GKC_MODE; the default is the strict one", () => {
  const spec = one(trigger({ options: { "Triger Delay": 2 } }));
  assert.equal(validateSpec(spec).length, 1);
  assert.equal(validateSpec(spec, { mode: "direct" }).length, 1);
  assert.deepEqual(validateSpec(spec, { mode: "ui" }), []);
  const before = process.env.GKC_MODE;
  process.env.GKC_MODE = "ui";
  try {
    assert.deepEqual(validateSpec(spec), []);
    assert.equal(validateSpec(spec, { mode: "direct" }).length, 1);
  } finally {
    if (before === undefined) delete process.env.GKC_MODE;
    else process.env.GKC_MODE = before;
  }
});

test("every problem is reported at once, each with its place in the JSON", () => {
  const errors = validateSpec({
    devices: [
      { type: "property", name: "clicks", at: "r0c0", value: 5.5, scope: "bogus" },
      { type: "button", name: "B", at: "r0c1", transmit: "go" },
      { type: "trigger", name: "T", at: "r0c2", recieves: "go", options: { "Triger Delay": 2 } },
    ],
    wires: [{ from: "B", to: "T", out: "nope" }],
  });
  assert.deepEqual(errors.map((e) => e.slice(0, e.indexOf(": "))).sort(), ["devices[0].scope", "devices[0].value", "devices[1].transmit", "devices[2].options", "devices[2].recieves", "wires[0]"]);
});

test("specToActions refuses a malformed spec, listing what is wrong", async () => {
  const err = await errorOf(() => specToActions({ devices: [{ type: "trigger", name: "T", at: "r0c0", recieves: "go" }, null] }));
  assert.match(err.message, /^Invalid map spec:\n - devices\[0\]\.recieves: /);
  assert.match(err.message, /\n - devices\[1\]: /);
});

test("runSpec refuses a bad spec before anything is run", async () => {
  const map = GkcMap.rehearse({ verbose: false });
  const err = await errorOf(() => map.runSpec(one(trigger({ options: { "Triger Delay": 2 } }))));
  assert.match(err.message, /Invalid map spec:\n - devices\[0\]\.options: Trigger has no option "Triger Delay"/);
  assert.deepEqual(await map.editor.devices(), []);
});

// ------------------------------------------------------------------ parity with .gkc
group("spec: the same actions as the .gkc script that says the same");

test("every kind of command: a script and its JSON twin give deep-equal actions", () => {
  const script = `
    layout origin 100,120 gap 95,68
    remove "Old Trigger"
    remove at r5c0
    place lifecycle "Start" at r0c0 {
      Event = Game Start
      "When event occurs, transmit on" = start
    }
    place property score at r0c1
    place property title at r0c2
    place property done at r1c0
    place button "Run" at r1c1
    place trigger "Gate" at r1c2 { Active Scope = player; Trigger Delay = 1.5 }
    place trigger "Plain" at 400,300
    place text "Score: ?" at r2c0
    place item granter at world 16000,16000
    property score = 5 scope player
    property title = "hi" type Text
    property done = false
    button "Run" transmits go message "Press me" hidden
    trigger "Gate" receives go visible max 1 transmits done
    text "Score: ?" size 24 color #ff0000
    options map { Game Clock = Count Up; Countdown Duration = 5 }
    unwire "Run" -> "Old Gate"
    wire "Run" -> "Gate"
    wire "Run" "Button pressed" -> "Plain" "Deactivate trigger"
    blocks "Gate" {
      set A = {score} + 1
      property score = A
    }
    blocks "Plain" when triggered append { broadcast "x" }
    blocks "Score: ?" on done { text = "Score: " + {score} }
    screenshot built
    wait 1.5s
  `;
  const spec = {
    layout: { origin: [100, 120], gap: [95, 68] },
    remove: ["Old Trigger", { at: "r5c0" }],
    devices: [
      { type: "lifecycle", name: "Start", at: "r0c0", options: { Event: "Game Start", "When event occurs, transmit on": "start" } },
      { type: "property", name: "score", at: "r0c1", value: 5, scope: "player" },
      { type: "property", name: "title", at: "r0c2", value: "hi", propertyType: "Text" },
      { type: "property", name: "done", grid: [1, 0], default: false },
      { type: "button", name: "Run", row: 1, col: 1, transmits: "go", message: "Press me", hidden: true },
      { type: "trigger", name: "Gate", at: { row: 1, col: 2 }, options: { "Active Scope": "player", "Trigger Delay": 1.5 }, receives: "go", visible: true, max: 1, transmits: "done", blocks: ["set A = {score} + 1", "property score = A"] },
      { type: "trigger", name: "Plain", at: [400, 300], when: "triggered", append: true, blocks: 'broadcast "x"' },
      { type: "text", text: "Score: ?", at: "r2c0", size: 24, color: "#ff0000", on: "done", blocks: 'text = "Score: " + {score}' },
      { type: "item granter", world: [16000, 16000] },
    ],
    map: { "Game Clock": "Count Up", "Countdown Duration": 5 },
    unwire: [{ from: "Run", to: "Old Gate" }],
    wires: [{ from: "Run", to: "Gate" }, { from: "Run", out: "Button pressed", to: "Plain", in: "Deactivate trigger" }],
    then: ["screenshot built", "wait 1.5s"],
  };
  assertTwins(script, spec);
  assert.equal(specToActions(spec).length, 27);
});

test("devices that are already in the map: commands with and without a position", () => {
  const script = `
    property score = 1 at r0c0
    options "Gate" { Trigger Delay = 2 }
    options "Far" at 400,300 { Max Triggers = 2 }
    text "Hello" at world 100,200
    blocks "Side" at r0c1 { set A = 1 }
  `;
  const spec = {
    place: false,
    devices: [
      { type: "property", name: "score", at: "r0c0", value: 1 },
      { type: "trigger", name: "Gate", options: { "Trigger Delay": 2 } },
      { type: "trigger", name: "Far", at: [400, 300], options: { "Max Triggers": 2 } },
      { type: "text", text: "Hello", world: [100, 200] },
      { type: "trigger", name: "Side", at: "r0c1", blocks: "set A = 1" },
    ],
  };
  assertTwins(script, spec);
});

test("option values: a JSON text is the script's quoted text, a JSON number or true/false its bare word", () => {
  const script = `
    place trigger "T" at r0c0 {
      Visible In-Game = "No"
      Active On Game Start = false
      Max Triggers = 3
      When triggered, transmit on = "on"
    }
  `;
  const spec = one(trigger({ options: { "Visible In-Game": "No", "Active On Game Start": false, "Max Triggers": 3, "When triggered, transmit on": "on" } }));
  assertTwins(script, spec);
  const [place] = specToActions(spec);
  assert.deepEqual(place.raw, { "Visible In-Game": "No", "Active On Game Start": "false", "Max Triggers": "3", "When triggered, transmit on": "on" });
  assert.equal(place.options["When triggered, transmit on"], "on", 'a channel called "on" stays text, it is not read as true');
});

test("however Yes/No is spelled, the same value is stored", async () => {
  const stored = async (actions) => optionsOf(await build(actions), "T");
  const fromScript = await stored(parseScript('place trigger "T" at r0c0 { Visible In-Game = No; When triggered, transmit on = No }'));
  const fromText = await stored(specToActions(one(trigger({ options: { "Visible In-Game": "No", "When triggered, transmit on": "No" } }))));
  const fromBoolean = await stored(specToActions(one(trigger({ options: { "Visible In-Game": false, "When triggered, transmit on": "No" } }))));
  assert.equal(fromScript.visibleInGame, false);
  assert.equal(fromScript.channelToTrigger, "No", "a text option keeps the word (measured live)");
  assert.deepEqual(fromText, fromScript);
  assert.deepEqual(fromBoolean, fromScript);
});

test("text options keep exactly what was written: 007 stays 007", async () => {
  const fromSpec = optionsOf(await build(specToActions(one({ type: "button", name: "B", at: "r0c0", options: { "Button Message": "007" } }))), "B");
  const fromScript = optionsOf(await build(parseScript('place button "B" at r0c0 { Button Message = 007 }')), "B");
  assert.equal(fromSpec.guiMessage, "007");
  assert.deepEqual(fromSpec, fromScript);
});

// ------------------------------------------------------------------ the examples and their twins
group("spec: the examples, and their twins in the other language");

test("hello.gkc and its JSON twin", () => {
  assertTwins(example("hello.gkc"), {
    layout: { origin: [120, 120], gap: [110, 80] },
    devices: [
      { type: "property", name: "clicks", at: "r0c0", value: 0 },
      { type: "button", name: "Click Me", at: "r0c1", transmits: "clicked" },
      { type: "trigger", name: "Count", at: "r0c2", receives: "clicked", blocks: "property clicks = {clicks} + 1" },
    ],
  });
});

test("counter.map.json and its .gkc twin", () => {
  const script = `
    layout origin 120,120 gap 110,80
    place property clicks at r0c0
    place button "Click Me" at r0c1
    place trigger "Count" at r0c2
    place text "Press the button!" at r1c0
    property clicks = 0
    button "Click Me" transmits clicked
    trigger "Count" receives clicked
    text "Press the button!"
    blocks "Count": property clicks = {clicks} + 1
  `;
  assertTwins(script, parseSpecText(example("counter.map.json")));
});

test("welcome.gkc and welcome.map.json are twins: the same actions", () => {
  assertTwins(example("welcome.gkc"), parseSpecText(example("welcome.map.json")));
  const actions = actionsOf("welcome.map.json");
  assert.ok(only(actions, "place").some((a) => a.deviceType === "Lifecycle" && a.options && a.options.Event === "Game Start"), "shows a Lifecycle with options given at placement");
  assert.equal(only(actions, "wire").filter((w) => w.fromConnection && w.toConnection).length, 2, "shows wires between named connections");
});

test("welcome.gkc and welcome.map.json build the same map", async () => {
  const fromScript = await build(actionsOf("welcome.gkc"));
  const fromSpec = await build(actionsOf("welcome.map.json"));
  assert.deepEqual(fromSpec, fromScript);
  assert.equal(fromSpec.devices.length, 5);
  assert.equal(fromSpec.wires.length, 2);
  assert.equal(fromSpec.codes.length, 2);
  const connection = (type, side, name) => findDevice(type).wires[side].find((c) => c.name === name).id;
  assert.deepEqual(fromSpec.wires.map((w) => JSON.parse(w)), [
    { from: "Count visit", out: connection("Trigger", "out", "Triggered"), to: "Visits: 0", in: connection("Text", "in", "Run wire pulse block") },
    { from: "Visit again", out: connection("Button", "out", "Button pressed"), to: "Count visit", in: connection("Trigger", "in", "Trigger") },
  ]);
  assert.ok(Object.values(optionsOf(fromSpec, "Game start")).includes("game-started"), "the Lifecycle got its channel when it was placed");
  assert.equal(optionsOf(fromSpec, "Count visit").triggerDelay, 1);
  assert.equal(optionsOf(fromSpec, "Count visit").visibleInGame, false);
  assert.equal(optionsOf(fromSpec, "Visits: 0").fontSize, 32);
});

/** xor-nn.gkc written as a spec: the same devices in the same places, the programs taken from the script itself. */
function xorSpec() {
  const script = example("xor-nn.gkc");
  const body = (header) => script.slice(script.indexOf(header)).match(/\{\n([\s\S]*?)\n\}/)[1].split("\n");
  // Under the title the two inputs have a row to themselves; everything after goes three to a row.
  const cell = (i) => (i < 2 ? `r1c${i}` : `r${2 + Math.floor((i - 2) / 3)}c${(i - 2) % 3}`);
  const values = { input1: 0, input2: 0, "weight1-1": -80, "weight1-2": -80, "weight2-1": 82, "weight2-2": 82, "weight3-1": -129, "weight3-2": -123, bias1: 80, bias2: -79, bias3: 103, output1: 0, output2: 0, net_output: 0 };
  const setters = [["Set input1=1", "input-1-on", "property input1 = 1"], ["Set input1=0", "input-1-off", "property input1 = 0"], ["Set input2=1", "input-2-on", "property input2 = 1"], ["Set input2=0", "input-2-off", "property input2 = 0"]];
  const buttons = [["Run NN", "nn-forward"], ["In1 ON", "input-1-on"], ["In1 OFF", "input-1-off"], ["In2 ON", "input-2-on"], ["In2 OFF", "input-2-off"]];
  return {
    layout: { origin: [100, 120], gap: [95, 68] },
    devices: [
      { type: "text", text: "=== XOR NN 2-2-1 ===", at: "r0c0" },
      ...Object.entries(values).map(([name, value], i) => ({ type: "property", name, at: cell(i), value })),
      { type: "trigger", name: "Forward Pass", at: cell(14), receives: "nn-forward", blocks: body('blocks "Forward Pass"') },
      ...setters.map(([name, receives, blocks], i) => ({ type: "trigger", name, at: cell(15 + i), receives, blocks })),
      ...buttons.map(([name, transmits], i) => ({ type: "button", name, at: cell(19 + i), transmits })),
      { type: "text", text: "net_output is x100: ~100 = true, ~0 = false", at: "r9c1" },
      { type: "text", text: "XOR = ?", at: "r9c2", on: "nn-done", blocks: body('blocks "XOR = ?"') },
    ],
    then: ["screenshot xor-built"],
  };
}

test("xor-nn.gkc and its JSON twin: the same 62 actions", () => {
  const spec = xorSpec();
  assert.deepEqual(validateSpec(spec), []);
  const fromScript = parseScript(example("xor-nn.gkc"));
  assert.equal(fromScript.length, 62);
  // The script sets its devices up kind by kind; a spec goes device by device.
  assert.deepEqual(bareList(specToActions(spec)), bareList(inSpecOrder(fromScript)));
});

test("xor-nn.gkc and its JSON twin build the same map", async () => {
  const fromScript = await build(parseScript(example("xor-nn.gkc")));
  const fromSpec = await build(specToActions(xorSpec()));
  assert.deepEqual(fromSpec, fromScript);
  assert.equal(fromSpec.devices.length, 27);
  assert.equal(fromSpec.codes.length, 6);
});

test("no example starts its grid under the editor's toolbar, or talks about clicking", () => {
  const safe = new Layout();
  for (const file of exampleFiles()) {
    const layout = actionsOf(file).find((a) => a.kind === "layout");
    if (layout && layout.originX !== undefined) {
      assert.ok(layout.originX >= safe.originX && layout.originY >= safe.originY, `${file}: origin ${layout.originX},${layout.originY} is under the toolbar — the safe origin is ${safe.originX},${safe.originY}`);
    }
    assert.doesNotMatch(example(file), /click plan|Devices panel/i, `${file}: the default driver sends messages, it does not click`);
  }
  const xor = actionsOf("xor-nn.gkc").find((a) => a.kind === "layout");
  assert.deepEqual([xor.originX, xor.originY, xor.gapX, xor.gapY], [100, 120, 95, 68]);
});

test("every example checks with no errors and no warnings", async () => {
  assert.ok(exampleFiles().length >= 5);
  for (const file of exampleFiles()) {
    const { errors, warnings } = await GkcMap.dryRun({ verbose: false }).runner.validate(actionsOf(file));
    assert.deepEqual(errors, [], `${file}: ${errors.join("\n")}`);
    assert.deepEqual(warnings, [], `${file}: ${warnings.join("\n")}`);
  }
});

test("every example rehearses against the stand-in editor with nothing failed or skipped", async () => {
  for (const file of exampleFiles()) {
    const map = GkcMap.rehearse({ verbose: false });
    const report = await map.runner.run(actionsOf(file));
    assert.deepEqual(report.failed, [], `${file}: ${JSON.stringify(report.failed)}`);
    assert.equal(report.skipped, 0, file);
    assert.equal(report.ok, report.total, file);
  }
});

test("welcome: the game start begins the count and the wires carry it to the sign — the same from both files", () => {
  for (const file of ["welcome.gkc", "welcome.map.json"]) {
    const sim = GkcMap.simulate(actionsOf(file));
    sim.start();
    assert.equal(sim.get("visits"), 0, `${file}: the trigger waits out its 1 s delay (an option given when it was placed)`);
    sim.advance(2);
    assert.equal(sim.get("visits"), 1, `${file}: the Lifecycle's channel reached the trigger`);
    assert.equal(sim.text("Visits: 0"), "Visits: 1", `${file}: the trigger's wire ran the sign's block code`);
    sim.press("Visit again");
    sim.advance(2);
    assert.equal(sim.get("visits"), 2, `${file}: the button's wire triggered the trigger`);
    assert.equal(sim.text("Visits: 0"), "Visits: 2", file);
  }
});

test("every example can be run a second time without sending anything", async () => {
  for (const file of exampleFiles()) {
    const map = GkcMap.rehearse({ verbose: false });
    await map.runner.run(actionsOf(file));
    const sent = map.editor.bridge.log.length;
    assert.ok(sent > 0, file);
    const again = await map.runner.run(actionsOf(file));
    assert.deepEqual(again.failed, [], `${file}: ${JSON.stringify(again.failed)}`);
    assert.deepEqual(map.editor.bridge.log.slice(sent).map((m) => m.type), [], file);
  }
});

test("the examples behave as before: the counter counts, the XOR network answers", () => {
  const counter = GkcMap.simulate(actionsOf("counter.map.json"), { press: ["Click Me", "Click Me"] });
  assert.equal(counter.get("clicks"), 2);
  const hello = GkcMap.simulate(actionsOf("hello.gkc"), { press: ["Click Me"] });
  assert.equal(hello.get("clicks"), 1);
  for (const [a, b, want] of [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]]) {
    const sim = GkcMap.simulate(actionsOf("xor-nn.gkc"), { set: { input1: a, input2: b }, press: ["Run NN"] });
    assert.equal(sim.get("net_output") > 50 ? 1 : 0, want, `XOR(${a},${b})`);
    assert.match(sim.text("XOR = ?"), new RegExp(`^XOR\\(${a},${b}\\) = ${want} `));
  }
});

// The acceptance check, run the way a person runs it — but never near a real build: the
// command's reports go to a throwaway folder and nothing in its environment points at a
// live browser (the test runner arranges the same; this holds whoever starts the test).
function offlineEnv() {
  const env = { ...process.env };
  for (const name of ["GKC_CDP_PORT", "GKC_CDP_URL", "GKC_HOST_URL", "GKC_MAP", "GKC_MODE", "GKC_DRY_RUN"]) delete env[name];
  env.GKC_OUTPUT_DIR = process.env.GKC_OUTPUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "gkc-spec-out-"));
  return env;
}
function cli(...args) {
  return spawnSync(process.execPath, [fromRoot("src", "cli.mjs"), ...args], { cwd: fromRoot(), encoding: "utf8", env: offlineEnv(), timeout: 60000 });
}
/** `gkc check` on a spec given as text, exactly as written (in a throwaway file that is removed afterwards). */
function checkSpecText(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gkc-spec-"));
  try {
    const file = path.join(dir, "test.map.json");
    fs.writeFileSync(file, text);
    return cli("check", file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const file of exampleFiles()) {
  test(`gkc check examples/${file} → 0 errors, exit code 0`, () => {
    const run = cli("check", `examples/${file}`);
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /\b0 error\(s\)/);
    assert.match(run.stdout, /— OK/);
  });
  test(`gkc rehearse examples/${file} --quiet → exit code 0`, () => {
    const run = cli("rehearse", `examples/${file}`, "--quiet");
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  });
}

test("gkc check on a bad spec fails, pointing into the JSON", () => {
  const run = checkSpecText(JSON.stringify({ devices: [{ type: "trigger", name: "T", at: "r0c0", recieves: "go" }] }));
  assert.notEqual(run.status, 0);
  assert.match(`${run.stdout}\n${run.stderr}`, /devices\[0\]\.recieves: Trigger devices have no "recieves" key — did you mean "receives"\?/);
});

test("gkc check on the specs of finding 9: each is refused with its reason", () => {
  const refused = (spec, pattern) => {
    const run = checkSpecText(JSON.stringify(spec));
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(`${run.stdout}\n${run.stderr}`, pattern);
  };
  refused({ devices: [{ type: "prop", name: "clicks", at: "r0c0", value: 5.5, scope: "bogus" }] }, /devices\[0\]\.value: Prop devices have no "value" key\. "value" belongs to Property devices\./);
  refused({ devices: [{ type: "Property", name: "clicks", at: "r0c0", value: 5.5 }] }, /devices\[0\]\.value: Property default 5\.5 is not an integer/);
  refused({ devices: [{ type: "button", name: "B", at: "r0c0", transmit: "go" }] }, /devices\[0\]\.transmit: .*did you mean "transmits"\?/);
  refused({ devices: [{ type: "button", name: "B", at: "r0c0", receives: "go" }] }, /devices\[0\]\.receives: Button devices have no "receives" key/);
  refused({ devices: [{ type: "property", name: "p", at: "r0c0", value: "abc", propertyType: "Number" }] }, /devices\[0\]\.propertyType: Property default "abc" is Text but type Number was requested/);
  refused({ devices: { a: 1 } }, /devices: must be a list of devices/);
  refused({ devices: [null] }, /devices\[0\]: a device is written as/);
});

test("gkc check reads a spec file that starts with a BOM (what Windows PowerShell 5.1 writes)", () => {
  const run = checkSpecText(`\uFEFF${JSON.stringify({ devices: [{ type: "trigger", name: "T", at: "r0c0" }] })}`);
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /\b0 error\(s\)/);
});
