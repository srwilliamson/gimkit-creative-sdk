/**
 * The check's bookkeeping of names: which device a name means, what a remove takes, and
 * which remarks it makes — measured against what a run does (the rehearsal) and what the
 * simulator plays. Found by an independent review: the check did not find a device by the
 * words a Text shows or the property a Property holds, freed two Texts where a run removes
 * one, and made remarks that were not true.
 */
import { group, test, assert } from "./harness.mjs";
import { GkcMap } from "../src/index.mjs";

const script = (...lines) => lines.join("\n");
const show = (x) => JSON.stringify(x, null, 1);
const has = (list, ...parts) => list.some((m) => parts.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));
/** Check, rehearsal and simulator of one script, side by side. */
async function three(src, { force = false } = {}) {
  const map = GkcMap.rehearse({ verbose: false });
  const checked = await map.check(src);
  const report = await map.run(src, { force });
  const status = await map.editor.status();
  const sim = GkcMap.simulate(src);
  return { errors: checked.errors, warnings: checked.warnings, memory: checked.memory, built: status.memory.used, failed: report.failed, devices: await map.editor.devices(), sim };
}

group("check: a device is found by the words it shows or the property it holds");

test("a Text placed without a name, then meant by its words: no order mistake, and the run agrees", async () => {
  const r = await three(script("place text at r0c0 { Text = Welcome }", 'text "Welcome" size 32', 'text "Welcome" at r2c0'));
  assert.deepEqual(r.errors, []);
  assert.ok(!has(r.warnings, "was not placed by this script"), show(r.warnings));
  assert.equal(r.failed.length, 0);
  assert.equal(r.memory, r.built);
  assert.equal(r.devices.filter((d) => d.type === "textBillboard").length, 2, "the last line says where: another Text");
});

test("a Property placed without a name, then meant by the property it holds", async () => {
  const r = await three(script("place property at r0c0 { Property Name = score }", "property score = 5"));
  assert.deepEqual(r.errors, []);
  assert.ok(!has(r.warnings, "was not placed by this script"), show(r.warnings));
  assert.equal(r.failed.length, 0);
  assert.equal(r.memory, r.built);
  assert.equal(r.devices.filter((d) => d.type === "property").length, 1);
});

test("a Text with a name of its own is also found by the words it shows: blocks, remove, text", async () => {
  const blocks = await three(script('button "Go" transmits go at r0c1', 'place text "Title" at r0c0 { Text = Welcome }', 'blocks "Welcome" on go { text = "x" }'));
  assert.deepEqual([blocks.errors, blocks.warnings], [[], []]);
  assert.equal(blocks.memory, blocks.built, "the block code is counted: it goes to the Text called Title");
  const remove = await three(script('place text "Title" at r0c0 { Text = Welcome }', 'remove "Welcome"'));
  assert.deepEqual([remove.errors, remove.warnings], [[], []]);
  assert.deepEqual([remove.memory, remove.built], [0, 0]);
  // a device whose NAME it is comes first, as in a run
  const both = await three(script('place text "Welcome" at r0c0 { Text = Hello }', 'place text "Title" at r1c0 { Text = Welcome }', 'remove "Welcome"'));
  assert.deepEqual(both.errors, []);
  assert.equal(both.memory, both.built);
  assert.deepEqual(both.devices.map((d) => d.name), ["Title"]);
});

group("check: remove takes one device, as a run does");

test("two Texts with the same words: one is removed, the other still answers to the name", async () => {
  const one = await three(script('text "Hello" at r0c0', 'text "Hello" at r1c0', 'remove "Hello"'));
  assert.deepEqual(one.errors, []);
  assert.equal(one.devices.length, 1);
  assert.deepEqual([one.memory, one.built, one.sim.memory], [60, 60, 60]);
  const later = await three(script('button "Go" transmits go at r0c1', 'text "Hello" at r0c0', 'text "Hello" at r1c0', 'remove "Hello"', 'blocks "Hello" on go { text = "X" }'));
  assert.deepEqual(later.errors, [], "no false 'was removed': a Text that shows Hello is still there");
  assert.equal(later.failed.length, 0);
  assert.equal(later.memory, later.built);
  // removed twice: now it is gone, and a command by that name says so
  const gone = await three(script('text "Hello" at r0c0', 'text "Hello" at r1c0', 'remove "Hello"', 'remove "Hello"', 'text "Hello" size 30'), { force: true });
  assert.ok(has(gone.errors, '"Hello" was removed on line 4'), show(gone.errors));
});

