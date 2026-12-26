/**
 * The runner, offline: the whole-script check (validate), single-command checks, how a
 * run carries on or stops after a failure, retries, and the report it writes.
 *
 * Everything runs against the in-memory stand-in editor (a rehearsal) or as a dry run;
 * nothing here opens a browser.
 */
import fs from "fs";
import path from "path";
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import { GkcRunner, defaultMode, PROPERTY_LIMIT } from "../src/runner.mjs";
import { GkcMap, parseScript, Layout, DirectEditor, FakeBridge } from "../src/index.mjs";
import { CONFIG } from "../src/editor/config.mjs";
import { describeWorkspace } from "../src/blockjson.mjs";

// ------------------------------------------------------------------ helpers
const rehearse = (opts = {}) => GkcMap.rehearse({ quiet: true, verbose: false, ...opts });
const check = (src, opts) => rehearse(opts).check(src);
const script = (...lines) => lines.join("\n");
/** True when one message contains every given piece (text or pattern). */
const has = (list, ...pieces) => list.some((m) => pieces.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));
const show = (list) => `\n  got: ${JSON.stringify(list, null, 2)}`;
const typesSent = (bridge, from = 0) => bridge.log.slice(from).map((m) => m.type);
const outputFile = (name) => path.join(CONFIG.outputDir, name);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const piecesOf = (json) => describeWorkspace(json).pieces;

/** A runner on its own stand-in editor, with a short confirmation timeout so timeouts are quick. */
function fastRunner({ fake = {}, timeoutMs = 40, ...runnerOpts } = {}) {
  const bridge = new FakeBridge(fake);
  const editor = new DirectEditor(bridge, { timeoutMs, pollMs: 1 });
  const runner = new GkcRunner({ editor, mode: "direct", rehearsal: true, verbose: false, ...runnerOpts });
  return { bridge, editor, runner };
}
/** A server that loses the first `count` messages of one type: they never take effect. */
function dropFirst(bridge, type, count = 1) {
  const real = bridge.apply.bind(bridge);
  let left = count;
  bridge.apply = (t, p) => {
    if (t === type && left > 0) {
      left -= 1;
      return undefined;
    }
    return real(t, p);
  };
}
/** A slow server: the first message of one type takes effect only when the next message arrives (still in order). */
function holdFirst(bridge, type) {
  const real = bridge.apply.bind(bridge);
  let held = null;
  let done = false;
  bridge.apply = (t, p) => {
    if (held) {
      const h = held;
      held = null;
      real(h.t, h.p);
    }
    if (t === type && !done) {
      done = true;
      held = { t, p };
      return undefined;
    }
    return real(t, p);
  };
}
/** A complete little map with nothing to remark on. */
const CLEAN = script('place button "Go" at r0c0', 'button "Go" transmits start', 'place trigger "Gate" at r0c1', 'trigger "Gate" receives start', 'wire "Go" "Button pressed" -> "Gate" "Trigger"', 'blocks "Gate" { set A = 1 }');

// ================================================================== construction
group("runner: drivers and modes");
test("the default driver is direct; GKC_MODE=ui asks for clicks", () => {
  const before = process.env.GKC_MODE;
  try {
    delete process.env.GKC_MODE;
    assert.equal(defaultMode(), "direct");
    process.env.GKC_MODE = "ui";
    assert.equal(defaultMode(), "ui");
    process.env.GKC_MODE = "UI";
    assert.equal(defaultMode(), "ui", "upper case works too");
    process.env.GKC_MODE = "direct";
    assert.equal(defaultMode(), "direct");
  } finally {
    if (before === undefined) delete process.env.GKC_MODE;
    else process.env.GKC_MODE = before;
  }
});
test("with no page and no editor a runner can only plan (dry run)", () => {
  const r = new GkcRunner({ verbose: false });
  assert.equal(r.dryRun, true);
  assert.equal(r.mode, "direct");
  assert.equal(r.direct, null);
  assert.equal(new GkcRunner({ mode: "ui", verbose: false }).dryRun, true);
});
test("with an editor the runner uses the direct driver and really runs", () => {
  const { runner, editor } = fastRunner();
  assert.equal(runner.mode, "direct");
  assert.equal(runner.dryRun, false);
  assert.equal(runner.rehearsal, true);
  assert.equal(runner.direct.editor, editor);
  assert.equal(runner.direct.rehearsal, true);
});
test("the direct driver with a page but no editor connection is refused at once", () => {
  assert.throws(() => new GkcRunner({ page: {}, mode: "direct", verbose: false }), /direct driver needs an editor connection/);
});
test("the defaults: 2 retries, carry on after a failure, warnings are not errors", () => {
  const r = new GkcRunner({ verbose: false });
  assert.deepEqual([r.retries, r.stopOnFail, r.strict], [2, false, false]);
  assert.ok(r.layout instanceof Layout);
  assert.deepEqual(r.results, []);
});

