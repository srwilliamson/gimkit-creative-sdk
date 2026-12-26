/**
 * The direct driver, offline: DirectEditor against the in-memory FakeBridge, the
 * FakeBridge's own server rules (checked against the facts measured live), and every
 * action kind end to end through GkcMap.rehearse().
 *
 * Nothing here opens a browser. Tests that are expected to time out use a short timeout
 * so the whole file stays fast.
 */
import { group, test, assert, errorOf } from "./harness.mjs";
import { DirectEditor, DirectError, LOST_CONNECTION, newDeviceId, sameJson, resolveWireEnds, resolveBlockEvent } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { DirectRun, executeDirect, describeDirect, channelOptions, DIRECT_KINDS } from "../src/direct/actions.mjs";
import { GkcMap, GkcRunner, parseScript, parseProgram, compileBlocks } from "../src/index.mjs";
import { findDevice, loadCatalog } from "../src/catalog.mjs";
import { describeWorkspace } from "../src/blockjson.mjs";

// ------------------------------------------------------------------ helpers
/** A stand-in editor. `fast` gives a short timeout for tests that wait for something that never comes. */
function fresh(fakeOpts = {}, { fast = false, ...editorOpts } = {}) {
  const bridge = new FakeBridge(fakeOpts);
  const editor = new DirectEditor(bridge, { timeoutMs: fast ? 40 : 1500, pollMs: 1, ...editorOpts });
  return { bridge, editor };
}
const typesSent = (bridge, from = 0) => bridge.log.slice(from).map((m) => m.type);
const lastSent = (bridge, type) => [...bridge.log].reverse().find((m) => m.type === type);
/** Block JSON for a small program, as the SDK compiles it. */
const blockJson = (program) => compileBlocks(parseProgram(program)).json;
const piecesOf = (json) => describeWorkspace(json).pieces;

/** A rehearsal map (a whole GkcMap on a FakeBridge) that prints nothing. */
const rehearse = (opts = {}) => GkcMap.rehearse({ quiet: true, verbose: false, ...opts });
const devicesOf = (map) => map.editor.devices();
const deviceNamed = async (map, name) => (await devicesOf(map)).find((d) => d.name === name) || null;
const ofType = async (map, type) => (await devicesOf(map)).filter((d) => d.type === type);
const failures = (report) => JSON.stringify(report.failed);
/** Everything the stand-in server holds, as one comparable string. */
async function snapshot(editor) {
  const status = await editor.status();
  return JSON.stringify({ devices: await editor.devices(), wires: await editor.wires(), grids: await editor.grids(), memory: status.memory.used });
}
/** A second, independent session on the same map (what running `gkc run` again is). */
function runnerOn(bridge) {
  return new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), mode: "direct", rehearsal: true, verbose: false });
}

// ================================================================== DirectEditor
group("direct editor: ids and comparisons");
test("a new device id looks like the editor's own (21 characters)", () => {
  const id = newDeviceId();
  assert.match(id, /^[A-Za-z0-9_-]{21}$/);
  assert.notEqual(newDeviceId(), newDeviceId());
});
test("the same random numbers give the same id (so tests can pin ids)", () => {
  const seq = () => {
    let n = 0;
    return () => ((n += 7) % 64) / 64;
  };
  assert.equal(newDeviceId(seq()), newDeviceId(seq()));
  assert.equal(newDeviceId(() => 0).length, 21);
  assert.equal(new Set(newDeviceId(() => 0)).size, 1, "one random value → one repeated character");
});
test("sameJson ignores key order and undefined keys, but not array order", () => {
  assert.ok(sameJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }));
  assert.ok(sameJson({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(sameJson(null, undefined));
  assert.ok(!sameJson([1, 2], [2, 1]));
  assert.ok(!sameJson({ a: 1 }, { a: "1" }));
  assert.ok(!sameJson({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(!sameJson({ a: [1] }, { a: { 0: 1 } }));
});
test("DirectError carries extra details", () => {
  const e = new DirectError("boom", { timedOut: true });
  assert.ok(e instanceof Error);
  assert.equal(e.name, "DirectError");
  assert.equal(e.timedOut, true);
});

group("direct editor: placing devices");
test("placing sends ONE PLACE_DEVICE with the type's default options and returns the stored device", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 1000, y: 2000, name: "Gate" });
  assert.deepEqual(typesSent(bridge), ["PLACE_DEVICE"]);
  assert.equal(editor.sent, 1);
  const { payload } = bridge.log[0];
  assert.equal(payload.deviceTypeId, "trigger");
  assert.match(payload.id, /^[A-Za-z0-9_-]{21}$/);
  assert.equal(typeof payload.options, "string", "options travel as a JSON string");
  const sentOptions = JSON.parse(payload.options);
  assert.equal(sentOptions.visibleInGame, true);
  assert.equal(sentOptions.triggerWhenReceivingOnChannel, "");
  assert.deepEqual({ id: d.id, type: d.type, name: d.name, x: d.x, y: d.y }, { id: payload.id, type: "trigger", name: "Gate", x: 1000, y: 2000 });
  assert.equal(d.options.activeOnGameStart, true);
});
test("the device type can be written as its name, its id or an alias", async () => {
  const { editor } = fresh();
  for (const [i, type] of ["Text", "textBillboard", "label", "TEXT"].entries()) {
    const d = await editor.placeDevice(type, { x: 100 + i * 200, y: 100 });
    assert.equal(d.type, "textBillboard", type);
  }
});
test("positions are rounded to whole map pixels", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100.6, y: 200.4 });
  assert.deepEqual([bridge.log[0].payload.x, bridge.log[0].payload.y], [101, 200]);
  assert.deepEqual([d.x, d.y], [101, 200]);
});
test("given options override the defaults; an undefined value leaves the key out", async () => {
  const { editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 10, y: 10, options: { triggerDelay: 2, visibleInGame: false, team: undefined } });
  assert.equal(d.options.triggerDelay, 2);
  assert.equal(d.options.visibleInGame, false);
  assert.ok(!("team" in d.options));
});
test("a given id is used as the device id", async () => {
  const { editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 10, y: 10, id: "my-own-id-000000000001" });
  assert.equal(d.id, "my-own-id-000000000001");
});
test("placing without a position says so and sends nothing", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.placeDevice("trigger", {}));
  assert.match(err.message, /Trigger: needs a position/);
  assert.equal(bridge.log.length, 0);
});
test("an unknown device type names the near-miss", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.placeDevice("triggr", { x: 1, y: 1 }));
  assert.match(err.message, /Unknown device type "triggr"/);
  assert.match(err.message, /did you mean "Trigger"/);
  assert.equal(bridge.log.length, 0);
});
test("a position outside the map is refused before anything is sent", async () => {
  const { bridge, editor } = fresh();
  const world = (await editor.status()).world;
  for (const [x, y] of [[-5, 10], [10, -1], [world.width * 64 + 1, 10], [10, world.height * 64 + 1]]) {
    const err = await errorOf(() => editor.placeDevice("trigger", { x, y }));
    assert.match(err.message, /outside the map/, `${x},${y}`);
  }
  assert.equal(bridge.log.length, 0);
  await editor.placeDevice("trigger", { x: 0, y: 0 });
  await editor.placeDevice("trigger", { x: world.width * 64, y: world.height * 64 });
});
test("the per-type maximum is an error that says how many Gimkit allows", async () => {
  const { bridge, editor } = fresh();
  // Player Coordinates: one per map.
  await editor.placeDevice("playerPositionDetector", { x: 100, y: 100 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.placeDevice("playerPositionDetector", { x: 300, y: 100 }));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /Player Coordinates/);
  assert.match(err.message, /already has 1/);
  assert.match(err.message, /allows 1/);
  assert.equal(bridge.log.length, before, "the refused device is never sent");
  assert.equal((await editor.devices()).length, 1);
});
test("the per-type maximum of a larger type (16 Lifecycles) is enforced at the 17th", async () => {
  const { editor } = fresh();
  for (let i = 0; i < 16; i += 1) await editor.placeDevice("lifecycle", { x: 100 + i * 100, y: 100 });
  const err = await errorOf(() => editor.placeDevice("lifecycle", { x: 100, y: 500 }));
  assert.match(err.message, /already has 16/);
  assert.match(err.message, /allows 16/);
});
test("running out of map memory is an error with the numbers in it", async () => {
  const { bridge, editor } = fresh({ maxMemory: 100 });
  await editor.placeDevice("trigger", { x: 100, y: 100 }); // 40
  await editor.placeDevice("trigger", { x: 300, y: 100 }); // 80
  const before = bridge.log.length;
  const err = await errorOf(() => editor.placeDevice("trigger", { x: 500, y: 100 }));
  assert.match(err.message, /not enough map memory/);
  assert.match(err.message, /80 used \+ 40 needed > 100/);
  assert.equal(bridge.log.length, before);
  assert.equal((await editor.status()).memory.used, 80);
});
test("the first device of a type can cost more than the next ones (Zone: 300, then 200)", async () => {
  const { editor } = fresh();
  await editor.placeDevice("zone", { x: 1000, y: 1000 });
  assert.equal((await editor.status()).memory.used, 300);
  await editor.placeDevice("zone", { x: 3000, y: 1000 });
  assert.equal((await editor.status()).memory.used, 500);
});
test("a device that only exists in the other map style is refused", async () => {
  const top = fresh();
  const e1 = await errorOf(() => top.editor.placeDevice("Jump Crystal", { x: 1, y: 1 }));
  assert.match(e1.message, /Jump Crystal only exists in platformer maps \(this map is topDown\)/);
  assert.equal(top.bridge.log.length, 0);
  const plat = fresh({ mapStyle: "platformer" });
  assert.equal((await plat.editor.placeDevice("Jump Crystal", { x: 1, y: 1 })).type, "jumpGranter");
  const e2 = await errorOf(() => plat.editor.placeDevice("Ball", { x: 1, y: 1 }));
  assert.match(e2.message, /only exists in topDown maps/);
});

group("direct editor: changing and removing devices");
test("updateDevice changes only what is asked and keeps the rest", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, name: "T" });
  const r = await editor.updateDevice(d.id, { options: { triggerDelay: 3 } });
  assert.equal(r.changed, true);
  assert.equal(r.device.options.triggerDelay, 3);
  assert.equal(r.device.options.visibleInGame, true);
  assert.deepEqual([r.device.x, r.device.y, r.device.name], [100, 100, "T"]);
  const update = bridge.log[1];
  assert.equal(update.type, "PLACE_DEVICE", "an update is a PLACE_DEVICE with the same id");
  assert.equal(update.payload.id, d.id);
  assert.equal(update.payload.deviceTypeId, "trigger");
  assert.equal((await editor.devices()).length, 1);
});
test("updateDevice moves and renames", async () => {
  const { editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, name: "T" });
  const moved = await editor.updateDevice(d.id, { x: 250.4, y: 300 });
  assert.deepEqual([moved.device.x, moved.device.y, moved.device.name], [250, 300, "T"]);
  const renamed = await editor.updateDevice(d.id, { name: "Gate" });
  assert.equal(renamed.device.name, "Gate");
  assert.deepEqual([renamed.device.x, renamed.device.y], [250, 300]);
});
test("an update that changes nothing sends nothing", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, name: "T", options: { triggerDelay: 2 } });
  const before = bridge.log.length;
  const r = await editor.updateDevice(d.id, { options: { triggerDelay: 2 }, x: 100, y: 100, name: "T" });
  assert.equal(r.changed, false);
  assert.equal(bridge.log.length, before);
});
test("an undefined option value removes that option", async () => {
  const { editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, options: { maxTriggers: 3 } });
  const r = await editor.updateDevice(d.id, { options: { maxTriggers: undefined } });
  assert.equal(r.changed, true);
  assert.ok(!("maxTriggers" in r.device.options));
});
test("updating costs no extra memory", async () => {
  const { editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const used = (await editor.status()).memory.used;
  await editor.updateDevice(d.id, { options: { triggerDelay: 5 }, x: 500 });
  assert.equal((await editor.status()).memory.used, used);
});
test("updating or setting options on a device that is not there is an error", async () => {
  const { editor } = fresh();
  assert.match((await errorOf(() => editor.updateDevice("nope", { x: 1 }))).message, /No device with id nope/);
  assert.match((await errorOf(() => editor.setOptions("nope", { a: 1 }))).message, /No device with id nope/);
});
test("removeDevice removes it; removing it again does nothing", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const first = await editor.removeDevice(d.id);
  assert.equal(first.removed, true);
  assert.deepEqual(lastSent(bridge, "REMOVE_DEVICE").payload, { id: d.id });
  assert.equal(await editor.device(d.id), null);
  const before = bridge.log.length;
  assert.equal((await editor.removeDevice(d.id)).removed, false);
  assert.equal(bridge.log.length, before);
});
test("removeDevice says how many wires went with the device", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const c = await editor.placeDevice("counter", { x: 500, y: 100 });
  await editor.placeWire({ from: b.id, to: t.id });
  await editor.placeWire({ from: t.id, to: c.id });
  assert.equal((await editor.removeDevice(t.id)).wiresRemoved, 2);
  assert.equal((await editor.removeDevice(b.id)).wiresRemoved, 0);
});
test("removing a device takes its wires and block codes with it, and gives the memory back", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  await editor.placeWire({ from: b.id, to: t.id });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  await editor.setCodeGrid(t.id, grid.gridId, blockJson("broadcast x"));
  assert.equal((await editor.status()).memory.used, 50 + 40 + 10 + 500);
  await editor.removeDevice(t.id);
  assert.deepEqual(await editor.wires(), []);
  assert.deepEqual(await editor.grids(), []);
  assert.equal((await editor.status()).memory.used, 50);
  await editor.removeDevice(b.id);
  assert.equal((await editor.status()).memory.used, 0);
});

