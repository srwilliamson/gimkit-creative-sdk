/**
 * What a third independent review found, each with the script that showed it.
 *
 * Several were regressions of the fixes before it: a sign that shows another device's name
 * was taken for that device, block code was typed wrongly after a rename or a removal by
 * position, and a forgotten closing quote could swallow the commands after it. Others were
 * old: a number that is not one of a setting's choices was stored as another choice, the
 * build warned about settings that were not hidden, a failed save was reported as saved.
 */
import fs from "fs";
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import { GkcMap, GkcRunner, parseScript, parseCommand, validateSpec } from "../src/index.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { describeDirect } from "../src/direct/actions.mjs";
import { findDevice, requireOption, coerceOptionValue } from "../src/catalog.mjs";
import { createBuilder, notInTheMenu } from "../extension/builder-core.mjs";
import { describeStatus, doneLine, indent } from "../extension/builder-ui.mjs";

const script = (...lines) => lines.join("\n");
const show = (x) => JSON.stringify(x, null, 1);
const has = (list, ...parts) => list.some((m) => parts.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));
const rehearse = () => GkcMap.rehearse({ verbose: false });
const session = (bridge) => new GkcMap(new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false }));
/** Check and rehearsal of one script, side by side. */
async function both(src, { force = false } = {}) {
  const map = rehearse();
  const checked = await map.check(src);
  const report = await map.run(src, { force });
  const status = await map.editor.status();
  return { errors: checked.errors, warnings: checked.warnings, memory: checked.memory, built: status.memory.used, failed: report.failed, runWarnings: report.warnings, devices: await map.editor.devices(), map };
}
/** The block types of the block code on the device called `name`, outermost first. */
async function builtOn(map, name) {
  const d = (await map.editor.devices()).find((x) => x.name === name);
  const grids = await map.editor.grids(d.id);
  return grids.map((g) => [...String(g.json).matchAll(/"type":"([A-Za-z0-9_]+)"/g)].map((m) => m[1]).join(">"));
}
const read = (src) => {
  try {
    return parseScript(src);
  } catch (err) {
    return `ERROR ${err.message}`;
  }
};
const optionsOf = (src, i = 0) => {
  const got = read(src);
  return typeof got === "string" ? got : { ...got[i].options };
};

// ---------------------------------------------------------------------------------------------
group("check: the words a device shows are not its name");

test("a sign that shows another device's name is not taken for that device", async () => {
  const label = await both(script('place text "Label" at r0c0 { Text = Score }', "property Score = 0 at r1c0", 'place text "Other" at r0c1 { Text = Go }', 'button "Go" transmits go at r1c1', 'trigger "T" receives go at r2c0'));
  assert.deepEqual([label.errors, label.warnings], [[], []]);
  assert.equal(label.failed.length, 0);
  assert.equal(label.memory, label.built);
  const shop = await both(script('place text "Label" at r0c0 { Text = Shop }', 'place vending machine "Shop" at r1c0'));
  assert.deepEqual(shop.errors, []);
  assert.deepEqual(shop.devices.map((d) => d.name).sort(), ["Label", "Shop"]);
});

test("a command for a device of the map is not an order mistake because a sign further down shows that word", async () => {
  const src = script('option "Shop" "Visible In-Game" = No', 'place text "Label" at r1c0 { Text = Shop }');
  const offline = await rehearse().check(src);
  assert.deepEqual(offline.errors, []);
  assert.ok(has(offline.warnings, '"Shop" was not placed by this script'), show(offline.warnings));
  // …and on a map that holds a Shop, a device of that NAME is the one meant, whatever shows the word
  const bridge = new FakeBridge();
  await session(bridge).run('place vending machine "Shop" at r5c5');
  const later = session(bridge);
  const again = script('place text "Label" at r1c0 { Text = Shop }', 'option "Shop" "Visible In-Game" = No');
  assert.deepEqual((await later.check(again)).errors, []);
  assert.equal((await later.run(again)).failed.length, 0);
});