group("runner: where a command points");
test('locate: an explicit "at" wins — a grid cell, pixels, map coordinates or a placed name', () => {
  const L = new Layout({ originX: 100, originY: 120, gapX: 90, gapY: 60 });
  L.remember("Gate", { x: 400, y: 300 }, "Trigger");
  assert.deepEqual(GkcRunner.locate(L, { at: "r1c2" }), { pos: { x: 280, y: 180 } });
  assert.deepEqual(GkcRunner.locate(L, { at: "250,140" }), { pos: { x: 250, y: 140 } });
  assert.deepEqual(GkcRunner.locate(L, { at: "world 16000,16100" }), { pos: { x: 16000, y: 16100, world: true } });
  assert.deepEqual(GkcRunner.locate(L, { at: "gate" }), { pos: { x: 400, y: 300 } });
  assert.deepEqual(GkcRunner.locate(L, { name: "Other", at: "Gate" }), { pos: { x: 400, y: 300 } });
});
test("locate: without \"at\" the device's remembered position is used; unknown names have none", () => {
  const L = new Layout();
  L.remember("Gate", { x: 16000, y: 16000, world: true }, "Trigger");
  assert.deepEqual(GkcRunner.locate(L, { name: "GATE" }), { pos: { x: 16000, y: 16000, world: true } });
  assert.deepEqual(GkcRunner.locate(L, { name: "Nobody" }), { pos: null });
  assert.deepEqual(GkcRunner.locate(L, {}), { pos: null });
});
test('locate: an "at" that means nothing is an error, never a silent fallback to the name', () => {
  const L = new Layout();
  L.remember("Gate", { x: 400, y: 300 }, "Trigger");
  const r = GkcRunner.locate(L, { name: "Gate", at: "nowhere" });
  assert.equal(r.pos, undefined);
  assert.match(r.bad, /position "nowhere" is not r#c#, x,y, world x,y or the name of a placed device/);
});
test("resolve fills in x/y on a copy and leaves the action it was given alone", () => {
  const r = new GkcRunner({ verbose: false });
  const action = { kind: "place", deviceType: "Trigger", name: "T", at: "r0c1" };
  const resolved = r.resolve(action);
  assert.deepEqual([resolved.x, resolved.y], [r.layout.grid(0, 1).x, r.layout.grid(0, 1).y]);
  assert.equal(action.x, undefined);
  assert.deepEqual(r.resolve({ kind: "place", x: 5, y: 6, at: "r9c9" }).x, 5, "explicit x/y are kept");
  assert.match(r.resolve({ kind: "place", at: "??" }).badPosition, /is not r#c#/);
  assert.deepEqual(r.resolve({ kind: "layout", gapX: 10 }), { kind: "layout", gapX: 10 });
});
test("only placing needs a position with the direct driver; the click driver needs one for everything it opens", () => {
  const direct = new GkcRunner({ verbose: false });
  const ui = new GkcRunner({ mode: "ui", verbose: false });
  assert.equal(direct.needsPosition({ kind: "place" }), true);
  for (const kind of ["property", "button", "trigger", "text", "blocks", "read", "option"]) {
    assert.equal(direct.needsPosition({ kind }), false, `direct ${kind}`);
    assert.equal(ui.needsPosition({ kind }), true, `ui ${kind}`);
  }
  for (const kind of ["wire", "unwire", "remove", "wait", "note", "layout"]) assert.equal(ui.needsPosition({ kind }), false, kind);
});

// ================================================================== validate: errors
group("check: errors");
test("a clean script has no errors and no warnings", async () => {
  const v = await check(CLEAN);
  assert.deepEqual(v.errors, [], show(v.errors));
  assert.deepEqual(v.warnings, [], show(v.warnings));
});
test("checking sends nothing to the editor and remembers nothing", async () => {
  const map = rehearse();
  await map.check(CLEAN);
  assert.equal(map.editor.bridge.log.length, 0);
  assert.equal(map.layout.named.size, 0);
  assert.deepEqual(map.runner.results, []);
});
test("the memory estimate adds each device, wire (10) and block code (500)", async () => {
  const v = await check(CLEAN);
  assert.equal(v.memory, 50 + 40 + 10 + 500);
  assert.equal((await check('place zone "A" at r0c0\nplace zone "B" at r0c1')).memory, 300 + 200, "the first Zone costs more than the next");
});
test("the estimate matches what the stand-in server really uses", async () => {
  const map = rehearse();
  const v = await map.check(CLEAN);
  await map.run(CLEAN);
  assert.equal((await map.editor.status()).memory.used, v.memory);
});
test("an unknown device type is an error that suggests the near-miss, with the line number", async () => {
  const v = await check('place triger "T" at r0c0');
  assert.equal(v.errors.length, 1, show(v.errors));
  assert.match(v.errors[0], /^\[line 1\] /);
  assert.match(v.errors[0], /"Triger" is not a Gimkit Creative device — did you mean "Trigger"\?/);
  assert.match(v.errors[0], /"gkc devices" lists all 100/);
});
test("position text that means nothing is an error that lists the forms a position can take", async () => {
  const v = await check('place trigger "T" at nowhere');
  assert.equal(v.errors.length, 1, show(v.errors));
  assert.match(v.errors[0], /\[line 1\] place "T": position "nowhere" is not r#c#, x,y, world x,y or the name of a placed device/);
});
test("a place with no position says how to give one", async () => {
  const v = await check('place trigger "T"');
  assert.ok(has(v.errors, '[line 1] place "T": no position', 'add "at r#c#" / "at x,y"'), show(v.errors));
});
test("two devices placed on the same spot is an error naming the first one", async () => {
  const v = await check('place trigger "A" at 300,300\nplace button "B" at 300,300');
  assert.ok(has(v.errors, "[line 2]", 'another device ("A") is already placed at (300,300)'), show(v.errors));
});
test("the same device name twice is an error", async () => {
  const v = await check('place trigger "A" at r0c0\nplace trigger "a" at r0c1');
  assert.ok(has(v.errors, "[line 2]", 'duplicate device name "a"'), show(v.errors));
});
test("a device name longer than 64 characters is an error", async () => {
  const long = "n".repeat(65);
  const v = await check(`place trigger "${long}" at r0c0`);
  assert.ok(has(v.errors, "the name is 65 characters; Gimkit allows 64"), show(v.errors));
  const implicit = await check(`trigger "${long}" receives go at r0c0`);
  assert.ok(has(implicit.errors, "the name is 65 characters; Gimkit allows 64"), show(implicit.errors));
});
test("configuring a device as another type than it was placed is an error", async () => {
  const v = await check('place trigger "T" at r0c0\nbutton "T" transmits go');
  assert.ok(has(v.errors, "[line 2]", '"T" was placed as a Trigger, not a Button'), show(v.errors));
});
test("an unknown option is an error with the label that was meant", async () => {
  const braces = await check('place trigger "T" at r0c0 { Triger Delay = 2 }');
  assert.ok(has(braces.errors, "[line 1]", 'Trigger has no option "Triger Delay" — did you mean "Trigger Delay"?'), show(braces.errors));
  const option = await check('place trigger "T" at r0c0\noption "T" "Triger Delay" = 2');
  assert.ok(has(option.errors, "[line 2]", 'Trigger has no option "Triger Delay"'), show(option.errors));
});
test("an option value of the wrong kind or outside its limits is an error", async () => {
  const v = await check(script('place trigger "T" at r0c0', 'option "T" "Trigger Delay" = abc', 'option "T" "Trigger Delay" = 500', 'option "T" "Visible In-Game" = Maybe', 'trigger "T" receives go delay 999'));
  assert.ok(has(v.errors, "[line 2]", '"abc" is not a number'), show(v.errors));
  assert.ok(has(v.errors, "[line 3]", "500 is above the maximum 120"), show(v.errors));
  assert.ok(has(v.errors, "[line 4]", '"Maybe" is not one of its choices', "Yes, No"), show(v.errors));
  assert.ok(has(v.errors, "[line 5]", "999 is above the maximum 120"), show(v.errors));
});
test("a number Gimkit would silently round is an error that says what to write", async () => {
  const v = await check('text "Hi" size 22.4 at r0c0');
  assert.ok(has(v.errors, "22.4 would be stored as 22"), show(v.errors));
});
test('the map\'s own options are checked too ("option map …")', async () => {
  const v = await check('option map "Game Clock" = Sideways');
  assert.ok(has(v.errors, '"Sideways" is not one of its choices', "Off, Count Down, Count Up"), show(v.errors));
  assert.deepEqual((await check('option map "Game Clock" = "Count Up"')).errors, []);
});
test("a wire to a connection the device does not have is an error that lists the valid ones", async () => {
  const v = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" -> "T" "Nope"');
  assert.ok(has(v.errors, "[line 3]", 'Trigger has no input "Nope"', '"Trigger" (trigger)', '"Deactivate trigger" (deactivate)'), show(v.errors));
  const out = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" "Nope" -> "T"');
  assert.ok(has(out.errors, 'Button has no output "Nope" — its outputs: "Button pressed"'), show(out.errors));
});
test("a wire into a device with no inputs, or out of one with no outputs, is an error", async () => {
  const v = await check('place button "B" at r0c0\nproperty score = 0 at r0c1\ntext "Hi" at r0c2\nwire "B" -> "score"\nwire "Hi" -> "B"');
  assert.ok(has(v.errors, "[line 4]", "a Property cannot receive a wire"), show(v.errors));
  assert.ok(has(v.errors, "[line 5]", "a Text cannot start a wire"), show(v.errors));
});
test("a second wire between the same two devices is an error: Gimkit keeps one and would replace the first", async () => {
  const v = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" -> "T" "Trigger"\nwire "B" -> "T" "Deactivate trigger"');
  assert.ok(has(v.errors, "[line 4]", 'Gimkit keeps only one wire from "B" to "T"', "line 3"), show(v.errors));
  const same = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" -> "T" "Trigger"\nwire "B" -> "T" "Trigger"');
  assert.deepEqual(same.errors, [], "the same wire twice is not a conflict");
  assert.equal(same.memory, 50 + 40 + 10, "and is counted once");
  const rewired = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" -> "T" "Trigger"\nunwire "B" -> "T"\nwire "B" -> "T" "Deactivate trigger"');
  assert.deepEqual(rewired.errors, [], "after unwire the pair is free again");
});
test("block code on a device that has none (a Button) is an error that says where to put it", async () => {
  const v = await check('place button "B" at r0c0\nblocks "B" { broadcast x }');
  assert.ok(has(v.errors, "[line 2]", "a Button has no block code in Gimkit Creative", "put the code on a Trigger"), show(v.errors));
});
test("block code that sets text on a Text device with no event is an error that says what to add", async () => {
  const v = await check('text "Hi" at r0c0\nblocks "Hi" { text = "x" }');
  assert.ok(has(v.errors, "[line 2]", 'blocks "Hi" sets text but has no event', 'add "on <channel>"'), show(v.errors));
});
test("block code on another channel than the Trigger receives is an error", async () => {
  const v = await check('trigger "T" receives go at r0c0\nbutton "B" transmits go at r0c1\nblocks "T" on other { set A = 1 }');
  assert.ok(has(v.errors, "[line 3]", 'runs on channel "other" but the Trigger receives "go"'), show(v.errors));
});
test("an event the device does not have is an error that lists its events", async () => {
  const v = await check('place trigger "T" at r0c0\nblocks "T" when "exploded" { set A = 1 }');
  assert.ok(has(v.errors, 'Trigger has no block event "exploded"', 'when "When triggered"'), show(v.errors));
});
test("a program that does not parse is an error on its line", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  const v = await map.runner.validate([{ kind: "blocks", name: "T", program: "set A = ", line: 7 }]);
  assert.ok(has(v.errors, "[line 7]", 'blocks "T"'), show(v.errors));
});
test("more than 75 blocks in one block code is refused when the script is read, with the count and the limit", async () => {
  const big = Array.from({ length: 40 }, (_, i) => `set V${i} = ${i}`).join("; ");
  const err = await errorOf(() => check(`place trigger "T" at r0c0\nblocks "T" { ${big} }`));
  assert.match(err.message, /Line 2: blocks "T": Program needs 80 blocks; Gimkit allows 75 per block code/);
  assert.match(err.message, /split it across triggers/);
});
test("a 7th block code on one device is an error: Gimkit allows 6", async () => {
  const lines = ['text "Sign" at r0c0'];
  for (let i = 0; i < 7; i += 1) lines.push(`blocks "Sign" on c${i} { text = "x" }`);
  const v = await check(lines.join("\n"));
  const hits = v.errors.filter((e) => /block code number 7 on one device; Gimkit allows 6/.test(e));
  assert.equal(hits.length, 1, show(v.errors));
  assert.match(hits[0], /^\[line 8\]/);
});
test("the same event twice on one device is one block code, not two", async () => {
  const v = await check('text "Sign" at r0c0\nblocks "Sign" on go { text = "a" }\nblocks "Sign" on go { text = "b" }\nbutton "B" transmits go at r0c1');
  assert.deepEqual(v.errors, []);
  assert.equal(v.memory, 60 + 50 + 500);
});
test("one more device than the type's maximum is an error (17th Lifecycle, 2nd Player Coordinates, 129th Property)", async () => {
  const many = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  const lifecycles = await check(many(17, (i) => `place lifecycle "L${i}" at world ${1000 + i * 100},1000`));
  assert.ok(has(lifecycles.errors, "[line 17]", "this is Lifecycle number 17; Gimkit allows 16 per map"), show(lifecycles.errors));
  assert.equal(lifecycles.errors.length, 1, "said once, not for every device after it");
  const single = await check('place "player coordinates" "A" at r0c0\nplace "player coordinates" "B" at r0c1');
  assert.ok(has(single.errors, "[line 2]", "this is Player Coordinates number 2; Gimkit allows 1 per map"), show(single.errors));
  assert.equal(single.errors.length, 1, show(single.errors));
  assert.equal(PROPERTY_LIMIT, 128);
  const properties = await check(many(129, (i) => `property p${i} = 0 at world ${1000 + (i % 40) * 100},${1000 + Math.floor(i / 40) * 100}`));
  assert.ok(has(properties.errors, "[line 129]", "this is Property number 129; Gimkit allows 128 per map"), show(properties.errors.slice(0, 3)));
});
test("a script that needs more memory than a map has is an error with both numbers", async () => {
  const lines = [];
  for (let i = 0; i < 200; i += 1) lines.push(`place trigger "T${i}" at world ${1000 + (i % 40) * 100},${1000 + Math.floor(i / 40) * 100}`, `blocks "T${i}" { set A = 1 }`);
  const v = await check(lines.join("\n"));
  assert.equal(v.memory, 200 * (40 + 500));
  assert.ok(has(v.errors, "This script needs about 108,000 map memory; a map has 100,000", "each block code costs 500"), show(v.errors));
});
test("property names that differ only by case are an error", async () => {
  const v = await check("property score = 0 at r0c0\nproperty Score = 1 at r0c1");
  assert.ok(has(v.errors, 'property "score" and "Score" differ only by case') || has(v.errors, 'property "Score" and "score" differ only by case'), show(v.errors));
});
test("block code that spells a property with other capitals is an error naming the real spelling", async () => {
  const v = await check(script("property score = 0 at r0c0", 'trigger "T" receives go at r0c1', 'button "B" transmits go at r0c2', 'blocks "T" { set A = {Score} }'));
  assert.ok(has(v.errors, "[line 4]", 'property {Score} does not match "score"', "case-sensitive"), show(v.errors));
});
test("one mistake is reported once, even when the property is both read and written", async () => {
  const v = await check(script("property score = 0 at r0c0", 'trigger "T" receives go at r0c1', 'button "B" transmits go at r0c2', 'blocks "T" { property Score = {Score} + 1 }'));
  const hits = v.errors.filter((e) => /property \{Score\} does not match "score"/.test(e));
  assert.equal(hits.length, 1, show(v.errors));
});
test("removing a device frees its spot and its name for the rest of the script", async () => {
  const spot = await check(script('place trigger "T" at r0c0', 'trigger "T" receives go', 'button "X" transmits go at r3c3', 'remove "T"', 'place button "B" at r0c0', 'button "B" transmits go', 'trigger "Y" receives go at r4c4'));
  assert.deepEqual(spot.errors, [], show(spot.errors));
  const name = await check(script('place trigger "T" at r0c0', 'trigger "T" receives go', 'button "X" transmits go at r3c3', 'remove "T"', 'place trigger "T" at r1c1', 'trigger "T" receives go'));
  assert.deepEqual(name.errors, [], show(name.errors));
});
test("two different names configured at the same spot is flagged — the second would silently become the first", async () => {
  const v = await check(script('trigger "A" receives go at r0c0', 'trigger "B" receives stop at r0c0', 'button "X" transmits go at r1c0', 'button "Y" transmits stop at r1c1'));
  const flagged = [...v.errors, ...v.warnings].some((m) => /"B"/.test(m) && /already|same spot|"A"/.test(m));
  assert.ok(flagged, `nothing was said about "B" landing on "A"${show([...v.errors, ...v.warnings])}`);
});

// ================================================================== validate: warnings
group("check: warnings");
test("devices this close cannot be told apart by position — unless both have a name", async () => {
  const unnamed = await check("place trigger at 300,300\nplace trigger at 305,304");
  assert.ok(has(unnamed.warnings, "[line 2]", 'only 5,4 px from "Trigger"', "spread them out or name both"), show(unnamed.warnings));
  const named = await check('place trigger "A" at 300,300\nplace trigger "B" at 305,304');
  assert.ok(!has(named.warnings, "px from"), show(named.warnings));
  const oneNamed = await check('place trigger "A" at 300,300\nplace trigger at 305,304');
  assert.ok(has(oneNamed.warnings, 'only 5,4 px from "A"'), show(oneNamed.warnings));
});
test("a channel that is transmitted but never received", async () => {
  const v = await check('button "B" transmits go at r0c0');
  assert.ok(has(v.warnings, "[line 1]", 'button "B"', 'transmits "go" but nothing in this script receives it'), show(v.warnings));
});
test("a channel that is received but never transmitted", async () => {
  const v = await check('trigger "T" receives go at r0c0');
  assert.ok(has(v.warnings, "[line 1]", 'trigger "T"', 'receives "go" but nothing in this script transmits it', "ok if a Lifecycle/other device fires it"), show(v.warnings));
});
test("a channel spelled with other capitals on the two sides — channels are case-sensitive", async () => {
  const v = await check('button "B" transmits Go at r0c0\ntrigger "T" receives go at r0c1');
  assert.ok(has(v.warnings, 'transmits "Go" but the receiver spells it "go"', "case-sensitive"), show(v.warnings));
  assert.ok(has(v.warnings, 'receives "go" but the transmitter spells it "Go"', "case-sensitive"), show(v.warnings));
});
test("channels are followed through options, broadcasts in block code and block events", async () => {
  const v = await check(
    script(
      'place lifecycle "Start" at r0c0 { "When event occurs, transmit on" = begin }',
      'trigger "T" receives begin at r0c1',
      'blocks "T" { broadcast shown }',
      'text "Sign" at r0c2',
      'blocks "Sign" on shown { text = "x" }',
    ),
  );
  assert.deepEqual(v.errors, [], show(v.errors));
  assert.ok(!has(v.warnings, "nothing in this script"), show(v.warnings));
});
test("a property used in block code but never declared", async () => {
  const v = await check('trigger "T" receives go at r0c0\nbutton "B" transmits go at r0c1\nblocks "T" { set A = {score} }');
  assert.ok(has(v.warnings, "[line 3]", "uses property {score}", 'no "property score = ..." exists in this script'), show(v.warnings));
});
test('a property configured without "at" and never placed is assumed to exist, and says so', async () => {
  const v = await check("property score = 0");
  assert.ok(has(v.warnings, "[line 1]", '"score" was not placed by this script', 'add "at <position>" to place it'), show(v.warnings));
  assert.deepEqual(v.errors, []);
});
test("a wire to a device the script never placed is assumed to exist, and says so", async () => {
  const v = await check('place button "B" at r0c0\nbutton "B" transmits x\ntrigger "R" receives x at r1c1\nwire "B" -> "Ghost"');
  assert.ok(has(v.warnings, "[line 4]", '"Ghost" was not placed by this script — assuming it already exists in the map'), show(v.warnings));
});
test("every command that names a device the script never placed says it is assuming the device exists", async () => {
  const v = await check(script('option "Ghost" "Trigger Delay" = 2', 'trigger "Ghost2" receives go', 'button "Ghost3" transmits go', 'blocks "Ghost4" { set A = 1 }'));
  for (const name of ["Ghost", "Ghost2", "Ghost3", "Ghost4"]) {
    assert.ok(has(v.warnings, `"${name}"`, "was not placed by this script"), `no remark about "${name}"${show(v.warnings)}`);
  }
});
test("a wire with an unnamed side says which connection it will use", async () => {
  const v = await check('place button "B" at r0c0\nplace trigger "T" at r0c1\nwire "B" -> "T"');
  assert.ok(has(v.warnings, "[line 3]", 'uses Trigger input "Trigger"', "name the connection to choose another"), show(v.warnings));
});
test("a device that is placed but never configured, with the line to add", async () => {
  const v = await check('place trigger "T" at r0c0\nplace button "B" at r0c1\nplace property "p" at r0c2\nplace counter "C" at r0c3');
  assert.ok(has(v.warnings, "[line 1]", 'Trigger "T" is placed but never configured', 'trigger "T" receives <channel>'), show(v.warnings));
  assert.ok(has(v.warnings, "[line 2]", 'Button "B" is placed but never configured', 'button "B" transmits <channel>'), show(v.warnings));
  assert.ok(has(v.warnings, "[line 3]", 'Property "p" is placed but never configured', "property p = 0"), show(v.warnings));
  assert.ok(!has(v.warnings, '"C" is placed but never configured'), "only the four common devices get this advice");
});
test("options given while placing count as configuring", async () => {
  const v = await check('place trigger "T" at r0c0 { Trigger Delay = 2 }');
  assert.ok(!has(v.warnings, "never configured"), show(v.warnings));
});
test("append is flagged: running the script again adds the blocks again", async () => {
  const v = await check('trigger "T" receives go at r0c0\nbutton "B" transmits go at r0c1\nblocks "T" append { set A = 1 }');
  assert.ok(has(v.warnings, "[line 3]", 'blocks "T" uses append', "re-running the script will duplicate these blocks"), show(v.warnings));
});
test("many Property devices (over 80% of the 128 allowed) is a warning with both numbers", async () => {
  const lines = Array.from({ length: 104 }, (_, i) => `property p${i} = 0 at world ${1000 + (i % 40) * 100},${1000 + Math.floor(i / 40) * 100}`);
  const v = await check(lines.join("\n"));
  assert.ok(has(v.warnings, "104 Property devices — Gimkit allows 128 per map"), show(v.warnings.slice(-3)));
  assert.deepEqual(v.errors, []);
  const few = await check(lines.slice(0, 102).join("\n"));
  assert.ok(!has(few.warnings, "Property devices — Gimkit allows"), "102 is still under 80%");
});
test("a script that uses more than 80% of the map's memory is a warning, not an error", async () => {
  const lines = [];
  for (let i = 0; i < 160; i += 1) lines.push(`place trigger "T${i}" at world ${1000 + (i % 40) * 100},${1000 + Math.floor(i / 40) * 100}`, `blocks "T${i}" { set A = 1 }`);
  const v = await check(lines.join("\n"));
  assert.ok(has(v.warnings, "This script uses about 86,400 of the map's 100,000 memory"), show(v.warnings.slice(-3)));
  assert.ok(!has(v.errors, "map memory"), show(v.errors));
});
test("block code that sets text on a device the script did not place: a warning (the device type is unknown)", async () => {
  const v = await check('blocks "Sign" { text = "x" }');
  assert.ok(has(v.warnings, 'blocks "Sign" sets text but has no event'), show(v.warnings));
  assert.deepEqual(v.errors, []);
});
test("actions that did not come from a script carry no line number", async () => {
  const v = await rehearse().runner.validate([{ kind: "place", deviceType: "Trigger", name: "T", at: "r0c0" }]);
  assert.ok(has(v.warnings, 'Trigger "T" is placed but never configured'), show(v.warnings));
  assert.ok(v.warnings.every((w) => !/\[line/.test(w)), show(v.warnings));
});

group("check: the click driver (--ui)");
const uiCheck = (src) => GkcMap.dryRun({ mode: "ui", verbose: false }).check(src);
test("wires, map coordinates and positions outside the clickable area are errors", async () => {
  const v = await uiCheck(script('place trigger "T" at world 100,100', 'place button "B" at 5000,5000', 'place button "C" at r0c0', 'place trigger "D" at r0c1', 'wire "C" -> "D"'));
  assert.ok(has(v.errors, "[line 1]", '"at world X,Y" needs the direct driver', "run without --ui"), show(v.errors));
  assert.ok(has(v.errors, "[line 2]", "(5000,5000) is outside the clickable map area", "1500x900"), show(v.errors));
  assert.ok(has(v.errors, "[line 5]", '"wire" needs the direct driver — run without --ui'), show(v.errors));
});
test("a configuring command needs a position: the click driver finds devices by where they are", async () => {
  const v = await uiCheck('trigger "T" receives go');
  assert.ok(has(v.errors, '[line 1] trigger "T": no position'), show(v.errors));
});
test("an unknown device type or option is only a warning there (the editor's search is tried as-is)", async () => {
  const v = await uiCheck('place triger "Q" at r0c0\nplace trigger "Z" at r1c1 { Bogus = 1 }');
  assert.ok(has(v.warnings, '"Triger" is not a known Gimkit Creative device', 'did you mean "Trigger"?'), show(v.warnings));
  assert.ok(has(v.warnings, 'Trigger has no option "Bogus"'), show(v.warnings));
  assert.deepEqual(v.errors, [], show(v.errors));
});
test("devices closer than an icon are warned about even when both are named", async () => {
  const v = await uiCheck('place trigger "A" at 300,300\nplace trigger "B" at 340,320');
  assert.ok(has(v.warnings, 'only 40,20 px from "A"'), show(v.warnings));
});

// ================================================================== single commands
group("one command at a time (API verbs, gkc do)");
test("a command with a mistake is a failed result and nothing is sent", async () => {
  const map = rehearse();
  const r = await map.place("triger", "T", "r0c0");
  assert.equal(r.ok, false);
  assert.match(r.detail, /"Triger" is not a Gimkit Creative device — did you mean "Trigger"\?/);
  assert.equal(map.editor.bridge.log.length, 0);
  const report = map.report();
  assert.equal(report.failed.length, 1);
  assert.equal(report.ok, 0);
});
test("the check knows the devices this session already placed", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  const sent = map.editor.bridge.log.length;
  const wrongType = await map.button("T", "go");
  assert.equal(wrongType.ok, false);
  assert.match(wrongType.detail, /"T" was placed as a Trigger, not a Button/);
  const badOption = await map.option("T", "Triger Delay", 2);
  assert.equal(badOption.ok, false);
  assert.match(badOption.detail, /Trigger has no option "Triger Delay"/);
  const noCode = await map.blocks("T", "set A = 1", { on: "x" });
  assert.equal(noCode.ok, true, "a Trigger takes block code");
  assert.deepEqual(typesSent(map.editor.bridge, sent).filter((t) => t === "PLACE_DEVICE").length, 1, "only the blocks command's channel update was sent");
});
test("placing a name this session already placed is not a duplicate: it finds the device", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  const again = await map.place("trigger", "T", "r0c0");
  assert.equal(again.ok, true, again.detail);
  assert.match(again.detail, /already-present/);
});
test("remarks that only make sense for a whole script are left out for one command", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  await map.button("B", "go", "r0c1");
  await map.property("score", 0, { at: "r0c2" });
  await map.blocks("T", "set A = {lives}");
  const warnings = map.report().warnings;
  for (const phrase of ["nothing in this script", "is placed but never configured", "was not placed by this script", "exists in this script"]) {
    assert.ok(!has(warnings, phrase), `${phrase}${show(warnings)}`);
  }
});
test("warnings that do matter for one command are kept in the report", async () => {
  const map = rehearse();
  await map.place("button", "B", "r0c0");
  await map.place("trigger", "T", "r0c1");
  await map.wire("B", "T");
  assert.ok(has(map.report().warnings, 'uses Trigger input "Trigger"'), show(map.report().warnings));
});
test("a blank line or a comment does nothing and returns null", async () => {
  const map = rehearse();
  assert.equal(await map.do(""), null);
  assert.equal(await map.do("   "), null);
  assert.equal(await map.act(null), null);
  assert.deepEqual(map.runner.results, []);
});
test("a layout command changes the grid for the commands after it", async () => {
  const map = rehearse();
  const r = await map.do("layout origin 300,200 gap 100,80");
  assert.equal(r.ok, true);
  assert.equal(r.detail, "origin (300,200) gap 100x80");
  assert.deepEqual(map.layout.grid(1, 2), { x: 500, y: 280 });
});
test("a place that failed must not take over the name of the device that is already there", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  const clash = await map.place("button", "T", "r1c1");
  assert.equal(clash.ok, false, "the Button cannot take the Trigger's name");
  const option = await map.option("T", "Trigger Delay", 2);
  assert.equal(option.ok, true, `option on the Trigger "T" after the failed place: ${option.detail}`);
  const blocks = await map.blocks("T", "set A = 1");
  assert.equal(blocks.ok, true, `blocks on the Trigger "T" after the failed place: ${blocks.detail}`);
  const read = await map.read("T");
  assert.equal(read.ok, true, `read "T" after the failed place: ${read.detail}`);
});