group("direct editor: options by label");
test("setOptions takes labels, keys, and labels written loosely", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  assert.deepEqual((await editor.setOptions(t.id, { "Trigger Delay": 2 })).values, { triggerDelay: 2 });
  assert.deepEqual((await editor.setOptions(t.id, { maxTriggers: 3 })).values, { maxTriggers: 3 });
  assert.deepEqual((await editor.setOptions(t.id, { "trigger  delay": "4" })).values, { triggerDelay: 4 });
  const now = (await editor.device(t.id)).options;
  assert.deepEqual([now.triggerDelay, now.maxTriggers], [4, 3]);
});
test("setOptions returns the stored values and says whether anything changed", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const r1 = await editor.setOptions(t.id, { "Allowed Team": "Team 1", "Visible In-Game": "No" });
  assert.equal(r1.changed, true);
  assert.deepEqual(r1.values, { team: "1", visibleInGame: false });
  assert.deepEqual(r1.warnings, []);
  const before = bridge.log.length;
  const r2 = await editor.setOptions(t.id, { "Allowed Team": "Team 1" });
  assert.equal(r2.changed, false);
  assert.equal(bridge.log.length, before, "nothing is sent when the value is already there");
  assert.equal((await editor.setOptions(t.id, {})).changed, false);
});
test("Yes / No / true / false all work for a yes-no choice", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  for (const [written, stored] of [["No", false], ["yes", true], [false, false], [true, true], ["off", false], ["On", true]]) {
    const r = await editor.setOptions(t.id, { "Visible In-Game": written });
    assert.equal(r.device.options.visibleInGame, stored, String(written));
  }
});
test("a choice can be written as its label or its stored value", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  assert.equal((await editor.setOptions(b.id, { "Interaction Duration": "3 Seconds" })).values.interactionDuration, 3);
  assert.equal((await editor.setOptions(b.id, { "Interaction Duration": 5 })).values.interactionDuration, 5);
  assert.equal((await editor.setOptions(b.id, { "Interaction Duration": "instant" })).values.interactionDuration, 0);
});
test("a value that is not one of the choices lists the choices", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.setOptions(t.id, { "Visible In-Game": "Maybe" }));
  assert.match(err.message, /Trigger option "Visible In-Game"/);
  assert.match(err.message, /"Maybe" is not one of its choices/);
  assert.match(err.message, /Yes, No/);
  assert.equal(bridge.log.length, before);
});
test("numbers: text is converted, limits are checked, and the message has the limit in it", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  assert.equal((await editor.setOptions(t.id, { "Trigger Delay": "2" })).values.triggerDelay, 2);
  assert.match((await errorOf(() => editor.setOptions(t.id, { "Trigger Delay": "abc" }))).message, /"abc" is not a number/);
  assert.match((await errorOf(() => editor.setOptions(t.id, { "Trigger Delay": 500 }))).message, /500 is above the maximum 120/);
  assert.match((await errorOf(() => editor.setOptions(t.id, { "Max Triggers": 0 }))).message, /0 is below the minimum 1/);
  assert.equal((await editor.device(t.id)).options.triggerDelay, 2, "a refused value changes nothing");
});
test("a number option that may be empty is cleared with none", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  await editor.setOptions(t.id, { "Max Triggers": 3 });
  const r = await editor.setOptions(t.id, { "Max Triggers": "none" });
  assert.ok(!("maxTriggers" in r.device.options));
});
test("a number option that may not be empty says it needs a number", async () => {
  const { editor } = fresh();
  const x = await editor.placeDevice("text", { x: 100, y: 100 });
  assert.match((await errorOf(() => editor.setOptions(x.id, { "Text Size": "" }))).message, /Text option "Text Size": needs a number/);
});
test("a number Gimkit would round to the option's step is refused, with the value it would become (facts §1)", async () => {
  const { editor } = fresh();
  const x = await editor.placeDevice("text", { x: 100, y: 100 });
  const e1 = await errorOf(() => editor.setOptions(x.id, { "Text Size": 22.4 }));
  assert.match(e1.message, /steps of 1/);
  assert.match(e1.message, /22\.4 would be stored as 22/);
  const e2 = await errorOf(() => editor.setOptions(x.id, { Alpha: 0.555 }));
  assert.match(e2.message, /steps of 0\.01/);
  assert.match(e2.message, /0\.555 would be stored as 0\.56/);
  assert.equal((await editor.setOptions(x.id, { Alpha: 0.56 })).values.alpha, 0.56);
  const p = await editor.placeDevice("property", { x: 300, y: 100, options: { valueType: "number" } });
  const e3 = await errorOf(() => editor.setOptions(p.id, { "Default Value": -2.5 }));
  assert.match(e3.message, /-2\.5 would be stored as -2\b/, "Gimkit rounds -2.5 to -2");
});
test("number options without a step keep their decimals (Trigger Delay 1.5, Rotation 10.5)", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const x = await editor.placeDevice("text", { x: 300, y: 100 });
  assert.equal((await editor.setOptions(t.id, { "Trigger Delay": 1.5 })).device.options.triggerDelay, 1.5);
  assert.equal((await editor.setOptions(x.id, { Rotation: 10.5 })).device.options.rotation, 10.5);
});
test("text options keep the words exactly: No stays No, 7 becomes the text 7", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  assert.equal((await editor.setOptions(b.id, { "Button Message": "No" })).device.options.guiMessage, "No");
  assert.equal((await editor.setOptions(b.id, { "Button Message": 7 })).device.options.guiMessage, "7");
  assert.equal((await editor.setOptions(b.id, { "Button Message": "none" })).device.options.guiMessage, "none");
});
test("resolveOptions takes the text exactly as the script wrote it for text options only", () => {
  const { editor } = fresh();
  const r = editor.resolveOptions("button", { "Button Message": false, "Visible In-Game": false }, {}, { "Button Message": "No", "Visible In-Game": "No" });
  assert.deepEqual(r.values, { guiMessage: "No", visibleInGame: false });
  const n = editor.resolveOptions("button", { "Button Message": 7 }, {}, { "Button Message": "007" });
  assert.equal(n.values.guiMessage, "007");
});
test("text longer than the option allows is refused with both numbers", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const err = await errorOf(() => editor.setOptions(b.id, { "Button Message": "x".repeat(129) }));
  assert.match(err.message, /129 characters, the limit is 128/);
});
test("colors: names and short hex become #rrggbb; anything else says what to write", async () => {
  const { editor } = fresh();
  const x = await editor.placeDevice("text", { x: 100, y: 100 });
  assert.equal((await editor.setOptions(x.id, { "Text Color": "red" })).values.color, "#ff0000");
  assert.equal((await editor.setOptions(x.id, { "Text Color": "#0F0" })).values.color, "#00ff00");
  assert.equal((await editor.setOptions(x.id, { "Text Color": "0000FF" })).values.color, "#0000ff");
  assert.match((await errorOf(() => editor.setOptions(x.id, { "Text Color": "reddish" }))).message, /"reddish" is not a color — use #rrggbb or a name/);
});
test("an item option takes the item's name and suggests near-misses", async () => {
  const { editor } = fresh();
  const g = await editor.placeDevice("item granter", { x: 100, y: 100 });
  assert.equal((await editor.setOptions(g.id, { "Item To Grant": "Bait" })).values.itemId, "bait");
  const err = await errorOf(() => editor.setOptions(g.id, { "Item To Grant": "baitt" }));
  assert.match(err.message, /unknown item "baitt"/);
  assert.match(err.message, /did you mean "Bait"/);
});
test("an unknown option suggests the label that was meant and where to look", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.setOptions(t.id, { "Triger Delay": 2 }));
  assert.match(err.message, /Trigger has no option "Triger Delay"/);
  assert.match(err.message, /did you mean "Trigger Delay"/);
  assert.match(err.message, /gkc device trigger/);
  assert.equal(bridge.log.length, before);
});
test("a label that fits several options asks for the full label", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const err = await errorOf(() => editor.setOptions(t.id, { Active: "No" }));
  assert.match(err.message, /"Active" matches several Trigger options/);
  assert.match(err.message, /"Active On Game Start"/);
  assert.match(err.message, /"Active Scope"/);
});
test("one bad option in a set means none of the set is stored", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const before = bridge.log.length;
  await errorOf(() => editor.setOptions(t.id, { "Trigger Delay": 2, Nonsense: 1 }));
  assert.equal(bridge.log.length, before);
  assert.ok(!("triggerDelay" in (await editor.device(t.id)).options));
});
test("setting an option the editor hides (it has no effect) is done but warned about", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const r = await editor.setOptions(t.id, { "Max Triggers Scope": "player" });
  assert.equal(r.device.options.scope, "player");
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /"Max Triggers Scope" is hidden/);
  const ok = await editor.setOptions(t.id, { "Max Triggers": 2, "Max Triggers Scope": "team" });
  assert.deepEqual(ok.warnings, [], "with Max Triggers set the scope option is shown");
});
test('a label shared by several options ("Default Value") means the one shown for the device\'s settings', async () => {
  const { editor } = fresh();
  const p = await editor.placeDevice("property", { x: 100, y: 100, options: { valueType: "number", propertyName: "n" } });
  assert.deepEqual((await editor.setOptions(p.id, { "Default Value": 7 })).values, { defaultValueNumber: 7 });
  assert.deepEqual((await editor.setOptions(p.id, { "Property Type": "Text", "Default Value": "hi" })).values, { valueType: "string", defaultValueText: "hi" });
});
test('"Default Value" follows a "Property Type" set in the same call, whichever is written first', async () => {
  const { editor } = fresh();
  const p = await editor.placeDevice("property", { x: 100, y: 100, options: { valueType: "string", propertyName: "flag" } });
  const r = await editor.setOptions(p.id, { "Default Value": false, "Property Type": "True/False" });
  assert.equal(r.device.options.valueType, "boolean");
  assert.equal(r.device.options.defaultValueBoolean, false, "the True/False default is the one that was meant");
  assert.deepEqual(r.warnings, []);
});

group("direct editor: wires");
test("resolveWireEnds: unnamed sides take the first connection and say what they assumed", () => {
  const button = findDevice("button");
  const trigger = findDevice("trigger");
  const ends = resolveWireEnds(button, trigger);
  assert.deepEqual([ends.out.id, ends.inn.id], ["pressed", "trigger"]);
  assert.equal(ends.assumed.length, 1, "the Button has one output (nothing assumed), the Trigger three inputs");
  assert.match(ends.assumed[0], /Trigger input "Trigger"/);
  assert.deepEqual(resolveWireEnds(button, trigger, "Button pressed", "Deactivate trigger").assumed, []);
  assert.equal(resolveWireEnds(button, trigger, "pressed", "deactivate").inn.name, "Deactivate trigger");
  assert.deepEqual(resolveWireEnds(button, findDevice("relay")).assumed, [], "one output to one input: nothing to assume");
});
test("resolveWireEnds: a wrong connection name lists the valid ones", () => {
  const button = findDevice("button");
  const trigger = findDevice("trigger");
  assert.throws(() => resolveWireEnds(button, trigger, "Nope"), /Button has no output "Nope" — its outputs: "Button pressed" \(pressed\)/);
  assert.throws(
    () => resolveWireEnds(button, trigger, null, "Nope"),
    (e) => /Trigger has no input "Nope"/.test(e.message) && ["Trigger", "Activate trigger", "Deactivate trigger"].every((n) => e.message.includes(`"${n}"`)),
  );
  assert.throws(() => resolveWireEnds(findDevice("text"), trigger), /a Text cannot start a wire \(it has no outputs\)/);
  assert.throws(() => resolveWireEnds(button, findDevice("property")), /a Property cannot receive a wire \(it has no inputs\)/);
});
test("placeWire connects the main output to the main input by default", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const r = await editor.placeWire({ from: b.id, to: t.id });
  assert.equal(r.created, true);
  assert.deepEqual(
    { startDevice: r.wire.startDevice, endDevice: r.wire.endDevice, startConnection: r.wire.startConnection, endConnection: r.wire.endConnection },
    { startDevice: b.id, endDevice: t.id, startConnection: "pressed", endConnection: "trigger" },
  );
  assert.deepEqual(lastSent(bridge, "PLACE_WIRE").payload, { startDevice: b.id, endDevice: t.id, startConnection: "pressed", endConnection: "trigger" });
  assert.equal((await editor.wires()).length, 1);
});
test("placeWire takes connection names as in the wire menu, or ids", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const x = await editor.placeDevice("text", { x: 500, y: 100 });
  const named = await editor.placeWire({ from: b.id, to: t.id, fromConnection: "Button pressed", toConnection: "Deactivate trigger" });
  assert.equal(named.wire.endConnection, "deactivate");
  const byId = await editor.placeWire({ from: t.id, to: x.id, toConnection: "codeGrid" });
  assert.equal(byId.wire.endConnection, "codeGrid");
});
test("placing the same wire twice sends it once", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const first = await editor.placeWire({ from: b.id, to: t.id });
  const before = bridge.log.length;
  const again = await editor.placeWire({ from: b.id, to: t.id, fromConnection: "Button pressed", toConnection: "Trigger" });
  assert.equal(again.created, false);
  assert.equal(again.wire.id, first.wire.id);
  assert.equal(bridge.log.length, before);
  assert.equal((await editor.wires()).length, 1);
  assert.equal((await editor.status()).memory.used, 50 + 40 + 10);
});
test("a wrong connection name is an error that lists the valid ones, and nothing is sent", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const before = bridge.log.length;
  const e1 = await errorOf(() => editor.placeWire({ from: b.id, to: t.id, toConnection: "Nope" }));
  assert.ok(e1 instanceof DirectError);
  assert.match(e1.message, /Trigger has no input "Nope"/);
  assert.match(e1.message, /"Trigger" \(trigger\), "Activate trigger" \(activate\), "Deactivate trigger" \(deactivate\)/);
  const e2 = await errorOf(() => editor.placeWire({ from: b.id, to: t.id, fromConnection: "Nope" }));
  assert.match(e2.message, /Button has no output "Nope" — its outputs: "Button pressed"/);
  assert.equal(bridge.log.length, before);
  assert.deepEqual(await editor.wires(), []);
});
test("a device with no outputs cannot start a wire; one with no inputs cannot receive one", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const p = await editor.placeDevice("property", { x: 300, y: 100 });
  const x = await editor.placeDevice("text", { x: 500, y: 100 });
  assert.match((await errorOf(() => editor.placeWire({ from: b.id, to: p.id }))).message, /a Property cannot receive a wire/);
  assert.match((await errorOf(() => editor.placeWire({ from: x.id, to: b.id }))).message, /a Text cannot start a wire/);
});
test("both ends of a wire must be on the map", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  assert.match((await errorOf(() => editor.placeWire({ from: "nope", to: t.id }))).message, /both devices must exist/);
  assert.match((await errorOf(() => editor.placeWire({ from: t.id, to: "nope" }))).message, /both devices must exist/);
});
test("a wire costs 10 memory; removing it gives the 10 back", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const { wire } = await editor.placeWire({ from: b.id, to: t.id });
  assert.equal((await editor.status()).memory.used, 100);
  assert.deepEqual(await editor.removeWire(wire.id), { removed: true });
  assert.equal((await editor.status()).memory.used, 90);
  assert.deepEqual(lastSent(bridge, "REMOVE_WIRE").payload, { id: wire.id });
  const before = bridge.log.length;
  assert.deepEqual(await editor.removeWire(wire.id), { removed: false });
  assert.equal(bridge.log.length, before);
});
test("Gimkit keeps one wire from a device to another: a second one with other connections replaces the first", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  await editor.placeWire({ from: b.id, to: t.id });
  const second = await editor.placeWire({ from: b.id, to: t.id, toConnection: "Deactivate trigger" });
  const wires = await editor.wires();
  assert.equal(wires.length, 1);
  assert.equal(wires[0].endConnection, "deactivate");
  assert.equal(second.wire.endConnection, "deactivate");
  assert.equal((await editor.status()).memory.used, 100, "still one wire's worth of memory");
});
test("a wire that does not fit in the map's memory is refused like a device is", async () => {
  // 2 triggers = 80; a wire needs 10 more than the 85 this map has.
  const { editor } = fresh({ maxMemory: 85 });
  const a = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const b = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const err = await errorOf(() => editor.placeWire({ from: a.id, to: b.id }));
  assert.match(err.message, /not enough map memory/);
  const memory = (await editor.status()).memory;
  assert.ok(memory.used <= memory.max, `used ${memory.used} of ${memory.max}`);
});

