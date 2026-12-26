/**
 * The public API (src/index.mjs): the exported names, the offline maps (dry run and
 * rehearsal) and every GkcMap verb, checked by what ends up on the stand-in map.
 * Plus the two pure helpers of the session (sameMap, editorTimeoutMs).
 *
 * Nothing here opens a browser: GkcMap.open() and GkcSession.open() are never called.
 */
import fs from "fs";
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import * as sdk from "../src/index.mjs";
import { GkcMap, GkcSession, GkcRunner, GkcSim, Layout, DirectEditor, DirectError, FakeBridge, parseScript, findDevice, allDevices, loadCatalog } from "../src/index.mjs";
import { sameMap, editorTimeoutMs } from "../src/session.mjs";
import { describeWorkspace } from "../src/blockjson.mjs";

// ------------------------------------------------------------------ helpers
const rehearse = (opts = {}) => GkcMap.rehearse({ quiet: true, verbose: false, ...opts });
const devicesOf = (map) => map.editor.devices();
const deviceNamed = async (map, name) => (await devicesOf(map)).find((d) => d.name === name) || null;
const show = (value) => `\n  got: ${JSON.stringify(value, null, 2)}`;
/** Run `fn` with some environment variables set (undefined = unset), and put them back afterwards. */
async function withEnv(vars, fn) {
  const before = {};
  for (const [k, v] of Object.entries(vars)) {
    before[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ================================================================== exports
group("public API: exported names");
test("everything the README and the CLI use is exported, as the kind of thing it should be", () => {
  const classes = ["GkcMap", "GkcSession", "GkcRunner", "Layout", "GkcSim", "DirectEditor", "DirectError", "FakeBridge"];
  const functions = [
    "defaultMode",
    "parseScript",
    "parseCommand",
    "specToActions",
    "validateSpec",
    "parseSpecText",
    "normalizeDeviceType",
    "describeAction",
    "labelAction",
    "parseProgram",
    "formatProgram",
    "estimateBlockCount",
    "parseExpression",
    "lintProgram",
    "retypeProgram",
    "compileBlocks",
    "simulate",
    "probeEditor",
    "loadCatalog",
    "allDevices",
    "findDevice",
    "suggestDevices",
    "describeOption",
    "findOptions",
  ];
  const values = ["DEVICE_TYPES", "BLOCK_DEVICES", "NO_BLOCKS_DEVICES", "BLOCK_CAP"];
  for (const name of [...classes, ...functions]) assert.equal(typeof sdk[name], "function", name);
  for (const name of classes) assert.match(String(sdk[name]), /^class /, `${name} is a class`);
  for (const name of values) assert.notEqual(sdk[name], undefined, name);
  const unexpected = Object.keys(sdk).filter((k) => ![...classes, ...functions, ...values].includes(k));
  assert.deepEqual(unexpected, [], "a new export should get a test here");
});
test("parseSpecText reads the text of a .json map, with or without the mark Windows editors put first", async () => {
  assert.deepEqual(sdk.parseSpecText('{ "name": "tiny", "devices": [] }'), { name: "tiny", devices: [] });
  assert.deepEqual(sdk.parseSpecText('\uFEFF{ "name": "tiny" }'), { name: "tiny" });
  const err = await errorOf(() => sdk.parseSpecText("{ name: 1 }"));
  assert.match(err.message, /^The map spec is not valid JSON: /);
  assert.match(err.message, /check for a missing or extra comma, quotes around every key, and no \/\/ comments/);
});
test("package.json points at files that exist", () => {
  const pkg = JSON.parse(fs.readFileSync(fromRoot("package.json"), "utf8"));
  assert.equal(pkg.type, "module");
  for (const file of [pkg.main, pkg.exports["."], pkg.bin.gkc]) assert.ok(fs.existsSync(fromRoot(file)), file);
  assert.equal(fromRoot(pkg.exports["."]), fromRoot("src/index.mjs"));
  assert.equal(fromRoot(pkg.bin.gkc), fromRoot("src/cli.mjs"));
});
test("BLOCK_CAP is Gimkit's 75 blocks per block code", () => {
  assert.equal(sdk.BLOCK_CAP, 75);
  assert.equal(sdk.BLOCK_CAP, loadCatalog().limits.blocksPerCodeGrid);
});
test("DEVICE_TYPES maps what people type to the device names of the catalog", () => {
  assert.equal(sdk.DEVICE_TYPES.trigger, "Trigger");
  assert.equal(sdk.DEVICE_TYPES["item granter"], "Item Granter");
  for (const [typed, name] of Object.entries(sdk.DEVICE_TYPES)) {
    assert.equal(typed, typed.toLowerCase(), typed);
    assert.ok(findDevice(name), `${typed} → ${name} is not a device`);
  }
});
test("every device either has block code or has none: the two lists cover the catalog without overlap", () => {
  const all = allDevices().map((d) => d.name);
  assert.equal(all.length, 100);
  assert.equal(sdk.BLOCK_DEVICES.size + sdk.NO_BLOCKS_DEVICES.size, all.length);
  for (const name of all) assert.notEqual(sdk.BLOCK_DEVICES.has(name), sdk.NO_BLOCKS_DEVICES.has(name), name);
  assert.ok(sdk.BLOCK_DEVICES.has("Trigger"));
  assert.ok(sdk.BLOCK_DEVICES.has("Text"));
  assert.ok(sdk.NO_BLOCKS_DEVICES.has("Button"));
  assert.ok(sdk.NO_BLOCKS_DEVICES.has("Property"));
});
test("normalizeDeviceType gives the catalog's name, and passes unknown types through for the check to report", () => {
  assert.equal(sdk.normalizeDeviceType("trigger"), "Trigger");
  assert.equal(sdk.normalizeDeviceType("TEXT"), "Text");
  assert.equal(sdk.normalizeDeviceType("item granter"), "Item Granter");
  assert.equal(findDevice(sdk.normalizeDeviceType("nonsense thing")), null);
});
test("DirectError is an Error; FakeBridge and DirectEditor work together without a browser", async () => {
  assert.ok(new DirectError("x") instanceof Error);
  const editor = new DirectEditor(new FakeBridge(), { timeoutMs: 500, pollMs: 1 });
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, name: "T" });
  assert.equal(d.type, "trigger");
});

// ================================================================== offline maps
group("GkcMap: offline maps");
test("dryRun() plans without an editor", () => {
  const map = GkcMap.dryRun({ verbose: false });
  assert.ok(map instanceof GkcMap);
  assert.ok(map.runner instanceof GkcRunner);
  assert.equal(map.runner.dryRun, true);
  assert.equal(map.runner.mode, "direct");
  assert.equal(map.editor, null);
  assert.equal(map.session, null);
  assert.equal(map.layout, map.runner.layout);
  assert.equal(GkcMap.dryRun({ mode: "ui", verbose: false }).runner.mode, "ui");
});
test("dryRun() follows GKC_MODE when no mode is given", async () => {
  await withEnv({ GKC_MODE: "ui" }, () => assert.equal(GkcMap.dryRun({ verbose: false }).runner.mode, "ui"));
  await withEnv({ GKC_MODE: undefined }, () => assert.equal(GkcMap.dryRun({ verbose: false }).runner.mode, "direct"));
});
test("rehearse() runs for real against a stand-in editor", () => {
  const map = rehearse();
  assert.ok(map.editor instanceof DirectEditor);
  assert.ok(map.editor.bridge instanceof FakeBridge);
  assert.equal(map.runner.dryRun, false);
  assert.equal(map.runner.rehearsal, true);
  assert.equal(map.runner.mode, "direct");
  assert.equal(map.session, null);
});
test("rehearse() is always the direct driver, whatever GKC_MODE says", async () => {
  await withEnv({ GKC_MODE: "ui" }, () => assert.equal(rehearse().runner.mode, "direct"));
});
test("the options reach the runner: retries, stopOnFail, strict, layout", () => {
  const layout = new Layout({ originX: 300, originY: 300 });
  const map = rehearse({ retries: 0, stopOnFail: true, strict: true, layout });
  assert.deepEqual([map.runner.retries, map.runner.stopOnFail, map.runner.strict], [0, true, true]);
  assert.equal(map.layout, layout);
  const plain = rehearse();
  assert.deepEqual([plain.runner.retries, plain.runner.stopOnFail, plain.runner.strict], [2, false, false]);
});
test("rehearse({ fake }) shapes the stand-in: memory, map style", async () => {
  const small = rehearse({ fake: { maxMemory: 60 } });
  assert.equal((await small.editor.status()).memory.max, 60);
  const platformer = rehearse({ fake: { mapStyle: "platformer" } });
  assert.equal((await platformer.editor.status()).mapStyle, "platformer");
  assert.equal((await platformer.place("jump crystal", "V", "r0c0")).ok, true);
  const topDown = await rehearse().place("jump crystal", "V", "r0c0");
  assert.equal(topDown.ok, false);
  assert.match(topDown.detail, /Jump Crystal only exists in platformer maps/);
});
test("each rehearsal has its own map", async () => {
  const a = rehearse();
  const b = rehearse();
  await a.place("trigger", "T", "r0c0");
  assert.equal((await devicesOf(a)).length, 1);
  assert.deepEqual(await devicesOf(b), []);
});
test("quiet: true turns the progress lines off (the option the SDK's own tests pass)", () => {
  assert.equal(GkcMap.rehearse({ quiet: true }).runner.verbose, false);
  assert.equal(GkcMap.dryRun({ quiet: true }).runner.verbose, false);
});
test("verbose: false turns the progress lines off", () => {
  assert.equal(GkcMap.rehearse({ verbose: false }).runner.verbose, false);
  assert.equal(GkcMap.rehearse().runner.verbose, true);
});
test("close() on an offline map is fine", async () => {
  await rehearse().close();
  await GkcMap.dryRun({ verbose: false }).close();
});

// ================================================================== verbs
group("GkcMap: verbs (rehearsal)");
test("place(type, name, at, options)", async () => {
  const map = rehearse();
  const r = await map.place("trigger", "Gate", "world 16000,16100", { "Trigger Delay": 2, "Visible In-Game": "No" });
  assert.equal(r.ok, true, r.detail);
  const d = await deviceNamed(map, "Gate");
  assert.deepEqual([d.type, d.x, d.y, d.options.triggerDelay, d.options.visibleInGame], ["trigger", 16000, 16100, 2, false]);
  assert.equal(r.id, d.id);
});
test("place takes a position as text or as an object: a grid cell, pixels, map coordinates", async () => {
  const map = rehearse();
  const cam = await map.editor.camera();
  const world = (p) => [Math.round(cam.x + p.x / cam.zoom), Math.round(cam.y + p.y / cam.zoom)];
  assert.equal((await map.place("trigger", "A", { row: 1, col: 2 })).ok, true);
  assert.equal((await map.place("trigger", "B", { x: 300, y: 310 })).ok, true);
  assert.equal((await map.place("trigger", "C", { world: [16000, 16000] })).ok, true);
  assert.equal((await map.place("trigger", "D", "r1c3")).ok, true);
  const at = async (name) => {
    const d = await deviceNamed(map, name);
    return [d.x, d.y];
  };
  assert.deepEqual(await at("A"), world(map.layout.grid(1, 2)));
  assert.deepEqual(await at("B"), world({ x: 300, y: 310 }));
  assert.deepEqual(await at("C"), [16000, 16000]);
  assert.deepEqual(await at("D"), world(map.layout.grid(1, 3)));
});
test("place without a name places an unnamed device", async () => {
  const map = rehearse();
  const r = await map.place("trigger", undefined, "r0c0");
  assert.equal(r.ok, true, r.detail);
  const all = await devicesOf(map);
  assert.deepEqual(all.map((d) => [d.type, d.name]), [["trigger", ""]]);
});
test("place(type, position): the position is where it goes, not also its name", async () => {
  const map = rehearse();
  const r = await map.place("trigger", "r0c0");
  assert.equal(r.ok, true, r.detail);
  const [d] = await devicesOf(map);
  assert.equal(d.name, "", `the device was named "${d.name}"`);
});
test("place(type, position) reads the position however it is written: pixels, map coordinates, an object", async () => {
  const map = rehearse();
  for (const position of ["300,310", "world 16000,16100", { row: 1, col: 2 }, { world: [16200, 16000] }]) {
    const r = await map.place("trigger", position);
    assert.equal(r.ok, true, `${JSON.stringify(position)}: ${r.detail}`);
  }
  const all = await devicesOf(map);
  assert.deepEqual(all.map((d) => d.name), ["", "", "", ""]);
  assert.deepEqual(all.filter((d) => d.x === 16000 && d.y === 16100).length, 1, "world 16000,16100 is where the second one went");
  const named = await map.place("trigger", "r5c5", "r2c2");
  assert.equal(named.ok, true, named.detail);
  assert.ok(await deviceNamed(map, "r5c5"), "with a third argument the second one is the name, whatever it looks like");
});
test("place with a name but no position fails with advice, and places nothing", async () => {
  const map = rehearse();
  const r = await map.place("trigger", "Gate");
  assert.equal(r.ok, false);
  assert.match(r.detail, /position/);
  assert.deepEqual(await devicesOf(map), []);
});
test("property(name, value, { at, type, scope }) infers the type from the value", async () => {
  const map = rehearse();
  assert.equal((await map.property("score", 5, { at: "r0c0" })).ok, true);
  assert.equal((await map.property("title", "hello", { at: "r0c1" })).ok, true);
  assert.equal((await map.property("won", false, { at: "r0c2", scope: "team" })).ok, true);
  assert.equal((await map.property("typed", "7", { at: "r0c3", type: "Number" })).ok, true);
  const o = async (name) => (await deviceNamed(map, name)).options;
  assert.deepEqual([(await o("score")).valueType, (await o("score")).defaultValueNumber, (await o("score")).propertyType], ["number", 5, "global"]);
  assert.deepEqual([(await o("title")).valueType, (await o("title")).defaultValueText], ["string", "hello"]);
  assert.deepEqual([(await o("won")).valueType, (await o("won")).defaultValueBoolean, (await o("won")).propertyType], ["boolean", false, "team"]);
  assert.deepEqual([(await o("typed")).valueType, (await o("typed")).defaultValueNumber], ["number", 7]);
  assert.equal((await o("score")).propertyName, "score");
});
test("button(name, channel, at) and trigger(name, channel, at)", async () => {
  const map = rehearse();
  const b = await map.button("Go", "start", "r0c0");
  const t = await map.trigger("Gate", "start", "r0c1");
  assert.equal(b.ok && t.ok, true, `${b.detail} / ${t.detail}`);
  assert.equal((await deviceNamed(map, "Go")).options.channel, "start");
  assert.equal((await deviceNamed(map, "Gate")).options.triggerWhenReceivingOnChannel, "start");
  assert.equal((await deviceNamed(map, "Go")).type, "button");
  assert.equal((await deviceNamed(map, "Gate")).type, "trigger");
});
test("text(content, at) places a Text device; the same text again finds it", async () => {
  const map = rehearse();
  const first = await map.text("Hello", "r0c0");
  assert.equal(first.ok, true, first.detail);
  const again = await map.text("Hello");
  assert.equal(again.ok, true, again.detail);
  assert.equal(again.id, first.id);
  const texts = (await devicesOf(map)).filter((d) => d.type === "textBillboard");
  assert.deepEqual(texts.map((d) => d.options.text), ["Hello"]);
});
test("option(name, label, value) and options(name, changes)", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  assert.equal((await map.option("Gate", "Trigger Delay", 2)).ok, true);
  assert.equal((await map.options("Gate", { "Max Triggers": 3, "Visible In-Game": false })).ok, true);
  const o = (await deviceNamed(map, "Gate")).options;
  assert.deepEqual([o.triggerDelay, o.maxTriggers, o.visibleInGame], [2, 3, false]);
});
test("option(…, at) reaches an unnamed device by where it is; read(position) reads it", async () => {
  const map = rehearse();
  await map.place("trigger", undefined, "r0c0");
  const set = await map.option(undefined, "Trigger Delay", 2, "r0c0");
  assert.equal(set.ok, true, set.detail);
  assert.equal((await devicesOf(map))[0].options.triggerDelay, 2);
  const read = await map.read({ row: 0, col: 0 });
  assert.equal(read.ok, true, read.detail);
  assert.equal(read.panel.type, "Trigger");
  assert.equal(read.panel.options["Trigger Delay"], "2");
});
test('options("map", …) sets the map\'s own options', async () => {
  const map = rehearse();
  const r = await map.options("map", { "Game Clock": "Count Down", "Countdown Duration": 5 });
  assert.equal(r.ok, true, r.detail);
  const o = await map.editor.mapOptions();
  assert.deepEqual([o.gameClockMode, o.countdownTimeMinutes], ["Count Down", 5]);
});
test("wire(from, to, { out, in }) and unwire(from, to)", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  const w = await map.wire("Go", "Gate", { out: "Button pressed", in: "Deactivate trigger" });
  assert.equal(w.ok, true, w.detail);
  assert.equal(w.detail, "Button pressed → Deactivate trigger");
  const [wire] = await map.editor.wires();
  assert.deepEqual([wire.startConnection, wire.endConnection], ["pressed", "deactivate"]);
  assert.equal((await map.unwire("Go", "Gate")).ok, true);
  assert.deepEqual(await map.editor.wires(), []);
});
test("wire(from, to) with no connections named uses the main ones", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  assert.equal((await map.wire("Go", "Gate")).ok, true);
  const [wire] = await map.editor.wires();
  assert.deepEqual([wire.startConnection, wire.endConnection], ["pressed", "trigger"]);
});
test("remove(name)", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const r = await map.remove("Gate");
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(await devicesOf(map), []);
});
test("blocks(name, program) replaces; { append: true } or { clear: false } adds", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const a = await map.blocks("Gate", "set A = 1");
  const b = await map.blocks("Gate", "set B = 2", { append: true });
  const c = await map.blocks("Gate", "set C = 3", { clear: false });
  const d = await map.blocks("Gate", "set D = 4");
  assert.deepEqual([a.ok, b.ok, c.ok, d.ok], [true, true, true, true]);
  assert.deepEqual([a.blocksAfter, b.blocksAfter, c.blocksAfter, d.blocksAfter], [2, 4, 6, 2]);
  assert.equal((await map.editor.grids()).length, 1);
});
test("blocks(…, { on }) picks the channel's block code; { when } picks an event by its name", async () => {
  const map = rehearse();
  await map.text("Sign", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  assert.equal((await map.blocks("Sign", 'text = "a"', { on: "go" })).ok, true);
  assert.equal((await map.blocks("Sign", 'text = "b"', { when: "On wire pulse" })).ok, true);
  assert.equal((await map.blocks("Gate", "set A = 1", { when: "triggered" })).ok, true);
  assert.equal((await map.blocks("Gate", "set A = 2", { when: "When triggered" })).ok, true);
  const grids = (await map.editor.grids()).map((g) => `${g.triggerType}:${g.triggerValue}`).sort();
  assert.deepEqual(grids, ["WHEN_TRIGGERED:", "channel_radio:go", "wire:"]);
});
test("blocks reads its program with the map's property types (text + text joins)", async () => {
  const map = rehearse();
  await map.property("title", "a", { at: "r0c0" });
  await map.place("trigger", "Gate", "r0c1");
  const r = await map.blocks("Gate", 'property title = {title} + "!"');
  assert.equal(r.ok, true, r.detail);
  const built = describeWorkspace((await map.editor.grids())[0].json);
  assert.ok(built.types.text_join, show(built.types));
});
test("read(name) returns the device as the editor shows it", async () => {
  const map = rehearse();
  await map.button("Go", "start", "r0c0");
  const r = await map.read("Go");
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual([r.panel.type, r.panel.name], ["Button", "Go"]);
  assert.equal(r.panel.options["When button pressed, transmit on"], "start");
});
test("wait(ms) waits about that long", async () => {
  const map = rehearse();
  const t0 = Date.now();
  const r = await map.wait(40);
  assert.equal(r.ok, true);
  assert.ok(Date.now() - t0 >= 35, `waited ${Date.now() - t0} ms`);
});
test("screenshot() is not done in a rehearsal, and says so", async () => {
  const r = await rehearse().screenshot("after");
  assert.equal(r.ok, true);
  assert.equal(r.detail, "not done in a rehearsal");
});
test("act(action) runs a raw action; an unknown kind is a failed result that names it", async () => {
  const map = rehearse();
  const ok = await map.act({ kind: "place", deviceType: "Trigger", name: "T", at: "r0c0" });
  assert.equal(ok.ok, true, ok.detail);
  const bad = await map.act({ kind: "bogus" });
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /bogus/);
});
test("every verb's result is recorded, in order, for the report", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.button("Go", "start");
  await map.trigger("Gate", "start", "r0c1");
  await map.wire("Go", "Gate", { in: "Trigger" });
  await map.option("Gate", "No Such Option", 1);
  const report = map.report();
  assert.deepEqual([report.total, report.ok, report.failed.length, report.skipped], [5, 4, 1, 0]);
  assert.deepEqual(report.results.map((r) => r.action.split(" ")[0]), ["place", "button", "trigger", "wire", "option"]);
});
test("a verb with a mistake changes nothing on the map", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const before = JSON.stringify(await devicesOf(map));
  const sent = map.editor.bridge.log.length;
  for (const r of [await map.option("Gate", "Trigger Delay", "abc"), await map.options("Gate", { "Trigger Delay": 2, Bogus: 1 }), await map.wire("Gate", "Gate", { in: "Nope" }), await map.place("triger", "X", "r1c1")]) {
    assert.equal(r.ok, false);
    assert.ok(r.detail && r.detail.length > 10);
  }
  assert.equal(JSON.stringify(await devicesOf(map)), before);
  assert.equal(map.editor.bridge.log.length, sent);
});