// ================================================================== running
group("run: carrying on, stopping, skipping");
const BROKEN_MIDDLE = script('place trigger "T" at r0c0', 'option "T" "No Such Option" = 1', 'place button "B" at r0c1', 'wire "B" "Button pressed" -> "T" "Trigger"');
test("by default a failed command does not stop the ones after it", async () => {
  const map = rehearse();
  const report = await map.run(BROKEN_MIDDLE, { validate: false });
  assert.deepEqual([report.total, report.ok, report.failed.length, report.skipped], [4, 3, 1, 0]);
  assert.match(report.failed[0].detail, /Trigger has no option "No Such Option"/);
  assert.equal((await map.editor.wires()).length, 1);
});
test("stopOnFail: after the first failure the rest are skipped, and counted as skipped", async () => {
  const map = rehearse({ stopOnFail: true });
  const report = await map.run(BROKEN_MIDDLE, { validate: false });
  assert.deepEqual([report.total, report.ok, report.failed.length, report.skipped], [4, 1, 1, 2]);
  const skipped = report.results.filter((r) => r.skipped);
  assert.deepEqual(skipped.map((r) => r.detail), ["skipped: run aborted after earlier failure", "skipped: run aborted after earlier failure"]);
  assert.ok(skipped.every((r) => r.ok === false));
  assert.equal((await map.editor.devices()).length, 1, "the Button after the failure was not placed");
  assert.deepEqual(await map.editor.wires(), []);
});
test("stopOnFail: once stopped, later commands are skipped too", async () => {
  const map = rehearse({ stopOnFail: true });
  await map.run(BROKEN_MIDDLE, { validate: false });
  const sent = map.editor.bridge.log.length;
  const later = await map.place("trigger", "Later", "r3c3");
  assert.equal(later.ok, false);
  assert.equal(later.skipped, true);
  assert.equal(map.editor.bridge.log.length, sent);
});
test("stopOnFail: a command refused by its check stops the run as well", async () => {
  const map = rehearse({ stopOnFail: true });
  const bad = await map.place("triger", "T", "r0c0");
  assert.equal(bad.ok, false);
  const next = await map.place("trigger", "T", "r0c0");
  assert.equal(next.skipped, true);
});
test("when a device could not be placed, the commands that need it are skipped and say why", async () => {
  // 60 memory: the first Trigger (40) fits, the second does not.
  const map = rehearse({ fake: { maxMemory: 60 } });
  const report = await map.run(script('place trigger "A" at r0c0', 'place trigger "B" at r0c1', 'trigger "B" receives go', 'wire "A" "Triggered" -> "B" "Trigger"', 'blocks "B" { set A = 1 }', 'trigger "A" receives go'), { validate: false });
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].detail, /not enough map memory/);
  assert.equal(report.skipped, 3);
  const skipped = report.results.filter((r) => r.skipped);
  assert.ok(skipped.every((r) => /^skipped .* — the device was never placed$/.test(r.detail)), show(skipped.map((r) => r.detail)));
  assert.equal(report.ok, 2, 'the commands for "A" still ran');
});
test("a failed device that is placed successfully later is usable again", async () => {
  const map = rehearse({ fake: { maxMemory: 60 } });
  await map.place("trigger", "A", "r0c0");
  const failed = await map.place("trigger", "B", "r0c1");
  assert.equal(failed.ok, false);
  assert.equal((await map.trigger("B", "go")).skipped, true);
  await map.remove("A");
  const retry = await map.place("trigger", "B", "r0c1");
  assert.equal(retry.ok, true, retry.detail);
  const configure = await map.trigger("B", "go");
  assert.equal(configure.ok, true, configure.detail);
});
test("a command with a bad position fails without touching the map", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "T" at somewhere', { validate: false });
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].detail, /position "somewhere" is not r#c#/);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("a whole run uses one camera: panning the map in the middle does not shift the later devices", async () => {
  const map = rehearse();
  const bridge = map.editor.bridge;
  const zoom = bridge.cam.zoom;
  const real = bridge.apply.bind(bridge);
  bridge.apply = (type, payload) => {
    real(type, payload);
    // Someone drags the map 5000 px right after every placement, and the short-lived camera cache has run out.
    if (type === "PLACE_DEVICE") {
      bridge.cam = { ...bridge.cam, x: bridge.cam.x + 5000 };
      map.runner.direct.cameraAt = 0;
    }
  };
  await map.run('place trigger "A" at 100,100\nplace trigger "B" at 300,100', { validate: false });
  const [a, b] = await map.editor.devices();
  // 200 screen pixels at this zoom, give or take the rounding of each device to a whole map pixel.
  assert.ok(Math.abs(b.x - a.x - 200 / zoom) <= 1, `B is ${b.x - a.x} map pixels right of A; 200 screen pixels are ${Math.round(200 / zoom)}`);
  assert.equal(b.y, a.y);
});

