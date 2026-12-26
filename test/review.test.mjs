/**
 * Regression tests for the defects an adversarial review found (and an independent second
 * reviewer confirmed) on 2026-12-25. Each test is the reviewer's own reproduction, turned
 * into an assertion. Everything runs offline: the parser, the check, the in-memory stand-in
 * editor. Nothing opens a browser.
 */
import { group, test, assert, errorOf } from "./harness.mjs";
import { GkcMap, GkcRunner, parseScript, parseCommand, labelAction, describeAction, validateSpec } from "../src/index.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { parseProgram, formatProgram, compileBlocks } from "../src/blocks.mjs";
import { LOAD_WORKSPACE_SOURCE } from "../src/editor/block-code.mjs";
import { writtenValue, optionList } from "../src/actions.mjs";

const rehearse = (fake) => GkcMap.rehearse({ verbose: false, ...(fake ? { fake } : {}) });
const check = (src, opts) => GkcMap.dryRun({ verbose: false, ...opts }).check(src);
const script = (...lines) => lines.join("\n");
const devicesOf = (map) => map.editor.devices();
const has = (list, ...parts) => list.some((m) => parts.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));
const show = (list) => JSON.stringify(list, null, 1);
/** A second session on the same map (a script run again later). */
const session = (bridge) => new GkcMap(new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false }));

// ================================================================== block codes
group("review: block code lands where the check says it will");

test("a device with an event of its own: a block code with no event named is that event's, not the one block code it already has", async () => {
  const src = script('place item granter "Granter" at r0c0', 'blocks "Granter" on give { set Bonus = 1 }', 'blocks "Granter" { set Count = 2 }');
  const map = rehearse();
  const checked = await map.check(src);
  const report = await map.run(src);
  assert.equal(report.failed.length, 0, show(report.failed));
  const [granter] = await devicesOf(map);
  const grids = await map.editor.grids(granter.id);
  assert.deepEqual(grids.map((g) => `${g.triggerType}:${g.triggerValue}`).sort(), ["WHEN_GRANTED:", "channel_radio:give"].sort());
  assert.match(grids.find((g) => g.triggerType === "channel_radio").json, /Bonus/);
  assert.match(grids.find((g) => g.triggerType !== "channel_radio").json, /Count/);
  assert.equal((await map.editor.status()).memory.used, checked.memory, "the check's memory is what the map uses");
});

test("a device whose block codes all run on channels: with no event named, its one block code is still the one meant", async () => {
  const map = rehearse();
  const report = await map.run(script('place text "Sign" at r0c0', 'blocks "Sign" on show { text = "a" }'));
  assert.equal(report.failed.length, 0, show(report.failed));
  // The check asks for the event to be named. Past the check (validate: false) the driver has no
  // event to fall back on for this kind of code, and writes into the one block code there is.
  const again = await map.run('blocks "Sign" { text = "b" }', { validate: false });
  assert.equal(again.failed.length, 0, show(again.failed));
  const [sign] = await devicesOf(map);
  const grids = await map.editor.grids(sign.id);
  assert.equal(grids.length, 1);
  assert.match(grids[0].json, /"b"/);
});

test("a Trigger has one block code and one channel: a second channel is found by the check, wherever the first came from", async () => {
  for (const src of [
    script('place trigger "Gate" at r0c0 { Trigger when receiving on = open }', 'button "Shut" transmits shut at r0c1', 'blocks "Gate" on shut { set A = 1 }'),
    script('place trigger "Gate" at r0c0', 'blocks "Gate" on open { set A = 1 }', 'blocks "Gate" on shut { set B = 1 }'),
    script('trigger "gate" receives open at r0c0', 'blocks "Gate" on shut { set A = 1 }'),
  ]) {
    const { errors } = await check(src);
    assert.ok(has(errors, 'runs on channel "shut" but the Trigger receives "open"'), `${src}\n${show(errors)}`);
  }
  const fine = await check(script('place trigger "Gate" at r0c0', 'button "Open" transmits open at r0c1', 'blocks "Gate" on open { set A = 1 }', 'blocks "Gate" append { set B = 1 }'));
  assert.deepEqual(fine.errors, []);
});

test("appending past 75 blocks is found by the check, not only by the run", async () => {
  const body = (prefix) => Array.from({ length: 20 }, (_, i) => `  set ${prefix}${i + 1} = ${i + 1}`).join("\n");
  const src = script('trigger "Gate" receives go at r0c0', 'button "Go" transmits go at r0c1', `blocks "Gate" {\n${body("A")}\n}`, `blocks "Gate" append {\n${body("B")}\n}`);
  const { errors } = await check(src);
  assert.ok(has(errors, "appending makes 80 blocks", "Gimkit allows 75 per block code"), show(errors));
  const rehearsal = await rehearse().run(src, { force: true });
  assert.ok(has(rehearsal.failed.map((f) => f.detail), "80 blocks"), "the run refuses the same thing");
});

test("a Trigger's block code written 'on <channel>' and then plainly is one block code in the estimate", async () => {
  const src = script('trigger "Gate" receives go at r0c0', 'button "Go" transmits go at r0c1', 'blocks "Gate" on go { set A = 1 }', 'blocks "Gate" append { set B = 2 }');
  const map = rehearse();
  const { memory } = await map.check(src);
  await map.run(src);
  assert.equal(memory, (await map.editor.status()).memory.used);
});

// ================================================================== the check agrees with the run
group("review: what the check says is what the run does");

test("a command written above the line that places its device is an order mistake, with the line to move it under", async () => {
  const { errors, warnings } = await check(script('wire "Run" -> "Gate"', 'option "Gate" "Trigger Delay" = 2', 'place button "Run" at r0c0', 'button "Run" transmits go', 'place trigger "Gate" at r0c1', 'trigger "Gate" receives go'));
  assert.ok(has(errors, "[line 1]", '"Run" is only placed further down (line 3)'), show(errors));
  assert.ok(has(errors, "[line 2]", '"Gate" is only placed further down (line 5)'), show(errors));
  assert.ok(!has(warnings, "was not placed by this script"), show(warnings));
  // A name the script never places is still only assumed to be on the map.
  const other = await check('option "Elsewhere" "Trigger Delay" = 2');
  assert.deepEqual(other.errors, []);
  assert.ok(has(other.warnings, '"Elsewhere" was not placed by this script'));
});