group("GkcMap: scripts, single lines, specs");
test("do(line) runs one command line", async () => {
  const map = rehearse();
  assert.equal((await map.do('place trigger "Gate" at r0c0 { Trigger Delay = 2 }')).ok, true);
  assert.equal((await map.do('trigger "Gate" receives go')).ok, true);
  const o = (await deviceNamed(map, "Gate")).options;
  assert.deepEqual([o.triggerDelay, o.triggerWhenReceivingOnChannel], [2, "go"]);
});
test("do() with a blank line or a comment does nothing", async () => {
  const map = rehearse();
  assert.equal(await map.do("   "), null);
  assert.equal(await map.do(""), null);
  const comment = await map.do("# just a remark");
  assert.ok(comment === null || comment.ok === true);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("run(script) checks the script, runs it, and returns the report", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "Gate" at r0c0\ntrigger "Gate" receives go\nbutton "Go" transmits go at r0c1');
  assert.deepEqual([report.total, report.ok, report.failed.length], [3, 3, 0]);
  assert.equal((await devicesOf(map)).length, 2);
});
test("run(script) with a mistake runs nothing; { force: true } runs what it can", async () => {
  const src = 'place trigger "Gate" at r0c0\ntrigger "Gate" receives go\nbutton "Go" transmits go at r0c1\noption "Gate" "Bogus" = 1';
  const map = rehearse();
  const refused = await map.run(src);
  assert.equal(refused.ok, 0);
  assert.deepEqual(await devicesOf(map), []);
  const forced = await rehearse().run(src, { force: true });
  assert.deepEqual([forced.ok, forced.failed.length], [3, 1]);
});
test("check(script) returns { errors, warnings, memory } and touches nothing", async () => {
  const map = rehearse();
  const v = await map.check('place trigger "Gate" at r0c0\ntrigger "Gate" receives go\noption "Gate" "Bogus" = 1');
  assert.deepEqual(Object.keys(v).sort(), ["errors", "memory", "warnings"]);
  assert.equal(v.errors.length, 1, show(v.errors));
  assert.match(v.errors[0], /\[line 3\].*Trigger has no option "Bogus"/);
  assert.equal(v.warnings.length, 1, show(v.warnings));
  assert.match(v.warnings[0], /receives "go" but nothing in this script transmits it/);
  assert.equal(v.memory, 40);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("check works on a dry-run map too (no editor needed)", async () => {
  const v = await GkcMap.dryRun({ verbose: false }).check('place trigger "Gate" at r0c0\ntrigger "Gate" receives go\nbutton "Go" transmits go at r0c1');
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
});
test("a mistake in the text itself reaches the caller as a rejected promise, never as a synchronous throw", async () => {
  // run() already rejects; a caller who writes map.do(line).catch(...) should get the same from the other verbs.
  const calls = {
    run: (map) => map.run("frobnicate the map"),
    do: (map) => map.do("frobnicate the map"),
    check: (map) => map.check("frobnicate the map"),
    blocks: (map) => map.blocks("Gate", "set A = "),
    runSpec: (map) => map.runSpec({}),
  };
  const threwAtOnce = [];
  for (const [name, call] of Object.entries(calls)) {
    let promise = null;
    try {
      promise = call(rehearse());
    } catch {
      threwAtOnce.push(name);
      continue;
    }
    const err = await errorOf(() => promise);
    assert.ok(err instanceof Error, name);
  }
  assert.deepEqual(threwAtOnce, []);
});
test("a verb that was given nothing, or the wrong kind of thing, rejects with what to write — in words", async () => {
  const calls = {
    run: (map) => map.run(),
    check: (map) => map.check(42),
    do: (map) => map.do(),
    blocks: (map) => map.blocks("Gate"),
    press: (map) => map.press(),
    shown: (map) => map.shown(),
    wait: (map) => map.wait("soon"),
  };
  for (const [name, call] of Object.entries(calls)) {
    const map = rehearse();
    let promise = null;
    assert.doesNotThrow(() => {
      promise = call(map);
    }, name);
    const err = await errorOf(() => promise);
    assert.match(err.message, new RegExp(`^${name}\\(\\) needs .*, for example map\\.${name}\\(`), name);
    assert.ok(!/undefined|NaN|is not a function|Cannot read/.test(err.message), `${name}: ${err.message}`);
    assert.equal(map.editor.bridge.log.length, 0, `${name} sent something`);
  }
});
test("a forgotten block program is a mistake, not an empty program: the device keeps its block code", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.blocks("Gate", "set A = 1");
  const before = JSON.stringify(await map.editor.grids());
  await errorOf(() => map.blocks("Gate"));
  assert.equal(JSON.stringify(await map.editor.grids()), before);
});
test("null where a verb takes its extras is the same as leaving them out", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  const results = [await map.property("score", 1, null), await map.wire("Go", "Gate", null), await map.blocks("Gate", "set A = 1", null), await map.terrain("Grass", null), await map.clearTerrain(null)];
  for (const r of results) assert.equal(typeof r.ok, "boolean", "a result, not a rejected promise");
  assert.deepEqual(results.slice(1, 3).map((r) => r.ok), [true, true]);
});
test("the mistakes in the text are explained: unknown command, unfinished expression, too many blocks", async () => {
  const map = rehearse();
  assert.match((await errorOf(() => map.run("frobnicate the map"))).message, /Line 1: Unknown command: "frobnicate the map"/);
  assert.match((await errorOf(() => map.do("frobnicate the map"))).message, /Unknown command: "frobnicate the map"/);
  assert.match((await errorOf(() => map.blocks("Gate", "set A = "))).message, /Expression is incomplete/);
  const big = Array.from({ length: 40 }, (_, i) => `set V${i} = ${i}`).join("\n");
  assert.match((await errorOf(() => map.blocks("Gate", big))).message, /Program needs 80 blocks; Gimkit allows 75 per block code/);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("runSpec(spec) builds a map from JSON", async () => {
  const spec = JSON.parse(fs.readFileSync(fromRoot("examples", "counter.map.json"), "utf8"));
  const map = rehearse();
  const report = await map.runSpec(spec);
  assert.equal(report.failed.length, 0, show(report.failed));
  const all = await devicesOf(map);
  assert.deepEqual(all.map((d) => d.type).sort(), ["button", "property", "textBillboard", "trigger"]);
  assert.equal((await deviceNamed(map, "Click Me")).options.channel, "clicked");
  assert.equal((await deviceNamed(map, "Count")).options.triggerWhenReceivingOnChannel, "clicked");
  assert.equal((await map.editor.grids()).length, 1);
  assert.deepEqual([map.layout.originX, map.layout.originY, map.layout.gapX, map.layout.gapY], [120, 120, 110, 80], "the spec's layout is used");
});
test("runSpec twice changes nothing the second time", async () => {
  const spec = JSON.parse(fs.readFileSync(fromRoot("examples", "counter.map.json"), "utf8"));
  const map = rehearse();
  await map.runSpec(spec);
  const sent = map.editor.bridge.log.length;
  const again = await map.runSpec(spec);
  assert.equal(again.failed.length, 0, show(again.failed));
  assert.equal(map.editor.bridge.log.length, sent);
});
test("the other example spec rehearses cleanly as well", async () => {
  const spec = JSON.parse(fs.readFileSync(fromRoot("examples", "welcome.map.json"), "utf8"));
  const report = await rehearse().runSpec(spec);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.ok(report.ok > 0);
});
test("runSpec with an invalid spec says what is wrong and what a spec looks like", async () => {
  const map = rehearse();
  const err = await errorOf(async () => map.runSpec({}));
  assert.match(err.message, /^Invalid map spec:\n - devices: missing/);
  assert.match(err.message, /"devices": \[/);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("report() returns the report of everything so far", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const report = map.report();
  assert.deepEqual([report.total, report.ok, report.rehearsal, report.mode], [1, 1, true, "direct"]);
  assert.equal(report.devices.length, 1);
});
test("GkcMap.simulate(script) plays the map offline", () => {
  const src = 'property n = 0\nbutton "B" transmits go\ntrigger "T" receives go\nblocks "T" { property n = {n} + 1 }';
  const sim = GkcMap.simulate(src, { press: ["B", "B"] });
  assert.ok(sim instanceof GkcSim);
  assert.equal(sim.get("n"), 2);
  const fromActions = GkcMap.simulate(parseScript(src), { press: ["B"] });
  assert.equal(fromActions.get("n"), 1);
});
test("the examples run in a rehearsal without a failure", async () => {
  for (const file of ["hello.gkc", "welcome.gkc", "xor-nn.gkc"]) {
    const report = await rehearse().run(fs.readFileSync(fromRoot("examples", file), "utf8"));
    assert.equal(report.failed.length, 0, `${file}: ${show(report.failed)}`);
    assert.equal(report.skipped, 0, file);
    assert.ok(report.ok > 0, file);
  }
});

// ================================================================== session helpers
group("session: is this the same map?");
const HOST = "https://www.gimkit.com/host";
test("the same map id is the same map, whatever else the address carries", () => {
  assert.equal(sameMap(`${HOST}?id=abc`, `${HOST}?id=abc`), true);
  assert.equal(sameMap(`${HOST}?id=abc`, `${HOST}?id=abc#section`), true);
  assert.equal(sameMap(`${HOST}?foo=1&id=abc`, `${HOST}?id=abc&bar=2`), true);
  assert.equal(sameMap(`${HOST}?id=abc`, "https://www.gimkit.com/edit?id=abc"), true);
});
test("different ids are different maps", () => {
  assert.equal(sameMap(`${HOST}?id=abc`, `${HOST}?id=abd`), false);
  assert.equal(sameMap(`${HOST}?id=abc`, `${HOST}?id=ABC`), false, "ids are case-sensitive");
});
test("an address with an id and one without are not the same map", () => {
  assert.equal(sameMap(`${HOST}?id=abc`, HOST), false);
  assert.equal(sameMap(`${HOST}?id=abc`, "https://www.gimkit.com/creative"), false);
});
test("without ids, the same address (ignoring ? and #) is the same", () => {
  assert.equal(sameMap("https://www.gimkit.com/creative", "https://www.gimkit.com/creative?x=1"), true);
  assert.equal(sameMap("https://www.gimkit.com/creative#top", "https://www.gimkit.com/creative"), true);
  assert.equal(sameMap("https://www.gimkit.com/creative", "https://www.gimkit.com/join"), false);
});
test("nothing is not a map", () => {
  assert.equal(sameMap(null, `${HOST}?id=abc`), false);
  assert.equal(sameMap(`${HOST}?id=abc`, undefined), false);
  assert.equal(sameMap("", ""), false);
  assert.equal(sameMap(null, null), false);
});

group("session: how long to wait for the editor");
const TEN_MINUTES = 10 * 60 * 1000;
test("ten minutes unless GKC_EDITOR_TIMEOUT_MS says otherwise", async () => {
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: undefined }, () => assert.equal(editorTimeoutMs(), TEN_MINUTES));
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: "5000" }, () => assert.equal(editorTimeoutMs(), 5000));
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: " 12 " }, () => assert.equal(editorTimeoutMs(), 12));
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: "1e3" }, () => assert.equal(editorTimeoutMs(), 1000));
});
test("0 is a real setting: do not wait at all", async () => {
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: "0" }, () => assert.equal(editorTimeoutMs(), 0));
});
test("a setting that is not a usable number falls back to ten minutes", async () => {
  for (const bad of ["", "abc", "-1", "Infinity", "NaN", "10 minutes"]) {
    await withEnv({ GKC_EDITOR_TIMEOUT_MS: bad }, () => assert.equal(editorTimeoutMs(), TEN_MINUTES, JSON.stringify(bad)));
  }
});
test("the setting is read when asked, not once at start-up", async () => {
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: "100" }, () => assert.equal(editorTimeoutMs(), 100));
  await withEnv({ GKC_EDITOR_TIMEOUT_MS: "200" }, () => assert.equal(editorTimeoutMs(), 200));
});

