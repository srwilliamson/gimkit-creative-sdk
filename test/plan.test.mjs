/**
 * Plans: what a script would do, worked out without a browser (GkcMap.dryRun and the
 * runner's whole-script checks), plus a few rehearsals against the offline stand-in for
 * Gimkit's server where the old test's point only shows once something is really sent.
 *
 * Ported from the old single-file suite. Changed on purpose since then: the default
 * driver sends messages to Gimkit's server ("direct") instead of clicking, so a plan lists
 * messages, a device that is not in the script may already be on the map, and a dry run
 * writes plan-report.json (run-report.json belongs to real runs).
 */
import fs from "fs";
import path from "path";
import { group, test, assert, fromRoot } from "./harness.mjs";
import { GkcMap, parseScript, specToActions } from "../src/index.mjs";

const example = (name) => fs.readFileSync(fromRoot("examples", name), "utf8");
const dry = (options = {}) => GkcMap.dryRun({ verbose: false, ...options });
/** Every step of every command in a finished dry run, as one text. */
const planText = (map) => map.runner.results.flatMap((r) => r.steps || []).join("\n");
const some = (list, pattern) => assert.ok(list.some((line) => pattern.test(line)), `nothing matches ${pattern} in:\n${list.join("\n") || "(nothing)"}`);

// ------------------------------------------------------------------ the examples
group("plan: dry runs of the examples");

test("hello.gkc dry-run: all actions resolve and succeed", async () => {
  const map = dry();
  const report = await map.run(example("hello.gkc"));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.equal(report.total, 8);
  assert.ok(report.devices.some((d) => d.name === "Click Me"), "listed under the name the script gave it");
  assert.equal(report.dryRun, true);
  assert.equal(report.mode, "direct", "the default driver sends messages, it does not click");
});

test("xor-nn.gkc dry-run: 62 actions, positions resolved by name", async () => {
  const map = dry();
  const report = await map.run(example("xor-nn.gkc"));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.equal(report.total, 62);
  const fp = map.runner.results.find((r) => r.action.kind === "blocks" && r.action.name === "Forward Pass");
  assert.deepEqual({ x: fp.action.x, y: fp.action.y }, { x: 100, y: 528 }); // r6c0 with origin 100,120 gap 95,68
});

test("counter.map.json dry-run via runSpec", async () => {
  const map = dry();
  const spec = JSON.parse(example("counter.map.json"));
  const report = await map.runSpec(spec);
  assert.equal(report.failed.length, 0);
  assert.equal(report.total, 10);
});