group("run: validation first");
test("a script with an error is not run at all; the errors are the failures in the report", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1\noption "T" "No Such Option" = 1');
  assert.equal(map.editor.bridge.log.length, 0, "nothing was executed");
  assert.equal(report.ok, 0);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].action, "validate");
  assert.match(report.failed[0].detail, /\[line 4\].*Trigger has no option "No Such Option"/);
});
test("force runs it anyway: the good lines are done and the bad one fails where it stands", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1\noption "T" "No Such Option" = 1', { force: true });
  assert.deepEqual([report.total, report.ok, report.failed.length], [4, 3, 1]);
  assert.match(report.failed[0].action, /^option "T"/);
  assert.equal((await map.editor.devices()).length, 2);
});
test("warnings do not stop a run; they are listed in the report", async () => {
  const map = rehearse();
  const report = await map.run('button "B" transmits go at r0c0');
  assert.equal(report.failed.length, 0);
  assert.equal(report.ok, 1);
  assert.ok(has(report.warnings, 'transmits "go" but nothing in this script receives it'), show(report.warnings));
});
test("strict: warnings count as errors, and nothing is run", async () => {
  const map = rehearse({ strict: true });
  const report = await map.run('button "B" transmits go at r0c0');
  assert.equal(map.editor.bridge.log.length, 0);
  assert.equal(report.ok, 0);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].action, "validate");
  assert.match(report.failed[0].detail, /transmits "go" but nothing in this script receives it/);
});
test("strict: a script with nothing to remark on still runs", async () => {
  const map = rehearse({ strict: true });
  const report = await map.run(CLEAN);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(report.ok, 6);
});
test("validate: false skips the check (no warnings from it either)", async () => {
  const map = rehearse();
  const report = await map.run('button "B" transmits go at r0c0', { validate: false });
  assert.equal(report.ok, 1);
  assert.deepEqual(report.warnings, []);
});
test("the same warning is listed once however often it comes up", async () => {
  const map = rehearse();
  await map.run('button "B" transmits go at r0c0');
  const report = await map.run('button "B" transmits go at r0c0');
  const hits = report.warnings.filter((w) => /transmits "go" but nothing/.test(w));
  assert.equal(hits.length, 1, show(report.warnings));
});