group("session: a new session opens nothing");
test("new GkcSession() only notes what was asked for", async () => {
  await withEnv({ GKC_MAP: undefined, GKC_HOST_URL: undefined, GKC_EDITOR_TIMEOUT_MS: undefined }, () => {
    const s = new GkcSession();
    assert.deepEqual([s.mapName, s.hostUrl, s.auto, s.editorTimeoutMs, s.mode], [null, null, true, TEN_MINUTES, "direct"]);
    assert.deepEqual([s.page, s.editor, s.browser, s.context, s.attached], [null, null, null, null, false]);
  });
});
test("the options are kept: map, hostUrl, auto, editorTimeoutMs, mode", () => {
  const s = new GkcSession({ map: "My Map", hostUrl: `${HOST}?id=abc`, auto: false, editorTimeoutMs: 5, mode: "ui" });
  assert.deepEqual([s.mapName, s.hostUrl, s.auto, s.editorTimeoutMs, s.mode], ["My Map", `${HOST}?id=abc`, false, 5, "ui"]);
});
test("GKC_MAP, GKC_HOST_URL and GKC_EDITOR_TIMEOUT_MS are the defaults; options win over them", async () => {
  await withEnv({ GKC_MAP: "Env Map", GKC_HOST_URL: `${HOST}?id=env`, GKC_EDITOR_TIMEOUT_MS: "1234" }, () => {
    const fromEnv = new GkcSession();
    assert.deepEqual([fromEnv.mapName, fromEnv.hostUrl, fromEnv.editorTimeoutMs], ["Env Map", `${HOST}?id=env`, 1234]);
    const given = new GkcSession({ map: "Given", hostUrl: `${HOST}?id=given`, editorTimeoutMs: 9 });
    assert.deepEqual([given.mapName, given.hostUrl, given.editorTimeoutMs], ["Given", `${HOST}?id=given`, 9]);
  });
});
test("closing a session that never opened is fine", async () => {
  await new GkcSession().close();
});

