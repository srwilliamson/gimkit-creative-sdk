/**
 * Seven small defects an independent review found, each with its repro.
 * Everything here runs offline.
 */
import { group, test, assert, errorOf } from "./harness.mjs";
import { GkcMap, parseScript, parseCommand, describeAction } from "../src/index.mjs";
import { optionList, writtenValue } from "../src/actions.mjs";
import { findDevice, findOptions } from "../src/catalog.mjs";

const rehearse = () => GkcMap.rehearse({ verbose: false });
const script = (...lines) => lines.join("\n");
const show = (x) => JSON.stringify(x, null, 1);
const has = (list, ...parts) => list.some((m) => parts.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));

group("small fixes: the plan shows what will be stored");

test("a text or channel option written 007 / 001 is planned as it is stored, by both drivers", async () => {
  const src = script('place property "p" at r0c0 { Property Type = Text; Default Value = 007 }', 'place trigger "T" at r1c0 { "When triggered, transmit on" = 001; Visible In-Game = No }', 'option "p" "Default Value" = 0042');
  const plan = GkcMap.dryRun({ verbose: false });
  await plan.run(src);
  const steps = plan.runner.results.flatMap((r) => r.steps || []).join("\n");
  assert.match(steps, /Property Type = "Text", Default Value = "007"/);
  assert.match(steps, /When triggered, transmit on = "001"/);
  assert.match(steps, /PLACE_DEVICE \(update\) "p": Default Value = "0042"/);
  // what the run then stores
  const map = rehearse();
  await map.run(src);
  const devices = await map.editor.devices();
  assert.equal(devices.find((d) => d.name === "p").options.defaultValueText, "0042");
  assert.equal(devices.find((d) => d.name === "T").options.channelToTrigger, "001");
  // a number option stays a number in the plan
  const num = GkcMap.dryRun({ verbose: false });
  await num.run('place trigger "T" at r0c0 { Trigger Delay = 02 }');
  assert.match(num.runner.results.flatMap((r) => r.steps || []).join("\n"), /Trigger Delay = 2\b/);
});

group("small fixes: read");