test("a plan lists the messages that would be sent to Gimkit, not clicks", async () => {
  const map = dry();
  await map.run(example("hello.gkc"));
  const plan = planText(map);
  assert.match(plan, /PLACE_DEVICE Button named "Click Me" at screen \(230, 120\)/);
  assert.match(plan, /PLACE_DEVICE.* Trigger "Count": Trigger when receiving on = "clicked"/);
  assert.match(plan, /CREATE_CODE_GRID on "Count"/);
  assert.match(plan, /SET_CODE_GRID_JSON \(6 blocks\)/);
  assert.doesNotMatch(plan, /Press E|Click \(/);
});

test("a dry run writes plan-report.json and leaves run-report.json to real runs", async () => {
  const dir = process.env.GKC_OUTPUT_DIR;
  assert.ok(dir, "the test runner points GKC_OUTPUT_DIR at a temp folder");
  const runReport = path.join(dir, "run-report.json");
  const before = fs.existsSync(runReport) ? fs.readFileSync(runReport, "utf8") : null;
  const report = await dry().run('place trigger "Only In This Plan" at r0c0\ntrigger "Only In This Plan" receives go\nplace button "B" at r0c1\nbutton "B" transmits go');
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  const written = JSON.parse(fs.readFileSync(path.join(dir, "plan-report.json"), "utf8"));
  assert.equal(written.dryRun, true);
  assert.equal(written.total, 4);
  assert.ok(written.devices.some((d) => d.name === "Only In This Plan"), "plan-report.json is this plan");
  assert.deepEqual(written.failed, []);
  const after = fs.existsSync(runReport) ? fs.readFileSync(runReport, "utf8") : null;
  assert.equal(after, before, "a plan must not replace the report of the last real run");
});

test("a plan names each option the way the editor does", async () => {
  // The words after "receives <channel>" are shorthands; the plan should show what they
  // change in Gimkit's own words, not the internal keys (channelToTrigger, visibleInGame).
  const map = dry();
  await map.run('place trigger "Step" at r0c0\nplace button "B" at r0c1\nbutton "B" transmits go message "Press me"\ntrigger "Step" receives go transmits done hidden delay 2');
  const plan = planText(map);
  assert.match(plan, /Trigger when receiving on = "go"/);
  assert.match(plan, /When triggered, transmit on = "done"/);
  assert.match(plan, /Visible In-Game = "?No/);
  assert.match(plan, /Trigger Delay = 2/);
  assert.match(plan, /Button Message = "Press me"/);
  assert.doesNotMatch(plan, /channelToTrigger|visibleInGame|triggerDelay|guiMessage/);
});

test("wires and removals are planned as messages too", async () => {
  const map = dry();
  const report = await map.run('place button "B" at r0c0\nplace trigger "T" at r0c1\nbutton "B" transmits go\ntrigger "T" receives go\nwire "B" -> "T"\nremove "B"');
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  const plan = planText(map);
  assert.match(plan, /PLACE_WIRE "B" → "T"/);
  assert.match(plan, /REMOVE_DEVICE "B"/);
});

// ------------------------------------------------------------------ verbs
group("plan: the verbs of GkcMap");

test("programmatic verbs", async () => {
  const map = dry();
  await map.place("trigger", "T1", "r0c0");
  await map.trigger("T1", "go");
  const r = await map.blocks("T1", "property hits = {hits} + 1");
  assert.equal(r.ok, true);
  assert.equal(r.action.clear, true);
  const r2 = await map.blocks("T1", "property hits = 0", { append: true });
  assert.equal(r2.action.clear, false);
  some(r2.steps, /appended to the existing code/);
  assert.equal(map.report().failed.length, 0);
});

test("programmatic verbs: option(), blocks({ on })", async () => {
  // (The old test also called GkcMap.simulate here; the simulator has its own test file.)
  const map = dry();
  await map.place("text", "Out", "r0c0");
  const o = await map.option("Out", "Font Size", 24);
  assert.equal(o.ok, true);
  assert.equal(o.action.kind, "option");
  const b = await map.blocks("Out", 'text = "hi"', { on: "show" });
  assert.deepEqual(b.action.event, { kind: "channel", channel: "show" });
  // Was the click "When receiving on channel … show"; now the block code for that channel is created.
  some(b.steps, /CREATE_CODE_GRID on "Out" for channel "show"/);
});

test("an option the device does not have fails with the nearest real one", async () => {
  const map = dry();
  await map.place("text", "Out", "r0c0");
  const bad = await map.option("Out", "Font Sizzle", 24);
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /Text has no option "Font Sizzle" — did you mean "Font"/);
});

// ------------------------------------------------------------------ whole-script checks
group("plan: what the checks catch before anything is sent");

test("positions outside the clickable map area are errors for the click driver only", async () => {
  const script = 'place trigger "T" at 1400,300\nplace trigger "U" at 100,10';
  // Clicking: the device sidebar and the top bar swallow these clicks.
  const clicking = await dry({ mode: "ui" }).check(script);
  assert.equal(clicking.errors.length, 2);
  assert.match(clicking.errors[0], /outside the clickable map area/);
  // Sending messages: the position is only where the device goes, nothing has to be clicked.
  const sending = await dry().check(script);
  assert.deepEqual(sending.errors, []);
});

test("duplicate names, two devices on one spot, wrong device kind", async () => {
  const { errors } = await dry().check(`
    place trigger "T" at r0c0
    place button "T" at r0c1
    place property p at r0c0
    trigger "p" receives go
  `);
  some(errors, /duplicate device name "T"/);
  some(errors, /already placed at/);
  some(errors, /placed as a Property, not a Trigger/);
});

test("block programs referencing properties the script never creates warn", async () => {
  const { errors, warnings } = await dry().check('place trigger "T" at r0c0\nblocks "T": property hits = {hits} + 1');
  assert.deepEqual(errors, []);
  some(warnings, /uses property \{hits\} but no "property hits/);
});

test("run() refuses to execute a script with validation errors (unless forced)", async () => {
  // The old script's error was a trigger with no position; with the direct driver that is
  // allowed (the device may already be on the map), so this uses a device Gimkit does not have.
  const script = 'place trigger "T" at r0c0\nplace frobnicator "F" at r0c1';
  const report = await dry().run(script);
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].detail, /"Frobnicator" is not a Gimkit Creative device/);
  assert.equal(report.results.length, 1, "nothing else should have run");
  const forced = await dry().run(script, { force: true });
  assert.equal(forced.total, 2);
});