test("a Text that was given another Text's words: remove by those words takes one", async () => {
  const r = await three(script('text "Score" at r0c0', 'text "Bye" at r1c0', 'text "Bye" at r0c0', 'remove "Bye"'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.devices.length, 1);
  assert.equal(r.memory, r.built);
});

group("check: remarks on a text line for the spot of a Text");

test("no remark when the Text there already shows these words; the simulator has none either", async () => {
  const r = await three(script('place text "Sign" at r0c0 { Text = Hello }', 'text "Hello" size 30 at r0c0'));
  assert.deepEqual([r.errors, r.warnings, r.sim.warnings], [[], [], []]);
});

test("a Text that was just given its words is not called 'never configured'", async () => {
  const r = await three(script('place text "Title" at r0c0', 'text "Welcome" at r0c0'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 1, show(r.warnings));
  assert.match(r.warnings[0], /Text "Title" is already at .* so that Text now shows these words/);
  assert.equal(r.devices[0].options.text, "Welcome");
  // a Text that got nothing at all still gets the advice
  const bare = await three('place text "Title" at r0c0');
  assert.ok(has(bare.warnings, 'Text "Title" is placed but never configured'), show(bare.warnings));
});

group("check: remarks that belong to the command");

test("click mode: a blocks command with no event, for a device the script did not place, is asked for the event", async () => {
  const ui = GkcMap.dryRun({ verbose: false, mode: "ui" });
  const named = await ui.check('blocks "Granter" at r0c0 { set Count = 2 }');
  assert.ok(has(named.warnings, 'this script did not place "Granter"', 'name the event: blocks "Granter" when "<event>"'), show(named.warnings));
  // with the event named, or with the device placed by the script, there is nothing to ask
  const event = await GkcMap.dryRun({ verbose: false, mode: "ui" }).check('blocks "Granter" at r0c0 on give { set Count = 2 }');
  assert.ok(!has(event.warnings, "name the event"), show(event.warnings));
  const placed = await GkcMap.dryRun({ verbose: false, mode: "ui" }).check(script('place item granter "Granter" at r0c0', 'blocks "Granter" { set Count = 2 }'));
  assert.ok(!has(placed.warnings, "name the event"), show(placed.warnings));
  // the direct driver knows the device and needs no such hint
  const direct = await GkcMap.dryRun({ verbose: false }).check('blocks "Granter" at r0c0 { set Count = 2 }');
  assert.ok(!has(direct.warnings, "name the event"), show(direct.warnings));
});

test("one command at a time: the property count is said when a property is added, not with every command", async () => {
  const map = GkcMap.rehearse({ verbose: false });
  const many = Array.from({ length: 103 }, (_, i) => `property p${i} = 0 at world ${12000 + (i % 20) * 60},${12000 + Math.floor(i / 20) * 60}`).join("\n");
  assert.equal((await map.run(many)).failed.length, 0);
  const count = () => map.runner.warnings.filter((w) => /Property devices — Gimkit allows 128/.test(w)).length;
  const before = count();
  for (const line of ['place trigger "T" at world 14000,14000', 'place button "B" at world 14100,14000', 'button "B" transmits go', 'wire "B" -> "T"']) assert.equal((await map.do(line)).ok, true, line);
  assert.equal(count(), before, "placing a trigger or drawing a wire says nothing about properties");
  assert.equal((await map.do("property extra = 0 at world 14200,14000")).ok, true);
  assert.equal(count(), before + 1, "adding a property does");
});