test("a new device lists no setting as changed, also where a stepped number comes back as floating point", async () => {
  for (const type of ["lucky block", "trigger", "ball capture zone"]) {
    const map = rehearse();
    await map.do(`place ${type} "X" at r0c0`);
    const read = await map.do('read "X"');
    assert.ok(has(read.lines, /^\s+\(all \d+ settings are as Gimkit starts them/), `${type}: ${show(read.lines)}`);
  }
  // a setting that WAS changed is still listed
  const map = rehearse();
  await map.do('place lucky block "L" at r0c0 { Scale = 0.9 }');
  assert.ok(has((await map.do('read "L"')).lines, "Scale = 0.9"));
});

group("small fixes: the click driver's values for a device that is only named");

test("a device the script did not place gets the words as written, and the plan prints the same", () => {
  for (const [line, label, want] of [
    ['options "Tele" at r0c1 { Group = 01 }', "Group", "01"],
    ['options "Talk" at r0c2 { Message = Yes }', "Message", "Yes"],
    ['option "Code" "Default Value" = 007 at r0c0', "Default Value", "007"],
  ]) {
    const a = parseCommand(line);
    const changes = a.changes || { [a.label]: a.value };
    const [handed] = optionList(changes, a.raw, null);
    assert.equal(handed.value, want, line);
    assert.equal(writtenValue(null, label, changes[label], a.raw), want);
    assert.match(describeAction({ ...a, x: 100, y: 120 }, { mode: "ui" }).join("\n"), new RegExp(`Set it to ${want} `), line);
  }
  // with the device known nothing changes: a number box gets a number
  const delay = parseCommand('options "T" { Trigger Delay = 02 }');
  assert.equal(optionList(delay.changes, delay.raw, "Trigger")[0].value, 2);
});

group("small fixes: an option name with no letters the tables use");

test("it is no option's name, and the check says so plainly", async () => {
  assert.deepEqual(findOptions(findDevice("trigger"), "名前"), []);
  assert.deepEqual(findOptions(findDevice("trigger"), "???"), []);
  const { errors } = await GkcMap.dryRun({ verbose: false }).check('place trigger "T" at r0c0 { 名前 = 1 }');
  assert.ok(has(errors, 'Trigger has no option "名前"'), show(errors));
  assert.ok(!has(errors, "matches several"));
  // a short word that really is the beginning of several options is still "several"
  const several = await GkcMap.dryRun({ verbose: false }).check('place trigger "T" at r0c0 { Trigger = 1 }');
  assert.ok(has(several.errors, "matches several Trigger options"), show(several.errors));
});

group("small fixes: the simulator");

const RELAY = script("property c = 0 at r0c0", 'place trigger "T" at r0c1', 'blocks "T" { property c = {c} + 1 }', 'place wire repeater "R" at r0c2', 'wire "R" -> "T"');

test("a pulse given to a Wire Repeater passes on, as a wire's pulse does", () => {
  const sim = GkcMap.simulate(RELAY).pulse("R");
  assert.equal(sim.get("c"), 1);
  assert.deepEqual(sim.warnings, []);
  assert.equal(GkcMap.simulate(RELAY, { events: [{ pulse: "R" }] }).get("c"), 1);
  const named = GkcMap.simulate(RELAY).pulse("R", "Trigger");
  assert.equal(named.get("c"), 0);
  assert.ok(has(named.warnings, "a Wire Repeater has no named inputs", 'leave "Trigger" out'), show(named.warnings));
});

test("one thing per event: two names in one pair of braces are refused with the form to write", async () => {
  const src = script("property c = 0 at r0c0", 'button "Go" transmits go at r0c1', 'trigger "T" receives go delay 1 at r0c2', 'blocks "T" { property c = {c} + 1 }');
  assert.match((await errorOf(() => GkcMap.simulate(src, { events: [{ press: "Go", seconds: 2 }] }))).message, /one thing per event — this one says "press" and "seconds"\. Write them one after the other: \{ press: … \}, \{ seconds: … \}/);
  assert.match((await errorOf(() => GkcMap.simulate(src, { events: [{ press: "Go", bogus: 1 }] }))).message, /an event says "bogus" next to "press" — "bogus" is not something that can happen/);
  assert.match((await errorOf(() => GkcMap.simulate(src, { events: [{ bogus: 1 }] }))).message, /unknown event/);
  // written one after the other, and as options, both happen
  assert.equal(GkcMap.simulate(src, { events: [{ press: "Go" }, { seconds: 2 }] }).get("c"), 1);
  assert.equal(GkcMap.simulate(src, { press: "Go", seconds: 2 }).get("c"), 1);
  // a name that is there but says nothing does not count
  assert.equal(GkcMap.simulate(src, { events: [{ press: "Go", seconds: undefined }, { seconds: 2 }] }).get("c"), 1);
});

test("a random letter of an empty text, shown on its own or kept in a variable first, gets its warning — once", () => {
  const with_ = (code) => GkcMap.simulate(script('property e = "" at r0c0', 'button "Go" transmits go at r0c1', 'text "S" at r0c2', `blocks "S" on go {\n${code}\n}`), { press: "Go" });
  const alone = with_("text = randomchar({e})");
  assert.equal(alone.text("S"), "undefined");
  assert.equal(alone.warnings.length, 1, show(alone.warnings));
  assert.match(alone.warnings[0], /randomchar\(\{e\}\) is a random letter of an empty text — no letter at all: the value is unset, and a sign shows "undefined"/);
  const kept = with_('set L = randomchar({e})\ntext = "Pick: " + L');
  assert.equal(kept.text("S"), "Pick: undefined");
  assert.equal(kept.warnings.length, 1, show(kept.warnings));
  // the cases that had a warning keep exactly one
  assert.equal(with_('text = "Pick: " + randomchar({e})').warnings.length, 1);
  assert.equal(with_("text = text(randomchar({e}))").warnings.length, 1);
  // and a text that is not empty has none
  const fine = GkcMap.simulate(script('property e = "x" at r0c0', 'button "Go" transmits go at r0c1', 'text "S" at r0c2', 'blocks "S" on go { text = randomchar({e}) }'), { press: "Go" });
  assert.deepEqual([fine.text("S"), fine.warnings], ["x", []]);
});