group("run: retries");
test("a failure that cannot change (a wrong name, an unknown option) is tried once", async () => {
  const { runner } = fastRunner({ retries: 2 });
  const t0 = Date.now();
  const report = await runner.run(
    [
      { kind: "place", deviceType: "Button", name: "B", at: "r0c0" },
      { kind: "place", deviceType: "Trigger", name: "T", at: "r0c1" },
      { kind: "wire", from: "B", to: "T", toConnection: "Nope" },
      { kind: "option", name: "T", label: "No Such Option", value: 1 },
    ],
    { validate: false },
  );
  assert.equal(report.failed.length, 2);
  assert.deepEqual(report.results.slice(2).map((r) => r.attempts), [1, 1]);
  assert.ok(Date.now() - t0 < 280, "no waiting between attempts that were never made");
  assert.equal(report.timing.retried, 0);
});
test("a change the server did not confirm is tried again, and the retry is counted", async () => {
  const { bridge, editor, runner } = fastRunner({ retries: 2 });
  dropFirst(bridge, "PLACE_DEVICE");
  const report = await runner.run(parseScript('place trigger "T" at r0c0'), { validate: false });
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(report.results[0].attempts, 2);
  assert.equal(report.timing.retried, 1);
  assert.equal(report.timing.byKind.place.retried, 1);
  assert.equal((await editor.devices()).length, 1);
});
test("retries: 0 means one attempt", async () => {
  const { bridge, editor, runner } = fastRunner({ retries: 0 });
  dropFirst(bridge, "PLACE_DEVICE");
  const report = await runner.run(parseScript('place trigger "T" at r0c0'), { validate: false });
  assert.equal(report.failed.length, 1);
  assert.equal(report.results[0].attempts, 1);
  assert.match(report.failed[0].detail, /placing Trigger "T": the editor did not confirm it within 40 ms/);
  assert.deepEqual(await editor.devices(), []);
});
test("a change that is never confirmed fails after 1 + retries attempts", async () => {
  const { bridge, runner } = fastRunner({ retries: 2 });
  dropFirst(bridge, "PLACE_DEVICE", 99);
  const report = await runner.run(parseScript('place trigger "T" at r0c0'), { validate: false });
  assert.equal(report.failed.length, 1);
  assert.equal(report.results[0].attempts, 3);
  assert.equal(typesSent(bridge).filter((t) => t === "PLACE_DEVICE").length, 3);
});
test("a retried option change ends with the value set once", async () => {
  const { bridge, editor, runner } = fastRunner({ retries: 2 });
  await runner.run(parseScript('place trigger "T" at r0c0'), { validate: false });
  dropFirst(bridge, "PLACE_DEVICE");
  const report = await runner.run(parseScript('option "T" "Trigger Delay" = 3'), { validate: false });
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(report.results.at(-1).attempts, 2);
  assert.equal((await editor.devices())[0].options.triggerDelay, 3);
});
test("a retried append must not add the blocks twice when the first save landed late", async () => {
  const { bridge, editor, runner } = fastRunner({ retries: 2 });
  await runner.run(parseScript('place trigger "T" at r0c0\nblocks "T" { broadcast first }'), { validate: false });
  const one = piecesOf((await editor.grids())[0].json);
  // The first save reaches the server, but its confirmation comes after the SDK stopped waiting.
  holdFirst(bridge, "SET_CODE_GRID_JSON");
  const report = await runner.run(parseScript('blocks "T" append { broadcast second }'), { validate: false });
  assert.equal(report.failed.length, 0, show(report.failed));
  const after = describeWorkspace((await editor.grids())[0].json);
  assert.equal(after.pieces, one * 2, `"broadcast second" was appended ${(after.pieces - one) / one} times (attempts: ${report.results.at(-1).attempts})`);
});
test("a retried place must not leave two devices when the first one landed late", async () => {
  const { bridge, editor, runner } = fastRunner({ retries: 2 });
  holdFirst(bridge, "PLACE_DEVICE");
  const report = await runner.run(parseScript('place trigger "T" at r0c0'), { validate: false });
  assert.equal(report.failed.length, 0, show(report.failed));
  const named = (await editor.devices()).filter((d) => d.name === "T");
  assert.equal(named.length, 1, `the map has ${named.length} Triggers named "T" after one place command (attempts: ${report.results[0].attempts})`);
});