group("direct editor: block code");
test("resolveBlockEvent: a device with one event of its own needs no event named", () => {
  assert.deepEqual(resolveBlockEvent("trigger", null), { triggerType: "WHEN_TRIGGERED", triggerValue: "", label: "When triggered" });
  assert.equal(resolveBlockEvent("trigger", { kind: "triggered" }).triggerType, "WHEN_TRIGGERED");
  assert.equal(resolveBlockEvent("Trigger", { kind: "custom", label: "when triggered" }).triggerType, "WHEN_TRIGGERED");
});
test("resolveBlockEvent: a channel event for a device that allows it", () => {
  assert.deepEqual(resolveBlockEvent("text", { kind: "channel", channel: " go " }), { triggerType: "channel_radio", triggerValue: "go", label: 'on channel "go"' });
  assert.equal(resolveBlockEvent("text", { kind: "wire" }).triggerType, "wire");
});
test("resolveBlockEvent: the errors say what the device does offer", () => {
  assert.throws(() => resolveBlockEvent("button", null), /Button devices have no block code/);
  assert.throws(() => resolveBlockEvent("trigger", { kind: "channel", channel: "x" }), /Trigger block code cannot run "on a channel" — its events are: "When triggered\.\.\."/);
  assert.throws(() => resolveBlockEvent("text", { kind: "channel", channel: "  " }), /needs a channel name/);
  assert.throws(() => resolveBlockEvent("text", null), /Text block code needs an event — one of: when "On wire pulse", on <channel>/);
  assert.throws(() => resolveBlockEvent("trigger", { kind: "custom", label: "exploded" }), /Trigger has no block event "exploded" — it has: when "When triggered"/);
  assert.throws(() => resolveBlockEvent("questioner", null), /needs an event — one of: when "When question answered correctly", when "When question answered incorrectly"/);
  assert.throws(() => resolveBlockEvent("nonsense", null), /Unknown device type/);
});
test("ensureCodeGrid creates the block code once and finds it afterwards", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const first = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  assert.equal(first.created, true);
  assert.equal(first.grid.json, "", "a new block code is empty");
  assert.deepEqual(lastSent(bridge, "CREATE_CODE_GRID").payload, { deviceId: t.id, triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  assert.equal((await editor.status()).memory.used, 40 + 500, "a block code costs 500");
  const before = bridge.log.length;
  const again = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  assert.equal(again.created, false);
  assert.equal(again.grid.gridId, first.grid.gridId);
  assert.equal(bridge.log.length, before);
});
test("each channel gets its own block code on a device that runs code on channels", async () => {
  const { editor } = fresh();
  const x = await editor.placeDevice("text", { x: 100, y: 100 });
  const a = await editor.ensureCodeGrid(x.id, { triggerType: "channel_radio", triggerValue: "a" });
  const b = await editor.ensureCodeGrid(x.id, { triggerType: "channel_radio", triggerValue: "b" });
  const a2 = await editor.ensureCodeGrid(x.id, { triggerType: "channel_radio", triggerValue: "a" });
  assert.notEqual(a.grid.gridId, b.grid.gridId);
  assert.equal(a2.grid.gridId, a.grid.gridId);
  assert.equal((await editor.grids(x.id)).length, 2);
});
test("saving block code is JOIN, then SET, then LEAVE — in that order", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const json = blockJson("set A = 1 + 2\nbroadcast go");
  const from = bridge.log.length;
  const r = await editor.setCodeGrid(t.id, grid.gridId, json);
  assert.deepEqual(typesSent(bridge, from), ["JOIN_CODE_GRID", "SET_CODE_GRID_JSON", "LEAVE_CODE_GRID"]);
  assert.deepEqual(bridge.log[from + 1].payload, { json, deviceId: t.id, gridId: grid.gridId });
  assert.equal(r.changed, true);
  assert.equal(r.grid.json, json);
  const stored = (await editor.grids(t.id))[0];
  assert.equal(stored.json, json);
  assert.equal(stored.owner, null, "the block code is released afterwards");
});
test("saving the JSON that is already there sends nothing", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const json = blockJson("broadcast go");
  await editor.setCodeGrid(t.id, grid.gridId, json);
  const before = bridge.log.length;
  assert.equal((await editor.setCodeGrid(t.id, grid.gridId, json)).changed, false);
  assert.equal(bridge.log.length, before);
});
test("saving again replaces the code (no second block code)", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  await editor.setCodeGrid(t.id, grid.gridId, blockJson("broadcast one"));
  const next = blockJson("broadcast two\nbroadcast three");
  await editor.setCodeGrid(t.id, grid.gridId, next);
  const grids = await editor.grids(t.id);
  assert.equal(grids.length, 1);
  assert.equal(grids[0].json, next);
  assert.equal((await editor.status()).memory.used, 540);
});
test("block code Gimkit cannot load is an error that repeats what Gimkit said, and the old code stays", async () => {
  const { editor } = fresh({}, { fast: true });
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const good = blockJson("broadcast go");
  await editor.setCodeGrid(t.id, grid.gridId, good);
  const err = await errorOf(() => editor.setCodeGrid(t.id, grid.gridId, "{ this is not block code"));
  assert.ok(err instanceof DirectError);
  assert.equal(err.timedOut, true);
  assert.match(err.message, /saving/);
  assert.match(err.message, /Gimkit said: .*not JSON/);
  const stored = (await editor.grids(t.id))[0];
  assert.equal(stored.json, good);
  assert.equal(stored.owner, null, "the block code is released even when the save failed");
});
test("a block type Gimkit does not have is refused by the stand-in server", async () => {
  const { editor } = fresh({}, { fast: true });
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const bad = JSON.stringify({ blocks: { languageVersion: 0, blocks: [{ type: "no_such_block", id: "a", x: 0, y: 0 }] } });
  const err = await errorOf(() => editor.setCodeGrid(t.id, grid.gridId, bad));
  assert.match(err.message, /unknown block no_such_block/);
  assert.equal((await editor.grids(t.id))[0].json, "");
});
test("saving into a block code that does not exist is an error", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const err = await errorOf(() => editor.setCodeGrid(t.id, "nope", blockJson("broadcast go"), 'block code of "T"'));
  assert.match(err.message, /block code of "T": block code nope does not exist/);
});
test("a block code that is open in someone else's editor is not touched", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  bridge.grid({ deviceId: t.id, gridId: grid.gridId }).owner = "someone-else";
  const before = bridge.log.length;
  const err = await errorOf(() => editor.setCodeGrid(t.id, grid.gridId, blockJson("broadcast go")));
  assert.match(err.message, /open in another editor/);
  assert.equal(bridge.log.length, before);
});
test("a device takes 6 block codes; the 7th is an error that says so", async () => {
  const { bridge, editor } = fresh();
  const x = await editor.placeDevice("text", { x: 100, y: 100 });
  for (let i = 0; i < 6; i += 1) await editor.ensureCodeGrid(x.id, { triggerType: "channel_radio", triggerValue: `ch${i}` });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.ensureCodeGrid(x.id, { triggerType: "channel_radio", triggerValue: "ch6" }, 'block code of "Sign"'));
  assert.match(err.message, /block code of "Sign": the device already has 6 block codes, and Gimkit allows 6/);
  assert.equal(bridge.log.length, before);
  assert.equal((await editor.grids(x.id)).length, 6);
});
test("a block code that does not fit in the map's memory is an error with the numbers", async () => {
  const { editor } = fresh({ maxMemory: 500 });
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const err = await errorOf(() => editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" }, 'block code of "T"'));
  assert.match(err.message, /not enough map memory for another block code \(40 used \+ 500 needed > 500\)/);
  assert.deepEqual(await editor.grids(t.id), []);
});
test("deleteCodeGrid removes the block code and gives its memory back", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  assert.deepEqual(await editor.deleteCodeGrid(t.id, grid.gridId), { removed: true });
  assert.deepEqual(lastSent(bridge, "DELETE_CODE_GRID").payload, { deviceId: t.id, gridId: grid.gridId });
  assert.deepEqual(await editor.grids(t.id), []);
  assert.equal((await editor.status()).memory.used, 40);
  const before = bridge.log.length;
  assert.deepEqual(await editor.deleteCodeGrid(t.id, grid.gridId), { removed: false });
  assert.equal(bridge.log.length, before);
});
test("the code the SDK compiles passes the stand-in server's type checks", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const json = blockJson('set A = {score} * 2 + random(1, 6)\nif A > 5 then broadcast big else broadcast small\nproperty score = A');
  const r = await editor.setCodeGrid(t.id, grid.gridId, json);
  assert.equal(r.changed, true);
});

group("direct editor: map options");
test("the Map Options device is created on first use and reused afterwards", async () => {
  const { bridge, editor } = fresh();
  assert.deepEqual(await editor.mapOptions(), {});
  const first = await editor.mapOptionsDevice();
  assert.equal(first.type, "mapOptions");
  const before = bridge.log.length;
  const again = await editor.mapOptionsDevice();
  assert.equal(again.id, first.id);
  assert.equal(bridge.log.length, before);
  assert.equal((await editor.devices()).filter((d) => d.type === "mapOptions").length, 1);
});
test("map options are set like any device's options and read back with mapOptions()", async () => {
  const { editor } = fresh();
  const map = await editor.mapOptionsDevice();
  const r = await editor.setOptions(map.id, { "Game Clock": "Count Down", "Countdown Duration": 5 });
  assert.deepEqual(r.values, { gameClockMode: "Count Down", countdownTimeMinutes: 5 });
  const stored = await editor.mapOptions();
  assert.equal(stored.gameClockMode, "Count Down");
  assert.equal(stored.countdownTimeMinutes, 5);
  assert.match((await errorOf(() => editor.setOptions(map.id, { "Game Clock": "Sideways" }))).message, /choices: Off, Count Down, Count Up/);
});
test("Map Options costs no memory", async () => {
  const { editor } = fresh();
  await editor.mapOptionsDevice();
  assert.equal((await editor.status()).memory.used, 0);
});

group("direct editor: is the map editable, and waiting");
/** Replace what the stand-in reports as its status. */
function withStatus(bridge, change) {
  const real = bridge._status.bind(bridge);
  bridge._status = () => ({ ...real(), ...change });
}
test("requireEditable returns the status when the map can be edited", async () => {
  const { editor } = fresh();
  const s = await editor.requireEditable();
  assert.equal(s.ready, true);
  assert.equal(s.phase, "preGame");
  assert.equal(s.connection, "open");
});
test("not ready: the message gives the reason, or says it is still loading", async () => {
  const a = fresh();
  withStatus(a.bridge, { ready: false, reason: "not-connected" });
  assert.match((await errorOf(() => a.editor.requireEditable())).message, /The editor is not ready \(not-connected\)/);
  const b = fresh();
  withStatus(b.bridge, { ready: false, reason: null });
  assert.match((await errorOf(() => b.editor.requireEditable())).message, /The editor is not ready \(still loading\)/);
});
test("in a game: the message says to end the game and restore the map", async () => {
  const { bridge, editor } = fresh();
  withStatus(bridge, { phase: "game" });
  const err = await errorOf(() => editor.requireEditable());
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /The map is in "game" mode — end the game \(and restore the map\) before editing/);
});
test('connection "lost": the message explains that editing servers close and what to do', async () => {
  const { bridge, editor } = fresh();
  withStatus(bridge, { connection: "lost", offline: true });
  const err = await errorOf(() => editor.requireEditable());
  assert.equal(err.message, LOST_CONNECTION);
  assert.match(LOST_CONNECTION, /lost its connection to Gimkit/);
  assert.match(LOST_CONNECTION, /reload the page/);
});
test('connection "reconnecting": try again in a moment', async () => {
  const { bridge, editor } = fresh();
  withStatus(bridge, { connection: "reconnecting", offline: true });
  assert.match((await errorOf(() => editor.requireEditable())).message, /The editor is reconnecting to Gimkit — try again in a moment/);
});
test("offline for another reason: the editor is offline", async () => {
  const { bridge, editor } = fresh();
  withStatus(bridge, { offline: true });
  assert.match((await errorOf(() => editor.requireEditable())).message, /The editor is offline/);
});
test("every change is refused while the map cannot be edited, and nothing is sent", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const { wire } = await editor.placeWire({ from: b.id, to: t.id });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  withStatus(bridge, { connection: "lost", offline: true });
  const before = bridge.log.length;
  const attempts = [
    () => editor.placeDevice("trigger", { x: 500, y: 100 }),
    () => editor.updateDevice(t.id, { x: 5 }),
    () => editor.setOptions(t.id, { "Trigger Delay": 1 }),
    () => editor.removeDevice(t.id),
    () => editor.placeWire({ from: t.id, to: t.id }),
    () => editor.removeWire(wire.id),
    () => editor.ensureCodeGrid(t.id, { triggerType: "channel_radio", triggerValue: "x" }),
    () => editor.setCodeGrid(t.id, grid.gridId, blockJson("broadcast go")),
    () => editor.deleteCodeGrid(t.id, grid.gridId),
    () => editor.mapOptionsDevice(),
  ];
  for (const [i, attempt] of attempts.entries()) {
    const err = await errorOf(attempt);
    assert.equal(err.message, LOST_CONNECTION, `change ${i}`);
  }
  assert.equal(bridge.log.length, before);
});
test("waitFor returns what the check returns as soon as it is truthy", async () => {
  const { editor } = fresh();
  let calls = 0;
  const value = await editor.waitFor(async () => ((calls += 1) >= 3 ? { found: calls } : null), "counting");
  assert.deepEqual(value, { found: 3 });
});
test("waitFor times out with what it was waiting for and how long it waited", async () => {
  const { editor } = fresh();
  const err = await errorOf(() => editor.waitFor(async () => false, "placing Trigger \"Gate\"", 20));
  assert.ok(err instanceof DirectError);
  assert.equal(err.timedOut, true);
  assert.match(err.message, /^placing Trigger "Gate": the editor did not confirm it within 20 ms$/);
});
test("a timeout repeats what Gimkit said in the meantime", async () => {
  const { bridge, editor } = fresh();
  bridge.noticeQueue.push({ kind: "notification", at: 0, message: { title: "Oops", description: "Too many devices" } });
  const err = await errorOf(() => editor.waitFor(async () => false, "placing X", 20));
  assert.match(err.message, /placing X: the editor did not confirm it within 20 ms — Gimkit said: Oops: Too many devices/);
  assert.equal(err.notices.length, 1);
});
test("a timeout on a lost connection says the connection was lost, not just that nothing was confirmed", async () => {
  const { bridge, editor } = fresh();
  withStatus(bridge, { connection: "lost", offline: true });
  const err = await errorOf(() => editor.waitFor(async () => false, "placing X", 20));
  assert.equal(err.message, `placing X: ${LOST_CONNECTION}`);
});
test("a change the server is slow to apply is still confirmed", async () => {
  const { editor } = fresh({ lag: 4 });
  const d = await editor.placeDevice("trigger", { x: 100, y: 100, name: "Slow" });
  assert.equal(d.name, "Slow");
});
test("a change the server never applies times out naming the device", async () => {
  const { editor } = fresh({ lag: 1e9 }, { fast: true });
  const err = await errorOf(() => editor.placeDevice("trigger", { x: 100, y: 100, name: "Never" }));
  assert.equal(err.timedOut, true);
  assert.match(err.message, /placing Trigger "Never": the editor did not confirm it within 40 ms/);
});
test("ready() resolves with the status once the editor is loaded", async () => {
  const { bridge, editor } = fresh();
  let asked = 0;
  const real = bridge._status.bind(bridge);
  bridge._status = () => ((asked += 1) < 3 ? { ready: false, reason: "not-connected" } : real());
  const s = await editor.ready(2000);
  assert.equal(s.ready, true);
  assert.ok(asked >= 3);
});
test("ready() times out telling the person to open a map", async () => {
  const { bridge, editor } = fresh();
  bridge._status = () => {
    throw new Error("not a Gimkit Creative editor page");
  };
  const err = await errorOf(() => editor.ready(30));
  assert.match(err.message, /waiting for the Gimkit Creative editor \(open a map in the browser\)/);
});
test("notices() is empty when the page cannot be asked", async () => {
  const { bridge, editor } = fresh();
  bridge._notices = () => {
    throw new Error("page closed");
  };
  assert.deepEqual(await editor.notices(), []);
});

group("direct editor: saving and test games");
test("save sends SAVE", async () => {
  const { bridge, editor } = fresh();
  assert.deepEqual(await editor.save(), { ok: true });
  assert.deepEqual(bridge.log.at(-1), { type: "SAVE", payload: {} });
});
test("startGame sends START_GAME as the Start button does and waits for the game phase", async () => {
  const { bridge, editor } = fresh();
  const s = await editor.startGame({ timeoutMs: 500 });
  assert.equal(s.phase, "game");
  assert.equal(s.gamePhase, "game");
  assert.deepEqual(lastSent(bridge, "START_GAME").payload, { ownerAsSpectator: false, modeType: "liveGame" });
});
test("a game cannot be started twice", async () => {
  const { bridge, editor } = fresh();
  await editor.startGame({ timeoutMs: 500 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.startGame({ timeoutMs: 500 }));
  assert.match(err.message, /Cannot start: the map is in "game" mode/);
  assert.equal(bridge.log.length, before);
});
test("nothing can be edited during a game", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  await editor.startGame({ timeoutMs: 500 });
  const before = bridge.log.length;
  for (const attempt of [() => editor.placeDevice("trigger", { x: 300, y: 100 }), () => editor.setOptions(t.id, { "Trigger Delay": 1 }), () => editor.removeDevice(t.id)]) {
    assert.match((await errorOf(attempt)).message, /The map is in "game" mode/);
  }
  assert.equal(bridge.log.length, before);
  assert.equal((await editor.devices()).length, 1);
});
test("endGame ends the game, restores the map, and the map can be edited again", async () => {
  const { bridge, editor } = fresh();
  await editor.startGame({ timeoutMs: 500 });
  const from = bridge.log.length;
  const s = await editor.endGame({ timeoutMs: 500 });
  assert.equal(s.phase, "preGame");
  assert.deepEqual(typesSent(bridge, from), ["END_GAME", "RESTORE_MAP_EARLIER"]);
  await editor.placeDevice("trigger", { x: 100, y: 100 });
});
test("endGame when no game is running does nothing", async () => {
  const { bridge, editor } = fresh();
  const s = await editor.endGame({ timeoutMs: 500 });
  assert.equal(s.phase, "preGame");
  assert.equal(bridge.log.length, 0);
});
test("endGame from the results screen only restores the map", async () => {
  const { bridge, editor } = fresh();
  await editor.startGame({ timeoutMs: 500 });
  await editor.send("END_GAME");
  const from = bridge.log.length;
  await editor.endGame({ timeoutMs: 500 });
  assert.deepEqual(typesSent(bridge, from), ["RESTORE_MAP_EARLIER"]);
});

