/**
 * The browser build's logic (extension/): reading a pasted script, checking and building it
 * through a bridge, and what the menu says. No browser here — the stand-in editor is the
 * bridge. The menu itself is tried in a real browser by `npm run test:extension`.
 */
import fs from "fs";
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { createBuilder, readActions } from "../extension/builder-core.mjs";
import { withoutStamp, lineKind, describeStatus, isEditorPage } from "../extension/builder-ui.mjs";
import * as fsShim from "../extension/shims/fs.mjs";
import * as pathShim from "../extension/shims/path.mjs";

const demo = fs.readFileSync(fromRoot("examples", "demo.gkc"), "utf8");
const builderOn = (bridge = new FakeBridge()) => ({ bridge, builder: createBuilder({ bridge, timeoutMs: 1500, pollMs: 1 }) });
const show = (x) => JSON.stringify(x, null, 1);

group("extension: reading what is pasted");

test("a script and a JSON map both become commands; nothing, or a broken map, is said plainly", async () => {
  assert.equal(readActions(demo).length, 10);
  const fromJson = readActions('{ "devices": [ { "type": "trigger", "name": "Gate", "at": "r0c0", "receives": "go" } ] }');
  assert.deepEqual(fromJson.map((a) => a.kind), ["place", "trigger"]);
  assert.match((await errorOf(() => readActions("   \n"))).message, /nothing to build yet — paste a script first/);
  assert.match((await errorOf(() => readActions('{ "devices": [ { "type": "nonsense", "at": "r0c0" } ] }'))).message, /^This JSON map is not valid:\n - /);
  assert.match((await errorOf(() => readActions("frobnicate"))).message, /^Line 1: Unknown command/);
});

group("extension: check and build through a bridge");

test("check reads the script and changes nothing; a script that cannot be read is an error, not a crash", async () => {
  const { bridge, builder } = builderOn();
  const r = await builder.check(demo);
  assert.deepEqual({ actions: r.actions, errors: r.errors, warnings: r.warnings, memory: r.memory }, { actions: 10, errors: [], warnings: [], memory: 1456 });
  assert.equal(bridge.log.length, 0, "nothing was sent");
  const bad = await builder.check("frobnicate the map");
  assert.equal(bad.unreadable, true);
  assert.match(bad.errors[0], /^Line 1: Unknown command: "frobnicate the map"/);
  const twin = await builder.check('place trigger "T" at r0c0\nplace trigger "T" at r0c1');
  assert.equal(twin.errors.length, 1, show(twin.errors));
});

test("build checks, builds and saves; the same script again sends nothing", async () => {
  const { bridge, builder } = builderOn();
  const report = await builder.build(demo);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal(report.ok, 10);
  assert.deepEqual((await bridge.call("devices")).map((d) => d.type).sort(), ["button", "characterSpawnPad", "property", "textBillboard", "trigger"]);
  assert.ok(bridge.log.some((m) => m.type === "SAVE"), "a real build saves the map");
  const sent = bridge.log.length;
  const again = await builder.build(demo);
  assert.equal(again.ok, 10);
  assert.equal(bridge.log.length, sent, "nothing new to send, so nothing to save");
});

test("a script with a mistake builds nothing, and says why in the report", async () => {
  const { bridge, builder } = builderOn();
  const report = await builder.build('place trigger "T" at r0c0\nplace trigger "T" at r0c1');
  assert.equal(report.ok, 0);
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].detail, /duplicate device name "T"/);
  assert.equal(bridge.log.length, 0);
});

test("no editor, or a game that is running: the build is refused with the reason", async () => {
  const none = createBuilder({ bridge: { call: async (m) => (m === "status" ? { ready: false, reason: "no-editor" } : null) } });
  assert.match((await errorOf(() => none.build(demo))).message, /The editor is not ready \(no-editor\)/);
  assert.deepEqual(await none.status(), { ready: false, reason: "no-editor" });
  const broken = createBuilder({ bridge: { call: async () => Promise.reject(new Error("the page is gone")) } });
  assert.deepEqual(await broken.status(), { ready: false, reason: "the page is gone" }, "status never throws");
  const bridge = new FakeBridge();
  const real = bridge.call.bind(bridge);
  bridge.call = async (m, ...a) => (m === "status" ? { ...(await real(m, ...a)), phase: "game" } : real(m, ...a));
  assert.match((await errorOf(() => createBuilder({ bridge, timeoutMs: 1500, pollMs: 1 }).build(demo))).message, /The map is in "game" mode — end the game/);
});

