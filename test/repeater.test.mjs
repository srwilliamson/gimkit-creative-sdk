/**
 * Wire Repeaters. Measured on the real editor on 2026-12-25 (docs/PROTOCOL.md section 12):
 * a wire that starts or ends at a Wire Repeater carries no connection id on that side, and a
 * pulse passes straight through (Button → Repeater → Repeater → Text ran the Text's block code).
 * Everything here runs offline, against the stand-in editor.
 */
import { group, test, assert, errorOf } from "./harness.mjs";
import { GkcMap, GkcRunner, parseScript, validateSpec } from "../src/index.mjs";
import { GkcSim } from "../src/simulate.mjs";
import { DirectEditor, resolveWireEnds } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { findDevice } from "../src/catalog.mjs";

const rehearse = () => GkcMap.rehearse({ verbose: false });
const script = (...lines) => lines.join("\n");
const show = (x) => JSON.stringify(x, null, 1);
const CHAIN = script(
  'place button "Go" at r0c0',
  'place wire repeater "R1" at r0c1',
  'place wire repeater "R2" at r0c2',
  'place text "Sign" at r0c3 { Text = waiting }',
  'blocks "Sign" when "On wire pulse" { text = "relayed" }',
  'wire "Go" -> "R1"',
  'wire "R1" -> "R2"',
  'wire "R2" -> "Sign" "Run wire pulse block"',
);

group("wire repeater: how it is wired");

test("a wire's end at a Wire Repeater has no connection: nothing to name, nothing to send", () => {
  const button = findDevice("button");
  const repeater = findDevice("wire repeater");
  const text = findDevice("text");
  const into = resolveWireEnds(button, repeater);
  assert.equal(into.out.id, "pressed");
  assert.equal(into.inn.id, undefined);
  assert.equal(into.inn.name, "Wire Repeater");
  const outOf = resolveWireEnds(repeater, text, null, "Run wire pulse block");
  assert.equal(outOf.out.id, undefined);
  assert.equal(outOf.inn.id, "codeGrid");
  const between = resolveWireEnds(repeater, repeater);
  assert.deepEqual([between.out.id, between.inn.id], [undefined, undefined]);
  assert.deepEqual(between.assumed, []);
});

test("a chain through two repeaters passes the check and builds: three wires, 10 memory each", async () => {
  const map = rehearse();
  const checked = await map.check(CHAIN);
  assert.deepEqual(checked.errors, []);
  assert.deepEqual(checked.warnings, []);
  const report = await map.run(CHAIN);
  assert.equal(report.failed.length, 0, show(report.failed));
  const wires = await map.editor.wires();
  assert.deepEqual(wires.map((w) => [w.startConnection, w.endConnection]), [["pressed", undefined], [undefined, undefined], [undefined, "codeGrid"]]);
  assert.equal((await map.editor.status()).memory.used, checked.memory);
  assert.deepEqual(report.results.filter((r) => /^wire/.test(r.action)).map((r) => r.detail), ["Button pressed → Wire Repeater", "Wire Repeater → Wire Repeater", "Wire Repeater → Run wire pulse block"]);
});

test("the messages the driver sends for those wires leave the repeater's side out", async () => {
  const bridge = new FakeBridge();
  const runner = new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false });
  await runner.run(parseScript(CHAIN));
  const sent = bridge.log.filter((m) => m.type === "PLACE_WIRE").map((m) => Object.keys(m.payload).filter((k) => /Connection/.test(k)).sort());
  assert.deepEqual(sent, [["startConnection"], [], ["endConnection"]]);
});

test("running the script again changes nothing", async () => {
  const bridge = new FakeBridge();
  const session = () => new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false });
  await session().run(parseScript(CHAIN));
  const before = bridge.log.length;
  const again = await session().run(parseScript(CHAIN));
  assert.equal(again.failed.length, 0, show(again.failed));
  assert.equal(bridge.log.length, before, "the second run sent nothing");
});