// ================================================================== FakeBridge
group("stand-in server: the rules measured live (facts §1)");
test("PLACE_DEVICE with a new id places; with a known id it updates that device", async () => {
  const { bridge } = fresh();
  const options = JSON.stringify({ triggerDelay: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options, x: 10, y: 20 });
  assert.equal((await bridge.call("devices")).length, 1);
  const used = (await bridge.call("status")).memory.used;
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: JSON.stringify({ triggerDelay: 9 }), x: 30, y: 40 });
  const all = await bridge.call("devices");
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].x, all[0].y, all[0].options.triggerDelay], [30, 40, 9]);
  assert.equal((await bridge.call("status")).memory.used, used);
});
test("a block code is only stored while the sender has JOINed it: SET without JOIN changes nothing", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  await bridge.call("send", "SET_CODE_GRID_JSON", { deviceId: t.id, gridId: grid.gridId, json: blockJson("broadcast go") });
  assert.equal((await editor.grids(t.id))[0].json, "");
});
test("SET after LEAVE is ignored too", async () => {
  const { bridge, editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const ref = { deviceId: t.id, gridId: grid.gridId };
  const first = blockJson("broadcast one");
  await bridge.call("send", "JOIN_CODE_GRID", ref);
  await bridge.call("send", "SET_CODE_GRID_JSON", { ...ref, json: first });
  await bridge.call("send", "LEAVE_CODE_GRID", ref);
  await bridge.call("send", "SET_CODE_GRID_JSON", { ...ref, json: blockJson("broadcast two") });
  assert.equal((await editor.grids(t.id))[0].json, first);
});
test("text options are stored as text exactly (the word No stays No)", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "txt1", deviceTypeId: "textBillboard", options: JSON.stringify({ text: "No" }), x: 1, y: 1 });
  assert.equal((await bridge.call("device", "txt1")).options.text, "No");
});
test("number options with no step keep their decimals", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: JSON.stringify({ triggerDelay: 1.5 }), x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "txt1", deviceTypeId: "textBillboard", options: JSON.stringify({ rotation: 10.5 }), x: 9, y: 9 });
  assert.equal((await bridge.call("device", "trg1")).options.triggerDelay, 1.5);
  assert.equal((await bridge.call("device", "txt1")).options.rotation, 10.5);
});
test("a number option that has a step is rounded to that step without any message", async () => {
  // Measured live: step 1: 2.5 → 3, 22.4 → 22, -2.5 → -2; step 0.01: 0.555 → 0.56.
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "txt1", deviceTypeId: "textBillboard", options: JSON.stringify({ fontSize: 22.4, strokeThickness: 2.5, alpha: 0.555 }), x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "prp1", deviceTypeId: "property", options: JSON.stringify({ valueType: "number", defaultValueNumber: -2.5 }), x: 9, y: 9 });
  const text = (await bridge.call("device", "txt1")).options;
  assert.deepEqual([text.fontSize, text.strokeThickness, text.alpha], [22, 3, 0.56]);
  assert.equal((await bridge.call("device", "prp1")).options.defaultValueNumber, -2);
  assert.deepEqual(await bridge.call("notices"), [], "the server says nothing about the rounding");
});
test("REMOVE_DEVICE takes the device's wires and block codes with it", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "btn1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "trigger" });
  await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "trg1", triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  assert.equal((await bridge.call("wires")).length, 1);
  assert.equal((await bridge.call("grids")).length, 1);
  await bridge.call("send", "REMOVE_DEVICE", { id: "trg1" });
  assert.deepEqual(await bridge.call("wires"), []);
  assert.deepEqual(await bridge.call("grids"), []);
  assert.equal((await bridge.call("status")).memory.used, 50);
});
test("memory: a wire costs 10, a block code 500, each device its own cost", async () => {
  const { bridge } = fresh();
  const cat = loadCatalog();
  assert.equal(cat.costs.wire, 10);
  assert.equal(cat.costs.codeGrid, 500);
  assert.equal(cat.maxMemory, 100000);
  assert.equal((await bridge.call("status")).memory.max, 100000);
  await bridge.call("send", "PLACE_DEVICE", { id: "btn1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  assert.equal((await bridge.call("status")).memory.used, 90);
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "trigger" });
  assert.equal((await bridge.call("status")).memory.used, 100);
  await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "trg1", triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  assert.equal((await bridge.call("status")).memory.used, 600);
});
test("the limits come from the editor's own tables: 75 blocks per block code, 6 block codes per device", () => {
  const cat = loadCatalog();
  assert.equal(cat.limits.blocksPerCodeGrid, 75);
  assert.equal(cat.limits.codeGridsPerDevice, 6);
  assert.equal(cat.devices.length, 100);
});
test("the server refuses a 7th block code on a device", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "txt1", deviceTypeId: "textBillboard", options: "{}", x: 1, y: 1 });
  for (let i = 0; i < 7; i += 1) await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "txt1", triggerType: "channel_radio", triggerValue: `c${i}` });
  assert.equal((await bridge.call("grids", "txt1")).length, 6);
  assert.ok(bridge.rejected.some((r) => r.type === "CREATE_CODE_GRID"));
});
test("the server refuses more than 75 blocks in one block code", async () => {
  const { bridge, editor } = fresh({}, { fast: true });
  const t = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const { grid } = await editor.ensureCodeGrid(t.id, { triggerType: "WHEN_TRIGGERED" });
  const number = (i) => ({ type: "math_number", id: `n${i}`, x: 0, y: i * 10, fields: { NUM: i } });
  const many = JSON.stringify({ blocks: { languageVersion: 0, blocks: Array.from({ length: 76 }, (_, i) => number(i)) } });
  await errorOf(() => editor.setCodeGrid(t.id, grid.gridId, many));
  assert.equal((await editor.grids(t.id))[0].json, "");
  assert.ok(bridge.rejected.some((r) => r.type === "SET_CODE_GRID_JSON"));
});
test("the server refuses a block code for an event the device does not have", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "btn1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "btn1", triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "trg1", triggerType: "channel_radio", triggerValue: "go" });
  await bridge.call("send", "CREATE_CODE_GRID", { deviceId: "nope", triggerType: "WHEN_TRIGGERED", triggerValue: "" });
  assert.deepEqual(await bridge.call("grids"), []);
});
test("the server refuses a device type it does not know, and says so in a notice", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "x1", deviceTypeId: "notADevice", options: "{}", x: 1, y: 1 });
  assert.deepEqual(await bridge.call("devices"), []);
  const notices = await bridge.call("notices");
  assert.equal(notices.length, 1);
  assert.match(JSON.stringify(notices[0].message), /notADevice/);
  assert.deepEqual(await bridge.call("notices"), [], "notices are handed out once");
});
test("a device keeps its type: PLACE_DEVICE with a known id and another type is refused", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  assert.equal((await bridge.call("device", "dev1")).type, "trigger");
});
test("the map cannot be changed during a test game, and comes back editable after it", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "START_GAME", { ownerAsSpectator: false, modeType: "liveGame" });
  assert.equal((await bridge.call("status")).phase, "game");
  await bridge.call("send", "PLACE_DEVICE", { id: "dev2", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  await bridge.call("send", "REMOVE_DEVICE", { id: "dev1" });
  assert.deepEqual((await bridge.call("devices")).map((d) => d.id), ["dev1"]);
  await bridge.call("send", "END_GAME", {});
  assert.equal((await bridge.call("status")).gamePhase, "results");
  await bridge.call("send", "RESTORE_MAP_EARLIER", {});
  assert.equal((await bridge.call("status")).phase, "preGame");
  await bridge.call("send", "PLACE_DEVICE", { id: "dev2", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  assert.equal((await bridge.call("devices")).length, 2);
});
test("what the stand-in hands out are copies: changing them does not change the map", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: JSON.stringify({ triggerDelay: 1 }), x: 1, y: 1 });
  const d = await bridge.call("device", "dev1");
  d.options.triggerDelay = 99;
  d.x = 500;
  const again = await bridge.call("device", "dev1");
  assert.deepEqual([again.options.triggerDelay, again.x], [1, 1]);
});
test("every message sent is kept in the log, in order", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "SAVE", {});
  await bridge.call("send", "END_GAME");
  assert.deepEqual(typesSent(bridge), ["PLACE_DEVICE", "SAVE", "END_GAME"]);
  assert.equal(bridge.log[2].payload, undefined);
});
test("with lag, a message takes effect only after that many reads", async () => {
  const { bridge } = fresh({ lag: 3 });
  await bridge.call("send", "PLACE_DEVICE", { id: "dev1", deviceTypeId: "trigger", options: "{}", x: 1, y: 1 });
  assert.equal(await bridge.call("device", "dev1"), null);
  assert.equal(await bridge.call("device", "dev1"), null);
  assert.notEqual(await bridge.call("device", "dev1"), null);
});
test("asking the stand-in for something it does not have is an error", async () => {
  const { bridge } = fresh();
  assert.match((await errorOf(() => bridge.call("teleport"))).message, /no method teleport/);
  assert.match((await errorOf(() => bridge.call("catalogRaw"))).message, /no live schema/);
});