test("one thing at a time: a second build while one runs is turned away", async () => {
  const { builder } = builderOn();
  const first = builder.build(demo);
  assert.equal(builder.busy, true);
  assert.match((await errorOf(() => builder.build(demo))).message, /A build is still running/);
  assert.equal((await first).ok, 10);
  assert.equal(builder.busy, false);
  assert.match((await errorOf(() => createBuilder({}))).message, /needs a bridge to the editor/);
});

group("extension: what the menu says");

test("log lines lose their time stamp and get their colour from how they start", () => {
  assert.equal(withoutStamp('[2026-12-26T01:33:07.123Z]   ✓ place ok [93ms]'), "  ✓ place ok [93ms]");
  assert.equal(withoutStamp("no stamp here"), "no stamp here");
  assert.equal(lineKind("  ✓ place ok [93ms]"), "ok");
  assert.equal(lineKind("  ✗ place Trigger: refused"), "bad");
  assert.equal(lineKind("! validate: [line 2] something to know"), "warn");
  assert.equal(lineKind("Validation failed with 1 problem(s) — nothing was executed."), "bad");
  assert.equal(lineKind("=== Run summary: 10/10 ok in 1.7s ==="), "ok");
  assert.equal(lineKind("=== Run summary: 2/3 ok, 1 failed in 0.4s ==="), "bad");
  assert.equal(lineKind('place Trigger "Gate" at (100,120)'), "plain");
});

test("the status line: ready with the map's numbers, or why a build cannot start", () => {
  const ready = { ready: true, connection: "open", phase: "preGame", isOwner: true, permissions: { adding: true }, counts: { devices: 5, wires: 1 }, memory: { used: 1456, max: 100000 } };
  assert.deepEqual(describeStatus(ready), { text: "Editor ready · 5 devices, 1 wire · memory 1,456 / 100,000", can: true, here: true });
  assert.equal(describeStatus({ ...ready, phase: "game" }).can, false);
  assert.match(describeStatus({ ...ready, phase: "game" }).text, /A game is running — end it/);
  assert.match(describeStatus({ ...ready, connection: "lost" }).text, /lost its connection/);
  assert.match(describeStatus({ ready: false, reason: "not-connected" }).text, /connecting/);
  assert.deepEqual(describeStatus({ ready: false, reason: "no-editor" }), { text: "No Gimkit Creative editor on this page", can: false, here: false });
  assert.equal(describeStatus(null).here, false);
});

test("the button is only for a map the user edits: not for a page without an editor, not for a game they merely joined", () => {
  assert.equal(isEditorPage({ ready: true, isOwner: true, permissions: {} }), true);
  assert.equal(isEditorPage({ ready: true, isOwner: false, permissions: { adding: true } }), true);
  assert.equal(isEditorPage({ ready: true, isOwner: false, permissions: { adding: false, editing: false } }), false, "someone else's game");
  assert.equal(isEditorPage({ ready: false, reason: "no-editor" }), false);
  assert.equal(isEditorPage({ ready: false, reason: "not-connected" }), false);
  assert.equal(isEditorPage({ ready: false, reason: "some error" }), false);
  assert.equal(isEditorPage(null), false);
});

group("extension: stand-ins for Node's modules");

test("the file stand-in writes nothing and hands log lines to listeners", async () => {
  const seen = [];
  const off = fsShim.onLogLine((line) => seen.push(line));
  fsShim.appendFileSync("/out/build.log", "[stamp] a line\n");
  fsShim.appendFileSync("/out/configure.log", "not for the menu\n");
  off();
  fsShim.appendFileSync("/out/build.log", "after it stopped listening\n");
  assert.deepEqual(seen, ["[stamp] a line"]);
  assert.equal(fsShim.existsSync("/anything"), false);
  assert.equal(fsShim.writeFileSync("/x", "y"), undefined);
  assert.match((await errorOf(() => fsShim.readFileSync("/data/catalog.json"))).message, /no files to read in the browser build/);
});

test("the path stand-in puts names together the way the SDK needs", () => {
  assert.equal(pathShim.join("/a/b", "..", "c", "build.log"), "/a/c/build.log");
  assert.equal(pathShim.dirname("/gkc-sdk/src/editor/config.mjs"), "/gkc-sdk/src/editor");
  assert.equal(pathShim.basename("/a/b/file.json", ".json"), "file");
  assert.equal(pathShim.extname("x/y/file.gkc"), ".gkc");
  assert.equal(pathShim.join("a", "", "b"), "a/b");
});