test("terrain that is painted over or cleared is counted once: the check's memory and wall count are the map's", async () => {
  const fort = script('terrain "Stone (Dark)" 100,100 to 149,149 wall', 'terrain "Grass" 101,101 to 148,148', 'terrain "Brick & Concrete" 100,100 to 149,100 wall');
  const map = rehearse();
  const checked = await map.check(fort);
  assert.deepEqual(checked.errors, [], "196 wall tiles are left, far below 2,500");
  const report = await map.run(fort);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(checked.memory, (await map.editor.status()).memory.used);
  const cleared = await check(script('terrain "Grass" 0,0 to 9,9', "terrain clear 0,0 to 9,9"));
  assert.equal(cleared.memory, 0);
});

test("a map that is only too big because of terrain is not told about block codes", async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `terrain "Grass" 0,${i * 40} to 99,${i * 40 + 39}`);
  const { errors } = await check(script(...lines, 'terrain "Grass" 100,0 to 199,39'));
  assert.ok(has(errors, "104,000 map memory"), show(errors));
  assert.ok(!has(errors, "each block code costs"), show(errors));
});

test("a map position outside the map is found by the check; with an editor connected so is a screen position", async () => {
  const { errors } = await check('button "Go" transmits go at world 40000,40000');
  assert.ok(has(errors, "[line 1]", "world 40000,40000 is outside the map", "0 to 32000"), show(errors));
  const withEditor = await rehearse().check('trigger "Gate" receives go at r99c99');
  assert.ok(has(withEditor.errors, "r99c99 is outside the map"), show(withEditor.errors));
});

test("a device that only exists in the other map style is refused by the check when the map is known", async () => {
  const { errors } = await rehearse().check('place jump crystal "J" at r0c0');
  assert.ok(has(errors, /only exists in platformer maps|platformer/), show(errors));
});

test("the words of a Text and the channel of a Button or Trigger are held against Gimkit's limits", async () => {
  const long = "x".repeat(101);
  const { errors } = await check(script(`text "${"This sign is too long. ".repeat(13).trim()}" at r0c0`, `button "B" transmits ${long} at r0c1`, `trigger "T" receives ${long} at r0c2`));
  assert.ok(has(errors, "[line 1]", "298 characters, the limit is 256"), show(errors));
  assert.ok(has(errors, "[line 2]", "101 characters, the limit is 100"), show(errors));
  assert.ok(has(errors, "[line 3]", "101 characters, the limit is 100"), show(errors));
});

test("checking a script changes nothing: its property types do not reach block code built later", async () => {
  const built = async (withCheck) => {
    const map = rehearse();
    await map.property("score", 0, { at: "r0c0" });
    await map.trigger("Count", "go", "r0c1");
    if (withCheck) await map.check('property score = "none" at r0c0');
    await map.blocks("Count", "property score = {score} + 1");
    const count = (await devicesOf(map)).find((d) => d.name === "Count");
    return (await map.editor.grids(count.id))[0].json;
  };
  assert.equal(await built(true), await built(false));
  assert.match(await built(true), /math_arithmetic/);
});

test("in click mode the check says when a command sets up a spot the script placed nothing on, and refuses staff-only devices too", async () => {
  const { errors, warnings } = await check(script('button "Go" transmits go at r0c0', 'place achievement "A" at r1c0'), { mode: "ui" });
  assert.ok(has(warnings, "[line 1]", "this script places nothing at", "the click driver only sets up a device that is already there"), show(warnings));
  assert.ok(has(errors, "[line 2]", "Gimkit does not let this account place Achievement devices"), show(errors));
  const placed = await check(script('place button "Go" at r0c0', 'button "Go" transmits go'), { mode: "ui" });
  assert.ok(!has(placed.warnings, "places nothing"), show(placed.warnings));
});

// ================================================================== running twice
group("review: running a script again");

test("a text command that says where means the Text on that spot, else a new Text — never another sign that shares a word or a name", async () => {
  // (A search for 'the same sign somewhere else' was tried for scripts run again after the view moved,
  // and taken out: it changed other signs. These are the cases it broke.)
  const texts = async (map) => (await devicesOf(map)).filter((d) => d.type === "textBillboard").map((d) => d.options.text).sort();
  const a = rehearse();
  await a.run(script('place text "Score" at r0c0 { Text = "Score: 0" }', 'text "Score" at r1c0'));
  assert.deepEqual(await texts(a), ["Score", "Score: 0"]);
  const b = rehearse();
  const checked = await b.check(script('place text "Sign" at r0c0 { Text = Hello }', 'text "Hello" at r3c3'));
  await b.run(script('place text "Sign" at r0c0 { Text = Hello }', 'text "Hello" at r3c3'));
  assert.deepEqual(await texts(b), ["Hello", "Hello"]);
  assert.equal((await b.editor.status()).memory.used, checked.memory, "the check counts what the run builds");
  const bridge = new FakeBridge();
  await session(bridge).run('text "Press me" size 20 at r0c0');
  await session(bridge).run('text "Press me" size 64 at r5c5');
  const sizes = (await new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }).devices()).map((d) => d.options.fontSize).sort((x, y) => x - y);
  assert.deepEqual(sizes, [20, 64]);
});

test("a place that moves a device already on the map says so, and why", async () => {
  const bridge = new FakeBridge();
  await session(bridge).run('place trigger "Gate" at r0c0');
  bridge.cam = { ...bridge.cam, x: bridge.cam.x + 600, y: bridge.cam.y + 300 };
  const again = await session(bridge).run('place trigger "Gate" at r0c0');
  assert.equal(again.failed.length, 0, show(again.failed));
  assert.ok(has(again.warnings, '"Gate" was already on the map and has been moved', 'at world x,y'), show(again.warnings));
  const still = await session(bridge).run('place trigger "Gate" at r0c0');
  assert.ok(!has(still.warnings, "has been moved"), "no remark when nothing moved");
});