// ================================================================== actions through a rehearsal
group("actions: place");
test('place puts a named device at "world x,y" with the type\'s default options', async () => {
  const map = rehearse();
  const report = await map.run('place trigger "Gate" at world 16000,16100', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const d = await deviceNamed(map, "Gate");
  assert.deepEqual([d.type, d.x, d.y], ["trigger", 16000, 16100]);
  assert.equal(d.options.visibleInGame, true);
});
test("a screen position is turned into map coordinates with the editor's camera", async () => {
  const map = rehearse();
  const cam = await map.editor.camera();
  await map.place("trigger", "Gate", "300,200");
  const d = await deviceNamed(map, "Gate");
  assert.deepEqual([d.x, d.y], [Math.round(cam.x + 300 / cam.zoom), Math.round(cam.y + 200 / cam.zoom)]);
});
test("place takes options in braces, by their labels", async () => {
  const map = rehearse();
  const report = await map.run('place trigger "Gate" at r0c0 { Trigger Delay = 2; Visible In-Game = No; "When triggered, transmit on" = done }', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const o = (await deviceNamed(map, "Gate")).options;
  assert.deepEqual([o.triggerDelay, o.visibleInGame, o.channelToTrigger], [2, false, "done"]);
});
test("placing a named Property also gives the property that name", async () => {
  const map = rehearse();
  await map.place("property", "score", "r0c0");
  const d = await deviceNamed(map, "score");
  assert.equal(d.type, "property");
  assert.equal(d.options.propertyName, "score");
});
test("placing the same name again finds the device instead of making a second one", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const sent = map.editor.bridge.log.length;
  const again = await map.place("trigger", "Gate", "r0c0");
  assert.equal(again.ok, true);
  assert.match(again.detail, /already-present/);
  assert.equal(map.editor.bridge.log.length, sent);
  assert.equal((await ofType(map, "trigger")).length, 1);
});
test("placing an existing name somewhere else moves the device", async () => {
  const map = rehearse();
  const first = await map.place("trigger", "Gate", "world 16000,16000");
  const moved = await map.place("trigger", "Gate", "world 17000,16000");
  assert.equal(moved.id, first.id);
  assert.match(moved.detail, /moved/);
  const all = await ofType(map, "trigger");
  assert.deepEqual(all.map((d) => [d.x, d.y]), [[17000, 16000]]);
});
test("an unnamed device already at the spot is adopted and given the name", async () => {
  const map = rehearse();
  const byHand = await map.editor.placeDevice("trigger", { x: 16000, y: 16000 });
  const r = await map.place("trigger", "Gate", "world 16010,16010");
  assert.equal(r.ok, true);
  assert.equal(r.id, byHand.id);
  assert.equal((await ofType(map, "trigger")).length, 1);
  assert.equal((await map.editor.device(byHand.id)).name, "Gate");
});
test("an unnamed place on top of a device of the same type does not stack a second one", async () => {
  const map = rehearse();
  const report = await map.run("place trigger at world 16000,16000");
  assert.equal(report.failed.length, 0, failures(report));
  const again = await map.run("place trigger at world 16000,16000");
  assert.equal(again.failed.length, 0, failures(again));
  assert.equal((await ofType(map, "trigger")).length, 1);
});
test("a name that a device of another type already has is refused, and says which type has it", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const r = await map.place("button", "Gate", "r1c1");
  assert.equal(r.ok, false);
  assert.match(r.detail, /A Trigger named "Gate" is already on the map/);
  assert.match(r.detail, /pick another name/);
  assert.equal((await devicesOf(map)).length, 1);
});
test("a device name longer than 64 characters is refused", async () => {
  const map = rehearse();
  const r = await map.place("trigger", "n".repeat(65), "r0c0");
  assert.equal(r.ok, false);
  assert.match(r.detail, /65 characters/);
  assert.match(r.detail, /64/);
  assert.deepEqual(await devicesOf(map), []);
});
test("a place without any position fails and says how to give one", async () => {
  const run = new DirectRun(fresh().editor);
  const r = await executeDirect(run, { kind: "place", deviceType: "Trigger", name: "T" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /needs a position/);
});

group("actions: property, button, trigger, text");
test('"property … at …" for a new name places the Property with its name, type, scope and default', async () => {
  const map = rehearse();
  const report = await map.run(['property score = 5 at r0c0', 'property title = "hi" scope player at r0c1', "property won = true at r0c2"].join("\n"));
  assert.equal(report.failed.length, 0, failures(report));
  const [score, title, won] = await Promise.all(["score", "title", "won"].map((n) => deviceNamed(map, n)));
  assert.deepEqual([score.options.propertyName, score.options.valueType, score.options.defaultValueNumber, score.options.propertyType], ["score", "number", 5, "global"]);
  assert.deepEqual([title.options.valueType, title.options.defaultValueText, title.options.propertyType], ["string", "hi", "player"]);
  assert.deepEqual([won.options.valueType, won.options.defaultValueBoolean], ["boolean", true]);
});
test('a configuring command for a new name without "at" fails with the documented advice — all four kinds', async () => {
  const map = rehearse();
  const results = {
    property: await map.property("score", 0),
    button: await map.button("Go", "go"),
    trigger: await map.trigger("Gate", "go"),
    text: await map.text("Hello"),
  };
  for (const [kind, r] of Object.entries(results)) {
    assert.equal(r.ok, false, kind);
    assert.match(r.detail, /add "at <position>" to place it, or place it first/, kind);
  }
  assert.match(results.property.detail, /No Property named "score" on the map/);
  assert.match(results.button.detail, /No Button named "Go" on the map/);
  assert.match(results.trigger.detail, /No Trigger named "Gate" on the map/);
  assert.match(results.text.detail, /No Text named "Hello" on the map/);
  assert.deepEqual(await devicesOf(map), [], "nothing was placed");
  assert.equal(map.editor.bridge.log.length, 0);
});
test("an implicit placement says it placed the device; the same command later just configures it", async () => {
  const map = rehearse();
  const first = await map.trigger("Gate", "go", "r0c0");
  assert.equal(first.ok, true);
  assert.equal(first.placed, true);
  assert.equal(first.detail, "placed");
  const second = await map.trigger("Gate", "stop");
  assert.equal(second.ok, true);
  assert.equal(second.id, first.id);
  assert.ok(!second.placed);
  assert.equal((await ofType(map, "trigger")).length, 1);
  assert.equal((await deviceNamed(map, "Gate")).options.triggerWhenReceivingOnChannel, "stop");
});
test("property changes the default of the Property that already has that name, and nothing when it is already so", async () => {
  const map = rehearse();
  await map.property("score", 5, { at: "r0c0" });
  const changed = await map.property("score", 7);
  assert.equal(changed.ok, true);
  assert.equal((await deviceNamed(map, "score")).options.defaultValueNumber, 7);
  const sent = map.editor.bridge.log.length;
  const same = await map.property("score", 7);
  assert.equal(same.detail, "already-set");
  assert.equal(map.editor.bridge.log.length, sent);
  assert.equal((await ofType(map, "property")).length, 1);
});
test("a Property placed by hand (no device name) is found by its property name", async () => {
  const map = rehearse();
  const byHand = await map.editor.placeDevice("property", { x: 15000, y: 15000, options: { propertyName: "lives", valueType: "number" } });
  const r = await map.property("lives", 3);
  assert.equal(r.ok, true);
  assert.equal(r.id, byHand.id);
  assert.equal((await map.editor.device(byHand.id)).options.defaultValueNumber, 3);
  assert.equal((await ofType(map, "property")).length, 1);
});
test("a number default Gimkit would round is refused before anything is placed", async () => {
  const map = rehearse();
  const r = await map.property("half", 2.5, { at: "r0c0" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /2\.5 would be stored as 3/);
  assert.deepEqual(await devicesOf(map), []);
});
test("button sets the channel it transmits on, and its options", async () => {
  const map = rehearse();
  const report = await map.run('button "Go" transmits start message "Press me" hidden at r0c0', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const o = (await deviceNamed(map, "Go")).options;
  assert.deepEqual([o.channel, o.guiMessage, o.visibleInGame], ["start", "Press me", false]);
});
test("trigger sets the channel it receives, and its options", async () => {
  const map = rehearse();
  const report = await map.run('trigger "Gate" receives start hidden delay 1.5 max 2 transmits done at r0c0', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const o = (await deviceNamed(map, "Gate")).options;
  assert.deepEqual([o.triggerWhenReceivingOnChannel, o.visibleInGame, o.triggerDelay, o.maxTriggers, o.channelToTrigger], ["start", false, 1.5, 2, "done"]);
});
test("text places a Text device showing the text, with size and color", async () => {
  const map = rehearse();
  const report = await map.run('text "Welcome!" size 40 color #ff0000 at r0c0', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const [d] = await ofType(map, "textBillboard");
  assert.deepEqual([d.options.text, d.options.fontSize, d.options.color], ["Welcome!", 40, "#ff0000"]);
});
test("a Text device is found again by the text it shows", async () => {
  const map = rehearse();
  const byHand = await map.editor.placeDevice("text", { x: 15000, y: 15000, options: { text: "Welcome" } });
  const r = await map.options("Welcome", { "Text Size": 40 });
  assert.equal(r.ok, true);
  assert.equal(r.id, byHand.id);
  assert.equal((await map.editor.device(byHand.id)).options.fontSize, 40);
});
test("text options are literal: Yes, No, On and 007 stay the words that were written", async () => {
  const map = rehearse();
  const report = await map.run(
    [
      'place button "B" at r0c0 { Button Message = No }',
      'place button "C" at r0c1',
      'button "C" transmits go message 007',
      'place button "D" at r0c2',
      'option "D" "Button Message" = On',
      'place button "E" at r0c3',
      'options "E" { "Button Message" = 12 }',
      'text "Yes" at r1c0',
      'place text "L" at r1c1 { Text = 0012 }',
    ].join("\n"),
    { validate: false },
  );
  assert.equal(report.failed.length, 0, failures(report));
  const message = async (name) => (await deviceNamed(map, name)).options.guiMessage;
  assert.equal(await message("B"), "No");
  assert.equal(await message("C"), "007");
  assert.equal(await message("D"), "On");
  assert.equal(await message("E"), "12");
  const texts = (await ofType(map, "textBillboard")).map((d) => d.options.text).sort();
  assert.deepEqual(texts, ["0012", "Yes"]);
});
test("…while a yes/no choice written the same way is still a choice", async () => {
  const map = rehearse();
  const report = await map.run('place button "B" at r0c0 { Visible In-Game = No; Active On Game Start = Yes }', { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const o = (await deviceNamed(map, "B")).options;
  assert.deepEqual([o.visibleInGame, o.activeOnStart], [false, true]);
});

group("actions: option and options");
test("option sets one option by its label; options sets several", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const one = await map.option("Gate", "Trigger Delay", 2);
  assert.equal(one.ok, true);
  assert.deepEqual(one.set, ["Trigger Delay = 2"]);
  const several = await map.options("Gate", { "Max Triggers": 3, "Visible In-Game": "No" });
  assert.equal(several.ok, true);
  assert.deepEqual(several.set, ["Max Triggers = 3", "Visible In-Game = No"]);
  const o = (await deviceNamed(map, "Gate")).options;
  assert.deepEqual([o.triggerDelay, o.maxTriggers, o.visibleInGame], [2, 3, false]);
});
test("setting an option to the value it has says already-set and sends nothing", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.option("Gate", "Trigger Delay", 2);
  const sent = map.editor.bridge.log.length;
  const r = await map.option("Gate", "Trigger Delay", 2);
  assert.equal(r.ok, true);
  assert.equal(r.detail, "already-set");
  assert.equal(map.editor.bridge.log.length, sent);
});
test("an unknown option fails with the label that was meant; nothing is changed", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const sent = map.editor.bridge.log.length;
  const r = await map.option("Gate", "Triger Delay", 2);
  assert.equal(r.ok, false);
  assert.match(r.detail, /Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/);
  assert.equal(map.editor.bridge.log.length, sent);
});
test("an option for a device that is not on the map says to place it first", async () => {
  const map = rehearse();
  const r = await map.option("Ghost", "Trigger Delay", 2);
  assert.equal(r.ok, false);
  assert.match(r.detail, /No device named "Ghost"/);
  assert.match(r.detail, /place it first/);
});
test('"map" names the map\'s own options (created on first use)', async () => {
  const map = rehearse();
  const r = await map.options("map", { "Game Clock": "Count Up" });
  assert.equal(r.ok, true);
  assert.equal((await map.editor.mapOptions()).gameClockMode, "Count Up");
  const again = await map.do('option map "Game Clock" = "Count Down"');
  assert.equal(again.ok, true);
  assert.equal((await ofType(map, "mapOptions")).length, 1);
  assert.equal((await map.editor.mapOptions()).gameClockMode, "Count Down");
});
test("a map option value that is not a choice lists the choices and changes nothing", async () => {
  const map = rehearse();
  const r = await map.options("map", { "Game Clock": "Sideways" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /"Sideways" is not one of its choices/);
  assert.match(r.detail, /Off, Count Down, Count Up/);
});
test("an option that has no effect with the device's other settings is set, with a warning in the report", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const r = await map.option("Gate", "Max Triggers Scope", "player");
  assert.equal(r.ok, true);
  assert.ok(map.report().warnings.some((w) => /"Max Triggers Scope" is hidden/.test(w)));
});

group("actions: blocks");
test("blocks builds the program into the device's block code: create, then JOIN → SET → LEAVE", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.property("score", 0, { at: "r0c1" });
  const from = map.editor.bridge.log.length;
  const r = await map.blocks("Gate", "property score = {score} + 1");
  assert.equal(r.ok, true);
  assert.equal(r.created, true);
  assert.equal(r.event, "When triggered");
  assert.deepEqual(typesSent(map.editor.bridge, from), ["CREATE_CODE_GRID", "JOIN_CODE_GRID", "SET_CODE_GRID_JSON", "LEAVE_CODE_GRID"]);
  const [grid] = await map.editor.grids();
  assert.equal(grid.triggerType, "WHEN_TRIGGERED");
  const built = describeWorkspace(grid.json);
  assert.equal(built.pieces, r.blocksAfter);
  assert.deepEqual(built.propsWritten, ["score"]);
  assert.deepEqual(built.propsRead, ["score"]);
});
test("blocks replaces the code that was there", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.blocks("Gate", "broadcast one");
  const r = await map.blocks("Gate", "broadcast two\nbroadcast three");
  assert.equal(r.ok, true);
  assert.equal(r.created, false);
  const grids = await map.editor.grids();
  assert.equal(grids.length, 1, "still one block code");
  assert.deepEqual(describeWorkspace(grids[0].json).channels.sort(), ["three", "two"]);
});
test("building the same program again says already-set and sends nothing", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.blocks("Gate", "broadcast one");
  const sent = map.editor.bridge.log.length;
  const r = await map.blocks("Gate", "broadcast one");
  assert.equal(r.ok, true);
  assert.equal(r.detail, "already-set");
  assert.equal(map.editor.bridge.log.length, sent);
});
test("append keeps the existing blocks and adds the new ones after them", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const first = await map.blocks("Gate", "broadcast one");
  const r = await map.blocks("Gate", "broadcast two", { append: true });
  assert.equal(r.ok, true);
  assert.equal(r.blocksAfter, first.blocksAfter * 2);
  const grids = await map.editor.grids();
  assert.equal(grids.length, 1);
  assert.deepEqual(describeWorkspace(grids[0].json).channels.sort(), ["one", "two"]);
});
test("an append that would pass 75 blocks is refused and the code stays as it was", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const thirty = Array.from({ length: 30 }, (_, i) => `set V${i} = ${i}`).join("\n");
  const first = await map.blocks("Gate", thirty);
  assert.equal(first.ok, true);
  assert.equal(first.blocksAfter, 60);
  const r = await map.blocks("Gate", thirty, { append: true });
  assert.equal(r.ok, false);
  assert.match(r.detail, /120 blocks/);
  assert.match(r.detail, /Gimkit allows 75 per block code/);
  assert.equal(piecesOf((await map.editor.grids())[0].json), 60);
});
test('"on <channel>" for a Trigger makes the Trigger receive that channel (its code runs when triggered) and says so', async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const r = await map.blocks("Gate", "broadcast done", { on: "go" });
  assert.equal(r.ok, true);
  assert.equal((await deviceNamed(map, "Gate")).options.triggerWhenReceivingOnChannel, "go");
  assert.equal((await map.editor.grids())[0].triggerType, "WHEN_TRIGGERED");
  assert.ok(map.report().warnings.some((w) => /"Gate" now receives "go"/.test(w)));
});
test('"on <other channel>" for a Trigger that already receives a channel is refused with the reason', async () => {
  const map = rehearse();
  await map.trigger("Gate", "go", "r0c0");
  const r = await map.blocks("Gate", "broadcast done", { on: "other" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /"go"/);
  assert.match(r.detail, /"other"/);
  assert.match(r.detail, /one block code/);
  assert.deepEqual(await map.editor.grids(), []);
});
test("a Text device gets one block code per channel, and one for wire pulses", async () => {
  const map = rehearse();
  await map.text("Sign", "r0c0");
  assert.equal((await map.blocks("Sign", 'text = "a"', { on: "one" })).ok, true);
  assert.equal((await map.blocks("Sign", 'text = "b"', { on: "two" })).ok, true);
  assert.equal((await map.blocks("Sign", 'text = "c"', { when: "wire" })).ok, true);
  const grids = (await map.editor.grids()).map((g) => `${g.triggerType}:${g.triggerValue}`).sort();
  assert.deepEqual(grids, ["channel_radio:one", "channel_radio:two", "wire:"]);
});
test("block code on a Text device with no event named is refused with what to add", async () => {
  const map = rehearse();
  await map.text("Sign", "r0c0");
  const r = await map.blocks("Sign", 'text = "a"');
  assert.equal(r.ok, false);
  assert.match(r.detail, /on <channel>/);
  assert.deepEqual(await map.editor.grids(), []);
});
test("a device that has no block code (a Button) is refused with where to put the code instead", async () => {
  const map = rehearse();
  await map.button("Go", "go", "r0c0");
  const r = await map.blocks("Go", "broadcast x");
  assert.equal(r.ok, false);
  assert.match(r.detail, /Button has no block code/);
  assert.match(r.detail, /Trigger/);
});
test("the direct executor itself refuses block code on a device without any", async () => {
  const { editor } = fresh();
  const run = new DirectRun(editor);
  await editor.placeDevice("button", { x: 100, y: 100, name: "Go" });
  const r = await executeDirect(run, { kind: "blocks", name: "Go", program: "broadcast x" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /A Button has no block code in Gimkit Creative/);
});
test("the 7th block code on one device is refused: Gimkit allows 6", async () => {
  const map = rehearse();
  await map.text("Sign", "r0c0");
  for (let i = 0; i < 6; i += 1) assert.equal((await map.blocks("Sign", 'text = "a"', { on: `c${i}` })).ok, true, `block code ${i + 1}`);
  const r = await map.blocks("Sign", 'text = "a"', { on: "c6" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /6 block codes/);
  assert.equal((await map.editor.grids()).length, 6);
});
test("+ on a Text property joins text; on a Number property it adds", async () => {
  const map = rehearse();
  await map.place("trigger", "Words", "r0c0");
  await map.place("trigger", "Sums", "r0c1");
  await map.property("title", "a", { at: "r1c0" });
  await map.property("score", 1, { at: "r1c1" });
  await map.blocks("Words", 'property title = {title} + "b"');
  await map.blocks("Sums", "property score = {score} + 1");
  const words = await deviceNamed(map, "Words");
  const sums = await deviceNamed(map, "Sums");
  const typesOn = async (d) => describeWorkspace((await map.editor.grids(d.id))[0].json).types;
  assert.ok((await typesOn(words)).text_join, "text + text is a join");
  assert.ok(!(await typesOn(words)).math_arithmetic);
  assert.ok((await typesOn(sums)).math_arithmetic, "number + number is arithmetic");
});
test("blocks for a device that is not on the map says to place it first", async () => {
  const run = new DirectRun(fresh().editor);
  const r = await executeDirect(run, { kind: "blocks", name: "Ghost", program: "broadcast x" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /No device named "Ghost" on the map — place it first/);
});

group("actions: wire, unwire, remove, read");
test("wire connects main output to main input and warns which input it assumed", async () => {
  const map = rehearse();
  const report = await map.run(['place button "Go" at r0c0', 'place trigger "Gate" at r0c1', 'wire "Go" -> "Gate"'].join("\n"), { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  const [wire] = await map.editor.wires();
  assert.deepEqual([wire.startConnection, wire.endConnection], ["pressed", "trigger"]);
  assert.equal(report.results.at(-1).detail, "Button pressed → Trigger");
  assert.ok(
    report.warnings.some((w) => /wire "Go" → "Gate"/.test(w) && /Trigger input "Trigger"/.test(w) && /name the connection/.test(w)),
    JSON.stringify(report.warnings),
  );
});
test("a wire with both connections named assumes nothing, so it warns about nothing", async () => {
  const map = rehearse();
  const report = await map.run(['place button "Go" at r0c0', 'place trigger "Gate" at r0c1', 'wire "Go" "Button pressed" -> "Gate" "Deactivate trigger"'].join("\n"), { validate: false });
  assert.equal(report.failed.length, 0, failures(report));
  assert.deepEqual(report.warnings, []);
  assert.equal((await map.editor.wires())[0].endConnection, "deactivate");
});
test("a wrong connection name fails with the list of valid ones and no wire", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  const r = await map.wire("Go", "Gate", { in: "Nope" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /Trigger has no input "Nope"/);
  for (const name of ["Trigger", "Activate trigger", "Deactivate trigger"]) assert.ok(r.detail.includes(`"${name}"`), name);
  assert.deepEqual(await map.editor.wires(), []);
});
test("wiring twice keeps one wire and says it was already wired", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  await map.wire("Go", "Gate");
  const sent = map.editor.bridge.log.length;
  const again = await map.wire("Go", "Gate", { out: "Button pressed", in: "Trigger" });
  assert.equal(again.ok, true);
  assert.match(again.detail, /already wired/);
  assert.equal(map.editor.bridge.log.length, sent);
  assert.equal((await map.editor.wires()).length, 1);
});
test("a second wire between the same two devices replaces the first, and the report says so", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  await map.wire("Go", "Gate", { in: "Trigger" });
  const second = await map.wire("Go", "Gate", { in: "Deactivate trigger" });
  assert.equal(second.ok, true);
  const wires = await map.editor.wires();
  assert.equal(wires.length, 1);
  assert.equal(wires[0].endConnection, "deactivate");
  assert.ok(map.report().warnings.some((w) => /replaced/.test(w)), JSON.stringify(map.report().warnings));
});
test("wire to a device that is not on the map fails and says to place it first", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  const r = await map.wire("Go", "Ghost");
  assert.equal(r.ok, false);
  assert.match(r.detail, /"Ghost"/);
  assert.match(r.detail, /place it first/);
});
test("unwire removes the wire; unwiring again is fine and says there was none", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  await map.wire("Go", "Gate");
  const r = await map.unwire("Go", "Gate");
  assert.equal(r.ok, true);
  assert.match(r.detail, /1 wire\(s\) removed/);
  assert.deepEqual(await map.editor.wires(), []);
  const again = await map.unwire("Go", "Gate");
  assert.equal(again.ok, true);
  assert.match(again.detail, /no wire there/);
});
test("remove takes the device off the map with its wires and block code", async () => {
  const map = rehearse();
  await map.place("button", "Go", "r0c0");
  await map.place("trigger", "Gate", "r0c1");
  await map.wire("Go", "Gate");
  await map.blocks("Gate", "broadcast x");
  const r = await map.remove("Gate");
  assert.equal(r.ok, true);
  assert.match(r.detail, /removed Trigger/);
  assert.equal(await deviceNamed(map, "Gate"), null);
  assert.deepEqual(await map.editor.wires(), []);
  assert.deepEqual(await map.editor.grids(), []);
  assert.equal((await map.editor.status()).memory.used, 50);
});
test("removing a device that is not there is not an error", async () => {
  const map = rehearse();
  const r = await map.remove("Ghost");
  assert.equal(r.ok, true);
  assert.match(r.detail, /not on the map/);
});
test("after remove, the name is free: the same name can be placed again as a new device", async () => {
  const map = rehearse();
  const first = await map.place("trigger", "Gate", "r0c0");
  await map.remove("Gate");
  const second = await map.place("trigger", "Gate", "r0c1");
  assert.equal(second.ok, true);
  assert.notEqual(second.id, first.id);
  const configured = await map.trigger("Gate", "go");
  assert.equal(configured.ok, true);
  assert.equal(configured.id, second.id);
  assert.equal((await ofType(map, "trigger")).length, 1);
});
test("after remove, a command that still names the removed device fails — it must not hit another device at the old spot", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.remove("Gate");
  await map.place("button", "Other", "r0c0"); // lands where "Gate" used to be
  const before = JSON.stringify((await deviceNamed(map, "Other")).options);
  const r = await map.option("Gate", "Visible In-Game", "No");
  assert.equal(r.ok, false, `option "Gate" was applied to ${JSON.stringify(r.set)} on device ${r.id}`);
  assert.match(r.detail, /"Gate"/);
  assert.equal(JSON.stringify((await deviceNamed(map, "Other")).options), before, 'the Button "Other" was changed by a command that named "Gate"');
});
test("after remove, a wire from the removed name fails — it must not wire the device now at that spot", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  await map.place("trigger", "Target", "r0c1");
  await map.remove("Gate");
  await map.place("button", "Other", "r0c0");
  const r = await map.wire("Gate", "Target");
  assert.equal(r.ok, false, `wire "Gate" → "Target" was made: ${r.detail}`);
  assert.deepEqual(await map.editor.wires(), []);
});
test("read reports a device's type, name, position, options by label, and block codes", async () => {
  const map = rehearse();
  await map.trigger("Gate", "go", "world 16000,16000");
  await map.option("Gate", "Trigger Delay", 2);
  await map.blocks("Gate", "broadcast done");
  const r = await map.read("Gate");
  assert.equal(r.ok, true);
  assert.deepEqual([r.panel.type, r.panel.name, r.panel.x, r.panel.y], ["Trigger", "Gate", 16000, 16000]);
  assert.equal(r.panel.options["Trigger when receiving on"], "go");
  assert.equal(r.panel.options["Trigger Delay"], "2");
  assert.equal(r.panel.options["Visible In-Game"], "Yes");
  assert.equal(r.panel.blocks.length, 1);
  assert.deepEqual(r.panel.blocks[0].channels, ["done"]);
});
test("read of a Property gives its name, type, scope and default", async () => {
  const map = rehearse();
  await map.property("score", 7, { at: "r0c0", scope: "team" });
  const r = await map.read("score");
  assert.equal(r.ok, true);
  assert.deepEqual([r.panel.propertyName, r.panel.propertyType, r.panel.scope, r.panel.default], ["score", "Number", "team", 7]);
});
test('read of a Number Property shows its number under "Default Value" (the default the editor shows)', async () => {
  const map = rehearse();
  await map.property("score", 7, { at: "r0c0" });
  const r = await map.read("score");
  assert.equal(String(r.panel.options["Default Value"]), "7", `options: ${JSON.stringify(r.panel.options)}`);
});
test("read of a device that is not on the map fails", async () => {
  const map = rehearse();
  const r = await map.read("Ghost");
  assert.equal(r.ok, false);
  assert.match(r.detail, /No device named "Ghost"/);
});