test("strict mode turns warnings into blocking errors", async () => {
  const report = await dry({ strict: true }).run('place trigger "T" at r0c0\nblocks "T": property hits = {hits} + 1');
  assert.equal(report.results.length, 1);
  assert.match(report.failed[0].detail, /uses property \{hits\}/);
});

test("the xor example passes validation with no errors", async () => {
  const { errors, warnings } = await dry().check(example("xor-nn.gkc"));
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test("hello.gkc and counter.map.json still validate cleanly", async () => {
  const hello = await dry().check(example("hello.gkc"));
  assert.deepEqual(hello.errors, [], hello.errors.join("\n"));
  const spec = JSON.parse(example("counter.map.json"));
  const counter = await dry().runner.validate(specToActions(spec));
  assert.deepEqual(counter.errors, [], counter.errors.join("\n"));
});

test("stopOnFail skips the rest after the first failure", async () => {
  const map = dry({ stopOnFail: true });
  const first = await map.do('place frobnicator "F" at r0c0');
  assert.equal(first.ok, false);
  const r = await map.do('place trigger "T" at r0c0');
  assert.equal(r.skipped, true);
});

// ------------------------------------------------------------------ devices the script never placed
group("plan: commands for a device that was never placed");

test("missing position reports a clear failure instead of clicking blindly", async () => {
  // The click driver has nowhere to click, so its dry run still refuses.
  const clicking = await dry({ mode: "ui" }).do('trigger "Ghost" receives x');
  assert.equal(clicking.ok, false);
  assert.match(clicking.detail, /no position/);
  // The direct driver looks the device up on the map; on an empty map that fails, and says what to write.
  const map = await GkcMap.rehearse({ quiet: true });
  const sending = await map.do('trigger "Ghost" receives x');
  assert.equal(sending.ok, false);
  assert.match(sending.detail, /No Trigger named "Ghost" on the map — add "at <position>" to place it/);
});

test("check says so when a command names a device this script never placed", async () => {
  // A dry run cannot see the map, so "Ghost" may be there already — but the commonest
  // cause is a misspelt name, and check used to stop on it. A property gets a "was not
  // placed by this script" warning; every command that names a device should get one.
  const { errors, warnings } = await dry().check(`
    place trigger "T" at r0c0
    trigger "T" receives x
    trigger "Ghost" receives x
    button "Nobody" transmits x
    text "Nothing"
    option "Nope" "Trigger Delay" = 2
    blocks "Nada": broadcast "x"
    property lonely = 0
  `);
  const said = [...errors, ...warnings];
  for (const name of ["lonely", "Ghost", "Nobody", "Nothing", "Nope", "Nada"]) {
    some(said, new RegExp(`"${name}" was not placed by this script|"${name}".*no position|No \\w+ named "${name}"`));
  }
});

test("a message about a device with no position does not print (undefined,undefined)", async () => {
  const { errors, warnings } = await dry().check('property lonely = 0\nplace trigger "T" at r0c0\ntrigger "T" receives go\nwire "T" -> "Elsewhere"');
  const said = [...errors, ...warnings];
  assert.ok(said.length > 0, "expected at least the not-placed warnings");
  for (const line of said) assert.doesNotMatch(line, /undefined/);
});

test('a command with "at <position>" for a name not placed yet places the device', async () => {
  const script = 'property score = 0 at r0c0\nbutton "Go" transmits go at r0c1\ntrigger "Count" receives go at r0c2\ntext "Hello" at r1c0\nblocks "Count": property score = {score} + 1';
  const checked = await dry().check(script);
  assert.deepEqual(checked.errors, []);
  assert.deepEqual(checked.warnings, []);
  const map = await GkcMap.rehearse({ quiet: true });
  const report = await map.run(script);
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.deepEqual(report.devices.map((d) => [d.name, d.x, d.y]), [["score", 100, 120], ["Go", 195, 120], ["Count", 290, 120], ["Hello", 100, 188]]);
  const count = (await map.read("Count")).panel;
  assert.equal(count.type, "Trigger");
  assert.equal(count.options["Trigger when receiving on"], "go");
  assert.equal(count.blocks.length, 1);
  assert.equal(count.blocks[0].pieces, 6);
});

// ------------------------------------------------------------------ cross-script checks
group("plan: checks across the whole script");

test("property type mismatches and case mismatches are errors", async () => {
  const { errors } = await dry().check(`
    place property label at r0c0
    place property Input1 at r0c1
    place trigger "T" at r1c0
    property label = "hi"
    property Input1 = 0
    trigger "T" receives go
    blocks "T" { property label = 5; set A = {input1} + 1; property Input1 = A }
  `);
  some(errors, /Property "label" is Text but .* assigns a number/);
  some(errors, /\{input1\} does not match "Input1" — Gimkit property names are case-sensitive/);
});

test("two property declarations differing only by case are an error", async () => {
  const { errors } = await dry().check("place property score at r0c0\nplace property Score at r0c1\nproperty score = 0\nproperty Score = 0");
  some(errors, /differ only by case/);
});

test("Text-typed property makes `+` a join and Text vs number comparison an error", async () => {
  const map = dry();
  const script = `
    place property label at r0c0
    place property n at r0c1
    place text "Out" at r1c0
    text "Out"
    property label = "x"
    property n = 0
    blocks "Out" on show { text = {label} + {n} }
    place trigger "T" at r2c0
    trigger "T" receives show
    blocks "T" { if {label} > {n} { property n = 1 } }
  `;
  const actions = parseScript(script);
  const { errors } = await map.runner.validate(actions);
  some(errors, /Ordering comparison on text|Comparing text with number/);
  const out = actions.find((a) => a.kind === "blocks" && a.name === "Out");
  assert.deepEqual(out.ast.statements[0].expr, ["join", ["prop", "label"], ["prop", "n"]]);
});

test("channel graph: unreceived transmits, untransmitted receives, case-only mismatches", async () => {
  const { warnings } = await dry().check(`
    place button "B" at r0c0
    place trigger "T" at r0c1
    place trigger "U" at r0c2
    button "B" transmits GO
    trigger "T" receives go
    trigger "U" receives never-sent
    blocks "T" { broadcast "orphan" }
  `);
  some(warnings, /transmits "GO" but the receiver spells it "go"/);
  some(warnings, /receives "never-sent" but nothing in this script transmits it/);
  some(warnings, /transmits "orphan" but nothing in this script receives it/);
});

test("blocks on a device without block code; Set Text off a Text device; text without an event; a device Gimkit does not have", async () => {
  // All four were warnings or loosely worded while the SDK guessed from a hand-written list.
  // The catalog knows which devices have block code and which blocks each one offers, and a
  // device Gimkit does not have cannot be placed by a message at all — so they are errors now.
  const { errors } = await dry().check(`
    place property p at r0c0
    place trigger "T" at r0c1
    place text "Out" at r0c2
    place "Future Gadget" "F" at r0c3
    property p = 0
    trigger "T" receives go
    text "Out"
    blocks "p" { property p = 1 }
    blocks "T" { text = "x"; broadcast "go" }
    blocks "Out" { text = "y" }
    blocks "F" { set A = 1 }
  `);
  some(errors, /blocks "p": a Property has no block code in Gimkit Creative — put the code on a Trigger/);
  some(errors, /blocks "T": "text = …" needs a Text or Game Overlay device, not Trigger/);
  some(errors, /blocks "Out" sets text but has no event — add "on <channel>"/);
  some(errors, /"Future Gadget" is not a Gimkit Creative device/);
});

test("the click driver still only warns about a device type it does not know", async () => {
  // It types the name into the Devices search box, so a brand-new device can still work.
  const { errors, warnings } = await dry({ mode: "ui" }).check('place "Future Gadget" "F" at r0c0');
  assert.deepEqual(errors, []);
  some(warnings, /"Future Gadget" is not a known Gimkit Creative device/);
});

test("placed-but-never-configured devices warn", async () => {
  const { warnings } = await dry().check('place property lonely at r0c0\nplace button "B" at r0c1\nplace trigger "T" at r0c2\nplace text "Hi" at r0c3');
  some(warnings, /Property "lonely" is placed but never configured — add: property lonely = 0/);
  some(warnings, /Button "B" is placed but never configured/);
  some(warnings, /Trigger "T" is placed but never configured/);
  some(warnings, /Text "Hi" is placed but never configured/);
});

test("the property limit: a warning when close to 128, an error for number 129", async () => {
  const properties = (n) => Array.from({ length: n }, (_, i) => `place property p${i} at ${100 + (i % 8) * 80},${100 + Math.floor(i / 8) * 45}\nproperty p${i} = 0`).join("\n");
  const close = await dry().check(properties(110));
  assert.deepEqual(close.errors, []);
  some(close.warnings, /110 Property devices — Gimkit allows 128 per map/);
  // 128 is Gimkit's own limit for the Property device; the 129th would be refused by the server.
  const full = await dry().check(properties(128));
  assert.deepEqual(full.errors, []);
  const over = await dry().check(properties(129));
  some(over.errors, /"p128".*this is Property number 129; Gimkit allows 128 per map/);
});

test("blocks on a trigger with a different channel than it receives is an error", async () => {
  // Only a warning before. A Trigger has one block code, run when the Trigger is triggered,
  // so code "on b" for a Trigger that receives "a" would never run.
  const script = (channel) => `place trigger "T" at r0c0\nplace button "B" at r0c1\nbutton "B" transmits a\nbutton "B" transmits b\ntrigger "T" receives a\nblocks "T" on ${channel} { set A = 1 }`;
  const other = await dry().check(script("b"));
  some(other.errors, /runs on channel "b" but the Trigger receives "a"/);
  const same = await dry().check(script("a"));
  assert.deepEqual(same.errors, []);
});

test("a wire must use connections the two devices have", async () => {
  const { errors, warnings } = await dry().check('place button "B" at r0c0\nplace trigger "T" at r0c1\nbutton "B" transmits go\ntrigger "T" receives go\nwire "B" "nope" -> "T"\nwire "B" -> "Elsewhere"');
  some(errors, /Button has no output "nope" — its outputs: "Button pressed"/);
  some(warnings, /"Elsewhere" was not placed by this script/);
});

// ------------------------------------------------------------------ values that reach the map
group("plan: the values that reach the map");

test("text options arrive as written; a trigger's two channels go to the right options", async () => {
  const map = await GkcMap.rehearse({ quiet: true });
  const report = await map.run(`
    place button "B" at r0c0
    button "B" transmits go message No
    place button "C" at r0c1
    button "C" transmits go
    option "C" "Button Message" = No
    place trigger "T" at r0c2
    trigger "T" receives go transmits done hidden delay 1.5 max 2
  `);
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  // "No" used to be turned into false on its way to a text option.
  assert.equal((await map.read("B")).panel.options["Button Message"], "No");
  assert.equal((await map.read("C")).panel.options["Button Message"], "No");
  const trigger = (await map.read("T")).panel.options;
  assert.equal(trigger["Trigger when receiving on"], "go");
  assert.equal(trigger["When triggered, transmit on"], "done");
  assert.equal(trigger["Visible In-Game"], "No");
  assert.equal(trigger["Trigger Delay"], "1.5");
  assert.equal(trigger["Max Triggers"], "2");
});

test("a Property's number default must be a whole number, also when set through the API", async () => {
  // Gimkit keeps the default in steps of 1, so 0.82 would silently become 1.
  assert.throws(() => parseScript("property w = 0.82 at r0c0"), /not an integer/);
  const map = await GkcMap.rehearse({ quiet: true });
  await map.place("property", "w", "r0c0");
  const result = await map.property("w", 0.82);
  assert.equal(result.ok, false);
  assert.match(result.detail, /steps of 1, so 0\.82 would be stored as 1/);
  assert.equal((await map.property("w", 82)).ok, true);
});