test("the same words written at two positions are still two Texts, on the first run and on the second", async () => {
  const bridge = new FakeBridge();
  const src = script('text "Team A" at r0c0', 'text "Team A" at r2c2');
  await session(bridge).run(src);
  await session(bridge).run(src);
  const all = await new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }).devices();
  assert.equal(all.filter((d) => d.type === "textBillboard").length, 2);
});

test("place refuses a spot that holds a device of that type under another name, as trigger … at does", async () => {
  const bridge = new FakeBridge();
  await session(bridge).run(script('place trigger "Gate" at r0c0', 'trigger "Gate" receives go'));
  const renamed = await session(bridge).run(script('place trigger "Door" at r0c0', 'trigger "Door" receives go'), { validate: false });
  assert.ok(has(renamed.failed.map((f) => f.detail), 'Trigger "Gate" is already at', '"Door" needs a position of its own'), show(renamed.failed));
  const all = await new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }).devices();
  assert.equal(all.length, 1);
});

test("a retried '… at <position>' command does not fail against the device its own first try placed", async () => {
  for (const lag of [3, 4, 5, 6, 7]) {
    const bridge = new FakeBridge({ lag });
    const runner = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 0, pollMs: 1 }), rehearsal: true, verbose: false, retries: 2 });
    const report = await runner.run(parseScript("property score = 0 at r0c1"));
    assert.equal(report.failed.length, 0, `lag ${lag}: ${show(report.failed)}`);
  }
});

// ================================================================== the stand-in editor
group("review: the stand-in editor follows the measured server");

test("a number outside an option's limits: the stand-in moves it to the limit, and the driver refuses to send it", async () => {
  const bridge = new FakeBridge();
  const editor = new DirectEditor(bridge, { timeoutMs: 300, pollMs: 1 });
  // What the server does with a raw message (measured: Max Triggers 0 → 1, 1,000,000,000 → 100).
  await bridge.call("send", "PLACE_DEVICE", { id: "raw1", deviceTypeId: "trigger", options: JSON.stringify({ maxTriggers: 0, triggerDelay: -1 }), x: 100, y: 100 });
  let stored = (await editor.device("raw1")).options;
  assert.deepEqual([stored.maxTriggers, stored.triggerDelay], [1, 0]);
  await bridge.call("send", "PLACE_DEVICE", { id: "raw1", deviceTypeId: "trigger", options: JSON.stringify({ maxTriggers: 1e9, triggerDelay: 1e9 }), x: 100, y: 100 });
  stored = (await editor.device("raw1")).options;
  assert.deepEqual([stored.maxTriggers, stored.triggerDelay], [100, 120]);
  // The driver says so instead of waiting for a value that will never be confirmed.
  const err = await errorOf(() => editor.updateDevice("raw1", { options: { maxTriggers: 500 } }));
  assert.match(err.message, /Trigger option "Max Triggers": 500 is above the maximum 100/);
});

test("a Ball Capture Zone is stored 250 wide and high, as on the real server", async () => {
  const map = rehearse();
  await map.run('place ball capture zone "Zone" at r0c0');
  const read = await map.read("Zone");
  assert.equal(read.panel.options.Width, "250");
  assert.equal(read.panel.options.Height, "250");
});

test("in a rehearsed game the player starts on the Spawn Pad, so a button next to it can be pressed", async () => {
  const map = rehearse();
  await map.run(script('place spawn pad "Start" at world 5000,5000', 'button "Go" transmits go at world 5060,5000'));
  await map.startGame();
  assert.deepEqual(await map.editor.player(), { id: "me", x: 5000, y: 5000 });
  assert.equal((await map.press("Go")).pressed, true);
  await map.endGame();
});

// ================================================================== saving
group("review: --no-save / save: false");

test("a live run told not to save sends no SAVE; by default it does", async () => {
  const sent = async (opts, runOpts) => {
    const bridge = new FakeBridge();
    const runner = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false, ...opts });
    await runner.run(parseScript('place trigger "Gate" at r0c0'), runOpts);
    return bridge.log.map((m) => m.type);
  };
  assert.deepEqual(await sent({}), ["PLACE_DEVICE", "SAVE"]);
  assert.deepEqual(await sent({ save: false }), ["PLACE_DEVICE"]);
  assert.deepEqual(await sent({}, { save: false }), ["PLACE_DEVICE"]);
  assert.deepEqual(await sent({}, null), ["PLACE_DEVICE", "SAVE"], "run(actions, null) is run(actions)");
});

// ================================================================== read
group("review: read shows what it read");

test("read gives the device in lines a person can read, in the result and in the report", async () => {
  const map = rehearse();
  await map.run(script('place trigger "Gate" at r0c0 { Trigger Delay = 7 }', 'blocks "Gate" { set A = 1 }'));
  const r = await map.do('read "Gate"');
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /^Trigger "Gate" at world \(\d+, \d+\)$/);
  assert.ok(r.lines.includes("  Trigger Delay = 7"), show(r.lines));
  assert.ok(has(r.lines, "other settings are as Gimkit starts them"), show(r.lines));
  assert.ok(has(r.lines, "block code (When triggered): 2 blocks"), show(r.lines));
  const entry = map.report().results.at(-1);
  assert.deepEqual(entry.shows, r.lines);
});

test('read("r0c0") reads by position, like the script line and like place()', async () => {
  const map = rehearse();
  await map.place("trigger", "r0c0");
  const r = await map.read("r0c0");
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.panel.type, "Trigger");
  // A device whose name looks like a position is still read by its name.
  await map.place("button", "r0c0", "r1c1");
  const named = await map.read("r0c0");
  assert.equal(named.panel.type, "Button");
});

// ================================================================== the API
group("review: API verbs refuse a mistake instead of storing it");