// ================================================================== report
group("run: the report");
test("the report has the counts, the failures, the warnings, the devices and one line per command", async () => {
  const map = rehearse();
  const report = await map.run(script('place trigger "T" at r0c0', 'trigger "T" receives go', 'option "T" "No Such Option" = 1'), { force: true });
  assert.deepEqual(Object.keys(report).sort(), ["at", "devices", "dryRun", "failed", "mode", "ok", "rehearsal", "results", "skipped", "timing", "total", "warnings"]);
  assert.ok(!Number.isNaN(Date.parse(report.at)));
  assert.deepEqual([report.mode, report.dryRun, report.rehearsal], ["direct", false, true]);
  assert.deepEqual([report.total, report.ok, report.skipped], [3, 2, 0]);
  assert.equal(report.failed.length, 1);
  assert.deepEqual(Object.keys(report.failed[0]).sort(), ["action", "detail"]);
  assert.ok(Array.isArray(report.warnings));
  assert.equal(report.results.length, 3);
  assert.equal(report.total, report.ok + report.failed.length + report.skipped);
});
test("each result line says whether it worked, what it was, and how long it took", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "T" at r0c0\ntrigger "T" receives go');
  for (const r of report.results) {
    assert.deepEqual(Object.keys(r).sort(), ["action", "attempts", "detail", "ms", "ok", "skipped"]);
    assert.equal(typeof r.action, "string");
    assert.equal(r.ok, true);
    assert.equal(r.skipped, false);
    assert.equal(r.attempts, 1);
    assert.ok(Number.isFinite(r.ms));
  }
  assert.equal(report.results[0].action, 'place Trigger "T" at (100,120)');
  assert.match(report.results[1].action, /^trigger "T" receives "go"/);
});
test("the report can be written as JSON as it is (no program trees, no circular parts)", async () => {
  const map = rehearse();
  const report = await map.run(CLEAN);
  const text = JSON.stringify(report);
  assert.ok(text.length < 5000, `the report for 6 commands is ${text.length} characters`);
  assert.deepEqual(JSON.parse(text), report);
});
test("the devices of the run are listed with their ids", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "Gate" at r0c0\ntrigger "Gate" receives go\nbutton "Go" transmits go at r0c1');
  assert.equal(report.devices.length, 2);
  const onMap = await map.editor.devices();
  for (const d of report.devices) {
    assert.ok(Number.isFinite(d.x) && Number.isFinite(d.y));
    const real = onMap.find((m) => m.id === d.id);
    assert.ok(real, `no device with id ${d.id} on the map`);
    assert.equal(real.name.toLowerCase(), d.name.toLowerCase());
  }
});
test("the devices are listed under the names the script gave them", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "Forward Pass" at r0c0\ntrigger "Forward Pass" receives go\nbutton "Run" transmits go at r0c1');
  assert.deepEqual(report.devices.map((d) => d.name).sort(), ["Forward Pass", "Run"]);
});
test("every command's label is a sentence a person can read, not raw JSON", async () => {
  const map = rehearse();
  const report = await map.run(
    script(
      "layout origin 200,200 gap 100,80",
      'place trigger "T" at r0c0',
      'trigger "T" receives go',
      'button "B" transmits go at r0c1',
      "property score = 0 at r1c0",
      'options "T" { Trigger Delay = 2 }',
      'wire "B" "Button pressed" -> "T" "Trigger"',
      'blocks "T" { property score = {score} + 1 }',
      'text "Hello" at r2c0',
      'read "T"',
      "wait 1",
      "note done",
      'unwire "B" -> "T"',
      'remove "B"',
    ),
  );
  assert.equal(report.failed.length, 0, show(report.failed));
  const unreadable = report.results.map((r) => r.action).filter((label) => /^[{[]/.test(label) || /"kind":/.test(label));
  assert.deepEqual(unreadable, []);
});
test("no label shows a position that is not there (undefined, NaN)", async () => {
  // A second session on a map that already has the devices: the commands name them, no positions are known.
  const bridge = new FakeBridge();
  const first = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false });
  await first.run(parseScript('place trigger "T" at r0c0\nproperty score = 0 at r0c1\nbutton "B" transmits go at r0c2\ntext "Hello" at r1c0'), { validate: false });
  const second = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false });
  const report = await second.run(parseScript(script('trigger "T" receives go', "property score = 3", 'button "B" transmits go', 'text "Hello" size 30', 'option "T" "Trigger Delay" = 1', 'blocks "T" { set A = 1 }')));
  assert.equal(report.failed.length, 0, show(report.failed));
  const odd = [...report.results.map((r) => r.action), ...report.warnings].filter((label) => /undefined|NaN/.test(label));
  assert.deepEqual(odd, []);
});
test('read "Name" works for a device that was on the map before this session — as a command, like the read() verb', async () => {
  const bridge = new FakeBridge();
  const session = () => new GkcMap(new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false }));
  await session().run('place trigger "Gate" at r0c0\nproperty score = 7 at r0c1', { validate: false });
  const later = session();
  const verb = await later.read("Gate");
  assert.equal(verb.ok, true, verb.detail);
  const command = await later.do('read "Gate"');
  assert.equal(command.ok, true, `read "Gate" → ${command.detail}`);
  assert.equal(command.panel.name, "Gate");
  const inScript = await session().run('read "Gate"\nread property score');
  assert.equal(inScript.failed.length, 0, show(inScript.failed));
});
test("failures carry the same readable label, plus what went wrong", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "T" at r0c0\noption "T" "No Such Option" = 1', { validate: false });
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].action, /^option "T"/);
  assert.match(report.failed[0].detail, /Trigger has no option "No Such Option"/);
});
test("timing: total, per kind, and the slowest commands", async () => {
  const map = rehearse();
  const report = await map.run(CLEAN);
  assert.ok(Number.isFinite(report.timing.totalMs));
  assert.equal(report.timing.retried, 0);
  assert.deepEqual(Object.keys(report.timing.byKind).sort(), ["blocks", "button", "place", "trigger", "wire"]);
  assert.equal(report.timing.byKind.place.count, 2);
  assert.ok(report.timing.slowest.length <= 5 && report.timing.slowest.length > 0);
  assert.equal(typeof report.timing.slowest[0].action, "string");
});
test("report() can be asked for at any time and adds up everything so far", async () => {
  const map = rehearse();
  await map.place("trigger", "T", "r0c0");
  assert.equal(map.report().total, 1);
  await map.option("T", "No Such Option", 1);
  const report = map.report();
  assert.deepEqual([report.total, report.ok, report.failed.length], [2, 1, 1]);
});