group("actions: which device a command means");
test("two devices with the same name make a command by that name an error that says how to choose", async () => {
  const { editor } = fresh();
  const run = new DirectRun(editor);
  await editor.placeDevice("trigger", { x: 5000, y: 5000, name: "Twin" });
  await editor.placeDevice("trigger", { x: 6000, y: 6000, name: "Twin" });
  const r = await executeDirect(run, { kind: "option", name: "Twin", label: "Trigger Delay", value: 1 });
  assert.equal(r.ok, false);
  assert.match(r.detail, /2 devices are named "Twin"/);
  assert.match(r.detail, /different name/);
  const near = await executeDirect(run, { kind: "option", name: "Twin", label: "Trigger Delay", value: 1, x: 6010, y: 6000, world: true });
  assert.equal(near.ok, true, near.detail);
  const twins = await editor.devices();
  assert.deepEqual(twins.map((d) => d.options.triggerDelay), [undefined, 1], "the one at the given position was meant");
});
test("names are matched without regard to upper and lower case", async () => {
  const map = rehearse();
  await map.place("trigger", "Gate", "r0c0");
  const r = await map.option("gate", "Trigger Delay", 2);
  assert.equal(r.ok, true);
  assert.equal((await deviceNamed(map, "Gate")).options.triggerDelay, 2);
});
test("two different names configured at the same spot must not silently become one device", async () => {
  const map = rehearse();
  const report = await map.run(['trigger "A" receives go at r0c0', 'trigger "B" receives stop at r0c0', 'button "X" transmits go at r1c0', 'button "Y" transmits stop at r1c1'].join("\n"));
  const triggers = await ofType(map, "trigger");
  const merged = report.failed.length === 0 && triggers.length === 1;
  assert.ok(!merged, `the report shows no problem, but the map has one Trigger (${triggers.map((d) => `"${d.name}" receives "${d.options.triggerWhenReceivingOnChannel}"`).join(", ")}) for "A" and "B"`);
});
test("a command by name does not fall back to some other device that happens to sit at the given spot", async () => {
  const map = rehearse();
  await map.trigger("A", "go", "r0c0");
  const r = await map.trigger("B", "stop", "r0c0");
  const a = await deviceNamed(map, "A");
  assert.equal(a.options.triggerWhenReceivingOnChannel, "go", `trigger "B" … changed the Trigger named "A" (result: ${JSON.stringify({ ok: r.ok, detail: r.detail })})`);
});