test("a connection named on the repeater's side is a mistake that says to leave it out", async () => {
  const { errors } = await rehearse().check(script('place button "Go" at r0c0', 'place wire repeater "R" at r0c1', 'place trigger "T" at r0c2', 'wire "Go" -> "R" "Trigger"', 'wire "R" "Triggered" -> "T"'));
  assert.equal(errors.length, 2, show(errors));
  assert.match(errors[0], /\[line 4\].*a Wire Repeater has no named inputs — leave "Trigger" out/);
  assert.match(errors[1], /\[line 5\].*a Wire Repeater has no named outputs — leave "Triggered" out/);
  const map = rehearse();
  await map.run(script('place button "Go" at r0c0', 'place wire repeater "R" at r0c1'));
  const r = await map.wire("Go", "R", { in: "Trigger" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /a Wire Repeater has no named inputs/);
  assert.equal((await map.editor.wires()).length, 0);
});

test("the stand-in refuses what the editor would not make: a name on the repeater's side, no name on a device's side", async () => {
  const bridge = new FakeBridge();
  const editor = new DirectEditor(bridge, { timeoutMs: 300, pollMs: 1 });
  const b = await editor.placeDevice("button", { x: 100, y: 100, name: "B" });
  const r = await editor.placeDevice("wireRepeater", { x: 300, y: 100, name: "R" });
  const t = await editor.placeDevice("trigger", { x: 500, y: 100, name: "T" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: b.id, endDevice: r.id, startConnection: "pressed", endConnection: "trigger" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: r.id, endDevice: t.id });
  assert.equal((await editor.wires()).length, 0);
  await bridge.call("send", "PLACE_WIRE", { startDevice: b.id, endDevice: r.id, startConnection: "pressed" });
  await bridge.call("send", "PLACE_WIRE", { startDevice: r.id, endDevice: t.id, endConnection: "trigger" });
  assert.equal((await editor.wires()).length, 2);
});

test("unwire removes a wire to or from a repeater; removing the repeater takes its wires along", async () => {
  const map = rehearse();
  await map.run(CHAIN);
  assert.equal((await map.do('unwire "R1" -> "R2"')).ok, true);
  assert.equal((await map.editor.wires()).length, 2);
  const named = await map.do('unwire "Go" "Button pressed" -> "R1"');
  assert.equal(named.ok, true, named.detail);
  assert.equal((await map.editor.wires()).length, 1);
  assert.equal((await map.do('remove "R2"')).ok, true);
  assert.equal((await map.editor.wires()).length, 0);
});

test("a second input of the same device is reached through a repeater, as the check now suggests", async () => {
  const direct = script('place button "B" at r0c0', 'place trigger "T" at r0c1', 'wire "B" -> "T" "Trigger"', 'wire "B" -> "T" "Deactivate trigger"');
  const refused = await rehearse().check(direct);
  assert.ok(refused.errors.some((e) => /Gimkit keeps only one wire from "B" to "T".*go through a Wire Repeater/.test(e)), show(refused.errors));
  const through = script('place button "B" at r0c0', 'place trigger "T" at r0c1', 'place wire repeater "R" at r0c2', 'wire "B" -> "T" "Trigger"', 'wire "B" -> "R"', 'wire "R" -> "T" "Deactivate trigger"');
  const map = rehearse();
  assert.deepEqual((await map.check(through)).errors, []);
  assert.equal((await map.run(through)).failed.length, 0);
  assert.equal((await map.editor.wires()).length, 3);
});

test("a JSON map wires through a repeater the same way", async () => {
  const spec = {
    devices: [
      { type: "button", name: "Go", at: "r0c0" },
      { type: "wire repeater", name: "R", at: "r0c1" },
      { type: "trigger", name: "T", at: "r0c2" },
    ],
    wires: [
      { from: "Go", to: "R" },
      { from: "R", to: "T", in: "Trigger" },
    ],
  };
  assert.deepEqual(validateSpec(spec), []);
  const map = rehearse();
  const report = await map.runSpec(spec);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal((await map.editor.wires()).length, 2);
  const bad = validateSpec({ ...spec, wires: [{ from: "Go", to: "R", in: "Trigger" }] });
  assert.ok(bad.some((e) => /a Wire Repeater has no named inputs/.test(e)), show(bad));
});

group("wire repeater: in the simulator");

test("the simulator passes a pulse through repeaters, as the test game did", () => {
  const sim = GkcMap.simulate(CHAIN, { press: "Go" });
  assert.deepEqual(sim.warnings, []);
  assert.equal(sim.text("Sign"), "relayed");
  assert.ok(sim.log.some((l) => /passes through Wire Repeater "R1"/.test(l.text)), show(sim.log.map((l) => l.text)));
});

test("Delay holds the pulse back for that many seconds (measured: 3 s)", () => {
  const src = CHAIN.replace('place wire repeater "R1" at r0c1', 'place wire repeater "R1" at r0c1 { Delay = 3 }');
  const sim = new GkcSim(parseScript(src));
  sim.start();
  sim.press("Go");
  assert.equal(sim.text("Sign"), "waiting");
  sim.advance(2.9);
  assert.equal(sim.text("Sign"), "waiting");
  sim.advance(0.2);
  assert.equal(sim.text("Sign"), "relayed");
});

test("Allowed Team: another team than the player's stops the pulse; the player's own team passes (measured)", () => {
  const team = (n) => CHAIN.replace('place wire repeater "R2" at r0c2', `place wire repeater "R2" at r0c2 { Allowed Team = Team ${n} }`);
  assert.equal(GkcMap.simulate(team(1), { press: "Go" }).text("Sign"), "relayed");
  const blocked = GkcMap.simulate(team(2), { press: "Go" });
  assert.equal(blocked.text("Sign"), "waiting");
  assert.ok(blocked.log.some((l) => /only passes pulses from Team 2 — the player is on Team 1/.test(l.text)), show(blocked.log.map((l) => l.text)));
  assert.equal(GkcMap.simulate(team(2), { press: "Go", player: { team: 2 } }).text("Sign"), "relayed");
});

test("one repeater feeds every wire that leaves it; a repeater with nothing behind it is quiet", () => {
  const sim = GkcMap.simulate(
    script(
      'place button "Go" at r0c0',
      'place wire repeater "Split" at r0c1',
      'place wire repeater "End" at r0c2',
      'place trigger "A" at r1c0',
      'place trigger "B" at r1c1',
      "property hits = 0 at r2c0",
      'blocks "A" { property hits = {hits} + 1 }',
      'blocks "B" { property hits = {hits} + 10 }',
      'wire "Go" -> "Split"',
      'wire "Split" -> "A"',
      'wire "Split" -> "B"',
      'wire "Split" -> "End"',
    ),
    { press: "Go" },
  );
  assert.deepEqual(sim.warnings, []);
  assert.equal(sim.get("hits"), 11);
});