group("run: the report files");
test("the tests write into their own throwaway folder, never into build-output", () => {
  assert.ok(process.env.GKC_OUTPUT_DIR, "the test runner sets GKC_OUTPUT_DIR");
  assert.equal(path.resolve(CONFIG.outputDir), path.resolve(process.env.GKC_OUTPUT_DIR));
  assert.notEqual(path.resolve(CONFIG.outputDir), path.resolve(fromRoot("build-output")));
});
test("a rehearsal writes plan-report.json — the same report it returns", async () => {
  const map = rehearse();
  const report = await map.run(CLEAN);
  const onDisk = readJson(outputFile("plan-report.json"));
  assert.deepEqual(onDisk, JSON.parse(JSON.stringify(report)));
  assert.equal(onDisk.rehearsal, true);
});
test("a dry run writes plan-report.json too, marked dryRun", async () => {
  const map = GkcMap.dryRun({ verbose: false });
  const report = await map.run(CLEAN);
  const onDisk = readJson(outputFile("plan-report.json"));
  assert.equal(onDisk.at, report.at);
  assert.equal(onDisk.dryRun, true);
  assert.equal(onDisk.rehearsal, undefined);
  assert.equal(onDisk.total, 6);
});
test("a real run writes run-report.json, and a later plan or rehearsal leaves that file alone", async () => {
  // "Real" here is a runner that is not told it is rehearsing; its editor is still the stand-in.
  const bridge = new FakeBridge();
  const live = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), mode: "direct", verbose: false });
  const report = await live.run(parseScript(CLEAN));
  assert.equal(report.failed.length, 0, show(report.failed));
  const runFile = outputFile("run-report.json");
  const onDisk = readJson(runFile);
  assert.equal(onDisk.at, report.at);
  assert.deepEqual([onDisk.dryRun, onDisk.rehearsal, onDisk.ok], [false, undefined, 6]);
  const before = fs.readFileSync(runFile, "utf8");
  await rehearse().run('place trigger "Other" at r0c0', { validate: false });
  await GkcMap.dryRun({ verbose: false }).run('place trigger "Other" at r0c0', { validate: false });
  assert.equal(fs.readFileSync(runFile, "utf8"), before);
  assert.equal(readJson(outputFile("plan-report.json")).total, 1);
});
test("a run that validation refused still writes its report", async () => {
  const map = rehearse();
  const report = await map.run('place triger "T" at r0c0');
  const onDisk = readJson(outputFile("plan-report.json"));
  assert.equal(onDisk.at, report.at);
  assert.equal(onDisk.failed[0].action, "validate");
});