// ================================================================== terrain and test games
group("GkcMap: terrain (rehearsal)");
const tilesOn = async (map) => (await map.editor.terrain()).map((t) => `${t.layer}:${t.x},${t.y}:${t.terrain}${t.wall ? ":wall" : ""}`).sort();
test("terrain(name, { x, y }) paints one tile on layer 3", async () => {
  const map = rehearse();
  const r = await map.terrain("Grass", { x: 240, y: 240 });
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.detail, "1 tile(s) placed");
  assert.deepEqual(await tilesOn(map), ["3:240,240:Grass"]);
});
test("terrain(name, { x, y, x2, y2, wall, layer }) paints a box of walls on that layer", async () => {
  const map = rehearse();
  const r = await map.terrain("Boardwalk", { x: 240, y: 240, x2: 242, y2: 241, wall: true, layer: 2 });
  assert.equal(r.ok, true, r.detail);
  const tiles = await map.editor.terrain();
  assert.equal(tiles.length, 6);
  assert.ok(tiles.every((t) => t.layer === 2 && t.wall && t.terrain === "Boardwalk"), show(tiles));
  assert.equal((await map.editor.status()).memory.used, 18);
});
test("terrain() again changes nothing and says so", async () => {
  const map = rehearse();
  await map.terrain("Grass", { x: 1, y: 1, x2: 3, y2: 1 });
  const sent = map.editor.bridge.log.length;
  const again = await map.terrain("Grass", { x: 1, y: 1, x2: 3, y2: 1 });
  assert.equal(again.ok, true);
  assert.equal(again.detail, "already there");
  assert.equal(map.editor.bridge.log.length, sent);
});
test("clearTerrain({ x, y, x2, y2, layer }) removes one layer, or every layer when none is given", async () => {
  const map = rehearse();
  await map.terrain("Grass", { x: 1, y: 1, x2: 2, y2: 1 });
  await map.terrain("Boardwalk", { x: 1, y: 1, layer: 4 });
  const one = await map.clearTerrain({ x: 1, y: 1, layer: 4 });
  assert.equal(one.detail, "1 tile(s) removed");
  assert.deepEqual(await tilesOn(map), ["3:1,1:Grass", "3:2,1:Grass"]);
  const all = await map.clearTerrain({ x: 1, y: 1, x2: 2, y2: 1 });
  assert.equal(all.detail, "2 tile(s) removed");
  assert.deepEqual(await tilesOn(map), []);
  assert.equal((await map.clearTerrain({ x: 1, y: 1 })).detail, "no tiles there");
});
test("a terrain mistake is a failed result with a message, not a throw, and nothing is sent", async () => {
  const map = rehearse();
  const cases = [
    [() => map.terrain("Nope", { x: 1, y: 1 }), /"Nope" is not a Gimkit terrain/],
    [() => map.terrain("Gras", { x: 1, y: 1 }), /did you mean "Grass"/],
    [() => map.terrain("Grass", { x: 10.5, y: 10 }), /whole tile numbers/],
    [() => map.terrain("Grass", { x: 1, y: 1, layer: 9 }), /layer 9 does not exist — terrain layers are 1 \(bottom\) to 5 \(top\)/],
    [() => map.terrain("Grass", { x: -1, y: 1 }), /tile numbers start at 0/],
    [() => map.terrain("Grass", { x: 0, y: 0, x2: 99, y2: 99 }), /10000 tiles in one command — the limit is 4000/],
    [() => map.terrain("Grass", { x: 600, y: 1 }), /outside the map/],
  ];
  for (const [call, message] of cases) {
    const r = await call();
    assert.equal(r.ok, false, String(message));
    assert.match(r.detail, message);
  }
  assert.equal(map.editor.bridge.log.length, 0);
});
test("a terrain mistake is told in words: no raw JSON and no \"undefined\" in the message", async () => {
  const map = rehearse();
  const details = [(await map.terrain("Nope", { x: 1, y: 1 })).detail, (await map.terrain("Grass")).detail, (await map.clearTerrain()).detail];
  const unreadable = details.filter((d) => /"kind":/.test(d) || /undefined/.test(d));
  assert.deepEqual(unreadable, []);
});
test("terrain works in a script next to devices, and a dry run plans it without a map", async () => {
  const map = rehearse();
  const report = await map.run('terrain "Grass" 240,240 to 243,240\nplace trigger "T" at r0c0\nterrain clear 243,240');
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal((await map.editor.terrain()).length, 3);
  assert.equal((await devicesOf(map)).length, 1);
  const dry = GkcMap.dryRun({ verbose: false });
  const planned = await dry.terrain("Grass", { x: 1, y: 1, x2: 4, y2: 1 });
  assert.equal(planned.ok, true);
  assert.match(planned.steps[0], /^PLACE_TERRAIN × 4/);
});
test("the click driver cannot paint terrain and says what to do instead", async () => {
  const ui = GkcMap.dryRun({ verbose: false, mode: "ui" });
  const { errors } = await ui.check('terrain "Grass" 240,240');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"terrain" needs the direct driver — run without --ui/);
});