test("two Texts with the same words: after one is removed the other answers to them", async () => {
  const r = await both(script('button "Go" transmits go at r0c5', 'place text "T1" at r0c0 { Text = Same }', 'place text "T2" at r1c0 { Text = Same }', 'remove "T1"', 'blocks "Same" on go { text = "x" }'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.failed.length, 0);
  assert.equal(r.memory, r.built, "the block code is counted: it is on T2");
  // while both stand, the words say nothing: a run refuses that, and so does the check
  const two = await rehearse().check(script('place text "T1" at r0c0 { Text = Same }', 'place text "T2" at r1c0 { Text = Same }', 'option "Same" "Text Size" = 30'));
  assert.ok(has(two.errors, '2 devices show the text "Same"'), show(two.errors));
});

test("words a Text no longer shows do not find it: a remark, and no memory for code that cannot be built", async () => {
  const r = await both(script('button "Go" transmits go at r0c5', 'place text "Title" at r0c0 { Text = Welcome }', 'text "Bye" at r0c0', 'blocks "Welcome" on go { text = "x" }'), { force: true });
  assert.deepEqual(r.errors, []);
  assert.ok(has(r.warnings, "[line 4]", '"Welcome" was not placed by this script'), show(r.warnings));
  assert.equal(r.memory, 110);
  assert.equal(r.failed.length, 1, "and the run cannot find it either");
  // an option line that gives the Text other words: the old words free nothing
  const renamed = await both(script('place text "Title" at r0c0 { Text = Welcome }', 'option "Title" "Text" = Bye', 'remove "Welcome"'));
  assert.equal(renamed.memory, renamed.built);
  assert.equal(renamed.memory, 60);
});

test("a duplicate name says who has it; a property's name is a device name", async () => {
  const dup = await rehearse().check(script("property timer = 0 at world 15000,15000", 'place trigger "Timer" at world 16000,16000'));
  assert.ok(has(dup.errors, '[line 2] duplicate device name "Timer"', 'the Property "timer" on line 1 already has it', "a property's name is a device name too"), show(dup.errors));
  const other = await rehearse().check(script('place text "Score" at world 16000,15860 { Text = "0" }', "property score = 0 at world 15000,15200"));
  assert.ok(has(other.errors, '"score" was placed as a Text, not a Property', "a property's name is a device name too"), show(other.errors));
});

// ---------------------------------------------------------------------------------------------
group("check: remarks an author needs");

test("block code written twice for one event: the second replaces the first, and the check says so", async () => {
  const src = script("property a = 0 at world 15000,15200", "property b = 0 at world 15000,15400", 'button "Z" transmits go at world 15000,15000', 'trigger "T" receives go at world 16000,16000', 'blocks "T" {', "  property a = {a} + 1", "}", 'blocks "T" {', "  property b = {b} + 1", "}");
  const r = await rehearse().check(src);
  assert.deepEqual(r.errors, []);
  assert.ok(has(r.warnings, "[line 8]", "replaces the block code of line 5"), show(r.warnings));
  // append adds to it: no such remark
  const appended = await rehearse().check(src.replace('blocks "T" {\n  property b', 'blocks "T" append {\n  property b'));
  assert.ok(!has(appended.warnings, "replaces the block code"), show(appended.warnings));
});

test("a setting that names a property is held against the properties the script declares", async () => {
  const cased = await rehearse().check(script("property collected = 0 at world 15000,15000", "options map { Score Type = Property; Score Property = Collected }"));
  assert.ok(has(cased.errors, '"Score Property" names the property "Collected"', 'does not match "collected"'), show(cased.errors));
  const missing = await rehearse().check('place counter "C" at world 16000,16000 { Update Property = Yes; Property To Update = nothere }');
  assert.ok(has(missing.warnings, '"Property To Update" names the property "nothere"', 'no "property nothere = ..." exists'), show(missing.warnings));
  const fine = await rehearse().check(script("property collected = 0 at world 15000,15000", "options map { Score Type = Property; Score Property = collected }"));
  assert.deepEqual([fine.errors, fine.warnings], [[], []]);
});

test("a channel whose name block code puts together is not called unsent", async () => {
  const src = script("property n = 1 at world 15000,15200", 'button "Z" transmits go at world 15000,15000', 'trigger "T" receives go at world 16000,16000', 'blocks "T" { broadcast "room-" + {n} }', 'trigger "R1" receives room-1 at world 16200,16000', 'blocks "R1" { property n = 2 }');
  const r = await rehearse().check(src);
  assert.deepEqual([r.errors, r.warnings], [[], []]);
  // a name that does not fit the fixed part is still remarked on
  const off = await rehearse().check(src.replace("receives room-1", "receives hall-1"));
  assert.ok(has(off.warnings, 'receives "hall-1" but nothing in this script transmits it'), show(off.warnings));
});

// ---------------------------------------------------------------------------------------------
group("property types: by the name it holds, renamed, removed by position");

test("a Property called by the property it holds: an options or remove line changes its type", async () => {
  const typed = await both(script('place property "P" at r0c0 { Property Name = score }', "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'options "score" { Property Type = Number; Default Value = 12345 }', 'blocks "T" { property out = len({score}) }'));
  assert.deepEqual(typed.errors, []);
  assert.deepEqual(await builtOn(typed.map, "T"), ["set_property>text>text_length>text_join>get_property>text"], "a Number is wrapped in create-text-with for len");
  const arith = await both(script('place property "P" at r0c0 { Property Name = score }', "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'options "score" { Property Type = Number; Default Value = 5 }', 'blocks "T" { property out = {score} + 1 }'));
  assert.deepEqual(arith.errors, []);
  assert.equal(arith.failed.length, 0);
  const again = await both(script('place property "P" at r0c0 { Property Name = score; Property Type = Number; Default Value = 5 }', "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'remove "score"', 'place property "Q" at r0c0 { Property Name = score; Default Value = 5 }', 'blocks "T" { property out = number({score}) + 1 }'));
  assert.deepEqual(again.errors, []);
  assert.match((await builtOn(again.map, "T"))[0], /math_number.*math_number/, "placed again without a type it is Text: number() converts");
});

test("a property of the map that the script renames keeps the map's type", async () => {
  const text = new FakeBridge();
  await session(text).run(script('property n = "5" at r0c0', 'property out = "" at r0c3', 'place trigger "T" at r0c2'));
  const a = session(text);
  const joinSrc = script('options "n" { Property Name = m }', 'blocks "T" { property out = {m} + 1 }');
  assert.deepEqual((await a.check(joinSrc)).errors, []);
  assert.equal((await a.run(joinSrc)).failed.length, 0);
  assert.match((await builtOn(a, "T"))[0], /text_join/, "m is Text, as n was");
  const number = new FakeBridge();
  await session(number).run(script("property n = 12345 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c2'));
  const b = session(number);
  await b.run(script('options "n" { Property Name = m }', 'blocks "T" { property out = len({m}) }'));
  assert.match((await builtOn(b, "T"))[0], /text_length>text_join/, "m is a Number, as n was");
});

test("a property removed by position and placed again is what the new line makes it", async () => {
  const within = script("property n = 5 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c1', "remove at r0c0", 'place property "n" at r0c0 { Default Value = 5 }', 'blocks "T" { property out = number({n}) + 1 }');
  const r = await both(within);
  assert.deepEqual(r.errors, []);
  assert.match((await builtOn(r.map, "T"))[0], /math_number.*math_number/, "n is Text now");
  assert.equal(GkcMap.simulate(within, { trigger: ["T"] }).get("out"), 6);
  // …also when it is the MAP's property that goes
  const bridge = new FakeBridge();
  await session(bridge).run(script("property n = 5 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c1'));
  const later = session(bridge);
  await later.run(script("remove at r0c0", 'place property "n" at r0c0 { Default Value = 5 }', 'blocks "T" { property out = number({n}) + 1 }'));
  assert.match((await builtOn(later, "T"))[0], /math_number.*math_number/);
  // …and one command at a time
  const step = rehearse();
  for (const line of within.split("\n")) await step.do(line);
  assert.match((await builtOn(step, "T"))[0], /math_number.*math_number/);
});

test("a JSON map types its block code with everything it says, a later then-line included", () => {
  const code = `${Array.from({ length: 14 }, () => "set A = number({p})").join("\n")}\nset X = 1\nset Y = 1\nset Z = 1`; // 76 blocks untyped, 48 with p a Number
  assert.deepEqual(validateSpec({ devices: [{ type: "trigger", name: "T", at: "r0c1", blocks: code }], then: ["property p = 0 at r0c0"] }), []);
  assert.deepEqual(validateSpec({ devices: [{ type: "trigger", name: "T", at: "r0c1" }], then: ['property p = "a" at r0c0', `blocks "T" {\n${code}\n}`, "property p = 0"] }), []);
});

// ---------------------------------------------------------------------------------------------
group("quotes: one rule for both passes of the parser");

test("a forgotten closing quote never swallows the commands after it", () => {
  const one = read(script('place popup "P" at r0c0 { Header Text = "Welcome }', "place text \"Sign\" at r1c0 { Text = 5' 10\" }", 'place trigger "T" at r2c0'));
  assert.match(String(one), /^ERROR Line 1: .*the quote that opens the value is never closed/);
  const two = read(script('place popup "P" at r1c0 { Header Text = "open }', 'place popup "Q" at r2c0 { Header Text = closed" }', 'place trigger "C" at r3c0'));
  assert.match(String(two), /^ERROR Line 1: .*never closed/);
  const last = read(script('place popup "P" at r0c0 {', '  Header Text = "Welcome', "  Content Text = Find }", 'place trigger "A" at r0c1', "place text \"Sign\" at r1c0 { Text = 5' 10\" }"));
  assert.match(String(last), /^ERROR Line 2: .*never closed/);
  // a stray { in the text does not hide it either: the error names the line of the quote
  const stray = read(script('place popup "P" at r0c0 {', '  Header Text = "b c{now }', "place text \"Inch\" at r7c7 { Text = 5' 10\" }", 'button "Go" transmits go at r9c9'));
  assert.match(String(stray), /^ERROR Line 2: the quote that opens the value on this line is never closed/);
});

test("a value that is complete on its line is not joined with the option after it", () => {
  const lines = optionsOf(script('place popup "P" at r0c0 {', '  Header Text = "Mini" golf', '  Content Text = Hole is 4"', "}"));
  assert.deepEqual(lines, { "Header Text": '"Mini" golf', "Content Text": 'Hole is 4"' });
  const oneLine = optionsOf('place popup "P" at r0c0 { Header Text = "Mini" golf; Content Text = Hole is 4" }');
  assert.deepEqual(oneLine, { "Header Text": '"Mini" golf', "Content Text": 'Hole is 4"' });
});

test("a quoted word and an inch mark in one value: comments are still comments", () => {
  assert.deepEqual(optionsOf(script('place text "S" at r0c0 {', '  Text = "Small" is 5" tall  # the sign', "  Text Size = 30", "}")), { Text: '"Small" is 5" tall', "Text Size": 30 });
  assert.deepEqual(optionsOf(script('place text "S" at r0c0 {', '  Text = "Small" is 5" tall', "  Text Size = 30 # big", "}")), { Text: '"Small" is 5" tall', "Text Size": 30 });
  const after = read(script('place text "S" at r0c0 { Text = "Small" is 5" tall }', 'place trigger "After" at r1c0'));
  assert.deepEqual(after.map((a) => [a.kind, a.name]), [["place", "S"], ["place", "After"]]);
});

test("a text of several lines whose first line holds an inch mark is one text", () => {
  assert.deepEqual(optionsOf(script('place popup "P" at r0c0 {', "  Header Text = \"He is 5' 10\" tall // really", 'and fast"', "}")), { "Header Text": "He is 5' 10\" tall // really\nand fast" });
  assert.deepEqual(optionsOf(script('place popup "P" at r0c0 {', "  Header Text = \"He is 5' 10\" tall", 'and # 1 in the team"', "  Content Text = x", "}")), { "Header Text": "He is 5' 10\" tall\nand # 1 in the team", "Content Text": "x" });
  const braces = read(script('place popup "P" at r0c0 {', "  Header Text = \"He is 5' 10\" tall", 'press } to go on"', "}", 'place trigger "T" at r2c0'));
  assert.deepEqual(braces.map((a) => a.kind), ["place", "place"]);
  assert.equal(braces[0].options["Header Text"], "He is 5' 10\" tall\npress } to go on");
});

test("messages name the cure: the device type in the example, quotes for a text that was cut", () => {
  assert.match(String(read('place button "Go at r0c0')), /for example: place button "Go" at r0c0$/);
  assert.match(String(read('place text "Sign" at world 16000,15860 { Text = Ready; set; go!; Text Size = 40 }')), /Cannot parse option "set".*put that whole text in double quotes: Text = "…"/);
  assert.match(String(read('place text "Sign" at world 16000,15860 { Text = Level # 1; Text Size = 40 }')), /unclosed "\{".*was read as a comment.*put that text in double quotes/);
});

// ---------------------------------------------------------------------------------------------
group("settings: a number means that number");

test("a number that is not one of a setting's choices is refused, not stored as another choice", async () => {
  const map = findDevice("mapOptions");
  const pick = (device, label, value) => coerceOptionValue(device, requireOption(device, label), value);
  assert.match((await errorOf(() => pick(map, "Max Health", 35))).message, /"35" is not one of its choices \(choices: 1, 10, 15, 20, 25, 30, 40, 50,.* 5000\)/);
  assert.match((await errorOf(() => pick(map, "Starting Health", 5))).message, /"5" is not one of its choices/);
  const boost = findDevice("damage boost");
  assert.match((await errorOf(() => pick(boost, "Boost Amount", 15))).message, /"15" is not one of its choices/);
  // the number itself, with or without its unit, is still understood
  assert.equal(pick(map, "Max Health", 350), pick(map, "Max Health", "350"));
  assert.equal(pick(map, "Starting Health", 50), pick(map, "Starting Health", "50%"));
  assert.equal(pick(boost, "Boost Amount", 1.5), pick(boost, "Boost Amount", "1.5x"));
  const r = await rehearse().check("options map { Health Mode = Health & Shield; Max Health = 35 }");
  assert.ok(has(r.errors, 'option "Max Health": "35" is not one of its choices'), show(r.errors));
});

test("a choice that holds a comma stays one choice in a list", async () => {
  const granter = findDevice("health granter");
  const err = await errorOf(() => coerceOptionValue(granter, requireOption(granter, "Grant Type"), "Then Shield"));
  assert.match(err.message, /\(choices: Health · Shield · Health, Then Shield\)/);
});

test("a setting on the place line is judged with the values a new device starts with", async () => {
  const shown = await both(script('place repeater "Rep" at world 16000,16000 { Time To Run = 20 }', 'place popup "Pop" at world 16200,16000 { Call To Action Label = "OK"; Call To Action Channel = closed }', 'trigger "T" receives closed at world 16400,16000'));
  assert.ok(!has(shown.runWarnings, "is hidden with the device's other settings"), show(shown.runWarnings));
  // one that IS hidden under the start values is said, on the place line as well as on an options line
  const hidden = await both('place text "S" at world 16000,16000 { Text = "Hi"; Stroke Color = #ff0000 }');
  assert.ok(has(hidden.runWarnings, 'Text option "Stroke Color" is hidden'), show(hidden.runWarnings));
});

test("the plan shows the words as written for a device the script does not place", () => {
  const [line] = describeDirect(parseCommand('option "B" "Button Message" = No'));
  assert.match(line, /Button Message = No \(as written/);
  const [code] = describeDirect(parseCommand('option "X" "When triggered, transmit on" = 002'));
  assert.match(code, /= 002 \(as written/);
});

test("simulator: a random letter of a NUMBER gets one remark, the true one", () => {
  const sim = GkcMap.simulate(script('button "Go" transmits go at r1c0', 'text "S" at r2c0', 'blocks "S" on go { set V = 5; set L = randomchar(V); text = "x" + L }'), { press: ["Go"] });
  assert.ok(has(sim.warnings, "randomchar(V) gets a number"), show(sim.warnings));
  assert.ok(!has(sim.warnings, "random letter of an empty text"), show(sim.warnings));
});

// ---------------------------------------------------------------------------------------------
group("saving: the run says whether the map was saved");

const live = (bridge = new FakeBridge()) => ({ bridge, runner: new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false }) });
const BUILD = 'place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1\n';
const saves = (bridge) => bridge.log.filter((m) => m.type === "SAVE").length;

test("saved: true after a build, absent when nothing changed, false with a remark when the save fails", async () => {
  const { bridge, runner } = live();
  assert.equal((await runner.run(parseScript(BUILD))).saved, true);
  const again = await new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false }).run(parseScript(BUILD));
  assert.equal("saved" in again, false);
  const broken = new FakeBridge();
  const real = broken.call.bind(broken);
  broken.call = (method, ...args) => (method === "send" && args[0] === "SAVE" ? Promise.reject(new Error("no connection")) : real(method, ...args));
  const failed = await live(broken).runner.run(parseScript(BUILD));
  assert.equal(failed.saved, false);
  assert.ok(has(failed.warnings, "built but NOT saved"), show(failed.warnings));
});

test("no save while a game runs on the map", async () => {
  const bridge = new FakeBridge();
  const real = bridge.call.bind(bridge);
  let playing = false;
  bridge.call = async (method, ...args) => {
    const r = await real(method, ...args);
    // someone presses Start once the first device has been sent
    if (method === "send") playing = true;
    return method === "status" && playing ? { ...r, phase: "game" } : r;
  };
  const report = await live(bridge).runner.run(parseScript(BUILD));
  assert.ok(report.ok >= 1 && report.failed.length >= 1, show([report.ok, report.failed]));
  assert.equal(report.saved, false);
  assert.ok(has(report.warnings, "NOT saved", "a game is running"), show(report.warnings));
  assert.equal(saves(bridge), 0, "no SAVE was sent into a running game");
});

// ---------------------------------------------------------------------------------------------
group("extension: what the menu says and refuses");

test("click, press and screenshot are refused by Check and by Build, with their lines", async () => {
  const refused = notInTheMenu(parseScript('place trigger "T" at r0c0\nscreenshot before\nclick 100,100'));
  assert.equal(refused.length, 2);
  assert.match(refused[0], /^\[line 2\] screenshot works only from a terminal/);
  assert.match(refused[1], /^\[line 3\] click works only from a terminal/);
  const bridge = new FakeBridge();
  const builder = createBuilder({ bridge, timeoutMs: 1500, pollMs: 1 });
  const checked = await builder.check('place trigger "T" at r0c0\nscreenshot before');
  assert.ok(has(checked.errors, "[line 2] screenshot works only from a terminal"), show(checked.errors));
  const report = await builder.build('place trigger "T" at r0c0\nscreenshot before');
  assert.equal(report.ok, 0);
  assert.equal(report.failed.length, 1);
  assert.equal(bridge.log.length, 0, "nothing was sent");
});

test("a save that failed is sent by the next build, even when that build changes nothing", async () => {
  const bridge = new FakeBridge();
  const real = bridge.call.bind(bridge);
  let fail = 1;
  bridge.call = (method, ...args) => {
    if (method === "send" && args[0] === "SAVE" && fail > 0) {
      fail -= 1;
      return Promise.reject(new Error("no connection"));
    }
    return real(method, ...args);
  };
  const builder = createBuilder({ bridge, timeoutMs: 1500, pollMs: 1 });
  const first = await builder.build(BUILD);
  assert.equal(first.saved, false);
  assert.equal(saves(bridge), 0);
  const second = await builder.build(BUILD);
  assert.equal(second.saved, true);
  assert.equal(saves(bridge), 1);
  const third = await builder.build(BUILD);
  assert.equal("saved" in third, false);
  assert.equal(saves(bridge), 1);
});

test("the last line of a build, and the status line while the editor reconnects", () => {
  assert.match(doneLine({ saved: true, warnings: [] }), /^Built and saved\. Building the same script again changes nothing\.$/);
  assert.match(doneLine({ saved: true, warnings: ['[line 6] blocks "L" uses append — re-running the script will duplicate these blocks'] }), /appends block code: building it again adds those blocks again/);
  assert.match(doneLine({ warnings: [] }), /^Nothing to change/);
  assert.deepEqual(describeStatus({ ready: true, connection: "reconnecting", offline: true }), { text: "The editor is reconnecting to Gimkit — wait a moment", can: false, here: true });
  assert.match(describeStatus({ ready: true, connection: "lost", offline: true }).text, /reload the page/);
});

test("Tab indents the lines a selection touches and never replaces them", () => {
  const boxWith = (value, a, b) => ({ value, selectionStart: a, selectionEnd: b, setSelectionRange(x, y) { this.selectionStart = x; this.selectionEnd = y; }, dispatchEvent() {} });
  const text = 'blocks "S" {\none\ntwo\n}';
  const sel = boxWith(text, text.indexOf("one"), text.indexOf("two") + 3);
  indent(sel);
  assert.equal(sel.value, 'blocks "S" {\n  one\n  two\n}');
  indent(sel, true);
  assert.equal(sel.value, text);
  const caret = boxWith("ab", 1, 1);
  indent(caret);
  assert.deepEqual([caret.value, caret.selectionStart], ["a  b", 3]);
});

// ---------------------------------------------------------------------------------------------
group("AI guide: what an assistant has to be able to copy");

test("every choice is printed, conditions and directions are said, and the names to copy are there", () => {
  const guide = fs.readFileSync(fromRoot("AI-GUIDE.md"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(guide.includes("`Max Health`: 1 · 10 · 15 · 20 · 25 · 30 · 40 · 50 · 60 · 75 · 100 · 125 · 150 · 200 · 250 · 300 · 350 · 400 · 450 · 500 · 750 · 1000 · 2000 · 5000."));
  assert.ok(guide.includes("`Grant Type`: Health · Shield · Health, Then Shield."));
  assert.ok(/`Time To Run`: 3 to 1800\..*\*Only when `Stop Strategy` is After period of time\.\*/.test(guide));
  assert.ok(/`Relay channel`: channel name \(max 100\) \(the device sends on it\)/.test(guide));
  assert.ok(guide.includes("**Only in platformer maps.**") && guide.includes("**Needs a Season Ticket**"));
  assert.ok(guide.includes('block "Set Message Shown When Player Answers Correctly" "Hello"'), "a device's own blocks are listed with how to write them");
  const part5 = guide.slice(guide.indexOf("# Part 5"));
  for (const heading of ["## Terrain", "## Items", "## Props", "## Skins", "## Devices an ordinary account cannot place"]) assert.ok(part5.includes(`${heading}\n`), heading);
  assert.ok(part5.includes("Tree (Red)") && part5.includes("Shield Can"));
  assert.ok(!guide.includes("PROTOCOL.md (Part 4 of this file)"));
  assert.ok(!/Starts as platformer_grass/.test(guide), "a start value no script can write is not printed");
});

test("the rules an assistant most often needs: a second version, quoted text, a property's name", () => {
  const guide = fs.readFileSync(fromRoot("AI-GUIDE.md"), "utf8");
  for (const words of ["**A second version is built on top of the first.**", "**Text always goes in double quotes**", "**A property's name is a device name too**", "**the second replaces the first**", "about 180 of them"]) assert.ok(guide.includes(words), words);
  assert.ok(!guide.includes("A map with 150 block codes does not fit"));
});

// ---------------------------------------------------------------------------------------------
group("what a second pair of reviewers found in those fixes");

test("a renamed property's old name is free again: a new property of that name does not touch the renamed one", async () => {
  const r = await both(script('place property "P" at r0c0 { Property Name = score; Property Type = Number; Default Value = 12345 }', "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'options "P" { Property Name = total }', 'property score = "x" at r1c0', 'blocks "T" { property out = len({total}) }'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.failed.length, 0);
  assert.deepEqual(await builtOn(r.map, "T"), ["set_property>text>text_length>text_join>get_property>text"], "total is still a Number");
});

test("a removal by position finds the property whichever way the spot is written", async () => {
  const r = await both(script("property n = 5 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c1', "remove at 100,120", 'place property "n" at r0c0 { Default Value = 5 }', 'blocks "T" { property out = number({n}) + 1 }'));
  assert.deepEqual(r.errors, []);
  assert.match((await builtOn(r.map, "T"))[0], /math_number.*math_number/, "n is Text after it was placed again");
});

test("a text over two lines may hold '; word: …' in its second line", () => {
  assert.deepEqual(optionsOf(script('place popup "P" at r0c0 {', '  Content Text = "Get the 12" pizza', 'Today only; price: 5 coins"', "  Header Text = Deal", "}")), { "Content Text": 'Get the 12" pizza\nToday only; price: 5 coins', "Header Text": "Deal" });
});

test("a device CALLED a name comes before one that was only reached by that word, in the run as in the check", async () => {
  const src = script('place property "P" at r0c0 { Property Name = Lives }', 'place text "Lives" at r1c0 { Text = "3" }', "property Lives = 3", 'option "Lives" "Text Size" = 40');
  const r = await both(src);
  assert.deepEqual(r.errors, []);
  assert.equal(r.failed.length, 0, show(r.failed));
  assert.equal(r.devices.find((d) => d.name === "Lives").options.fontSize, 40);
});

test("a property made by renaming exists: a setting may name it", async () => {
  const r = await rehearse().check(script("property old = 0 at r1c0", 'options "old" { Property Name = hits }', 'place counter "C" at r0c0 { Update Property = Yes; Property To Update = hits }'));
  assert.deepEqual([r.errors, r.warnings.filter((w) => /names the property/.test(w))], [[], []]);
});

test("a build that fails its check does not forget a save that is still owed", async () => {
  const bridge = new FakeBridge();
  const real = bridge.call.bind(bridge);
  let fail = 1;
  bridge.call = (method, ...args) => {
    if (method === "send" && args[0] === "SAVE" && fail > 0) {
      fail -= 1;
      return Promise.reject(new Error("no connection"));
    }
    return real(method, ...args);
  };
  const builder = createBuilder({ bridge, timeoutMs: 1500, pollMs: 1 });
  assert.equal((await builder.build(BUILD)).saved, false);
  await builder.build(`${BUILD}frobnicate`).catch(() => null);
  await builder.build(`${BUILD}place trigger "T" at r5c5`);
  assert.equal((await builder.build(BUILD)).saved, true);
  assert.equal(saves(bridge), 1);
});

test("the guide lists only names the Check accepts, and no condition on a setting it does not print", () => {
  const guide = fs.readFileSync(fromRoot("AI-GUIDE.md"), "utf8").replace(/\r\n/g, "\n");
  const props = guide.slice(guide.indexOf("\n## Props\n"), guide.indexOf("\n## Skins\n"));
  assert.ok(props.includes("Tree (Red)") && !props.includes("Crashed Ship"), "a prop kept for Gimkit's staff is not offered");
  assert.ok(!/Only when[^\n]*`Infinite Health`/.test(guide));
  assert.ok(guide.includes('`unwire "From" -> "To"`'));
});