group("actions: things a rehearsal cannot do");
test("click, press and screenshot are not done in a rehearsal, and say so", async () => {
  const map = rehearse();
  const report = await map.run(["click 100,100", "press e", "screenshot shot"].join("\n"));
  assert.equal(report.failed.length, 0, failures(report));
  assert.deepEqual(report.results.map((r) => r.detail), ["not done in a rehearsal", "not done in a rehearsal", "not done in a rehearsal"]);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("the screenshot verb is a no-op in a rehearsal too", async () => {
  const map = rehearse();
  const r = await map.screenshot("after");
  assert.equal(r.ok, true);
  assert.equal(r.detail, "not done in a rehearsal");
});
test("without a rehearsal and without a page, click / press / screenshot fail and say a browser is needed", async () => {
  const run = new DirectRun(fresh().editor);
  for (const action of [{ kind: "click", x: 1, y: 1 }, { kind: "press", key: "e" }, { kind: "screenshot" }]) {
    const r = await executeDirect(run, action);
    assert.equal(r.ok, false, action.kind);
    assert.match(r.detail, new RegExp(`${action.kind} needs a browser page`));
  }
});
test("wait, note and prepare work in a rehearsal", async () => {
  const map = rehearse();
  const report = await map.run(["wait 1", "note hello", "prepare"].join("\n"));
  assert.equal(report.failed.length, 0, failures(report));
  assert.equal(report.ok, 3);
});
test("an action kind nobody knows is a failed result, not a crash", async () => {
  const run = new DirectRun(fresh().editor);
  const r = await executeDirect(run, { kind: "teleport" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /teleport/);
});

group("actions: running the same script again");
const WHOLE_MAP = [
  "layout origin 200,200 gap 120,90",
  'place lifecycle "Start" at r0c0 { "When event occurs, transmit on" = go }',
  "property n = 0 at r0c1",
  'property title = "hi" at r0c2',
  'button "Go" transmits go message "Press" at r1c0',
  'trigger "Count" receives go delay 1 at r1c1',
  'text "Hello there" size 30 at r1c2',
  'place counter "C" at r2c0',
  "place trigger at r2c1",
  'wire "Go" "Button pressed" -> "Count" "Trigger"',
  'wire "Count" -> "C" "Increment counter"',
  'blocks "Count" { property n = {n} + 1; broadcast shown }',
  'blocks "Hello there" on shown { text = "n is " + {n} }',
  'options "Count" { Max Triggers = 3 }',
  'option map "Game Clock" = "Count Up"',
].join("\n");
test("a second run in the same session changes nothing and sends nothing", async () => {
  const map = rehearse();
  const first = await map.run(WHOLE_MAP);
  assert.equal(first.failed.length, 0, failures(first));
  const before = await snapshot(map.editor);
  const sent = map.editor.bridge.log.length;
  const second = await map.run(WHOLE_MAP);
  assert.equal(second.failed.length, 0, failures(second));
  assert.equal(await snapshot(map.editor), before);
  assert.deepEqual(typesSent(map.editor.bridge, sent), []);
});
test("a second run in a NEW session (like running gkc again) duplicates no device, wire or block code", async () => {
  const bridge = new FakeBridge();
  const first = await runnerOn(bridge).run(parseScript(WHOLE_MAP));
  assert.equal(first.failed.length, 0, failures(first));
  const editor = new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 });
  const counts = async () => ({ devices: (await editor.devices()).length, wires: (await editor.wires()).length, grids: (await editor.grids()).length });
  const before = await snapshot(editor);
  const had = await counts();
  assert.deepEqual(had, { devices: 9, wires: 2, grids: 2 });
  const sent = bridge.log.length;
  const second = await runnerOn(bridge).run(parseScript(WHOLE_MAP));
  assert.equal(second.failed.length, 0, failures(second));
  assert.deepEqual(await counts(), had);
  assert.equal(await snapshot(editor), before);
  assert.deepEqual(typesSent(bridge, sent), []);
});
test("the second run says what it found: already-present, already-set, already wired", async () => {
  const map = rehearse();
  await map.run(WHOLE_MAP);
  const second = await map.run(WHOLE_MAP);
  const fresh2 = second.results.slice(second.results.length / 2);
  const detailOf = (start) => (fresh2.find((r) => r.action.startsWith(start)) || {}).detail;
  assert.match(detailOf("place Lifecycle"), /already-present/);
  assert.equal(detailOf('property "n"'), "already-set");
  assert.equal(detailOf('button "Go"'), "already-set");
  assert.equal(detailOf('trigger "Count"'), "already-set");
  assert.match(detailOf('wire "Go"'), /already wired/);
  assert.equal(detailOf('blocks on "Count"'), "already-set");
});
test("the examples can be run twice without changing the map the second time", async () => {
  const fs = await import("fs");
  const { fromRoot } = await import("./harness.mjs");
  for (const file of ["hello.gkc", "xor-nn.gkc"]) {
    const src = fs.readFileSync(fromRoot("examples", file), "utf8");
    const bridge = new FakeBridge();
    const first = await runnerOn(bridge).run(parseScript(src));
    assert.equal(first.failed.length, 0, `${file}: ${failures(first)}`);
    const sent = bridge.log.length;
    const second = await runnerOn(bridge).run(parseScript(src));
    assert.equal(second.failed.length, 0, `${file}: ${failures(second)}`);
    assert.deepEqual(typesSent(bridge, sent), [], file);
  }
});
test("an append is the one thing that repeats on a re-run — and validation warns about exactly that", async () => {
  const map = rehearse();
  const src = ['place trigger "Gate" at r0c0', 'trigger "Gate" receives go', 'button "Go" transmits go at r0c1', 'blocks "Gate" append { broadcast go }'].join("\n");
  const first = await map.run(src);
  assert.ok(first.warnings.some((w) => /append/.test(w) && /re-running/.test(w)), JSON.stringify(first.warnings));
  const one = piecesOf((await map.editor.grids())[0].json);
  await map.run(src);
  assert.equal(piecesOf((await map.editor.grids())[0].json), one * 2);
});

group("actions: the plan lines of a dry run");
const planOf = (line) => describeDirect(parseScript(line)[0]);
test("every kind the direct driver executes is listed", () => {
  for (const kind of ["prepare", "place", "property", "button", "trigger", "text", "option", "blocks", "wire", "unwire", "remove", "read", "wait", "click", "press", "screenshot", "note"]) {
    assert.ok(DIRECT_KINDS.includes(kind), kind);
  }
});
test("place, wire, unwire and remove name the message they send", () => {
  assert.match(planOf('place trigger "Gate" at r0c0 { Trigger Delay = 2 }')[0], /^PLACE_DEVICE Trigger named "Gate".*Trigger Delay = 2/);
  assert.match(planOf('wire "Go" "Button pressed" -> "Gate" "Trigger"')[0], /^PLACE_WIRE "Go" \(Button pressed\) → "Gate" \(Trigger\)$/);
  assert.match(planOf('unwire "Go" -> "Gate"')[0], /^REMOVE_WIRE "Go" → "Gate"$/);
  assert.match(planOf('remove "Gate"')[0], /^REMOVE_DEVICE "Gate"/);
});
test("configuring commands say what they set", () => {
  assert.match(planOf("property score = 5 scope player")[0], /Property "score".*Property Type = Number.*Default Value = 5.*Property Scope = player/);
  assert.match(planOf('button "Go" transmits start')[0], /Button "Go": When button pressed, transmit on = "start"/);
  assert.match(planOf('trigger "Gate" receives start')[0], /Trigger "Gate": Trigger when receiving on = "start"/);
  assert.match(planOf('text "Hi"')[0], /Text = "Hi"/);
  assert.match(planOf('option "Gate" "Trigger Delay" = 2')[0], /"Gate": Trigger Delay = 2/);
});
test("blocks plans the create and the JOIN → SET → LEAVE with the block count", () => {
  const steps = planOf('blocks "Gate" on go append { broadcast x }');
  assert.equal(steps.length, 2);
  assert.match(steps[0], /CREATE_CODE_GRID on "Gate" for channel "go" \(if missing\)/);
  assert.match(steps[1], /JOIN_CODE_GRID → SET_CODE_GRID_JSON \(2 blocks, appended to the existing code\) → LEAVE_CODE_GRID/);
  assert.match(planOf('blocks "Gate" when triggered { broadcast x }')[0], /when triggered/);
});
test("the plan shows options by the label people see in the editor, not by an internal key", () => {
  const button = planOf('button "Go" transmits start message "Press me"')[0];
  assert.match(button, /Button Message/, button);
  const trigger = planOf('trigger "Gate" receives start hidden')[0];
  assert.match(trigger, /Visible In-Game/, trigger);
});
test("channelOptions splits a device's channel options into sending and listening", () => {
  const trigger = channelOptions("trigger");
  assert.deepEqual(trigger.sends.map((o) => o.key), ["channelToTrigger"]);
  assert.ok(trigger.listens.some((o) => o.key === "triggerWhenReceivingOnChannel"));
  assert.ok(trigger.listens.every((o) => /receiv/i.test(o.label)));
  assert.deepEqual(channelOptions("no such device"), { sends: [], listens: [] });
});

// ================================================================== terrain
group("direct editor: terrain");
const tilesOf = async (editor, box) => (await editor.terrain(box)).map((t) => `${t.layer}:${t.x},${t.y}:${t.terrain}${t.wall ? ":wall" : ""}`).sort();
test("fillTerrain paints one tile: layer 3, a floor, 2 memory", async () => {
  const { bridge, editor } = fresh();
  const r = await editor.fillTerrain("Grass", { x: 240, y: 240 });
  assert.deepEqual(r, { placed: 1, replaced: 0, unchanged: 0, memory: 2 });
  assert.deepEqual(bridge.log, [{ type: "PLACE_TERRAIN", payload: { depth: 3, terrain: "Grass", x: 240, y: 240, collides: false } }]);
  assert.deepEqual(await editor.terrain(), [{ x: 240, y: 240, layer: 3, terrain: "Grass", wall: false }]);
  const s = await editor.status();
  assert.equal(s.memory.used, 2);
  assert.equal(s.counts.tiles, 1);
});
test("a box of tiles is painted cell by cell; the corners can be given in either order", async () => {
  const { bridge, editor } = fresh();
  const r = await editor.fillTerrain("Grass", { x1: 242, y1: 241, x2: 240, y2: 240 });
  assert.deepEqual(r, { placed: 6, replaced: 0, unchanged: 0, memory: 12 });
  assert.equal(typesSent(bridge).filter((t) => t === "PLACE_TERRAIN").length, 6);
  const cells = (await editor.terrain()).map((t) => `${t.x},${t.y}`).sort();
  assert.deepEqual(cells, ["240,240", "240,241", "241,240", "241,241", "242,240", "242,241"]);
});
test("a wall tile costs 3 memory and is stored as a wall", async () => {
  const { editor } = fresh();
  const r = await editor.fillTerrain("Boardwalk", { x: 10, y: 10, wall: true });
  assert.equal(r.memory, 3);
  assert.equal((await editor.status()).memory.used, 3);
  assert.deepEqual(await editor.terrain(), [{ x: 10, y: 10, layer: 3, terrain: "Boardwalk", wall: true }]);
});
test("the terrain is named as the editor shows it, in any case; the server gets its id", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("grass", { x: 1, y: 1 });
  await editor.fillTerrain("Blastball Court", { x: 2, y: 1 });
  assert.deepEqual(bridge.log.map((m) => m.payload.terrain), ["Grass", "Concrete Blastball Field"]);
});
test("painting what is already there sends nothing", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("Grass", { x1: 240, y1: 240, x2: 242, y2: 241 });
  const before = bridge.log.length;
  const r = await editor.fillTerrain("Grass", { x1: 240, y1: 240, x2: 242, y2: 241 });
  assert.deepEqual(r, { placed: 0, replaced: 0, unchanged: 6, memory: 0 });
  assert.equal(bridge.log.length, before);
});
test("a box that overlaps painted cells only paints the rest", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x: 240, y: 240 });
  const r = await editor.fillTerrain("Grass", { x1: 240, y1: 240, x2: 242, y2: 240 });
  assert.deepEqual(r, { placed: 2, replaced: 0, unchanged: 1, memory: 4 });
});
test("another terrain on painted cells replaces them: the old tiles are removed first (the server ignores a place onto a tile)", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("Grass", { x1: 240, y1: 240, x2: 241, y2: 240 });
  const from = bridge.log.length;
  const r = await editor.fillTerrain("Boardwalk", { x1: 240, y1: 240, x2: 241, y2: 240, wall: true });
  assert.deepEqual(r, { placed: 2, replaced: 2, unchanged: 0, memory: 2 }, "two floors (2 each) became two walls (3 each)");
  assert.deepEqual(typesSent(bridge, from), ["REMOVE_TERRAIN", "REMOVE_TERRAIN", "PLACE_TERRAIN", "PLACE_TERRAIN"]);
  assert.deepEqual(await tilesOf(editor), ["3:240,240:Boardwalk:wall", "3:241,240:Boardwalk:wall"]);
  assert.equal((await editor.status()).memory.used, 6);
});
test("turning a floor into a wall of the same terrain is a change too", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x: 5, y: 5 });
  const r = await editor.fillTerrain("Grass", { x: 5, y: 5, wall: true });
  assert.deepEqual(r, { placed: 1, replaced: 1, unchanged: 0, memory: 1 });
  assert.equal((await editor.terrain())[0].wall, true);
});
test("replace: false paints only the empty cells", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x: 240, y: 240 });
  const r = await editor.fillTerrain("Boardwalk", { x1: 239, y1: 240, x2: 240, y2: 240, replace: false });
  assert.deepEqual(r, { placed: 1, replaced: 0, unchanged: 1, memory: 2 });
  assert.deepEqual(await tilesOf(editor), ["3:239,240:Boardwalk", "3:240,240:Grass"]);
});
test("layers stack: one cell holds a tile on each layer", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x: 240, y: 240 });
  const r = await editor.fillTerrain("Boardwalk", { x: 240, y: 240, layer: 2 });
  assert.deepEqual(r, { placed: 1, replaced: 0, unchanged: 0, memory: 2 });
  assert.deepEqual(await tilesOf(editor), ["2:240,240:Boardwalk", "3:240,240:Grass"]);
});
test("terrain(box) lists only the tiles inside the box", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x1: 10, y1: 10, x2: 14, y2: 10 });
  assert.deepEqual((await editor.terrain({ x1: 11, y1: 10, x2: 12, y2: 10 })).map((t) => t.x).sort(), [11, 12]);
  assert.deepEqual(await editor.terrain({ x1: 100, y1: 100, x2: 110, y2: 110 }), []);
  assert.equal((await editor.terrain()).length, 5);
});
test("a layer that does not exist is refused: layers are 1 to 5", async () => {
  const { bridge, editor } = fresh();
  for (const layer of [0, 6, -1, 2.5]) {
    const err = await errorOf(() => editor.fillTerrain("Grass", { x: 1, y: 1, layer }));
    assert.match(err.message, new RegExp(`Terrain layer ${String(layer).replace(".", "\\.")} does not exist — layers are 1 \\(bottom\\) to 5 \\(top\\)`), String(layer));
  }
  for (const layer of [1, 5]) await editor.fillTerrain("Grass", { x: 1, y: 1, layer });
  assert.equal(typesSent(bridge).length, 2);
});
test("a position that is not a whole tile number is refused (the server would store 240.5 as given)", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.fillTerrain("Grass", { x: 240.5, y: 240 }));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /whole tile numbers \(a tile is 64 pixels\) — got 240\.5/);
  assert.equal(bridge.log.length, 0);
});
test("a position outside the map is refused, with the range that exists", async () => {
  const { bridge, editor } = fresh();
  for (const at of [{ x: 500, y: 240 }, { x: -1, y: 240 }, { x: 240, y: 500 }, { x1: 498, y1: 0, x2: 501, y2: 0 }]) {
    const err = await errorOf(() => editor.fillTerrain("Grass", at));
    assert.match(err.message, /is outside the map \(tiles 0 to 499 across, 0 to 499 down\)/, JSON.stringify(at));
  }
  await editor.fillTerrain("Grass", { x: 0, y: 0 });
  await editor.fillTerrain("Grass", { x: 499, y: 499 });
  assert.equal(bridge.log.length, 2);
});
test("an unknown terrain is refused before anything is sent", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.fillTerrain("Gras", { x: 1, y: 1 }));
  assert.match(err.message, /Unknown terrain "Gras"/);
  assert.equal(bridge.log.length, 0);
});
test("fillTerrain without a position says a position is missing", async () => {
  const { editor } = fresh();
  const err = await errorOf(() => editor.fillTerrain("Grass", {}));
  assert.ok(!/undefined/.test(err.message), `the message is: ${err.message}`);
});
test("more than 4000 tiles in one go is refused, with the count", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.fillTerrain("Grass", { x1: 0, y1: 0, x2: 99, y2: 99 }));
  assert.match(err.message, /10000 tiles in one go — the limit here is 4000/);
  assert.equal(bridge.log.length, 0);
});
test("tiles that do not fit in the map's memory are refused, with the numbers", async () => {
  const { bridge, editor } = fresh({ maxMemory: 5 });
  const err = await errorOf(() => editor.fillTerrain("Grass", { x1: 0, y1: 0, x2: 2, y2: 0 }));
  assert.match(err.message, /Not enough map memory for 3 Grass tile\(s\) \(0 used \+ 6 needed > 5\)/);
  assert.equal(bridge.log.length, 0);
  await editor.fillTerrain("Grass", { x1: 0, y1: 0, x2: 1, y2: 0 });
});
test("a terrain that the map's style does not have is refused", async () => {
  const { editor } = fresh({ mapStyle: "platformer" });
  const err = await errorOf(() => editor.fillTerrain("Boardwalk", { x: 1, y: 1 }));
  assert.match(err.message, /Boardwalk terrain does not exist in platformer maps/);
});
test("Gimkit allows 2500 wall tiles: the tile after that is refused", async () => {
  const { editor } = fresh();
  await editor.fillTerrain("Grass", { x1: 0, y1: 0, x2: 49, y2: 49, wall: true });
  const err = await errorOf(() => editor.fillTerrain("Grass", { x: 100, y: 0, wall: true }));
  assert.match(err.message, /Gimkit allows 2500 wall tiles per map: there are 2500 and this would add 1/);
  await editor.fillTerrain("Grass", { x: 100, y: 0 });
  assert.equal((await editor.terrain()).length, 2501, "a floor tile is still fine");
});
test("clearTerrain removes one layer of a box, or every layer when none is named", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("Grass", { x1: 10, y1: 10, x2: 11, y2: 10 });
  await editor.fillTerrain("Boardwalk", { x1: 10, y1: 10, x2: 11, y2: 10, layer: 2 });
  assert.deepEqual(await editor.clearTerrain({ x: 10, y: 10, layer: 2 }), { removed: 1 });
  assert.deepEqual(lastSent(bridge, "REMOVE_TERRAIN").payload, { depth: 2, x: 10, y: 10 });
  assert.deepEqual(await tilesOf(editor), ["2:11,10:Boardwalk", "3:10,10:Grass", "3:11,10:Grass"]);
  assert.deepEqual(await editor.clearTerrain({ x1: 10, y1: 10, x2: 11, y2: 10 }), { removed: 3 });
  assert.deepEqual(await editor.terrain(), []);
});
test("clearing gives the memory back; clearing where nothing is sends nothing", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("Grass", { x: 10, y: 10 });
  await editor.fillTerrain("Grass", { x: 11, y: 10, wall: true });
  assert.equal((await editor.status()).memory.used, 5);
  await editor.clearTerrain({ x1: 10, y1: 10, x2: 11, y2: 10 });
  assert.equal((await editor.status()).memory.used, 0);
  const before = bridge.log.length;
  assert.deepEqual(await editor.clearTerrain({ x1: 10, y1: 10, x2: 11, y2: 10 }), { removed: 0 });
  assert.equal(bridge.log.length, before);
});
test("clearTerrain checks its box and layer like fillTerrain does", async () => {
  const { editor } = fresh();
  assert.match((await errorOf(() => editor.clearTerrain({ x: 600, y: 1 }))).message, /outside the map/);
  assert.match((await errorOf(() => editor.clearTerrain({ x: 1.5, y: 1 }))).message, /whole tile numbers/);
  assert.match((await errorOf(() => editor.clearTerrain({ x: 1, y: 1, layer: 9 }))).message, /Terrain layer 9 does not exist/);
});
test("terrain cannot be painted or cleared during a test game", async () => {
  const { bridge, editor } = fresh();
  await editor.fillTerrain("Grass", { x: 10, y: 10 });
  await editor.startGame({ timeoutMs: 500 });
  const before = bridge.log.length;
  assert.match((await errorOf(() => editor.fillTerrain("Grass", { x: 11, y: 10 }))).message, /The map is in "game" mode/);
  assert.match((await errorOf(() => editor.clearTerrain({ x: 10, y: 10 }))).message, /The map is in "game" mode/);
  assert.equal(bridge.log.length, before);
});

group("stand-in server: terrain rules (facts §7)");
const tile = (over = {}) => ({ depth: 3, terrain: "Grass", x: 10, y: 10, collides: false, ...over });
test("a tile is placed with PLACE_TERRAIN and removed with REMOVE_TERRAIN; a floor costs 2, a wall 3", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_TERRAIN", tile());
  await bridge.call("send", "PLACE_TERRAIN", tile({ x: 11, collides: true }));
  assert.deepEqual(await bridge.call("terrain"), [[10, 10, 3, "Grass", 0], [11, 10, 3, "Grass", 1]]);
  assert.equal((await bridge.call("status")).memory.used, 5);
  await bridge.call("send", "REMOVE_TERRAIN", { depth: 3, x: 11, y: 10 });
  assert.equal((await bridge.call("status")).memory.used, 2);
  assert.equal((await bridge.call("terrain")).length, 1);
});
test("layers are 1 to 5: depths 0, -1 and 10 are ignored", async () => {
  const { bridge } = fresh();
  for (const depth of [0, -1, 10]) await bridge.call("send", "PLACE_TERRAIN", tile({ depth }));
  assert.deepEqual(await bridge.call("terrain"), []);
  for (const depth of [1, 2, 3, 4, 5]) await bridge.call("send", "PLACE_TERRAIN", tile({ depth }));
  assert.equal((await bridge.call("terrain")).length, 5, "different layers of one cell stack");
});
test("an unknown terrain id and a position outside the map are ignored", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_TERRAIN", tile({ terrain: "No Such Terrain" }));
  await bridge.call("send", "PLACE_TERRAIN", tile({ x: 500 }));
  await bridge.call("send", "PLACE_TERRAIN", tile({ y: -1 }));
  assert.deepEqual(await bridge.call("terrain"), []);
  assert.equal((await bridge.call("status")).memory.used, 0);
});
test("placing onto a cell and layer that already has a tile does nothing", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_TERRAIN", tile());
  await bridge.call("send", "PLACE_TERRAIN", tile({ terrain: "Boardwalk", collides: true }));
  assert.deepEqual(await bridge.call("terrain"), [[10, 10, 3, "Grass", 0]]);
  assert.equal((await bridge.call("status")).memory.used, 2);
});
test("removing a tile that is not there changes nothing", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_TERRAIN", tile());
  await bridge.call("send", "REMOVE_TERRAIN", { depth: 2, x: 10, y: 10 });
  await bridge.call("send", "REMOVE_TERRAIN", { depth: 3, x: 99, y: 99 });
  assert.equal((await bridge.call("terrain")).length, 1);
  assert.equal((await bridge.call("status")).memory.used, 2);
});
test("terrain cannot be changed during a game", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_TERRAIN", tile());
  await bridge.call("send", "START_GAME", {});
  await bridge.call("send", "PLACE_TERRAIN", tile({ x: 11 }));
  await bridge.call("send", "REMOVE_TERRAIN", { depth: 3, x: 10, y: 10 });
  assert.deepEqual(await bridge.call("terrain"), [[10, 10, 3, "Grass", 0]]);
});