group("GkcMap: a test game (rehearsal)");
/** A map with a button next to where the player starts, one far away, and a text. */
async function gameMap() {
  const map = rehearse();
  await map.button("Go", "go", "world 16000,16040");
  await map.button("Far", "go", "world 1000,1000");
  await map.text("Sign", "world 16000,16200");
  return map;
}
test("startGame() starts a test game; endGame() ends it and the map can be edited again", async () => {
  const map = await gameMap();
  const started = await map.startGame();
  assert.equal(started.phase, "game");
  assert.deepEqual(map.editor.bridge.log.at(-1), { type: "START_GAME", payload: { ownerAsSpectator: false, modeType: "liveGame" } });
  const ended = await map.endGame();
  assert.equal(ended.phase, "preGame");
  assert.deepEqual(map.editor.bridge.log.slice(-2).map((m) => m.type), ["END_GAME", "RESTORE_MAP_EARLIER"]);
  const r = await map.place("trigger", "After", "r0c0");
  assert.equal(r.ok, true, r.detail);
});
test("endGame() when no game runs does nothing; startGame() twice says the map is already in a game", async () => {
  const map = await gameMap();
  const sent = map.editor.bridge.log.length;
  assert.equal((await map.endGame()).phase, "preGame");
  assert.equal(map.editor.bridge.log.length, sent);
  await map.startGame();
  const err = await errorOf(() => map.startGame());
  assert.match(err.message, /Cannot start: the map is in "game" mode/);
});
test("while a game runs every edit fails with what to do, and nothing is sent", async () => {
  const map = await gameMap();
  await map.startGame();
  const sent = map.editor.bridge.log.length;
  const report = await map.run('place trigger "T" at r0c0\nterrain "Grass" 1,1\nremove "Go"');
  assert.equal(report.failed.length, 3);
  for (const f of report.failed) assert.match(f.detail, /The map is in "game" mode — end the game \(and restore the map\) before editing/);
  assert.ok(report.results.every((r) => r.attempts === 1), "a refusal is not retried");
  assert.equal(map.editor.bridge.log.length, sent);
  await map.endGame();
  assert.equal((await devicesOf(map)).length, 3, "the map is as it was");
});
test("press(name) presses a Button the player stands next to", async () => {
  const map = await gameMap();
  await map.startGame();
  const r = await map.press("Go");
  assert.deepEqual(r, { pressed: true, distance: 40 });
  const go = await deviceNamed(map, "Go");
  assert.deepEqual(map.editor.bridge.log.at(-1), { type: "MESSAGE_FOR_DEVICE", payload: { key: "interacted", deviceId: go.id } });
  assert.deepEqual(await map.press("go"), { pressed: true, distance: 40 }, "the name is found whatever its capitals");
});
test("press() of a button that is too far away explains the Radius rule", async () => {
  const map = await gameMap();
  await map.startGame();
  const err = await errorOf(() => map.press("Far"));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /away from the button "Far" at \(1000, 1000\); a press only counts within its Radius \(100\)/);
});
test("press() before the game started, of something that is not a Button, or of nothing: each says which", async () => {
  const map = await gameMap();
  assert.match((await errorOf(() => map.press("Go"))).message, /no game is running .* start one first/);
  await map.startGame();
  assert.match((await errorOf(() => map.press("Sign"))).message, /No Button named "Sign" on the map/);
  assert.match((await errorOf(() => map.press("Nobody"))).message, /No Button named "Nobody" on the map/);
});
test("shown(name) gives what the device shows in the game", async () => {
  const map = await gameMap();
  await map.startGame();
  assert.deepEqual(await map.shown("Sign"), {}, "the stand-in runs no game logic, so it shows nothing");
  map.editor.bridge._states = () => ({ properties: { GLOBAL_text: "Score: 3", GLOBAL_visible: true } });
  assert.deepEqual(await map.shown("Sign"), { text: "Score: 3", visible: true });
  assert.match((await errorOf(() => map.shown("Nobody"))).message, /No device named "Nobody" on the map/);
});
test("the game verbs need the direct driver: on a dry run each says so", async () => {
  const dry = GkcMap.dryRun({ verbose: false });
  for (const verb of ["press", "shown"]) {
    const err = await errorOf(() => dry[verb]("Go"));
    assert.match(err.message, new RegExp(`${verb}\\(\\) needs the direct driver on a live map .* or a rehearsal`));
  }
  for (const verb of ["startGame", "endGame"]) {
    const err = await errorOf(async () => dry[verb]());
    assert.match(err.message, new RegExp(`${verb}\\(\\) needs the direct driver on a live map .* or a rehearsal`));
  }
});
test("startGame() and endGame() without the direct driver reject like press() and shown() do — no synchronous throw", () => {
  const dry = GkcMap.dryRun({ verbose: false });
  const threw = [];
  for (const verb of ["startGame", "endGame", "press", "shown"]) {
    try {
      const p = dry[verb]("x");
      p.catch(() => {});
    } catch {
      threw.push(verb);
    }
  }
  assert.deepEqual(threw, [], "map.startGame().catch(…) must be able to catch it");
});