// ================================================================== dry run
group("dry run");
test("a dry run does nothing and lists the steps of every command", async () => {
  const map = GkcMap.dryRun({ verbose: false });
  const report = await map.run(CLEAN);
  assert.equal(report.dryRun, true);
  assert.deepEqual([report.total, report.ok, report.failed.length, report.skipped], [6, 6, 0, 0]);
  assert.equal(report.timing, undefined, "nothing was timed because nothing was done");
  const results = map.runner.results;
  assert.ok(results.every((r) => r.dryRun === true && Array.isArray(r.steps) && r.steps.length > 0 && r.steps.every((s) => typeof s === "string")));
  assert.match(results[0].steps[0], /^PLACE_DEVICE Button named "Go"/);
  assert.match(results[4].steps[0], /^PLACE_WIRE "Go" \(Button pressed\) → "Gate" \(Trigger\)$/);
  assert.match(results[5].steps.join(" | "), /CREATE_CODE_GRID.*JOIN_CODE_GRID → SET_CODE_GRID_JSON.*LEAVE_CODE_GRID/);
});
test("a dry run with the click driver lists clicks instead of messages", async () => {
  const map = GkcMap.dryRun({ mode: "ui", verbose: false });
  const report = await map.run('place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1');
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(report.mode, "ui");
  const steps = map.runner.results.flatMap((r) => r.steps);
  assert.ok(steps.length >= 3);
  assert.ok(steps.every((s) => typeof s === "string" && !/PLACE_DEVICE/.test(s)), show(steps));
});
test("a dry run still validates first", async () => {
  const map = GkcMap.dryRun({ verbose: false });
  const report = await map.run('place triger "T" at r0c0');
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].action, "validate");
});
test("a dry run remembers names, so later commands by name find their position", async () => {
  const map = GkcMap.dryRun({ mode: "ui", verbose: false });
  const report = await map.run('place trigger "T" at r2c3\ntrigger "T" receives go\nbutton "B" transmits go at r0c0');
  assert.equal(report.failed.length, 0, show(report.failed));
  const at = map.layout.grid(2, 3);
  assert.equal(report.results[1].action, `trigger "T" receives "go" at (${at.x},${at.y})`);
});

// ================================================================== terrain
group("check: terrain");
test("a terrain command that is fine passes the check and counts its memory: 2 per floor tile, 3 per wall, cleared tiles given back", async () => {
  const result = await check(script('terrain "Grass" 0,0 to 9,9', 'terrain "Boardwalk" 0,0 to 9,9 wall layer 2', "terrain clear 0,0 to 3,3"));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  // 100 floor tiles and 100 wall tiles, less the 16 cells cleared on both layers: what the map really holds.
  assert.equal(result.memory, 100 * 2 + 100 * 3 - 16 * 2 - 16 * 3);
});
test("an unknown terrain is an error with the names that are close", async () => {
  const { errors } = await check('terrain "Gras" 1,1');
  assert.equal(errors.length, 1);
  assert.ok(has(errors, "[line 1]", '"Gras" is not a Gimkit terrain', 'did you mean "Grass"'), show(errors));
});
test("a layer outside 1 to 5 is an error, for painting and for clearing", async () => {
  const { errors } = await check(script('terrain "Grass" 1,1 layer 9', "terrain clear 1,1 layer 0", 'terrain "Grass" 1,1 layer 5', 'terrain "Grass" 1,1 layer 1'));
  assert.equal(errors.length, 2, show(errors));
  assert.ok(has(errors, "[line 1]", "layer 9 does not exist — terrain layers are 1 (bottom) to 5 (top)"), show(errors));
  assert.ok(has(errors, "[line 2]", "layer 0 does not exist"), show(errors));
});
test("tile numbers are whole and start at 0", async () => {
  const { errors } = await check(script('terrain "Grass" 1.5,0', 'terrain "Grass" -1,0'));
  assert.ok(has(errors, "[line 1]", "terrain positions are whole tile numbers (a tile is 64 pixels of the map), not 1.5"), show(errors));
  assert.ok(has(errors, "[line 2]", "tile numbers start at 0"), show(errors));
});
test("more than 4000 tiles in one command is an error with the count", async () => {
  const { errors } = await check('terrain "Grass" 0,0 to 99,99');
  assert.ok(has(errors, "that is 10000 tiles in one command — the limit is 4000; paint it in smaller boxes"), show(errors));
});
test("the script's wall tiles are counted against Gimkit's 2500, reported once at the command that goes over", async () => {
  const { errors } = await check(script('terrain "Grass" 0,0 to 49,49 wall', 'terrain "Grass" 100,0 wall', 'terrain "Grass" 101,0 wall', 'terrain "Grass" 102,0'));
  assert.equal(errors.length, 1, show(errors));
  assert.ok(has(errors, "[line 2]", "this brings the script to 2501 wall tiles; Gimkit allows 2500 per map"), show(errors));
});
test("a tile outside a 500 × 500 map is found by the check, not only when it runs", async () => {
  const { errors } = await check('terrain "Grass" 600,0');
  assert.ok(has(errors, /outside the map|0 to 499/), `the check passed, but a rehearsal refuses it: ${(await rehearse().terrain("Grass", { x: 600, y: 0 })).detail}`);
});
test("a terrain command's label is a sentence, in the check and in the report", async () => {
  const { errors } = await check('terrain "Gras" 1,1');
  const report = await rehearse().run(script('terrain "Grass" 240,240 to 242,241', "terrain clear 240,240"));
  const labels = [...errors, ...report.results.map((r) => r.action)];
  assert.deepEqual(labels.filter((l) => /"kind":/.test(l)), []);
});
test("the terrain line has to be complete: what is missing is told with the form to write", async () => {
  for (const line of ["terrain", 'terrain "Grass"', "terrain clear", 'terrain "Grass" 1,1 to', 'terrain "Grass" 1,1 layer']) {
    const err = await errorOf(() => parseScript(line));
    assert.match(err.message, /Line 1: Cannot parse terrain command/, line);
    assert.match(err.message, /expected: terrain "Grass" 240,240 \[to 249,243\] \[wall\] \[layer 1-5\]/, line);
  }
  assert.match((await errorOf(() => parseScript("terrain clear 1,1 wall"))).message, /terrain clear takes no "wall"/);
});

group("check: one name, two places");
test("the same text at two positions gives two Text devices — or the check says that it will not", async () => {
  const src = script('text "Team A" at r0c0', 'text "Team A" at r2c2');
  const map = rehearse();
  const { warnings, errors } = await map.check(src);
  const report = await map.run(src);
  const texts = (await map.editor.devices()).filter((d) => d.type === "textBillboard");
  const told = [...warnings, ...errors, ...report.warnings].some((m) => /Team A/.test(m));
  assert.ok(texts.length === 2 || told, `one Text device, second command said "${report.results[1].detail}", and no warning`);
});
test("a command that names a placed device with another position moves it there — or says the position is ignored", async () => {
  const map = rehearse();
  await map.run('place trigger "A" at r0c0');
  const [before] = await map.editor.devices();
  const line = 'trigger "A" receives go at r3c3';
  const { warnings } = await map.check(line);
  const report = await map.run(line);
  const [after] = await map.editor.devices();
  const moved = after.x !== before.x || after.y !== before.y;
  const told = [...warnings, ...report.warnings].some((m) => /"A"/.test(m) && /r3c3|position|already placed|stays/.test(m));
  assert.ok(moved || told, `the device stayed at (${after.x}, ${after.y}) and nothing said that "at r3c3" was ignored`);
});
