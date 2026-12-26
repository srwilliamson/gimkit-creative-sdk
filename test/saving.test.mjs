/**
 * Saving and leaving (docs/PROTOCOL.md section 9): Gimkit keeps a change only once the map is
 * saved, and an editing session that is merely abandoned later overwrites newer saves. So a live
 * run ends with a save, and the driver can say goodbye to the server properly.
 * Everything here runs against the in-memory stand-in editor; nothing opens a browser.
 */
import { group, test, assert } from "./harness.mjs";
import { GkcRunner, GkcMap, parseScript, labelAction } from "../src/index.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { PAGE_API_SOURCE } from "../src/direct/page-api.mjs";

const live = (bridge = new FakeBridge()) => ({ bridge, runner: new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false }) });
const types = (bridge) => bridge.log.map((m) => m.type);
const SCRIPT = 'place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1\n';

group("saving: a live run ends with a save");

test("a run that changed the map sends SAVE once, as its last message", async () => {
  const { bridge, runner } = live();
  const report = await runner.run(parseScript(SCRIPT));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  const sent = types(bridge);
  assert.equal(sent.filter((t) => t === "SAVE").length, 1, sent.join(" "));
  assert.equal(sent[sent.length - 1], "SAVE");
});

test("a second run of the same script changes nothing, so it sends nothing — not even a save", async () => {
  const { bridge, runner } = live();
  await runner.run(parseScript(SCRIPT));
  const before = bridge.log.length;
  const again = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false });
  const report = await again.run(parseScript(SCRIPT));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.deepEqual(types(bridge).slice(before), []);
});

test("a run that only reads does not save", async () => {
  const { bridge, runner } = live();
  await runner.run(parseScript('place trigger "T" at r0c0\n'));
  const before = bridge.log.length;
  const reader = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), verbose: false });
  await reader.run(parseScript('read "T"\n'));
  assert.deepEqual(types(bridge).slice(before), []);
});

test("a rehearsal and a dry run never save", async () => {
  const rehearsal = GkcMap.rehearse({ verbose: false });
  await rehearsal.run(SCRIPT);
  assert.ok(!types(rehearsal.editor.bridge).includes("SAVE"));
  const dry = GkcMap.dryRun({ verbose: false });
  const report = await dry.run(SCRIPT);
  assert.equal(report.failed.length, 0);
});

test("a run whose commands all failed does not save", async () => {
  const { bridge, runner } = live();
  const report = await runner.run(parseScript('option "Nobody" "Trigger Delay" = 2\n'), { validate: false });
  assert.equal(report.failed.length, 1);
  assert.ok(!types(bridge).includes("SAVE"), types(bridge).join(" "));
});

group("saving: leaving an editing session properly");

test("leave() saves first and then says goodbye", async () => {
  const bridge = new FakeBridge();
  const editor = new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 });
  await editor.placeDevice("trigger", { x: 100, y: 100, name: "T" });
  const result = await editor.leave();
  assert.equal(result.left, true);
  assert.equal(types(bridge).at(-1), "SAVE");
  assert.equal(bridge.left, true);
});

test("leave() during a test game does not save the game's world", async () => {
  const bridge = new FakeBridge();
  const editor = new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 });
  await editor.startGame();
  const before = bridge.log.length;
  await editor.leave();
  assert.ok(!types(bridge).slice(before).includes("SAVE"));
});

test("the helper in the editor page has a leave() that uses the connection's own consented leave", () => {
  assert.match(PAGE_API_SOURCE, /async leave\(\)/);
  assert.match(PAGE_API_SOURCE, /room\.leave\(true\)/);
});

group("saving: after a test game the page is refreshed from the server");

test("endGame() ends the game, restores the map and asks for the whole map again", async () => {
  const bridge = new FakeBridge();
  let resyncs = 0;
  const resync = bridge._resync.bind(bridge);
  bridge._resync = () => {
    resyncs += 1;
    return resync();
  };
  const editor = new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 });
  await editor.startGame();
  const status = await editor.endGame();
  assert.equal(status.phase, "preGame");
  assert.deepEqual(types(bridge).slice(-2), ["END_GAME", "RESTORE_MAP_EARLIER"]);
  assert.equal(resyncs, 1);
});

group("saving: small things that go with it");

test("unwire() takes the same connection names as wire()", async () => {
  const map = GkcMap.rehearse({ verbose: false });
  await map.run('place button "B" at r0c0\nplace trigger "T" at r0c1\n');
  assert.equal((await map.wire("B", "T", { out: "Button pressed", in: "Trigger" })).ok, true);
  const wrong = await map.unwire("B", "T", { out: "Button pressed", in: "Deactivate trigger" });
  assert.equal(wrong.ok, false, "a wire with other connections must not be removed");
  assert.equal((await map.editor.wires()).length, 1);
  assert.equal((await map.unwire("B", "T", { out: "Button pressed", in: "Trigger" })).ok, true);
  assert.equal((await map.editor.wires()).length, 0);
});

test("labels: terrain, layout and unwire read as sentences; nothing prints a position that is not there", () => {
  assert.equal(labelAction({ kind: "terrain", terrain: "Grass", x1: 1, y1: 2, x2: 3, y2: 4, wall: true, layer: 2 }), 'terrain "Grass" tiles (1,2) to (3,4) wall layer 2');
  assert.equal(labelAction({ kind: "terrain", clear: true, x1: 1, y1: 2 }), "terrain clear tile (1,2)");
  assert.equal(labelAction({ kind: "terrain", x1: 1, y1: 1 }), "terrain (no terrain named) tile (1,1)");
  assert.equal(labelAction({ kind: "layout", originX: 100, originY: 120, gapX: 95, gapY: 68 }), "layout origin 100,120 gap 95,68");
  assert.equal(labelAction({ kind: "unwire", from: "A", to: "B", fromConnection: "Triggered", toConnection: "Trigger" }), 'unwire "A" (Triggered) → "B" (Trigger)');
  for (const a of [{ kind: "trigger", name: "T", channel: "go" }, { kind: "property", name: "p", default: 1 }, { kind: "text", text: "Hi" }, { kind: "place", deviceType: "Trigger", name: "T" }]) {
    assert.doesNotMatch(labelAction(a), /undefined|NaN/, JSON.stringify(a));
  }
});