group("stand-in server: wires (facts §4)");
test("A → B and B → A are two different wires", async () => {
  const { editor } = fresh();
  const a = await editor.placeDevice("trigger", { x: 100, y: 100 });
  const b = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const ab = await editor.placeWire({ from: a.id, to: b.id, toConnection: "Trigger" });
  const ba = await editor.placeWire({ from: b.id, to: a.id, toConnection: "Trigger" });
  assert.equal(ab.wire.id, `${a.id}-${b.id}`, "a wire's id is <start id>-<end id>");
  assert.equal(ba.wire.id, `${b.id}-${a.id}`);
  assert.equal((await editor.wires()).length, 2);
  assert.equal((await editor.status()).memory.used, 40 + 40 + 10 + 10);
});
test("a second PLACE_WIRE for the same pair replaces the first: same id, no extra memory", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "btn1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "trigger" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "deactivate" });
  assert.deepEqual(await bridge.call("wires"), [{ id: "btn1-trg1", startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "deactivate" }]);
  assert.equal((await bridge.call("status")).memory.used, 50 + 40 + 10);
});
test("PLACE_WIRE with a connection the device type does not have, or a device that is not there, is ignored", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "btn1", deviceTypeId: "button", options: "{}", x: 1, y: 1 });
  await bridge.call("send", "PLACE_DEVICE", { id: "trg1", deviceTypeId: "trigger", options: "{}", x: 9, y: 9 });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "nope", endConnection: "trigger" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "trg1", startConnection: "pressed", endConnection: "nope" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: "btn1", endDevice: "gone", startConnection: "pressed", endConnection: "trigger" });
  assert.deepEqual(await bridge.call("wires"), []);
  assert.equal((await bridge.call("status")).memory.used, 90);
});
test("the editor reports the replaced connections when a wire is replaced", async () => {
  const { editor } = fresh();
  const b = await editor.placeDevice("button", { x: 100, y: 100 });
  const t = await editor.placeDevice("trigger", { x: 300, y: 100 });
  const first = await editor.placeWire({ from: b.id, to: t.id });
  assert.equal(first.replaced, null);
  const second = await editor.placeWire({ from: b.id, to: t.id, toConnection: "Deactivate trigger" });
  assert.equal(second.created, false);
  assert.deepEqual(second.replaced, { out: "Button pressed", in: "Trigger" });
});

group("direct editor: ghost wires and re-reading the map");
test("the stand-in has no ghost wires; resync() asks for the whole map again", async () => {
  const { editor } = fresh();
  assert.deepEqual(await editor.ghostWires(), []);
  assert.equal((await editor.status()).ghostWires, 0);
  assert.equal(await editor.resync(), true);
});
test("ghost wires are left out of wires() and listed by ghostWires()", async () => {
  const { bridge, editor } = fresh();
  const real = { id: "a-b", startDevice: "a", endDevice: "b", startConnection: "pressed", endConnection: "trigger" };
  const ghost = { id: "a-c", startDevice: "a", endDevice: "c", startConnection: "pressed", endConnection: "trigger", ghost: true };
  bridge._wires = (opts) => (opts && opts.ghosts ? [real, ghost] : [real]);
  assert.deepEqual(await editor.wires(), [real]);
  assert.deepEqual(await editor.ghostWires(), [ghost]);
});
test("resync() that gets no answer is an error that says so", async () => {
  const { bridge, editor } = fresh();
  bridge._resync = () => false;
  const err = await errorOf(() => editor.resync());
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /did not answer a request for the map's current state/);
});

group("direct editor: finding a device by name");
test("deviceNamed finds by device name, then a Property's name, then a Text's text — whatever the capitals", async () => {
  const { editor } = fresh();
  const gate = await editor.placeDevice("trigger", { x: 100, y: 100, name: "Gate" });
  const score = await editor.placeDevice("property", { x: 300, y: 100, options: { propertyName: "score" } });
  const sign = await editor.placeDevice("text", { x: 500, y: 100, options: { text: "Welcome" } });
  assert.equal((await editor.deviceNamed("gate")).id, gate.id);
  assert.equal((await editor.deviceNamed("SCORE")).id, score.id);
  assert.equal((await editor.deviceNamed(" welcome ")).id, sign.id);
});
test("a device's own name wins over another device's text or property name", async () => {
  const { editor } = fresh();
  await editor.placeDevice("text", { x: 100, y: 100, options: { text: "Go" } });
  const button = await editor.placeDevice("button", { x: 300, y: 100, name: "Go" });
  assert.equal((await editor.deviceNamed("Go")).id, button.id);
});
test("deviceNamed with a type only looks at that type", async () => {
  const { editor } = fresh();
  await editor.placeDevice("trigger", { x: 100, y: 100, name: "Go" });
  const button = await editor.placeDevice("button", { x: 300, y: 100, name: "Go" });
  assert.equal((await editor.deviceNamed("Go", { type: "button" })).id, button.id);
  assert.match((await errorOf(() => editor.deviceNamed("Go", { type: "counter" }))).message, /No Counter named "Go" on the map/);
});
test("no device, or more than one, by that name is an error that says which", async () => {
  const { editor } = fresh();
  assert.match((await errorOf(() => editor.deviceNamed("Nobody"))).message, /No device named "Nobody" on the map/);
  await editor.placeDevice("trigger", { x: 100, y: 100, name: "Twin" });
  await editor.placeDevice("trigger", { x: 300, y: 100, name: "Twin" });
  const err = await errorOf(() => editor.deviceNamed("Twin"));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /2 devices answer to "Twin" — give each a different name/);
});

group("direct editor: inside a test game");
test("player() says where this account's character stands (the middle of the map without a Spawn Pad)", async () => {
  const { editor } = fresh();
  const me = await editor.player();
  assert.deepEqual([me.x, me.y], [16000, 16000]);
});
test("pressButton sends the player's press: MESSAGE_FOR_DEVICE { key: interacted }", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 16050, y: 16000, name: "Go" });
  await editor.startGame({ timeoutMs: 500 });
  const r = await editor.pressButton(b.id);
  assert.deepEqual(r, { pressed: true, distance: 50 });
  assert.deepEqual(bridge.log.at(-1), { type: "MESSAGE_FOR_DEVICE", payload: { key: "interacted", deviceId: b.id } });
});
test("a press only counts within the button's Radius: further away it is refused with both positions", async () => {
  const { bridge, editor } = fresh();
  const near = await editor.placeDevice("button", { x: 16000, y: 16100, name: "Edge" });
  const far = await editor.placeDevice("button", { x: 16000, y: 16101, name: "Far" });
  await editor.startGame({ timeoutMs: 500 });
  assert.equal((await editor.pressButton(near.id)).distance, 100, "exactly at the default Radius of 100 still counts");
  const before = bridge.log.length;
  const err = await errorOf(() => editor.pressButton(far.id));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /The player stands at \(16000, 16000\), 101 away from the button "Far" at \(16000, 16101\)/);
  assert.match(err.message, /within its Radius \(100\)/);
  assert.match(err.message, /Spawn Pad/);
  assert.equal(bridge.log.length, before, "nothing was sent");
});
test("a button with a larger Radius can be pressed from further away", async () => {
  const { editor } = fresh();
  // 300 is the largest Radius a Button has (Gimkit moves a larger number down to it).
  const b = await editor.placeDevice("button", { x: 16000, y: 16300, options: { radius: 300 } });
  await editor.startGame({ timeoutMs: 500 });
  assert.equal((await editor.pressButton(b.id)).distance, 300);
});
test("nothing can be pressed when no game is running", async () => {
  const { bridge, editor } = fresh();
  const b = await editor.placeDevice("button", { x: 16000, y: 16000 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.pressButton(b.id));
  assert.match(err.message, /Cannot press anything: no game is running \(the map is in "preGame" mode\) — start one first/);
  assert.equal(bridge.log.length, before);
});
test("only a Button can be pressed; an id that is not on the map is an error", async () => {
  const { editor } = fresh();
  const t = await editor.placeDevice("trigger", { x: 16000, y: 16000 });
  await editor.startGame({ timeoutMs: 500 });
  assert.match((await errorOf(() => editor.pressButton(t.id))).message, /Cannot press a Trigger — that needs a Button/);
  assert.match((await errorOf(() => editor.pressButton("nope"))).message, /No device with id nope on the map/);
});
test("deviceState gives what a device shows in the game, without the GLOBAL_ prefix", async () => {
  const { bridge, editor } = fresh();
  assert.deepEqual(await editor.deviceState("anything"), {});
  bridge._states = (id) => ({ deviceId: id, properties: { GLOBAL_text: "Score: 3", GLOBAL_visible: true, count: 2 } });
  assert.deepEqual(await editor.deviceState("sign"), { text: "Score: 3", visible: true, count: 2 });
});

group("actions: terrain");
test("terrain paints a box of tiles; again it finds them already there", async () => {
  const map = rehearse();
  const first = await map.run('terrain "Grass" 240,240 to 242,241');
  assert.equal(first.failed.length, 0, failures(first));
  assert.equal(first.results[0].detail, "6 tile(s) placed");
  assert.equal((await map.editor.terrain()).length, 6);
  const sent = map.editor.bridge.log.length;
  const again = await map.run('terrain "Grass" 240,240 to 242,241');
  assert.equal(again.results.at(-1).detail, "already there");
  assert.equal(map.editor.bridge.log.length, sent);
});
test("wall and layer are options of the terrain command", async () => {
  const map = rehearse();
  const report = await map.run('terrain "Boardwalk" 240,240 wall layer 2\nterrain "Grass" 240,240');
  assert.equal(report.failed.length, 0, failures(report));
  assert.deepEqual(await tilesOf(map.editor), ["2:240,240:Boardwalk:wall", "3:240,240:Grass"]);
});
test("repainting says how many tiles were replaced and how many were already right", async () => {
  const map = rehearse();
  await map.run('terrain "Grass" 240,240 to 241,240');
  const report = await map.run('terrain "Boardwalk" 240,240 to 242,240');
  assert.equal(report.results.at(-1).detail, "3 tile(s) placed (2 replaced)");
  const mixed = await map.run('terrain "Boardwalk" 240,240 to 243,240');
  assert.equal(mixed.results.at(-1).detail, "1 tile(s) placed, 3 already there");
});
test("terrain clear removes the tiles of a box — one layer, or all", async () => {
  const map = rehearse();
  await map.run('terrain "Grass" 240,240 to 241,240\nterrain "Boardwalk" 240,240 layer 2');
  const oneLayer = await map.run("terrain clear 240,240 layer 2");
  assert.equal(oneLayer.results.at(-1).detail, "1 tile(s) removed");
  const all = await map.run("terrain clear 240,240 to 241,240");
  assert.equal(all.results.at(-1).detail, "2 tile(s) removed");
  const nothing = await map.run("terrain clear 240,240 to 241,240");
  assert.equal(nothing.results.at(-1).detail, "no tiles there");
  assert.deepEqual(await map.editor.terrain(), []);
});
test("an unknown terrain is caught by the check, with the names that are close", async () => {
  const map = rehearse();
  const report = await map.run('terrain "Gras" 1,1');
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].detail, /"Gras" is not a Gimkit terrain — did you mean "Grass"/);
  assert.equal(map.editor.bridge.log.length, 0);
});
test("the plan of a terrain command names the message, the count and the tiles", () => {
  assert.match(planOf('terrain "Grass" 240,240 to 249,243')[0], /^PLACE_TERRAIN × 40: "Grass" floor on layer 3 at tiles \(240, 240\) to \(249, 243\)/);
  assert.match(planOf('terrain "Grass" 240,240 wall layer 2')[0], /^PLACE_TERRAIN × 1: "Grass" wall on layer 2/);
  assert.match(planOf("terrain clear 1,1")[0], /^REMOVE_TERRAIN .* \(1, 1\) on every layer/);
  assert.ok(DIRECT_KINDS.includes("terrain"));
});
test("a map with terrain, devices, wires and block code runs twice without a change the second time", async () => {
  const src = ['terrain "Grass" 240,240 to 245,243', 'terrain "Boardwalk" 240,240 to 245,240 wall layer 2', WHOLE_MAP].join("\n");
  const bridge = new FakeBridge();
  const first = await runnerOn(bridge).run(parseScript(src));
  assert.equal(first.failed.length, 0, failures(first));
  const sent = bridge.log.length;
  const second = await runnerOn(bridge).run(parseScript(src));
  assert.equal(second.failed.length, 0, failures(second));
  assert.deepEqual(typesSent(bridge, sent), []);
});

// ================================================================== what this account may use
group("direct editor: devices and options only Gimkit's staff can use");
test("a staff-only device is refused with the reason, and never sent (the server would ignore it without a word)", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.placeDevice("achievement", { x: 100, y: 100 }));
  assert.ok(err instanceof DirectError);
  assert.match(err.message, /Gimkit does not let this account place Achievement devices \(they need role level 90, Gimkit's own staff; this account has 50\)/);
  assert.equal(bridge.log.length, 0);
});
test("a thing that only exists during a game is refused with what to use instead", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.placeDevice("droppedItem", { x: 100, y: 100 }));
  assert.match(err.message, /A Dropped Item is an item lying on the ground during a game — use an Item Spawner or Item Granter instead/);
  assert.equal(bridge.log.length, 0);
});
test("a staff-only option is refused by its label, and the device is left as it was", async () => {
  const { bridge, editor } = fresh();
  const d = await editor.placeDevice("checkpoint", { x: 100, y: 100 });
  const before = bridge.log.length;
  const err = await errorOf(() => editor.setOptions(d.id, { Enabled: "No" }));
  assert.match(err.message, /Checkpoint option "Enabled" can only be changed by Gimkit's own staff/);
  assert.match(err.message, /Gimkit would ignore it/);
  assert.equal(bridge.log.length, before);
  assert.deepEqual((await editor.device(d.id)).options, d.options);
});
test("the stand-in server ignores a staff-only device, as the live server does for a level-50 account", async () => {
  const { bridge } = fresh();
  await bridge.call("send", "PLACE_DEVICE", { id: "a1", deviceTypeId: "achievement", options: "{}", x: 1, y: 1 });
  assert.deepEqual(await bridge.call("devices"), []);
  assert.equal((await bridge.call("status")).memory.used, 0);
  assert.equal((await bridge.call("status")).roleLevel, 50);
});
test("in a script a staff-only device fails the check, and a forced run sends nothing for it", async () => {
  const map = rehearse();
  const { errors } = await map.check('place achievement "X" at r0c0');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[line 1\] place Achievement "X".*Gimkit does not let this account place Achievement devices/);
  const report = await map.run('place achievement "X" at r0c0\nplace trigger "T" at r0c1', { force: true });
  assert.deepEqual(report.results.map((r) => r.ok), [false, true]);
  assert.deepEqual(typesSent(map.editor.bridge), ["PLACE_DEVICE"]);
  assert.equal((await map.editor.devices())[0].type, "trigger");
});
test("a Prop needs to know which prop: without one it is refused with the way to write it", async () => {
  const { bridge, editor } = fresh();
  const err = await errorOf(() => editor.placeDevice("prop", { x: 100, y: 100 }));
  assert.match(err.message, /A Prop needs to know which prop: place prop "Name" at <position> \{ Prop = <prop name> \}/);
  assert.equal(bridge.log.length, 0);
});