test("a forgotten channel, name, text or value is answered with what to write, and nothing on the map changes", async () => {
  const map = rehearse();
  await map.run(script("trigger \"Gate\" receives open-gate at r0c0", 'button "Open" transmits open-gate at r0c1', "property lives = 3 at r0c2"));
  const before = JSON.stringify(await devicesOf(map));
  const sentBefore = map.editor.sent;
  for (const [call, words] of [
    [() => map.trigger("Gate"), /trigger\(\) needs the trigger's name and the channel/],
    [() => map.button("Open"), /button\(\) needs the button's name and the channel/],
    [() => map.button("Open", { channel: "go" }), /button\(\) needs/],
    [() => map.property("lives"), /property\(\) needs a name and a starting value/],
    [() => map.property("obj", { a: 1 }), /property\(\) needs/],
    [() => map.property(undefined, 1, { at: "r3c0" }), /property\(\) needs/],
    [() => map.text(undefined, "r3c1"), /text\(\) needs the words to show/],
    [() => map.text(true, "r3c1"), /text\(\) needs the words to show/],
    [() => map.place("trigger", 7, "r3c2"), /place\(\) needs the device's name as text/],
    [() => map.remove(7), /remove\(\) needs the device's name as text/],
    [() => map.blocks(1, "set A = 1"), /blocks\(\) needs the device's name/],
    [() => map.options("Gate"), /options\(\) needs the device's name and the changes in braces/],
    [() => map.wire("Open", "Gate", "Button pressed", "Deactivate trigger"), /wire\(\) needs the two device names; connection names go in braces/],
    [() => map.wire(1, 2), /wire\(\) needs the two device names/],
    [() => map.terrain("Grass", "240,240"), /terrain\(\) takes the tiles in braces/],
    [() => map.read(), /read\(\) needs a device's name or a position/],
  ]) {
    const err = await errorOf(call);
    assert.match(err.message, words);
    assert.doesNotMatch(err.message, /undefined|is not a function|\[object/);
  }
  assert.equal(JSON.stringify(await devicesOf(map)), before);
  assert.equal(map.editor.sent, sentBefore, "nothing was sent");
});

test("a number is fine as the words of a Text; a position given as plain text is taken as the position", async () => {
  const map = rehearse();
  assert.equal((await map.text(42, "r0c0")).ok, true);
  assert.equal((await devicesOf(map))[0].options.text, "42");
  assert.equal((await map.property("score", 0, "r1c0")).ok, true);
  await map.place("trigger", "Gate", "r0c1");
  assert.equal((await map.blocks("Gate", "set A = 1", "r0c1")).ok, true);
});

test("settings of the map object are checked: mode in any capitals, retries a whole number", () => {
  assert.equal(GkcMap.dryRun({ verbose: false, mode: "Direct" }).runner.mode, "direct");
  assert.throws(() => GkcMap.dryRun({ mode: "clicks" }), /mode is "direct" .* or "ui"/);
  assert.throws(() => GkcMap.rehearse({ retries: -1 }), /retries is a whole number, 0 or more/);
});

test("the check answers a name, text or channel that is not text in words (raw actions)", async () => {
  const runner = GkcMap.dryRun({ verbose: false }).runner;
  const { errors } = await runner.validate([{ kind: "text", text: 42, name: 42, at: "r0c0" }, { kind: "place", deviceType: "Trigger", name: 7, at: "r0c1" }, { kind: "wire", from: 1, to: "B" }]);
  assert.equal(errors.length >= 3, true, show(errors));
  for (const e of errors) assert.doesNotMatch(e, /toLowerCase|undefined/);
  assert.ok(has(errors, 'write "42" (in quotes), not 42'), show(errors));
});

// ================================================================== the language
group("review: quote marks and apostrophes");

test("an apostrophe in a multi-line options body does not swallow the lines after it", () => {
  const [a] = parseScript(script('place text "Sign" at r0c0 {', "  Text = Don't touch", "  Text Size = 40", "  Text Color = #ff0000", "}"));
  assert.deepEqual({ ...a.options }, { Text: "Don't touch", "Text Size": 40, "Text Color": "#ff0000" });
});

test("a choice with an apostrophe can be written in the one-line form; a comment after an apostrophe is still a comment", () => {
  assert.deepEqual({ ...parseCommand("options \"G\" { Grant Strategy = Don't Grant }").changes }, { "Grant Strategy": "Don't Grant" });
  assert.deepEqual({ ...parseCommand("options \"L\" { Event = Player's Health Changes; When event occurs, transmit on = hurt }").changes }, { Event: "Player's Health Changes", "When event occurs, transmit on": "hurt" });
  const [t] = parseScript("text Don't panic at r0c0   # the sign by the door");
  assert.equal(t.text, "Don't panic");
  assert.equal(t.at, "r0c0");
});

test("a quote mark that is part of the words stays; quotes around the whole value come off", () => {
  const value = (line) => parseCommand(line).value;
  assert.equal(value('option "Sign" "Text" = He said "hi"'), 'He said "hi"');
  assert.equal(value("option \"Sign\" \"Text\" = Players'"), "Players'");
  assert.equal(value("option \"Sign\" \"Text\" = 'Tis the season"), "'Tis the season");
  assert.equal(value('option "Sign" "Text" = "Hello there"'), "Hello there");
  assert.equal(value("option \"Sign\" \"Text\" = 'Hello there'"), "Hello there");
  // Quotes around the whole value come off even when the words hold quote marks of their own.
  assert.equal(value('option "Sign" "Text" = "He said "hi""'), 'He said "hi"');
  assert.equal(parseCommand("text 5' 10\" at r0c0").text, "5' 10\"");
});

group("review: mistakes the parser now names");

test("a blocks position that ends with a comma is an error at once (it used to spin for ever)", async () => {
  for (const line of ['blocks "Gate" at 100, { set A = 1 }', 'blocks "Gate" at r1c1, { set A = 1 }', 'blocks "Gate" at 100,: set A = 1']) {
    const started = Date.now();
    const err = await errorOf(() => parseCommand(line));
    assert.match(err.message, /bad position|needs a position|Cannot parse/, line);
    assert.ok(Date.now() - started < 2000, line);
  }
  assert.ok(validateSpec({ then: ['blocks "Gate" at 100, { set A = 1 }'] }).length > 0);
});

test("a value in double quotes may run over several lines (a line break in a text); an unclosed quote is said", async () => {
  const [a] = parseScript(script('place text "Sign" at r0c0 {', '  Text = "Line one', 'Line two"', "  Text Size = 30", "}"));
  assert.deepEqual({ ...a.options }, { Text: "Line one\nLine two", "Text Size": 30 });
  const err = await errorOf(() => parseScript(script('place text "Sign" at r0c0 {', '  Text = "never closed', "  Text Size = 30", "}")));
  assert.match(err.message, /Line 2: .*the quote that opens the value is never closed/);
});

test("a shortened label and the full one in one command are one option set twice (found by the check)", async () => {
  const { errors } = await check(script('place trigger "T" at r0c0 { Trigger Delay = 2; Delay = 5 }'));
  assert.ok(has(errors, 'both set the Trigger option "Trigger Delay" — keep one'), show(errors));
});

test("the same option under another spelling is still set twice", async () => {
  const err = await errorOf(() => parseCommand('options "T" { Trigger Delay = 2; trigger delay = 5 }'));
  assert.match(err.message, /Option "Trigger Delay" is set twice .*\(2 and 5\).*"trigger delay" is the same option.*keep one/);
  // The parser knows spelling only. That a key or a shortened label means the same option is found by
  // the check, on the real device — and two different options that merely look alike are left alone.
  const byKey = await check(script('place trigger "T" at r0c0', 'options "T" { Trigger Delay = 2; triggerDelay = 9 }'));
  assert.ok(has(byKey.errors, 'both set the Trigger option "Trigger Delay" — keep one'), show(byKey.errors));
  const two = await check('place property "p" at r0c0 { Property Name = p; Property Type = Text; propertyType = team }');
  assert.deepEqual(two.errors, [], "Property Type (the type) and propertyType (the scope) are two options");
});

test('the word "to" is a wire\'s arrow only as a word of its own', async () => {
  const err = await errorOf(() => parseCommand("wire Auto Door"));
  assert.match(err.message, /Cannot parse wire command.*expected: wire "From Device"/);
  assert.deepEqual([parseCommand("wire A to B").from, parseCommand("wire A to B").to], ["A", "B"]);
  assert.deepEqual([parseCommand('wire "Auto" -> "Door"').from, parseCommand('wire "Auto" -> "Door"').to], ["Auto", "Door"]);
});

test("press: an empty part of a key combination is said in words; the plus key is written plus", async () => {
  for (const line of ["press ctrl++", "press +z"]) {
    const err = await errorOf(() => parseCommand(line));
    assert.match(err.message, /Cannot parse press command.*write the keys with \+ between them/);
    assert.doesNotMatch(err.message, /toUpperCase|undefined/);
  }
  assert.equal(parseCommand("press ctrl+plus").key, "Control++");
  assert.equal(parseCommand("press ctrl+z").key, "Control+z");
});

test("terrain: a layer given twice, or wall together with floor, is refused", async () => {
  assert.match((await errorOf(() => parseCommand('terrain "Grass" 240,240 layer 2 layer 4'))).message, /"layer" is given twice \(2 and 4\) — keep one/);
  assert.match((await errorOf(() => parseCommand('terrain "Grass" 240,240 wall floor'))).message, /"wall" and "floor" are both given — keep one/);
  assert.equal(parseCommand('terrain "Grass" 240,240 wall layer 2').layer, 2);
});

test('"constructor" is not a device: the message shows the word that was written', async () => {
  const { errors } = await check('place constructor "X" at r0c0');
  assert.ok(has(errors, '"Constructor" is not a Gimkit Creative device'), show(errors));
  assert.ok(!has(errors, "native code"), show(errors));
  const spec = validateSpec({ devices: [{ type: "constructor", name: "X", at: "r0c0" }] });
  assert.ok(!has(spec, "native code"), show(spec));
});

group("review: block language");

test("a block that several devices have under the same words means the one of the device the code is for", () => {
  const overlay = compileBlocks('block "Set Text" "Hello"', { device: "game overlay" });
  assert.deepEqual(overlay.errors, []);
  assert.ok(overlay.blockTypes.includes("set_gui_text"), show(overlay.blockTypes));
  const sign = compileBlocks('block "Set Text" "Hello"', { device: "text" });
  assert.ok(sign.blockTypes.includes("set_billboard_text"), show(sign.blockTypes));
  const zone = compileBlocks('set N = other_players_name()', { device: "tag zone" });
  assert.deepEqual(zone.errors, []);
  assert.ok(zone.blockTypes.includes("tag_zone_other_character_name"), show(zone.blockTypes));
});

test("a comparison or a 'not' inside a join is printed with parentheses of its own, so it reads back the same", () => {
  for (const src of ['var A\ntext = "Big? " + (A > 5)', 'text = "Live: " + (not islive())', "var A\nset B = (A > 1) + 2"]) {
    const once = formatProgram(parseProgram(src, { lint: false }));
    const twice = formatProgram(parseProgram(once, { lint: false }));
    assert.equal(twice, once, src);
    assert.deepEqual(parseProgram(once, { lint: false }).statements, parseProgram(src, { lint: false }).statements, src);
  }
});

test("the JSON spec accepts a 75-block program that only fits because its property is a Number, as the script does", async () => {
  const lines = [...Array.from({ length: 36 }, () => "set A = 1"), "set B = number({p})"];
  const spec = { devices: [{ type: "property", name: "p", at: "r0c0", value: 0 }, { type: "button", name: "Go", at: "r0c2", transmits: "go" }, { type: "trigger", name: "T", at: "r0c1", receives: "go", blocks: lines }] };
  assert.deepEqual(validateSpec(spec), []);
  const report = await rehearse().runSpec(spec);
  assert.equal(report.failed.length, 0, show(report.failed));
  // …and a program that is too long whatever the types is still refused.
  const tooLong = validateSpec({ devices: [{ type: "trigger", name: "T", at: "r0c0", receives: "go", blocks: Array.from({ length: 40 }, (_, i) => `set A${i} = 1`) }] });
  assert.ok(has(tooLong, "Program needs 80 blocks"), show(tooLong));
});

// ================================================================== the click driver
group("review: click driver");

test("a rebuild that fails leaves the block code as it was (replace mode builds first, removes afterwards)", () => {
  const load = new Function(`return (${LOAD_WORKSPACE_SOURCE});`)();
  const workspace = () => {
    const ws = { blocks: new Set() };
    const conn = (block) => ({ block, target: null, connect(o) { this.target = o; o.target = this; }, targetBlock() { return this.target ? this.target.block : null; } });
    ws.newBlock = (type) => {
      if (type !== "say") throw new Error(`unknown block type ${type}`);
      const b = { type, disposed: false, getField: () => null, getInput: () => null, getNextBlock() { return this.nextConnection.targetBlock(); } };
      b.previousConnection = conn(b);
      b.nextConnection = conn(b);
      b.dispose = () => {
        if (b.disposed) return;
        b.disposed = true;
        if (b.previousConnection.target) b.previousConnection.target.target = null;
        const next = b.getNextBlock();
        if (next) next.dispose();
        ws.blocks.delete(b);
      };
      ws.blocks.add(b);
      return b;
    };
    ws.getTopBlocks = () => [...ws.blocks].filter((b) => !b.previousConnection.target);
    ws.getAllBlocks = () => [...ws.blocks];
    return ws;
  };
  const run = (ws, blocks, clear, cap = 75) => load(null, ws, { workspace: { blocks: { blocks } }, clear, cap });
  const two = [{ type: "say", next: { block: { type: "say" } } }];
  const broken = [{ type: "say", next: { block: { type: "a_block_this_editor_lacks" } } }];
  for (const clear of [false, true]) {
    const ws = workspace();
    assert.equal(run(ws, two, true).ok, true);
    const r = run(ws, broken, clear);
    assert.equal(r.ok, false);
    assert.equal(ws.getAllBlocks().length, 2, clear ? "replace" : "append");
  }
  // A good rebuild replaces: the old blocks go once the new ones are complete.
  const ws = workspace();
  run(ws, two, true);
  const three = [{ type: "say", next: { block: { type: "say", next: { block: { type: "say" } } } } }];
  const r = run(ws, three, true);
  assert.equal(r.ok, true, r.reason);
  assert.equal(ws.getAllBlocks().length, 3);
  // When old and new together would not fit under the cap, the old ones have to go first — and the rebuild still works.
  const tight = workspace();
  run(tight, two, true, 3);
  assert.equal(run(tight, three, true, 3).ok, true);
  assert.equal(tight.getAllBlocks().length, 3);
});

test("the click driver types text and colour options as the script wrote them (Yes, 007, 001122)", () => {
  const button = parseCommand('place button "B" at r0c0 { Button Message = Yes }');
  assert.deepEqual(optionList(button.options, button.raw, button.deviceType).map((o) => o.value), ["Yes"]);
  const sign = parseCommand('place text "Sign" at r0c1 { Text = 007; Text Color = 001122; Text Size = 30 }');
  assert.deepEqual(optionList(sign.options, sign.raw, sign.deviceType).map((o) => o.value), ["007", "001122", 30]);
  // A yes/no setting is still a yes/no setting.
  assert.equal(writtenValue("Trigger", "Visible In-Game", false, { "Visible In-Game": "No" }), false);
});

test("labels and plans: a hidden device reads [hidden]; an options { } command gets a step for each setting", () => {
  assert.match(labelAction(parseCommand('trigger "Gate" receives go hidden at r0c0')), /\[hidden\]/);
  assert.doesNotMatch(labelAction(parseCommand('trigger "Gate" receives go hidden delay 2 at r0c0')), /hidden="No"/);
  const plan = describeAction({ ...parseCommand('options "Gate" { Max Triggers = 3; Visible In-Game = No }'), x: 100, y: 120 }).join("\n");
  assert.doesNotMatch(plan, /undefined/);
  assert.match(plan, /Find the label matching "Max Triggers"/);
  assert.match(plan, /Set it to No /);
});

test("click mode refuses a colour option before anything is done (Gimkit's colour picker cannot be worked by clicks)", async () => {
  for (const line of ['text "S" color #ff0000', 'option "S" "Text Color" = red', 'options "S" { Text Color = 001122 }']) {
    const { errors } = await check(script('place text "S" at r0c0', line), { mode: "ui" });
    assert.ok(has(errors, "[line 2]", 'the colour option "Text Color" needs the direct driver'), `${line}\n${show(errors)}`);
  }
  const placed = await check('place text "S" at r0c0 { Text Color = #00ff00 }', { mode: "ui" });
  assert.ok(has(placed.errors, 'the colour option "Text Color" needs the direct driver'), show(placed.errors));
  // Other options are fine in click mode, and with the direct driver so is a colour.
  assert.deepEqual((await check(script('place text "S" at r0c0', 'options "S" { Text Size = 30 }'), { mode: "ui" })).errors, []);
  assert.deepEqual((await check(script('place text "S" at r0c0', 'text "S" color #ff0000'))).errors, []);
});

test("a position given where the channel belongs is caught: trigger(name, position)", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const err = await errorOf(() => map.trigger("Gate", "r0c0"));
  assert.match(err.message, /trigger\("Gate", "r0c0"\) has a position where the channel belongs — trigger\(\) needs the trigger's name and the channel/);
  assert.match((await errorOf(() => map.button("Go", "400,300"))).message, /has a position where the channel belongs/);
  assert.equal((await map.trigger("Gate", "start")).ok, true);
});

// ================================================================== found by the second review (of the fixes above)
group("review of the fixes: quotes");

test("a forgotten closing quote in a { } body is reported; it does not swallow the next option", async () => {
  for (const src of ['place popup "Hi" at r0c0 { Header Text = "Welcome; Content Text = "Find the three keys" }', script('place popup "Hi" at r0c0 {', '  Header Text = "Welcome', '  Content Text = "Find the three keys"', "}")]) {
    const err = await errorOf(() => parseScript(src));
    assert.match(err.message, /Header Text = "Welcome".*the quote that opens the value is never closed/s, src);
  }
  // What must keep working: a real two-line value, a quoted ";", and quotes around words with quotes.
  const [twoLines] = parseScript(script('place text "S" at r0c0 {', '  Text = "Line one', 'Line two"', "  Text Size = 30", "}"));
  assert.deepEqual({ ...twoLines.options }, { Text: "Line one\nLine two", "Text Size": 30 });
  assert.deepEqual({ ...parseCommand('options "P" { Header Text = "a; b"; Content Text = "Meet at noon" }').changes }, { "Header Text": "a; b", "Content Text": "Meet at noon" });
  assert.deepEqual({ ...parseCommand('options "P" { Header Text = "He said "hi""; Content Text = "Meet at noon" }').changes }, { "Header Text": 'He said "hi"', "Content Text": "Meet at noon" });
});

test("a forgotten closing quote on a text line or in an option command is reported too", async () => {
  assert.match((await errorOf(() => parseCommand('text "Welcome to my map at r0c0'))).message, /the quote that opens the words is never closed.*text "Welcome to my map" at r0c0/);
  assert.match((await errorOf(() => parseCommand('option "Go" "Button Message" = "Press me'))).message, /the quote that opens the value is never closed/);
  assert.equal(parseCommand("text 5' 10\" at r0c1").text, "5' 10\"");
});

test("a single-quoted value that runs over two lines says to use double quotes", async () => {
  const err = await errorOf(() => parseScript(script('place text "Sign" at r0c0 {', "  Text = 'Line one", "Line two'", "}")));
  assert.match(err.message, /Line 2: .*a text that goes over several lines is written in double quotes: Text = "Line one … Line two"/);
  assert.equal(parseCommand("options \"S\" { Text = 'Tis the season }").changes.Text, "'Tis the season");
});

group("review of the fixes: the check and the API");

test("a text line that finds its sign by the words it shows is not an order mistake", async () => {
  const src = script('place text "Title" at r0c0 { Text = Welcome }', 'text "Welcome" size 32', 'text "Welcome" at r2c0');
  const map = rehearse();
  const { errors, warnings } = await map.check(src);
  assert.deepEqual(errors, []);
  assert.ok(!has(warnings, "was not placed by this script"), show(warnings));
  assert.equal((await map.run(src)).failed.length, 0);
});

test("a Property placed without a name is taken over by the place line that names it", async () => {
  const bridge = new FakeBridge();
  await session(bridge).run('place property at r0c1 { Property Name = score }');
  const again = await session(bridge).run(script('place property "score" at r0c1', 'property score = 5'));
  assert.equal(again.failed.length, 0, show(again.failed));
  assert.equal((await new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }).devices()).length, 1);
});

test("a position outside the map says which edge was crossed and which way to go", async () => {
  const map = GkcMap.rehearse({ verbose: false, fake: { camera: { x: -500, y: -400, width: 4593, height: 2894, zoom: 0.32656, screenWidth: 1500, screenHeight: 945 } } });
  const { errors } = await map.check('place trigger "Gate" at r0c0');
  assert.ok(has(errors, "beyond the map's left and top edge", "Scroll the map view right and down"), show(errors));
});

test("API: a number as a channel is the channel of that name; an empty name is no name; blocks() may go by position", async () => {
  const map = rehearse();
  assert.equal((await map.button("Go", 1, "r0c0")).ok, true);
  assert.equal((await devicesOf(map))[0].options.channel, "1");
  assert.equal((await map.place("trigger", "", "r1c0")).ok, true);
  assert.equal((await map.blocks(undefined, "set A = 1", { at: "r1c0" })).ok, true);
  assert.match((await errorOf(() => map.place(undefined, "A", "r2c0"))).message, /place\(\) needs the kind of device as text/);
  assert.match((await errorOf(() => map.place("trigger", "A", "r2c0", [1]))).message, /place\(\) takes its options in braces/);
});

test("one command at a time knows the properties set up before it: a 75-block program that needs p to be a Number", async () => {
  const map = rehearse();
  await map.do("property p = 0 at r0c0");
  await map.do('trigger "T" receives go at r0c1');
  const body = [...Array.from({ length: 36 }, () => "set A = 1"), "set B = number({p})"].join("; ");
  const r = await map.do(`blocks "T" { ${body} }`);
  assert.equal(r.ok, true, r.detail);
  const spec = { devices: [{ type: "property", name: "p", at: "r0c0", value: 0 }, { type: "trigger", name: "T", at: "r0c1", receives: "go" }], then: [`blocks "T" { ${body} }`] };
  assert.deepEqual(validateSpec(spec), []);
});

test("two names for one option are found by the JSON spec's own check and by the simulator as well", async () => {
  const spec = validateSpec({ devices: [{ type: "trigger", name: "T", at: "r0c0", options: { "Trigger Delay": 2, triggerDelay: 9 } }] });
  assert.ok(has(spec, 'both set the Trigger option "Trigger Delay" — keep one'), show(spec));
  const sim = GkcMap.simulate(script('button "Go" transmits go at r0c1', 'trigger "T" receives go at r0c0', 'options "T" { Trigger Delay = 2; Delay = 5 }'));
  assert.ok(has(sim.warnings, 'both set the Trigger option "Trigger Delay"'), show(sim.warnings));
});

test("a channel written with leading zeros is that channel in the check's channel remarks", async () => {
  const { warnings } = await check(script('place trigger "Gate" at r0c0', 'options "Gate" { When triggered, transmit on = 001 }', 'trigger "After" receives 001 at r0c1', 'button "B" transmits go at r0c2', 'trigger "Gate" receives go'));
  assert.ok(!has(warnings, 'transmits "1"'), show(warnings));
  assert.ok(!has(warnings, 'receives "001" but nothing'), show(warnings));
});

group("review of the fixes: labels and the click driver");

test("the line that names an option command shows the words the script wrote", () => {
  assert.equal(labelAction(parseCommand('options "Gate" { Max Triggers = 3; Visible In-Game = No; When triggered, transmit on = 001 }')), 'options "Gate" { Max Triggers = 3; Visible In-Game = No; When triggered, transmit on = 001 }');
  assert.match(labelAction(parseCommand('option "Sign" "Text" = 007')), /\[Text\] = 007/);
  assert.match(labelAction({ kind: "option", name: "Gate", label: "Trigger Delay", value: 2 }), /\[Trigger Delay\] = 2/);
});

test("the click driver types what the plan says, also for a label several options share and for option commands", () => {
  const property = parseCommand('place property "code" at r0c0 { Property Name = code; Property Type = Text; Default Value = 007 }');
  assert.deepEqual(optionList(property.options, property.raw, property.deviceType).map((o) => o.value), ["code", "Text", "007"]);
  const numeric = parseCommand('place property "n" at r0c0 { Property Name = n; Property Type = Number; Default Value = 007 }');
  assert.equal(optionList(numeric.options, numeric.raw, numeric.deviceType)[2].value, 7);
  const group = parseCommand('options "Tele" { Group = 01 }');
  assert.deepEqual(optionList(group.changes, group.raw, "Teleporter").map((o) => o.value), ["01"]);
  const steps = describeAction({ ...group, deviceType: "Teleporter", x: 100, y: 120 }).join("\n");
  assert.match(steps, /Set it to 01 /);
});

test("in click mode a refused colour is the only error: the device still counts as placed", async () => {
  const { errors } = await check(script('place button "Go" at r0c0', 'button "Go" transmits go', 'place text "Sign" at r0c1 { Text = Score; Text Color = #0000ff }', 'blocks "Sign" on go { text = "Score: 1" }'), { mode: "ui" });
  assert.equal(errors.length, 1, show(errors));
  assert.match(errors[0], /\[line 3\].*the colour option "Text Color" needs the direct driver/);
});

test("in click mode a block code with no event named is the device's own event when it has other block codes too", () => {
  const steps = (line, deviceType) => describeAction({ ...parseCommand(line), deviceType, x: 100, y: 120 }).join("\n");
  assert.match(steps('blocks "IG" { set Count = 2 }', "Item Granter"), /Block code for event "When item granted to player"/);
  assert.match(steps('blocks "T" { set A = 1 }', "Trigger"), /existing block code/);
});

// ================================================================== found by the last check (docs against behaviour)
group("last check: four things the documents promised");

test("a text line for the spot of a Text gives that Text new words: a remark in a script, not an error", async () => {
  const twice = script('text "Clicks: 0" at world 16000,15900', 'text "Clicks: 5" at world 16000,15900');
  const map = rehearse();
  const { errors, warnings } = await map.check(twice);
  assert.deepEqual(errors, []);
  assert.ok(has(warnings, '[line 2]', 'Text "Clicks: 0" is already at (16000,15900), so that Text now shows these words — a second Text needs a position of its own'), show(warnings));
  assert.equal((await map.run(twice)).failed.length, 0);
  const texts = (await devicesOf(map)).filter((d) => d.type === "textBillboard");
  assert.deepEqual(texts.map((d) => d.options.text), ["Clicks: 5"], "one Text, with the new words — as the check said");
  // The documented way to set a named sign's words by its spot.
  const named = await check(script('place text "Sign" at r0c0 { Text = Hello }', 'text "Welcome" at r0c0', 'blocks "Sign" on go { text = "x" }', 'button "B" transmits go at r1c0'));
  assert.deepEqual(named.errors, []);
  // Another kind of device on the spot is still a mistake.
  const onTrigger = await check(script('place trigger "Gate" at r0c0', 'text "Hello" at r0c0'));
  assert.ok(has(onTrigger.errors, '"Gate" is already at', "needs a position of its own"), show(onTrigger.errors));
});

test("a device starts with numbers inside their limits: read and gkc device agree (Ball Capture Zone: 250, not the table's 200)", async () => {
  const { findDevice, defaultOptions, startValue } = await import("../src/catalog.mjs");
  const zone = findDevice("ball capture zone");
  const width = zone.options.find((o) => o.key === "width");
  assert.equal(width.default, 200, "Gimkit's table value is kept as it is");
  assert.equal(startValue(width), 250);
  assert.equal(defaultOptions(zone).width, 250);
  const map = rehearse();
  await map.do('place ball capture zone "Goal" at r0c0');
  const read = await map.do('read "Goal"');
  assert.ok(has(read.lines, "all 12 settings are as Gimkit starts them"), show(read.lines));
  assert.equal(GkcMap.simulate('place ball capture zone "Goal" at r0c0').warnings.length, 0);
});

test("a random letter of an empty text joined to one other text: the simulator says it reads undefined", () => {
  const src = (value) => script(`property word = "${value}" at r0c3`, 'button "Go" transmits go at r1c0', 'text "sign" at r2c0', 'blocks "sign" on go { text = "r=" + randomchar({word}) }');
  const empty = GkcMap.simulate(src(""), { press: "Go" });
  assert.equal(empty.text("sign"), "r=undefined");
  assert.equal(empty.warnings.length, 1, show(empty.warnings));
  assert.match(empty.warnings[0], /randomchar\(\{word\}\) is a random letter of an empty text — no letter at all: joined to one other text it reads "undefined"/);
  const fine = GkcMap.simulate(src("x"), { press: "Go" });
  assert.equal(fine.text("sign"), "r=x");
  assert.deepEqual(fine.warnings, []);
});

test("a property line with scope or type written twice is refused, like a trigger's delay written twice", async () => {
  assert.match((await errorOf(() => parseCommand("property p = 1 scope player scope team at r0c0"))).message, /^"scope" is given twice \(player and team\) in "property p = 1 scope player scope team at r0c0" — keep one$/);
  assert.match((await errorOf(() => parseCommand("property p = 1 type Number type Number"))).message, /^"type" is given twice in /);
  assert.equal(parseCommand("property p = 1 type Number scope team at r0c0").scope, "team");
});
