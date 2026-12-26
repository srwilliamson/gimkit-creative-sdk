/**
 * The offline simulator (src/simulate.mjs) against what real Gimkit games did.
 *
 * The first group replays the script that was measured in a live test game
 * (test/fixtures/runtime/measured.gkc) and compares with what the real Text devices
 * showed. The groups after it take the measured rules one at a time, each in the
 * smallest script that shows it.
 *
 * The last groups are about the map itself: the simulator builds it the way a run builds
 * it. assertSameMap() loads one script in the simulator and in a rehearsal (the stand-in
 * editor) and compares what exists afterwards.
 */
import { group, test, assert, errorOf, fromRoot } from "./harness.mjs";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { parseScript } from "../src/commands.mjs";
import { specToActions, parseSpecText } from "../src/spec.mjs";
import { GkcSim, simulate } from "../src/simulate.mjs";
import { GkcMap } from "../src/index.mjs";
import { describeWorkspace } from "../src/blockjson.mjs";
import { compileBlocks } from "../src/blocks.mjs";
import { findDevice, deviceMemory, loadCatalog } from "../src/catalog.mjs";

const MEASURED = fromRoot("test/fixtures/runtime/measured.gkc");
const EXPECTED = fromRoot("test/fixtures/runtime/measured.expected.json");

/** A simulator for script text. */
const build = (src, opts) => new GkcSim(parseScript(src), opts);
const readText = (file) => fs.readFileSync(file, "utf8");
const hasWarning = (sim, pattern) => sim.warnings.some((w) => pattern.test(w));
const assertWarns = (sim, pattern) => assert.ok(hasWarning(sim, pattern), `expected a warning like ${pattern}, got: ${JSON.stringify(sim.warnings)}`);
const assertQuiet = (sim) => assert.deepEqual(sim.warnings, []);

/** Run `gkc simulate …` in its own process (the runner already points GKC_OUTPUT_DIR at a throwaway folder). */
function cli(...args) {
  const run = spawnSync(process.execPath, [fromRoot("src/cli.mjs"), "simulate", ...args], { encoding: "utf8" });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

// ------------------------------------------------------------------ the measured game
group("simulator: the measured game");

test("the measured script shows exactly what the real game showed", () => {
  const expected = JSON.parse(readText(EXPECTED)).texts;
  const sim = new GkcSim(parseScript(readText(MEASURED)));
  sim.start();
  sim.advance(5);
  const texts = sim.texts;
  assert.deepEqual(Object.keys(expected).sort(), ["R1", "R2", "R3", "R4", "WT"]);
  for (const [name, shown] of Object.entries(expected)) assert.equal(texts[name], shown, `Text "${name}"`);
});

test("the measured script: the report texts change only when the 3 s Trigger Delay is over", () => {
  const sim = new GkcSim(parseScript(readText(MEASURED)));
  sim.start();
  assert.equal(sim.text("WT"), "pulse", "the wire pulse happens at the game start");
  assert.equal(sim.text("R1"), "");
  sim.advance(2.9);
  assert.equal(sim.text("R1"), "", "2.9 s in, the delayed trigger has not acted yet");
  assert.equal(sim.snapshot().waiting.length, 1);
  sim.advance(0.1);
  assert.equal(sim.text("R1"), "A=acb B=chancode C=sp D=trig");
  assert.equal(sim.snapshot().waiting.length, 0);
});

test("the measured script: the only warnings are the three mistakes it makes on purpose", () => {
  const sim = simulate(parseScript(readText(MEASURED)), { start: true, seconds: 5 });
  assert.equal(sim.warnings.length, 3, JSON.stringify(sim.warnings));
  assertWarns(sim, /writes property "nope"/);
  assertWarns(sim, /reads property \{nope\}/);
  assertWarns(sim, /channel "x-case" is received by nothing.*"x-Case"/);
  assert.equal("nope" in sim.properties, false, "a property nobody declares is not stored");
});

test("the measured script: nothing happens before the game starts", () => {
  const sim = new GkcSim(parseScript(readText(MEASURED)));
  sim.advance(10);
  assert.equal(sim.text("WT"), "");
  assert.equal(sim.get("xlog"), "");
  assert.equal(sim.snapshot().started, false);
});

// ------------------------------------------------------------------ order
group("simulator: order of events");

test("a broadcast waits: the code that sent it runs to its end first", () => {
  const sim = build(`
    property log = ""
    trigger "A" receives go
    trigger "B" receives two
    blocks "A" {
      property log = {log} + "a"
      broadcast two
      property log = {log} + "c"
    }
    blocks "B" { property log = {log} + "b" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "acb");
  assertQuiet(sim);
});

test("a broadcast waits until every receiver of the current channel has run", () => {
  const sim = build(`
    property log = ""
    trigger "P1" receives go
    trigger "P2" receives go
    trigger "PQ" receives q
    blocks "P1" { property log = {log} + "1"; broadcast q }
    blocks "P2" { property log = {log} + "2" }
    blocks "PQ" { property log = {log} + "q" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "12q");
});

test("waiting broadcasts are delivered first in, first out", () => {
  const sim = build(`
    property log = ""
    trigger "S" receives go
    trigger "T1" receives one
    trigger "T2" receives two
    trigger "T3" receives three
    trigger "TL" receives late
    blocks "S" { broadcast one; broadcast two; broadcast three }
    blocks "T1" { property log = {log} + "1"; broadcast late }
    blocks "T2" { property log = {log} + "2" }
    blocks "T3" { property log = {log} + "3" }
    blocks "TL" { property log = {log} + "L" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "123L");
});

test("a Trigger transmits on its channel first, then runs its own code, then pulses its wire", () => {
  const sim = build(`
    property log = ""
    trigger "P" receives go transmits out
    trigger "ByChannel" receives out
    place trigger "ByWire" at r0c3
    wire "P" -> "ByWire"
    blocks "P" { property log = {log} + "code " }
    blocks "ByChannel" { property log = {log} + "chan " }
    blocks "ByWire" { property log = {log} + "wire" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "chan code wire");
});

test("a Trigger's own transmit does not wait in the line, a broadcast from block code does", () => {
  const sim = build(`
    property log = ""
    trigger "A" receives go transmits now
    trigger "B" receives now
    trigger "C" receives later
    blocks "A" { broadcast later; property log = {log} + "[A code]" }
    blocks "B" { property log = {log} + "[B at once]" }
    blocks "C" { property log = {log} + "[C later]" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "[B at once][A code][C later]");
});

test("receivers of a channel run in the order the devices were placed, not the order they were set up", () => {
  const sim = build(`
    property log = ""
    place trigger "Z" at r0c1
    place trigger "A" at r0c2
    trigger "A" receives go
    trigger "Z" receives go
    blocks "A" { property log = {log} + "a" }
    blocks "Z" { property log = {log} + "z" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "za");
});

test("a wired Trigger runs its code once for every pulse", () => {
  const sim = build(`
    property n = 0
    trigger "A" receives go
    place trigger "B" at r0c2
    wire "A" -> "B"
    wire "A" -> "B"
    blocks "B" { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 1, "the same wire written twice is one wire");
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 3);
});

test("Gimkit keeps one wire from a device to another: a second one replaces the first, and that is said", () => {
  const sim = build(`
    property n = 0
    trigger "A" receives go
    place trigger "B" at r0c2 { Active On Game Start = No }
    wire "A" -> "B" "Activate trigger"
    wire "A" -> "B" "Trigger"
    blocks "B" { property n = {n} + 1 }
  `);
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 0, "the wire that would have activated B is gone, so B never runs");
  assert.equal(sim.wires.length, 1);
  assertWarns(sim, /wire "A" → "B": Gimkit keeps one wire .* \(Triggered → Trigger\) replaces the earlier one \(Triggered → Activate trigger\)/);
  const bothWays = build('place trigger "A" at r0c0\nplace trigger "B" at r0c1\nwire "A" -> "B"\nwire "B" -> "A"');
  assert.equal(bothWays.wires.length, 2, "A → B and B → A are two wires");
  assertQuiet(bothWays);
});

test('a wire into a Text\'s "Run wire pulse block" runs its "On wire pulse" code', () => {
  const sim = build(`
    trigger "A" receives go
    place text "Sign" at r0c1
    wire "A" -> "Sign" "Run wire pulse block"
    blocks "Sign" when "On wire pulse" { text = "pulse" }
  `);
  assert.equal(sim.text("Sign"), "");
  sim.fire("go");
  assert.equal(sim.text("Sign"), "pulse");
  assertQuiet(sim);
});

test("a Lifecycle set to Game Start transmits when the game starts — and only then", () => {
  const sim = build(`
    property n = 0
    place lifecycle "Start" at r0c0 { When event occurs, transmit on = begin }
    trigger "T" receives begin
    blocks "T" { property n = {n} + 1 }
  `);
  assert.equal(sim.get("n"), 0);
  sim.start();
  assert.equal(sim.get("n"), 1);
  assert.equal(sim.snapshot().started, true);
  sim.start();
  assert.equal(sim.get("n"), 1, "a game starts once");
  assertWarns(sim, /already running/);
});

test("a Lifecycle waiting for another event never transmits, and says so", () => {
  const sim = build(`
    property n = 0
    place lifecycle "Late" at r0c0 { Event = Player Joins Late; When event occurs, transmit on = begin }
    trigger "T" receives begin
    blocks "T" { property n = {n} + 1 }
  `);
  sim.start();
  assert.equal(sim.get("n"), 0);
  assertWarns(sim, /Lifecycle "Late" waits for .* never transmits here/);
});

test("a Lifecycle also pulses its wire at the game start", () => {
  const sim = build(`
    property n = 0
    place lifecycle "Start" at r0c0
    place trigger "T" at r0c1
    wire "Start" -> "T"
    blocks "T" { property n = {n} + 1 }
  `);
  sim.start();
  assert.equal(sim.get("n"), 1);
});

// ------------------------------------------------------------------ triggers
group("simulator: triggers");

const MAX_TWO = {
  "place options": 'place trigger "M" at r0c1 { Max Triggers = 2 }\ntrigger "M" receives m',
  "trigger words": 'trigger "M" receives m max 2',
  "an option command": 'trigger "M" receives m\noption "M" "Max Triggers" = 2',
  "an options block": 'trigger "M" receives m\noptions "M" { Max Triggers = 2 }',
  "the option's key": 'trigger "M" receives m\noptions "M" { maxTriggers = 2 }',
};
for (const [how, lines] of Object.entries(MAX_TWO)) {
  test(`Max Triggers = 2 written as ${how}: the third trigger is ignored`, () => {
    const sim = build(`property n = 0\n${lines}\nblocks "M" { property n = {n} + 1 }`);
    sim.fire("m").fire("m").fire("m").fire("m");
    assert.equal(sim.get("n"), 2);
    assertQuiet(sim);
  });
}

test("Max Triggers and Trigger Delay written as options in a JSON map are honoured", () => {
  const actions = specToActions({
    devices: [
      { type: "property", name: "n", at: "r0c0", value: 0 },
      { type: "trigger", name: "T", at: "r0c1", receives: "go", options: { "Max Triggers": 2, "Trigger Delay": 1 }, blocks: "property n = {n} + 1" },
    ],
  });
  const sim = new GkcSim(actions);
  sim.fire("go").fire("go").fire("go");
  assert.equal(sim.get("n"), 0, "nothing yet: the delay is 1 s");
  sim.advance(1);
  assert.equal(sim.get("n"), 2, "two ran, the third was over the max");
  assertQuiet(sim);
});

test('a channel whose only receiver is at its Max Triggers is not reported as "received by nothing"', () => {
  const sim = build(`
    property n = 0
    trigger "M" receives m max 1
    blocks "M" { property n = {n} + 1 }
  `);
  sim.fire("m").fire("m");
  assert.equal(sim.get("n"), 1);
  assertQuiet(sim);
  assert.ok(sim.trace.some((line) => /Max Triggers/.test(line)), "the log says why nothing ran");
});

test("a channel nobody receives is reported, with a hint when only the capitals differ", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives Score
    blocks "T" { property n = {n} + 1 }
  `);
  sim.fire("score");
  assert.equal(sim.get("n"), 0, "channel names are case-sensitive");
  assertWarns(sim, /channel "score" is received by nothing.*"Score"/);
  sim.fire("elsewhere");
  assertWarns(sim, /channel "elsewhere" is received by nothing$/);
});

test("Active On Game Start = No: ignored until the activate channel arrives, and again after deactivate", () => {
  const sim = build(`
    property n = 0
    trigger "K" receives k
    options "K" { Active On Game Start = No; Activate when receiving on = on; Deactivate when receiving on = off }
    blocks "K" { property n = {n} + 1 }
  `);
  sim.fire("k");
  assert.equal(sim.get("n"), 0, "not active yet");
  sim.fire("on").fire("k");
  assert.equal(sim.get("n"), 1);
  sim.fire("off").fire("k");
  assert.equal(sim.get("n"), 1, "deactivated");
  sim.fire("on").fire("k");
  assert.equal(sim.get("n"), 2);
  assertQuiet(sim);
});

test("messages in the line are handled one by one: k, activate, k runs the code once", () => {
  const sim = build(`
    property log = ""
    trigger "KB" receives go
    trigger "KA" receives k
    options "KA" { Active On Game Start = No; Activate when receiving on = act }
    blocks "KB" { broadcast k; broadcast act; broadcast k }
    blocks "KA" { property log = {log} + "k" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "k");
});

test('wires into "Activate trigger" and "Deactivate trigger" switch a Trigger on and off', () => {
  const sim = build(`
    property n = 0
    trigger "On" receives on
    trigger "Off" receives off
    trigger "T" receives go
    options "T" { Active On Game Start = No }
    wire "On" -> "T" "Activate trigger"
    wire "Off" -> "T" "Deactivate trigger"
    blocks "T" { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 0);
  sim.fire("on").fire("go");
  assert.equal(sim.get("n"), 1);
  sim.fire("off").fire("go");
  assert.equal(sim.get("n"), 1);
  assertQuiet(sim);
});

test("Trigger Delay: the Trigger acts that many seconds later", () => {
  const sim = build(`
    property n = 0
    trigger "D" receives go delay 3
    blocks "D" { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 0);
  sim.advance(2.5);
  assert.equal(sim.get("n"), 0);
  assert.deepEqual(sim.snapshot().waiting.map((w) => w.at), [3]);
  sim.advance(0.5);
  assert.equal(sim.get("n"), 1);
  assert.equal(sim.snapshot().time, 3);
  assertQuiet(sim);
});

test("Trigger Delay: a Trigger with a shorter delay acts first, whatever the placement order", () => {
  const sim = build(`
    property log = ""
    trigger "Slow" receives go delay 3
    trigger "Fast" receives go delay 1
    trigger "Now" receives go
    blocks "Slow" { property log = {log} + "slow" }
    blocks "Fast" { property log = {log} + "fast " }
    blocks "Now" { property log = {log} + "now " }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "now ");
  sim.advance(1);
  assert.equal(sim.get("log"), "now fast ");
  sim.advance(5);
  assert.equal(sim.get("log"), "now fast slow");
  const acted = sim.snapshot().log.filter((e) => e.type === "event" && /Trigger Delay/.test(e.text)).map((e) => e.t);
  assert.deepEqual(acted, [1, 3]);
});

test("Trigger Delay: two Triggers with the same delay act in the order they were triggered", () => {
  const sim = build(`
    property log = ""
    trigger "B" receives second delay 2
    trigger "A" receives first delay 2
    blocks "A" { property log = {log} + "a" }
    blocks "B" { property log = {log} + "b" }
  `);
  sim.fire("first").fire("second").advance(2);
  assert.equal(sim.get("log"), "ab");
});

test("Trigger Delay: after the wait it is still transmit, then code, then wire", () => {
  const sim = build(`
    property log = ""
    trigger "P" receives go delay 2 transmits out
    trigger "ByChannel" receives out
    place trigger "ByWire" at r0c3
    wire "P" -> "ByWire"
    blocks "P" { property log = {log} + "code " }
    blocks "ByChannel" { property log = {log} + "chan " }
    blocks "ByWire" { property log = {log} + "wire" }
  `);
  sim.fire("go").advance(1.9);
  assert.equal(sim.get("log"), "");
  sim.advance(0.1);
  assert.equal(sim.get("log"), "chan code wire");
});

test("Trigger Delay with Max Triggers: triggers are counted when they arrive", () => {
  const sim = build(`
    property n = 0
    trigger "D" receives go delay 2 max 1
    blocks "D" { property n = {n} + 1 }
  `);
  sim.fire("go").fire("go").advance(5);
  assert.equal(sim.get("n"), 1);
});

test("Trigger Delay set with an options command works like the trigger words", () => {
  const sim = build(`
    property n = 0
    trigger "D" receives go
    options "D" { Trigger Delay = 2; Max Triggers = 1 }
    blocks "D" { property n = {n} + 1 }
  `);
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 0);
  sim.advance(2);
  assert.equal(sim.get("n"), 1);
});

test("a delayed Trigger that triggers itself ticks once per delay and never hangs", () => {
  const sim = build(`
    property ticks = 0
    trigger "Clock" receives tick delay 1 transmits tick
    blocks "Clock" { property ticks = {ticks} + 1 }
  `);
  sim.fire("tick").advance(10.5);
  assert.equal(sim.get("ticks"), 10);
  assert.equal(sim.snapshot().waiting.length, 1, "the next tick is waiting");
  assertQuiet(sim);
});

test("trigger(name): a player walking into a Trigger triggers it", () => {
  const sim = build(`
    property n = 0
    place trigger "Pad" at r0c1
    blocks "Pad" { property n = {n} + 1 }
  `);
  sim.trigger("Pad").trigger("pad");
  assert.equal(sim.get("n"), 2);
  assertQuiet(sim);
});

test('trigger(name): a Trigger with "Trigger By Player Collision = No" ignores the player', () => {
  const sim = build(`
    property n = 0
    trigger "Pad" receives go
    options "Pad" { Trigger By Player Collision = No }
    blocks "Pad" { property n = {n} + 1 }
  `);
  sim.trigger("Pad");
  assert.equal(sim.get("n"), 0);
  assertWarns(sim, /Trigger "Pad" has "Trigger By Player Collision" set to No/);
  sim.fire("go");
  assert.equal(sim.get("n"), 1, "its channel still triggers it");
});

test("trigger(name): an unknown name is a warning, not a crash", () => {
  const sim = build('property n = 0\nplace button "Go" at r0c1');
  sim.trigger("Nobody").trigger("Go");
  assertWarns(sim, /no Trigger named "Nobody"/);
  assertWarns(sim, /no Trigger named "Go"/);
});

test("a Trigger with code that nothing can ever trigger is pointed out", () => {
  const sim = build(`
    property n = 0
    place trigger "Lost" at r0c1 { Trigger By Player Collision = No }
    blocks "Lost" { property n = {n} + 1 }
  `);
  assertWarns(sim, /Trigger "Lost" can never be triggered/);
});

test("pulse(name, input): a wire pulse can be sent to any input by hand", () => {
  const sim = build(`
    property n = 0
    place trigger "T" at r0c1 { Active On Game Start = No }
    blocks "T" { property n = {n} + 1 }
  `);
  sim.pulse("T");
  assert.equal(sim.get("n"), 0, "the first input is Trigger, and the device is not active");
  sim.pulse("T", "Activate trigger").pulse("T", "Trigger");
  assert.equal(sim.get("n"), 1);
  sim.pulse("T", "No Such Input");
  assertWarns(sim, /has no wire input "No Such Input"/);
});

// ------------------------------------------------------------------ properties
group("simulator: properties");

test("a Property transmits on its change channel only when the value really changes, and that waits its turn", () => {
  const sim = build(`
    property zp = 0
    property log = ""
    options "zp" { When property value changes, transmit on = changed }
    trigger "Z" receives go
    trigger "C" receives changed
    blocks "Z" {
      property zp = 5
      property zp = 5
      property log = {log} + "s"
    }
    blocks "C" { property log = {log} + "p" }
  `);
  sim.fire("go");
  assert.equal(sim.get("log"), "sp", "one change, delivered after the code that made it");
  sim.fire("go");
  assert.equal(sim.get("log"), "sps", "5 again is no change");
});

test("a property write is seen at once by the code that made it", () => {
  const sim = build(`
    property a = 1
    property b = 0
    trigger "T" receives go
    blocks "T" { property a = {a} + 1; property b = {a} * 10 }
  `);
  sim.fire("go");
  assert.deepEqual(sim.properties, { a: 2, b: 20 });
});

test("properties start at the default of their type", () => {
  const sim = build(`
    property count = 7 at r0c0
    property label = "hi" at r0c1
    property flag = false at r0c2
    place property "bare" at r0c3
    place property "typed" at r0c4 { Property Type = Number; Default Value = 25 }
    place property "switch" at r0c5 { valueType = boolean }
  `);
  assert.deepEqual(sim.properties, { count: 7, label: "hi", flag: false, bare: "", typed: 25, switch: true });
  assertQuiet(sim);
});

test("a value of the wrong type is kept as it is, with a warning that this was not measured", () => {
  // The script language refuses this when it knows the types, so the code is given directly.
  const actions = [...parseScript('property n = 0\ntrigger "T" receives go'), { kind: "blocks", name: "T", program: 'set S = "seven"\nproperty n = S' }];
  const sim = new GkcSim(actions).fire("go");
  assert.equal(sim.get("n"), "seven");
  assertWarns(sim, /stores "seven" in the Number property "n".*not measured/);
});

test("reading a property nobody declares gives undefined; writing one does nothing", () => {
  const sim = build(`
    property out = ""
    trigger "N" receives go
    blocks "N" {
      property ghost = 7
      set V = {ghost}
      property out = "v=" + V
    }
  `);
  sim.fire("go");
  assert.equal(sim.get("out"), "v=undefined");
  assert.deepEqual(Object.keys(sim.properties), ["out"], "the write was not stored");
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  assertWarns(sim, /writes property "ghost" that no Property device declares/);
  assertWarns(sim, /reads property \{ghost\} that no Property device declares/);
  assert.equal(sim.get("ghost"), undefined);
  assert.equal(sim.warnings.length, 2, "asking for a value is not a mistake of the map");
});

test("a property name that differs only in capitals is a different property, with a hint", () => {
  const sim = build(`
    property Score = 0
    trigger "T" receives go
    blocks "T" { property score = 5 }
  `);
  sim.fire("go");
  assert.deepEqual(sim.properties, { Score: 0 });
  assertWarns(sim, /writes property "score".*did you mean "Score"/);
});

test("set(): a new value transmits on the change channel, the same value does not", () => {
  const sim = build(`
    property level = 1
    property seen = 0
    options "level" { When property value changes, transmit on = level-changed }
    trigger "T" receives level-changed
    blocks "T" { property seen = {seen} + 1 }
  `);
  sim.set("level", 2);
  assert.equal(sim.get("seen"), 1);
  sim.set("level", 2);
  assert.equal(sim.get("seen"), 1);
  sim.set("level", "3");
  assert.equal(sim.get("level"), 3, "typed text becomes a number for a Number property");
  assert.equal(sim.get("seen"), 2);
  assertQuiet(sim);
});

test("set() on a property nobody declares stores nothing and says so", () => {
  const sim = build("property a = 0");
  sim.set("b", 1);
  assert.deepEqual(sim.properties, { a: 0 });
  assertWarns(sim, /set: no Property device declares "b"/);
});

test('a Property\'s "Property value changed" wire pulses when the value changes', () => {
  const sim = build(`
    property hp = 3
    property hits = 0
    place trigger "T" at r0c2
    wire "hp" -> "T"
    blocks "T" { property hits = {hits} + 1 }
  `);
  sim.set("hp", 2).set("hp", 2).set("hp", 1);
  assert.equal(sim.get("hits"), 2);
});

test("a Property declared in a JSON map works like one from a script", () => {
  const actions = specToActions(JSON.parse(readText(fromRoot("examples/counter.map.json"))));
  const sim = simulate(actions, { press: ["Click Me", "Click Me"] });
  assert.equal(sim.get("clicks"), 2);
  assertQuiet(sim);
});

// ------------------------------------------------------------------ block code
group("simulator: block code is JavaScript underneath");

/** Run one block code on a Trigger and return the simulator. `declare` holds the property lines. */
function runCode(declare, code, opts) {
  const sim = build(`${declare}\ntrigger "T" receives go\nblocks "T" {\n${code}\n}`, opts);
  return sim.fire("go");
}

test("variables start unset on every run", () => {
  const sim = build(`
    property count = 0
    trigger "V" receives go
    blocks "V" {
      C += 1
      property count = C
    }
  `);
  sim.fire("go").fire("go").fire("go");
  assert.equal(sim.get("count"), 1);
});

test('"change X by 5" on an unset variable gives 5', () => {
  assert.equal(runCode("property out = 0", "X += 5\nproperty out = X").get("out"), 5);
});

test("var X starts the variable at 0", () => {
  assert.equal(runCode("property out = 9", "var X\nproperty out = X").get("out"), 0);
});

test("an unset variable is undefined, and joined to a text it reads \"undefined\"", () => {
  // The script language refuses to read a variable that was never set, so the code is given directly.
  const actions = [...parseScript('property out = ""\ntrigger "T" receives go'), { kind: "blocks", name: "T", program: 'property out = "v=" + V' }];
  const sim = new GkcSim(actions).fire("go");
  assert.equal(sim.get("out"), "v=undefined");
  assertWarns(sim, /variable "V" is read before it is set/);
});

test("number + 1 adds, text + anything joins", () => {
  const sim = runCode('property n = 5\nproperty t = "5"\nproperty sum = 0\nproperty joined = ""\nproperty mixed = ""', 'property sum = {n} + 1\nproperty joined = {t} + 1\nset S = "5"\nproperty mixed = S + 1');
  assert.equal(sim.get("sum"), 6);
  assert.equal(sim.get("joined"), "51");
  assert.equal(sim.get("mixed"), "51");
});

test("1 / 0 is Infinity, with a warning", () => {
  const sim = runCode("property out = 0", "set Z = 0\nproperty out = 1 / Z");
  assert.equal(sim.get("out"), Infinity);
  assertWarns(sim, /division by zero/);
});

test("= compares loosely: the text \"5\" equals the number 5", () => {
  assert.equal(runCode("property out = 0", 'set A = "5"\nif A == 5 { property out = 1 }').get("out"), 1);
});

test("trig works in degrees", () => {
  const sim = runCode("property s = 0\nproperty c = 0\nproperty a = 0", "property s = round(sin(90) * 100)\nproperty c = round(cos(180) * 100)\nproperty a = round(atan(1))");
  assert.deepEqual(sim.properties, { s: 100, c: -100, a: 45 });
});

test("trig has the digits of Gimkit's own formulas: x / 180 * π, and for the inverses / π * 180", () => {
  const names = ["sine", "cosine", "tangent", "arcsine", "arccosine", "arctangent"];
  const sim = runCode(
    names.map((name) => `property ${name} = 0`).join("\n"),
    "property sine = sin(125)\nproperty cosine = cos(34)\nproperty tangent = tan(23)\nproperty arcsine = asin(0.8)\nproperty arccosine = acos(0.25)\nproperty arctangent = atan(0.74)",
  );
  const want = {
    sine: Math.sin((125 / 180) * Math.PI),
    cosine: Math.cos((34 / 180) * Math.PI),
    tangent: Math.tan((23 / 180) * Math.PI),
    arcsine: (Math.asin(0.8) / Math.PI) * 180,
    arccosine: (Math.acos(0.25) / Math.PI) * 180,
    arctangent: (Math.atan(0.74) / Math.PI) * 180,
  };
  for (const name of names) assert.ok(Object.is(sim.get(name), want[name]), `${name}: ${sim.get(name)}, Gimkit's formula gives ${want[name]}`);
  assert.equal(sim.get("sine"), 0.819152044288992);
  // These inputs are ones where multiplying by π / 180 first gives other last digits.
  const deg = Math.PI / 180;
  const other = { sine: Math.sin(125 * deg), cosine: Math.cos(34 * deg), tangent: Math.tan(23 * deg), arcsine: Math.asin(0.8) / deg, arccosine: Math.acos(0.25) / deg, arctangent: Math.atan(0.74) / deg };
  for (const name of names) assert.notEqual(want[name], other[name], `${name}: this input does not tell the two formulas apart`);
  assertQuiet(sim);
});

test("text positions count from 1", () => {
  const sim = runCode(
    'property mid = ""\nproperty first = ""\nproperty at = 0\nproperty last = 0\nproperty none = 9\nproperty size = 0',
    'property mid = substr("hello", 2, 4)\nproperty first = charat("hello", 1)\nproperty at = indexof("hello", "l")\nproperty last = lastindexof("hello", "l")\nproperty none = indexof("hello", "z")\nproperty size = len("hello")',
  );
  assert.deepEqual(sim.properties, { mid: "ell", first: "h", at: 3, last: 4, none: 0, size: 5 });
  assertQuiet(sim);
});

test("% is always 0 or positive for a positive divisor, as the compiled blocks compute it", () => {
  const sim = runCode("property a = 0\nproperty b = 0", "set N = 0 - 7\nproperty a = N % 3\nproperty b = 7 % 3");
  assert.deepEqual(sim.properties, { a: 2, b: 1 });
});

test('"not" and number conditions: 0 counts as false, any other number as true', () => {
  const sim = runCode(
    "property n = 5\nproperty a = 0\nproperty b = 0\nproperty c = 0",
    "set Z = 0\nif not Z { property a = 1 }\nif {n} - 5 { property b = 1 } else { property b = 2 }\nif {n} - 4 { property c = 1 }",
  );
  assert.deepEqual(sim.properties, { n: 5, a: 1, b: 2, c: 1 });
});

test("and / or / comparisons / if-else", () => {
  const sim = runCode(
    "property n = 5\nproperty a = 0\nproperty b = 0\nproperty c = 0",
    "if {n} > 2 and {n} < 10 { property a = 1 }\nif {n} > 9 or {n} == 5 { property b = 1 }\nif {n} != 5 { property c = 1 } else { property c = 2 }",
  );
  assert.deepEqual(sim.properties, { n: 5, a: 1, b: 1, c: 2 });
});

test("a text made of several pieces, with player values", () => {
  const sim = build(
    `
    property n = 3
    property t = "5"
    trigger "T" receives go
    place text "Sign" at r0c3
    blocks "T" { property n = {n} % 3 + number({t}) + len("abc"); broadcast show }
    blocks "Sign" on show { text = player.name + " has " + {n} + " (team " + player.team + ")" }
  `,
    { player: { name: "Ada", team: 2 } },
  );
  sim.fire("go");
  assert.equal(sim.get("n"), 8);
  assert.equal(sim.text("Sign"), "Ada has 8 (team 2)");
  assertQuiet(sim);
});

test("a text of three or more pieces leaves an unset piece out; two pieces show undefined (both measured in a test game)", () => {
  const sim = runCode('property out = ""\nproperty two = ""', 'set V = {ghost}\nproperty out = "a" + V + "b"\nproperty two = "a" + V');
  assert.equal(sim.get("out"), "ab");
  assert.equal(sim.get("two"), "aundefined", "two pieces are the measured case");
  assertWarns(sim, /a text made of 3 pieces has an unset piece — a text of three or more pieces leaves it out, and two pieces show "undefined" \(both measured in a test game\)$/);
});

test("random(1, 6) stays in range, and the same seed gives the same game", () => {
  const roll = (seed) => runCode("property out = 0", "property out = random(1, 6)", { seed }).get("out");
  for (let seed = 1; seed < 20; seed += 1) {
    const v = roll(seed);
    assert.ok(Number.isInteger(v) && v >= 1 && v <= 6, `seed ${seed} gave ${v}`);
    assert.equal(roll(seed), v);
  }
});

test("number tests: iseven, isprime, divisible", () => {
  const sim = runCode(
    "property n = 7\nproperty even = true\nproperty prime = false\nproperty div = true",
    "property even = iseven({n})\nproperty prime = isprime({n})\nproperty div = divisible({n}, 2)",
  );
  assert.deepEqual(sim.properties, { n: 7, even: false, prime: true, div: false });
});

test("the result of a sum is a plain 0, never a negative zero", () => {
  const sim = runCode("property out = 5", "property out = 0 * (0 - 3)");
  assert.ok(Object.is(sim.get("out"), 0));
});

test("activity feed lines and notifications are collected", () => {
  // A Notification block only exists on a Notification device, so that is where notify() is.
  const sim = build(`
    property n = 2
    trigger "T" receives go
    place notification "Note" at r0c3
    blocks "T" { feed("score " + {n}); feed_player("only you"); feed_host("for the host") }
    blocks "Note" on go { notify("Well done", "You scored") }
  `);
  sim.fire("go");
  assert.deepEqual(sim.snapshot().feed, [
    { target: "everyone", text: "score 2" },
    { target: "player", text: "only you" },
    { target: "host", text: "for the host" },
  ]);
  assert.deepEqual(sim.snapshot().notifications, [{ title: "Well done", content: "You scored" }]);
  assertQuiet(sim);
});

// What "gkc run" refuses for a device is still played — with one warning for each refused block.
const REFUSED = /gkc run refuses this block code, so the built map will not have it; the simulator plays it as written$/;

test("notify() on a Trigger is played, with one warning that gkc run refuses that block code", () => {
  const sim = runCode("property n = 2", 'feed("score " + {n})\nnotify("Well done", "You scored")');
  assert.deepEqual(sim.snapshot().notifications, [{ title: "Well done", content: "You scored" }], "it is played as written");
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 3\] blocks "T": "Send Notification Title Content" is only available in block code on Notification, not on Trigger/);
  assertWarns(sim, REFUSED);
  assert.equal(new GkcSim(parseScript('property n = 2\ntrigger "T" receives go\nblocks "T" {\nnotify("a", "b")\n}')).warnings.length, 1, "the warning is there before anything is played");
});

test("other.name and other.team on a Trigger: one warning for each refused block, and the code still runs", () => {
  const sim = runCode('property who = ""', 'property who = other.name + " tagged team " + other.team');
  assert.equal(sim.get("who"), "Other tagged team 2");
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  assertWarns(sim, /"other\.name" \(the other player\) is only available in block code on Player Proximity \/ Knockout Manager \/ Tag Zone, not on Trigger/);
  assertWarns(sim, /"other\.team" \(the other player\) is only available/);
  for (const w of sim.warnings) assert.match(w, REFUSED);
});

test("block code a run refuses stays warned about when later code replaces it, and fine code gets no such warning", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { notify("a", "b") }
    blocks "T" { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 1);
  assert.deepEqual(sim.snapshot().notifications, [], "the second blocks command replaced the first");
  assert.equal(sim.warnings.filter((w) => REFUSED.test(w)).length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 4\] blocks "T": "Send Notification/);
});

// Gimkit's text blocks are made for text. Measured in a test game on 2026-12-25 (signs that show "r=" + the result):
// a NUMBER that reaches a text block as it is has no answer (len, randomchar → the sign shows "r=undefined") or stops
// the block code (charat, firstchar, lastchar, indexof, substr → the sign keeps what it showed); an unset value stops
// every text block. A property declared as a Number or True/False never gets there: the compiler makes it text first.
const NOT_TEXT = /, but Gimkit's text blocks only work on text — in a game /;
const STOPS = /in a game the block code stops at this point and the rest of it does not run \(measured\)\./;
const NO_ANSWER = /in a game it has no answer then: the result is unset, and a sign would show "undefined" \(measured\)\./;

test("a text function on a Number or True/False property works: the compiler puts 'create text with' around it (measured)", () => {
  const sim = runCode(
    'property n = 12345\nproperty flag = true\nproperty digits = 0\nproperty first = ""\nproperty again = 0\nproperty f = ""\nproperty part = ""\nproperty at = 0',
    'property digits = len({n})\nproperty first = charat({n}, 1)\nproperty again = len(number({n}))\nproperty f = firstchar({flag})\nproperty part = substr({n}, 1, 2)\nproperty at = indexof({n}, "3")',
  );
  assert.deepEqual(sim.properties, { n: 12345, flag: true, digits: 5, first: "1", again: 5, f: "t", part: "12", at: 3 });
  assertQuiet(sim);
  // The block the game needs is in the built code: one "create text with" per text function, also inside number(…).
  const types = new Map([["n", "Number"], ["t", "Text"]]);
  const joins = (code) => String(compileBlocks(code, { device: "trigger", propTypes: types }).json).split('"text_join"').length - 1;
  assert.equal(joins("set A = len({n})"), 1);
  assert.equal(joins("set A = len(number({n}))"), 1);
  assert.equal(joins("set A = len({t})"), 0, "a Text property goes in as it is");
  assert.equal(joins("set A = len({unknown})"), 0, "a property whose type is not known goes in as it is");
});

test("a number from a variable: len and randomchar have no answer, the other text functions stop the block code (measured)", () => {
  const none = runCode('property a = "x"\nproperty b = "x"', 'set N = 4711\nproperty a = "r=" + len(N)\nproperty b = "r=" + randomchar(N)');
  assert.deepEqual(none.properties, { a: "r=undefined", b: "r=undefined" });
  assert.equal(none.warnings.length, 2, JSON.stringify(none.warnings));
  assertWarns(none, /^blocks "T": len\(N\) gets a number, but Gimkit's text blocks only work on text — in a game it has no answer then.* Write len\(text\(N\)\)$/);
  for (const w of none.warnings) assert.match(w, NO_ANSWER);
  for (const fn of ["substr(N, 1, 2)", "charat(N, 1)", "firstchar(N)", "lastchar(N)", 'indexof(N, "7")', 'lastindexof(N, "1")']) {
    const sim = runCode('property before = ""\nproperty out = "kept"\nproperty after = ""', `set N = 4711\nproperty before = "ran"\nproperty out = ${fn}\nproperty after = "ran"`);
    assert.deepEqual(sim.properties, { before: "ran", out: "kept", after: "" }, fn);
    assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
    assert.match(sim.warnings[0], NOT_TEXT);
    assert.match(sim.warnings[0], STOPS);
    assert.ok(sim.warnings[0].endsWith(` Write ${fn.replace("N", "text(N)")}`), sim.warnings[0]);
    assert.ok(sim.log.some((l) => /block code stops here — the rest of it does not run/.test(l.text)), fn);
  }
  // With text(…) around the variable everything has its answer.
  const fine = runCode('property a = 0\nproperty b = ""', "set N = 4711\nproperty a = len(text(N))\nproperty b = charat(text(N), 1)");
  assert.deepEqual(fine.properties, { a: 4, b: "4" });
  assertQuiet(fine);
});

test("a random letter of an empty text is no letter: a text function on it stops the block code (measured), and text(…) does not help", () => {
  // randomchar counts as text for the compiler, so it builds no "create text with" block around it — also not for text(…).
  for (const code of ["property a = len(randomchar({empty}))", "property a = len(text(randomchar({empty})))", "property a = firstchar(randomchar({empty}))"]) {
    const sim = runCode('property empty = ""\nproperty a = "kept"\nproperty after = ""', `${code}\nproperty after = "ran"`);
    assert.deepEqual(sim.properties, { empty: "", a: "kept", after: "" }, code);
    assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
    assert.match(sim.warnings[0], /gets an unset value, but Gimkit's text blocks only work on text/);
    assert.match(sim.warnings[0], STOPS);
    assert.match(sim.warnings[0], /A random letter of an empty text is no letter at all, and text\(…\) around it changes nothing: check that the text is not empty first$/);
  }
  const fine = runCode('property word = "x"\nproperty a = 0', "property a = len(randomchar({word}))");
  assert.equal(fine.get("a"), 1);
  assertQuiet(fine);
});

test("text(…) around a random letter of an empty text stays unset: joined to one other text it reads undefined (measured)", () => {
  const sim = runCode('property empty = ""\nproperty d = "x"\nproperty j = ""', 'property d = text(randomchar({empty}))\nproperty j = "a" + text(randomchar({empty}))');
  assert.equal(sim.get("j"), "aundefined", "the measured case: a sign showed r=undefined");
  assert.equal(sim.get("d"), "undefined", "on its own: not measured, the simulator makes it text");
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  assertWarns(sim, /randomchar\(\{empty\}\) is a random letter of an empty text — no letter at all: joined to one other text it reads "undefined" \(measured in a test game\)\. Check that the text is not empty first$/);
  assertWarns(sim, /^blocks "T": text\(randomchar\(\{empty\}\)\) gets an unset value, and text\(…\) adds no block around a value that already counts as text, so the value stays unset: joined to one other text it reads "undefined" \(measured\)\. What a game does with an unset value on its own was not measured; the simulator turns it into the text "undefined" and carries on\. A random letter of an empty text is no letter at all: check that the text is not empty first$/);
  const fine = runCode('property word = "x"\nproperty n = 7\nproperty d = ""\nproperty e = ""', "property d = text(randomchar({word}))\nproperty e = text({n}) + text(5) + text(true)");
  assert.deepEqual(fine.properties, { word: "x", n: 7, d: "x", e: "75true" });
  assertQuiet(fine);
});

test("a text function in a loop warns once, not once for every value", () => {
  const sim = build(`
    property n = 1
    property digits = ""
    trigger "T" receives again
    blocks "T" {
      set N = {n}
      property digits = "r=" + len(N)
      if {n} < 500 {
        property n = {n} * 2
        broadcast again
      }
    }
  `);
  sim.fire("again");
  assert.equal(sim.get("n"), 512);
  assert.equal(sim.get("digits"), "r=undefined");
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
});

test("variables that differ only by capital letters are one variable, as in the built blocks", () => {
  // Within one blocks command the language refuses the second spelling; "append" accepts it with a warning.
  const sim = build(`
    property n = 0
    property m = 0
    trigger "T" receives go
    blocks "T" { set score = 5; var Count; TOTAL += 2 }
    blocks "T" append { Score += 1; property n = Score + count + total }
    blocks "T" append { set Total = "x"; property m = len(Total) }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 8, "score is 6, Count is 0, TOTAL is 2");
  assert.equal(sim.get("m"), 1);
  assertQuiet(sim);
});

test("a variable that was never set is named in the warning the way the student wrote it", () => {
  const actions = [...parseScript('property out = ""\ntrigger "T" receives go'), { kind: "blocks", name: "T", program: 'property out = "v=" + HighScore' }];
  const sim = new GkcSim(actions).fire("go");
  assert.equal(sim.get("out"), "v=undefined");
  assertWarns(sim, /variable "HighScore" is read before it is set/);
});

test("a block the simulator does not know is reported and skipped, the rest still runs", () => {
  const sim = runCode("property n = 0", "grant()\nproperty n = 1");
  assert.equal(sim.get("n"), 1);
  assertWarns(sim, /block "grant" is not simulated/);
});

// ------------------------------------------------------------------ one code per device and event
group("simulator: one block code per device and event");

test("a second blocks command replaces the first", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" { property n = {n} + 2 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 2);
});

test("append adds to the end of the same code", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" append { property n = {n} * 6 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 6);
});

test("appended statements share the variables of the code they were added to", () => {
  // The script language checks each blocks command alone and would refuse to read X here, so the append is given directly.
  const actions = [
    ...parseScript('property n = 0\ntrigger "T" receives go\nblocks "T" { set X = 5 }'),
    { kind: "blocks", name: "T", clear: false, program: "property n = X + 1" },
  ];
  const sim = new GkcSim(actions);
  sim.fire("go");
  assert.equal(sim.get("n"), 6);
  assertQuiet(sim);
});

test("a plain blocks command after an append replaces everything", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" append { property n = {n} + 10 }
    blocks "T" { property n = {n} + 100 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 100);
});

test('blocks "T" and blocks "T" when triggered are the same code on a Trigger', () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" when triggered { property n = {n} + 10 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 10, "the second command replaced the first; they did not both run");
  const added = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" when triggered { property n = {n} + 1 }
    blocks "T" append { property n = {n} + 10 }
  `);
  added.fire("go");
  assert.equal(added.get("n"), 11);
});

test('blocks "T" on <channel> on a Trigger is its triggered code, and makes it receive that channel', () => {
  const sim = build(`
    property n = 0
    place trigger "T" at r0c1
    blocks "T" on go { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 1);
  sim.trigger("T");
  assert.equal(sim.get("n"), 2, "it is the same code a player walking in runs");
  assertQuiet(sim);
});

test("a Trigger cannot have code for a second channel: the command is left out with a clear message", () => {
  const sim = build(`
    property n = 0
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" on other { property n = {n} + 100 }
  `);
  assertWarns(sim, /is triggered by channel "go", so its block code cannot run on "other"/);
  sim.fire("go");
  assert.equal(sim.get("n"), 1);
});

test("a Text keeps one code per channel, plus its wire pulse code", () => {
  const sim = build(`
    place text "Sign" at r0c0
    trigger "W" receives w
    wire "W" -> "Sign" "Run wire pulse block"
    blocks "Sign" on a { text = "A" }
    blocks "Sign" on b { text = "B" }
    blocks "Sign" when "On wire pulse" { text = "W" }
    blocks "Sign" on a { text = "A2" }
  `);
  assert.equal(sim.fire("a").text("Sign"), "A2");
  assert.equal(sim.fire("b").text("Sign"), "B");
  assert.equal(sim.fire("w").text("Sign"), "W");
  assertQuiet(sim);
});

test("device names are found whatever their capitals", () => {
  const sim = build(`
    property n = 0
    trigger "Count" receives go
    blocks "count" { property n = {n} + 1 }
    blocks "COUNT" append { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 2);
  assertQuiet(sim);
});

test("block code for a device the script never mentions is reported, not run", () => {
  const sim = build('property n = 0\nblocks "Nowhere" { property n = 1 }');
  assertWarns(sim, /blocks "Nowhere": no device with that name/);
});

// ------------------------------------------------------------------ guards
group("simulator: loops are stopped, the simulator stays usable");

const LOOP = `
  property n = 0
  property ok = 0
  trigger "A" receives a
  trigger "Fine" receives fine
  blocks "A" { property n = {n} + 1; broadcast a }
  blocks "Fine" { property ok = {ok} + 1 }
`;

test("a broadcast that leads back to itself is stopped with one clear warning", () => {
  const sim = build(LOOP);
  sim.fire("a");
  assert.ok(sim.get("n") > 100, `the loop ran for a while first (${sim.get("n")} times)`);
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^Stopped at 10,000 steps: something transmits on "a" set off more than the simulator plays for one event — 10,000 statements of block code, messages and wire pulses \(last channels: "a" → "a"/);
  assertWarns(sim, /The rest was dropped, and the values shown are from that moment\. If this was never meant to end, look for block code that broadcasts on a channel that leads back to itself/);
});

test("a counting loop that would have ended later is stopped too — and is not said to go on for ever", () => {
  const counting = (rounds, opts) =>
    build(
      `
      property n = 0
      trigger "Loop" receives again
      blocks "Loop" {
        if {n} < ${rounds} {
          property n = {n} + 1
          broadcast again
        }
      }
    `,
      opts,
    ).fire("again");
  const long = counting(3000);
  assert.equal(long.get("n"), 2500, "four steps a round: the 10,000 steps are used up after 2,500 rounds");
  assert.equal(long.warnings.length, 1, JSON.stringify(long.warnings));
  assertWarns(long, /^Stopped at 10,000 steps: .*the values shown are from that moment.*a loop that is meant to end later than this cannot be played to its end here\.$/);
  assert.equal(hasWarning(long, /never end/), false, "the simulator cannot know that, so it does not say it");
  const short = counting(2000);
  assert.equal(short.get("n"), 2000);
  assertQuiet(short);
  // The limit can be set for a simulator; a value that is no count at all leaves it as it is.
  assertWarns(counting(3000, { maxSteps: 400 }), /^Stopped at 400 steps: .* — 400 statements of block code, messages and wire pulses/);
  assert.equal(counting(3000, { maxSteps: 20000 }).get("n"), 3000);
  for (const maxSteps of [0, -5, NaN, "many", null]) assert.equal(counting(2000, { maxSteps }).get("n"), 2000, `maxSteps ${maxSteps}`);
});

test("after a stopped loop the simulator works normally, and nothing of the loop is left over", () => {
  const sim = build(LOOP);
  sim.fire("a");
  const stoppedAt = sim.get("n");
  sim.fire("fine").fire("fine");
  assert.equal(sim.get("ok"), 2);
  assert.equal(sim.get("n"), stoppedAt, "the dropped messages did not come back");
});

test("the loop limit is per event, not for the whole game", () => {
  const sim = build(
    `
    property n = 0
    trigger "A" receives a
    trigger "B" receives b
    blocks "A" { property n = {n} + 1; broadcast b }
    blocks "B" { property n = {n} + 1 }
  `,
    { maxSteps: 40 },
  );
  for (let i = 0; i < 200; i += 1) sim.fire("a");
  assert.equal(sim.get("n"), 400);
  assertQuiet(sim);
});

test("a Trigger that transmits on the channel it receives is stopped as a circle", () => {
  const sim = build(`
    property n = 0
    property ok = 0
    trigger "A" receives x transmits x
    trigger "Fine" receives fine
    blocks "A" { property n = {n} + 1 }
    blocks "Fine" { property ok = 1 }
  `);
  sim.fire("x");
  assertWarns(sim, /trigger each other in a circle/);
  sim.fire("fine");
  assert.equal(sim.get("ok"), 1);
});

test("wires that lead back to where they started are stopped as a circle", () => {
  const sim = build(`
    trigger "A" receives go
    place trigger "B" at r0c1
    wire "A" -> "B"
    wire "B" -> "A"
  `);
  sim.fire("go");
  assertWarns(sim, /trigger each other in a circle/);
});

test("a long row of Triggers passing a message on is not mistaken for a circle", () => {
  const lines = ["property n = 0"];
  for (let i = 0; i < 120; i += 1) lines.push(`trigger "T${i}" receives c${i} transmits c${i + 1}`);
  lines.push('trigger "End" receives c120', 'blocks "End" { property n = {n} + 1 }');
  const sim = build(lines.join("\n"));
  sim.fire("c0");
  assert.equal(sim.get("n"), 1);
  assertQuiet(sim);
});

test("a Property that changes itself for ever is stopped like any other loop", () => {
  const sim = build(`
    property p = 0
    options "p" { When property value changes, transmit on = changed }
    trigger "T" receives changed
    blocks "T" { property p = {p} + 1 }
  `);
  sim.set("p", 1);
  assertWarns(sim, /^Stopped at 10,000 steps: property "p" is set to 1 set off more than the simulator plays for one event/);
  assert.ok(sim.get("p") > 100);
});

test("advance() needs a number of seconds", async () => {
  const sim = build("property n = 0");
  for (const bad of [-1, "soon", NaN, undefined, null, "", true]) {
    const err = await errorOf(() => sim.advance(bad));
    assert.match(err.message, /advance needs a number of seconds/);
  }
  assert.equal(sim.advance("2").snapshot().time, 2, 'the text "2" is fine');
});

// ------------------------------------------------------------------ buttons, texts, other devices
group("simulator: buttons, texts and other devices");

test("pressing a Button transmits on its channel, then pulses its wire", () => {
  const sim = build(`
    property log = ""
    button "Go" transmits pressed
    trigger "ByChannel" receives pressed
    place trigger "ByWire" at r0c3
    wire "Go" -> "ByWire"
    blocks "ByChannel" { property log = {log} + "chan " }
    blocks "ByWire" { property log = {log} + "wire" }
  `);
  sim.press("Go");
  assert.equal(sim.get("log"), "chan wire");
  assertQuiet(sim);
});

test("a Button's channel can also be written as a place option, by label", () => {
  const sim = build(`
    property n = 0
    place button "Go" at r0c0 { When button pressed, transmit on = pressed }
    trigger "T" receives pressed
    blocks "T" { property n = {n} + 1 }
  `);
  sim.press("go");
  assert.equal(sim.get("n"), 1);
});

test("pressing something that is not a Button is a warning, not a crash", () => {
  const sim = build('property n = 0\ntrigger "T" receives go');
  sim.press("Nobody").press("T");
  assertWarns(sim, /no Button named "Nobody"/);
  assertWarns(sim, /no Button named "T"/);
});

test("a deactivated Button does nothing when pressed", () => {
  const sim = build(`
    property n = 0
    button "Go" transmits pressed
    options "Go" { Active On Game Start = No; Activate button when receiving on = unlock; Deactivate button when receiving on = lock }
    trigger "T" receives pressed
    blocks "T" { property n = {n} + 1 }
  `);
  sim.press("Go");
  assert.equal(sim.get("n"), 0);
  assertWarns(sim, /Button "Go" is not active/);
  sim.fire("unlock").press("Go");
  assert.equal(sim.get("n"), 1);
  sim.fire("lock").press("Go");
  assert.equal(sim.get("n"), 1);
});

test("a Text shows its text, and can be hidden and shown by channel", () => {
  const sim = build(`
    text "Hello" at r0c0
    options "Hello" { Show text when receiving on = show; Hide text when receiving on = hide }
    place text "Secret" at r0c1 { Text = psst; Visible On Game Start = No }
  `);
  assert.deepEqual(sim.texts, { Hello: "Hello", Secret: "psst" });
  assert.deepEqual(sim.snapshot().hidden, ["Secret"]);
  sim.fire("hide");
  assert.deepEqual(sim.snapshot().hidden, ["Hello", "Secret"]);
  sim.fire("show");
  assert.deepEqual(sim.snapshot().hidden, ["Secret"]);
  assert.equal(sim.text("Hello"), "Hello", "hiding does not change the text");
});

test('wires into "Show text" and "Hide text" work like the channels', () => {
  const sim = build(`
    place text "Sign" at r0c0
    trigger "Hide" receives hide
    trigger "Show" receives show
    wire "Hide" -> "Sign" "Hide text"
    wire "Show" -> "Sign" "Show text"
  `);
  assert.deepEqual(sim.fire("hide").snapshot().hidden, ["Sign"]);
  assert.deepEqual(sim.fire("show").snapshot().hidden, []);
});

test("text(): a Button with the same name does not hide the Text next to it, whichever was written first", () => {
  const buttonFirst = build('button "Start" transmits begin at r0c1\ntext "Start" at r0c0');
  assert.deepEqual(buttonFirst.texts, { "Start at r0c0": "Start" });
  assert.equal(buttonFirst.text("Start"), "Start");
  assert.equal(buttonFirst.text("Start at r0c0"), "Start");
  assert.equal(buttonFirst.text("r0c0"), "Start");
  assertQuiet(buttonFirst);
  const textFirst = GkcMap.simulate('text "Start" at r0c0\nbutton "Start" transmits begin at r0c1');
  assert.deepEqual(textFirst.texts, { Start: "Start" });
  assert.equal(textFirst.text("Start"), "Start");
  assertQuiet(textFirst);
});

test("text(): every name the results print can be given back to it", () => {
  // The second "Hello" has no name of its own to give block code to, so its code goes by where it stands.
  const onSecond = { ...parseScript('blocks "x" on show { text = "second: " + {n} }')[0], name: undefined, at: "r0c1" };
  const sim = new GkcSim([
    ...parseScript(`
      property n = 3
      text "Hello" at r0c0
      text "Hello" at r0c1
      place text "Sign" at r0c2 { Text = sign }
      place game overlay "HUD" at r0c3
      blocks "HUD" on show { text = "Score: " + {n} }
    `),
    onSecond,
  ]);
  sim.fire("show");
  assert.deepEqual(sim.texts, { Hello: "Hello", "Hello at r0c1": "second: 3", Sign: "sign", HUD: "Score: 3" });
  for (const [name, shown] of Object.entries(sim.texts)) assert.equal(sim.text(name), shown, `text(${JSON.stringify(name)})`);
  assert.equal(sim.text("hello at R0C1"), "second: 3", "capitals do not matter, as for every name");
  assert.equal(sim.text("r0c1"), "second: 3", "a position still works");
  assert.equal(sim.text("r0c0"), "Hello");
  assert.equal(sim.text("hud"), "Score: 3");
  assert.equal(sim.text("SIGN"), "sign");
  assert.equal(sim.text("Nobody"), undefined);
  assert.equal(sim.text("n"), undefined, "a Property shows no text");
  assert.equal(sim.text(), undefined);
  assert.equal(sim.text(""), undefined);
});

test('"text = …" on a device without Set Text shows nothing and says why', () => {
  const sim = build('trigger "T" receives go\nblocks "T" { text = "x" }');
  sim.fire("go").fire("go");
  // One warning, given when the map is built: a run refuses this block code. Playing it does not add a second one.
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 2\] blocks "T": "text = …" needs a Text or Game Overlay device, not Trigger.* — gkc run refuses this block code, so the built map will not have it; the simulator plays it as written$/);
  assert.deepEqual(sim.texts, {});
  assert.ok(sim.trace.some((line) => /"text = …" shows nothing: a Trigger has no Set Text/.test(line)), "the trace says what happened to it");
});

test('"Set Text" written as a block by its name on a Trigger: also one warning, and nothing is shown', () => {
  const sim = build('trigger "T" receives go\nblocks "T" { block "Set Text" "x" }');
  sim.fire("go");
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /gkc run refuses this block code/);
  assert.deepEqual(sim.texts, {});
});

test("a device type the simulator does not play gets one clear warning, and nothing is guessed", () => {
  const sim = build(`
    property n = 0
    place counter "C1" at r0c0 { Increment counter when receiving on = tick }
    place counter "C2" at r0c1 { Increment counter when receiving on = tick }
    trigger "T" receives tick
    blocks "T" { property n = {n} + 1 }
  `);
  sim.fire("tick");
  assert.equal(sim.get("n"), 1, "the Trigger on the same channel still runs");
  assert.deepEqual(sim.warnings.filter((w) => /is not simulated/.test(w)).length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^Counter is not simulated/);
});

test("a channel only an unplayed device receives is not called \"received by nothing\"", () => {
  const sim = build('place counter "C" at r0c0 { Increment counter when receiving on = tick }');
  sim.fire("tick");
  assert.equal(hasWarning(sim, /received by nothing/), false);
  assertWarns(sim, /^Counter is not simulated/);
});

test("a wire into a device the simulator does not play is skipped with the same warning", () => {
  const sim = build(`
    trigger "T" receives go
    place counter "C" at r0c1
    wire "T" -> "C"
  `);
  sim.fire("go");
  assert.deepEqual(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^Counter is not simulated/);
});

test("a device that is only decoration needs no warning", () => {
  const sim = build('place counter "C" at r0c0\nproperty n = 0');
  sim.start();
  assertQuiet(sim);
});

test("block code on a channel runs on other devices too (a Game Overlay sets its text)", () => {
  const sim = build(`
    property score = 4
    place game overlay "HUD" at r0c1
    blocks "HUD" on show { text = "Score: " + {score} }
  `);
  sim.fire("show");
  assert.equal(sim.text("HUD"), "Score: 4");
  assertQuiet(sim);
});

test("a command the editor would refuse is left out with a warning; the rest is simulated", () => {
  const actions = [
    { kind: "place", deviceType: "Flux Capacitor", name: "X", at: "r0c0" },
    ...parseScript('property n = 0\ntrigger "T" receives go\noptions "T" { Warp Factor = 9 }\nblocks "T" { property n = {n} + 1 }\nwire "T" -> "Nowhere"'),
  ];
  const sim = new GkcSim(actions);
  sim.fire("go");
  assert.equal(sim.get("n"), 1);
  assertWarns(sim, /"Flux Capacitor" is not a Gimkit Creative device/);
  assertWarns(sim, /option "T".*Warp Factor/);
  assertWarns(sim, /wire "T" → "Nowhere": "Nowhere" is not a device in this script/);
});

test("devices without a name never crash the simulator; they go by where they are", () => {
  const blocks = parseScript('blocks "x" { property n = {n} + 1 }')[0];
  const actions = [
    ...parseScript("property n = 0 at r0c0"),
    { kind: "button", channel: "go", at: "r0c1" },
    { kind: "trigger", channel: "go", at: "r0c2" },
    { ...blocks, name: undefined, at: "r0c2" },
    { kind: "text", text: "", at: "r0c3" },
    { kind: "place", deviceType: "Trigger", at: "r1c0" },
    { kind: "option", at: "r1c0", changes: { "Trigger Delay": 2 } },
    { kind: "trigger", channel: "nowhere" },
    { kind: "button" },
  ];
  const sim = new GkcSim(actions);
  sim.press("r0c1");
  assert.equal(sim.get("n"), 1, "the unnamed Button at r0c1 reached the unnamed Trigger at r0c2");
  sim.trigger("r0c2");
  assert.equal(sim.get("n"), 2);
  assert.deepEqual(sim.texts, { "Text at r0c3": "" });
  sim.trigger("r1c0");
  assert.equal(sim.snapshot().waiting.length, 1, "the option reached the unnamed Trigger at r1c0");
  assert.ok(sim.trace.some((line) => /Trigger at r0c2 runs its block code/.test(line)));
  assertQuiet(sim);
});

test("remove takes a device, its code and its wires out of the game", () => {
  const sim = build(`
    property n = 0
    trigger "A" receives go
    place trigger "B" at r0c2
    wire "A" -> "B"
    blocks "B" { property n = {n} + 1 }
    remove "B"
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 0);
  assertQuiet(sim);
});

test("unwire takes the wire away", () => {
  const sim = build(`
    property n = 0
    trigger "A" receives go
    place trigger "B" at r0c2
    wire "A" -> "B"
    unwire "A" -> "B"
    blocks "B" { property n = {n} + 1 }
  `);
  sim.fire("go");
  assert.equal(sim.get("n"), 0);
});

test("commands that do nothing in a game (layout, wait, screenshot, note) are ignored", () => {
  const sim = build(`
    layout origin 100,100 gap 80,60
    property n = 0 at r0c0
    wait 200
    screenshot done
    note hello
  `);
  assert.deepEqual(sim.properties, { n: 0 });
  assertQuiet(sim);
});

// ------------------------------------------------------------------ the public entry points
group("simulator: simulate(), GkcSim, gkc simulate");

const COUNTER = `
  property n = 0
  property log = ""
  place lifecycle "Start" at r0c0 { When event occurs, transmit on = begin }
  button "Add" transmits add
  trigger "OnStart" receives begin
  trigger "OnAdd" receives add
  trigger "Late" receives begin delay 2
  place trigger "Pad" at r1c3
  blocks "OnStart" { property log = {log} + "start " }
  blocks "OnAdd" { property n = {n} + 1; property log = {log} + "add " }
  blocks "Late" { property log = {log} + "late " }
  blocks "Pad" { property log = {log} + "pad " }
`;

test("simulate(): the named options happen as set, start, press, trigger, fire, seconds", () => {
  const sim = simulate(parseScript(COUNTER), { seconds: 3, fire: ["add"], trigger: ["Pad"], press: ["Add"], start: true, set: { n: 10 } });
  assert.equal(sim.get("n"), 12);
  assert.equal(sim.get("log"), "start add pad add late ");
  assertQuiet(sim);
});

test("simulate(): events happen in the order given", () => {
  const sim = simulate(parseScript(COUNTER), {
    events: [{ press: "Add" }, { start: true }, { seconds: 1 }, { trigger: "Pad" }, { seconds: 1 }, { fire: "add" }, { set: ["n", 0] }, { press: "Add" }],
  });
  assert.equal(sim.get("log"), "add start pad late add add ");
  assert.equal(sim.get("n"), 1);
  assert.equal(sim.snapshot().time, 2);
});

test("simulate(): an event it does not know is an error that lists the ones it does", async () => {
  const err = await errorOf(() => simulate(parseScript(COUNTER), { events: [{ jump: "high" }] }));
  assert.match(err.message, /unknown event .*\{ press: "Button" \}/);
});

test("the result: properties, texts by device name, a log in order, warnings", () => {
  const sim = build(`
    property n = 0
    place text "Sign" at r0c1
    trigger "T" receives go
    blocks "T" { property n = {n} + 1; broadcast show }
    blocks "Sign" on show { text = "n is " + {n} }
  `);
  sim.fire("go");
  const snap = sim.snapshot();
  assert.deepEqual(snap.properties, { n: 1 });
  assert.deepEqual(snap.texts, { Sign: "n is 1" });
  assert.deepEqual(snap.warnings, []);
  assert.deepEqual(
    snap.log.map((e) => e.type),
    ["event", "channel", "trigger", "run", "set", "broadcast", "channel", "run", "text"],
  );
  assert.deepEqual(snap.trace, snap.log.map((e) => e.text));
  assert.match(snap.trace[0], /something transmits on "go"/);
  assert.match(snap.trace[4], /property n = 1/);
  assert.match(snap.trace[8], /Text "Sign" shows "n is 1"/);
  for (const key of ["time", "started", "hidden", "waiting", "feed", "notifications"]) assert.ok(key in snap, key);
  JSON.stringify(snap);
});

test("reset() takes the game back to before the start", () => {
  const sim = build(COUNTER);
  sim.start().press("Add").advance(5);
  assert.equal(sim.get("n"), 1);
  sim.reset();
  assert.deepEqual(sim.properties, { n: 0, log: "" });
  assert.equal(sim.snapshot().started, false);
  assert.equal(sim.snapshot().time, 0);
  assert.equal(sim.snapshot().log.length, 0);
  sim.start().advance(5);
  assert.equal(sim.get("log"), "start late ");
});

test("GkcMap.simulate takes script text", () => {
  const sim = GkcMap.simulate('property n = 0\ntrigger "T" receives go\nblocks "T": property n = {n} + 10', { fire: ["go"] });
  assert.ok(sim instanceof GkcSim);
  assert.equal(sim.get("n"), 10);
});

test("examples/xor-nn.gkc computes XOR for all four inputs", () => {
  const actions = parseScript(readText(fromRoot("examples/xor-nn.gkc")));
  for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const want = a ^ b;
    const sim = simulate(actions, { set: { input1: a, input2: b }, fire: ["nn-forward"] });
    const net = sim.get("net_output");
    assert.ok(want ? net > 50 : net < 50, `XOR(${a},${b}) gave net_output ${net}`);
    assert.equal(sim.text("XOR = ?"), `XOR(${a},${b}) = ${want}   [net ${net}]`);
    assertQuiet(sim);
  }
});

test("examples/xor-nn.gkc driven by its buttons", () => {
  const actions = parseScript(readText(fromRoot("examples/xor-nn.gkc")));
  const sim = simulate(actions, { press: ["In1 ON", "In2 OFF", "Run NN"] });
  assert.equal(sim.get("input1"), 1);
  assert.equal(sim.get("input2"), 0);
  assert.ok(sim.get("net_output") > 50);
  for (const [name, value] of Object.entries(sim.properties)) assert.ok(!Object.is(value, -0), `${name} is a negative zero`);
  assertQuiet(sim);
});

test("gkc simulate --start --seconds 5 --json prints what the real game showed", () => {
  const run = cli(MEASURED, "--start", "--seconds", "5", "--json");
  assert.equal(run.code, 0, run.err);
  const snap = JSON.parse(run.out);
  assert.deepEqual(snap.texts, JSON.parse(readText(EXPECTED)).texts);
  assert.equal(snap.time, 5);
  assert.equal(snap.warnings.length, 3);
  assert.ok(Array.isArray(snap.log) && snap.log.length > 50);
});

test("gkc simulate: the flags happen in the order they are written", () => {
  const early = JSON.parse(cli(MEASURED, "--seconds", "5", "--start", "--json").out);
  assert.equal(early.texts.R1, "", "time passed before the game started, so the 3 s delay is still running");
  assert.equal(early.waiting.length, 1);
  assert.equal(early.texts.WT, "pulse");
});

test("gkc simulate: --press, --trigger, --fire and --set", () => {
  const file = fromRoot("examples/hello.gkc");
  const pressed = JSON.parse(cli(file, "--press", "Click Me", "--press=Click Me", "--trigger", "Count", "--fire", "clicked", "--json").out);
  assert.equal(pressed.properties.clicks, 4);
  const set = JSON.parse(cli(file, "--press", "Click Me", "--set", "clicks=10", "--press", "Click Me", "--json").out);
  assert.equal(set.properties.clicks, 11);
  const setLast = JSON.parse(cli(file, "--press", "Click Me", "--press", "Click Me", "--set", "clicks=10", "--json").out);
  assert.equal(setLast.properties.clicks, 10);
});

test("gkc simulate: the plain report lists properties, texts and warnings", () => {
  const run = cli(MEASURED, "--start", "--seconds", "5", "--trace");
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /xlog = "acb"/);
  assert.match(run.out, /"R4" → "Q=12q O=chancodewire"/);
  assert.match(run.out, /3(\.0)? s {2}Trigger "SHOW" acts after its 3 s Trigger Delay/);
  assert.match(run.out, /! channel "x-case" is received by nothing/);
  assert.match(run.out, /3 warning\(s\)/);
  const waiting = cli(MEASURED, "--start", "--seconds", "1");
  assert.match(waiting.out, /still waiting at 1 s: Trigger "SHOW"/);
});

test("gkc simulate: a bad --seconds or --set is explained, and --strict fails on warnings", () => {
  const file = fromRoot("examples/hello.gkc");
  const seconds = cli(file, "--seconds", "soon");
  assert.notEqual(seconds.code, 0);
  assert.match(seconds.err + seconds.out, /--seconds needs a number of seconds/);
  const set = cli(file, "--set", "clicks");
  assert.notEqual(set.code, 0);
  assert.match(set.err + set.out, /--set needs name=value/);
  assert.equal(cli(file, "--press", "Click Me", "--strict").code, 0);
  assert.equal(cli(file, "--press", "No Such Button", "--strict").code, 1);
  const idle = cli(file);
  assert.equal(idle.code, 0);
  assert.match(idle.err, /Nothing was asked to happen/);
});

/** A script in a file of its own, for `gkc simulate`. */
function scriptFile(name, src) {
  const file = path.join(process.env.GKC_OUTPUT_DIR || os.tmpdir(), name);
  fs.writeFileSync(file, src);
  return file;
}

const DOOR = `
  property code = "" type Text
  property open = false
  property n = 0
  property result = ""
  trigger "Check" receives check
  blocks "Check" {
    if {code} == "007" { property result = "right" } else { property result = "wrong" }
  }
`;

test("set(): the value is fitted to the property's type before anything is written down", () => {
  const sim = build(DOOR);
  sim.set("code", "007").set("n", "5").set("open", "yes");
  assert.deepEqual(sim.properties, { code: "007", open: true, n: 5, result: "" });
  assert.deepEqual(
    sim.trace.filter((line) => /is set to/.test(line)),
    ['property "code" is set to "007"', 'property "n" is set to 5', 'property "open" is set to true'],
  );
  assert.equal(sim.set("code", 7).get("code"), "7", "a number for a Text property becomes its text");
  assert.equal(sim.set("code", "1.50").get("code"), "1.50");
  assertQuiet(sim);
});

test("set(): a True/False property understands true / false, yes / no, on / off and 1 / 0; anything else is a warning and changes nothing", () => {
  const sim = build(DOOR);
  for (const yes of [true, "true", "TRUE", "yes", "Yes", "on", " on ", "1", 1]) assert.equal(sim.set("open", false).set("open", yes).get("open"), true, `${JSON.stringify(yes)} means true`);
  for (const no of [false, "false", "False", "no", "NO", "off", "0", 0]) assert.equal(sim.set("open", true).set("open", no).get("open"), false, `${JSON.stringify(no)} means false`);
  assertQuiet(sim);
  sim.set("open", true);
  const steps = sim.trace.length;
  sim.set("open", "banana");
  assert.equal(sim.get("open"), true, "the value is kept");
  assert.equal(sim.trace.length, steps, "nothing happened in the game");
  assertWarns(sim, /^set: the True\/False property "open" cannot hold "banana" — write true or false \(yes \/ no, on \/ off and 1 \/ 0 mean the same\); "open" keeps its value$/);
  sim.set("open", 5).set("open", { a: 1 }).set("open", null);
  assertWarns(sim, /cannot hold 5 —/);
  assertWarns(sim, /cannot hold that value —/);
  assertWarns(sim, /^set: it needs the name of a property and a value/);
  assert.equal(sim.get("open"), true);
});

test("set() and fire() given nothing say what they need, in words", () => {
  const sim = build(DOOR);
  sim.set().set("n").set("n", null).set(null, 5).fire().fire(null).fire("");
  assert.deepEqual(sim.warnings, ['set: it needs the name of a property and a value, for example set("score", 5)', 'fire: it needs the name of a channel, for example fire("score-up")']);
  assert.deepEqual(sim.properties, { code: "", open: false, n: 0, result: "" });
  assert.equal(sim.trace.length, 0);
});

test("gkc simulate --set keeps text as it was typed: 007 stays 007", () => {
  const file = scriptFile("door.gkc", DOOR);
  const run = cli(file, "--set", "code=007", "--fire", "check", "--trace");
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /code = "007"/);
  assert.match(run.out, /result = "right"/);
  assert.match(run.out, /property "code" is set to "007"/);
  assert.match(run.out, /0 warning\(s\)/);
  const more = JSON.parse(cli(file, "--set", "code=1.50", "--json").out);
  assert.equal(more.properties.code, "1.50");
  assert.equal(JSON.parse(cli(file, "--set", "code=TRUE", "--json").out).properties.code, "TRUE");
  assert.equal(JSON.parse(cli(file, "--set", 'code="a b"', "--json").out).properties.code, "a b", "quotes around the value are not part of it");
  assert.equal(JSON.parse(cli(file, "--set", "code=", "--json").out).properties.code, "");
});

test("gkc simulate --set: a Number property gets a number, a True/False property understands 1 / 0 / yes / no / on / off", () => {
  const file = scriptFile("door.gkc", DOOR);
  const number = cli(file, "--set", "n=5", "--trace");
  assert.match(number.out, /n = 5\r?\n/);
  assert.match(number.out, /property "n" is set to 5\r?\n/, "the trace shows the number, not the text that was typed");
  for (const [typed, value] of [["1", true], ["yes", true], ["on", true], ["true", true], ["TRUE", true], ["0", false], ["no", false], ["off", false], ["false", false]]) {
    // The property starts as false: set it to true first, so that "false" is seen to arrive too.
    const snap = JSON.parse(cli(file, "--set", "open=true", "--set", `open=${typed}`, "--json").out);
    assert.equal(snap.properties.open, value, `--set open=${typed}`);
    assert.deepEqual(snap.warnings, [], `--set open=${typed}`);
  }
  const bad = cli(file, "--set", "open=true", "--set", "open=banana", "--strict");
  assert.equal(bad.code, 1, "with --strict the warning counts");
  assert.match(bad.out, /open = true/);
  assert.match(bad.out, /! set: the True\/False property "open" cannot hold "banana" — write true or false/);
  assert.equal(cli(file, "--set", "open=banana").code, 0);
});

test("gkc simulate: the plain report lists notifications and activity feed lines, and who a line is for", () => {
  const file = scriptFile(
    "welcome-note.gkc",
    'place notification "N" at r0c0\nbutton "Hi" transmits hi at r0c1\nblocks "N" on hi {\n  notify("Welcome", "Good luck!")\n  feed("A player said hi")\n  feed_player("Only you see this")\n  feed_host("For the host")\n}\n',
  );
  const run = cli(file, "--press", "Hi");
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /Notifications:\r?\n {2}"Welcome": "Good luck!"\r?\n/);
  assert.match(run.out, /Activity feed:\r?\n {2}"A player said hi"\r?\n {2}"Only you see this" {2}\(only for the triggering player\)\r?\n {2}"For the host" {2}\(only for the game host\)\r?\n/);
  assert.match(run.out, /0 warning\(s\)/);
  const before = cli(file);
  assert.doesNotMatch(before.out, /Notifications:|Activity feed:/, "nothing was shown yet, so there is nothing to list");
  assert.doesNotMatch(cli(fromRoot("examples/hello.gkc"), "--press", "Click Me").out, /Notifications:|Activity feed:/);
});

test("gkc simulate: block code a run refuses is played with a warning, and --strict then fails", () => {
  const file = scriptFile("notify-on-trigger.gkc", 'trigger "T" receives go at r0c1\nblocks "T" {\n  notify("Well done", "You scored")\n}\n');
  const run = cli(file, "--fire", "go");
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /Notifications:\r?\n {2}"Well done": "You scored"/);
  assert.match(run.out, /! \[line 2\] blocks "T": "Send Notification Title Content" is only available in block code on Notification, not on Trigger.* — gkc run refuses this block code, so the built map will not have it; the simulator plays it as written/);
  assert.match(run.out, /1 warning\(s\)/);
  assert.equal(cli(file, "--fire", "go", "--strict").code, 1);
});

test("gkc simulate: a name with a space typed without quotes is answered with the quoted form", () => {
  const file = fromRoot("examples/hello.gkc");
  const usage = (run, pattern) => {
    assert.equal(run.code, 2, run.err + run.out);
    assert.match(run.err, pattern);
    assert.equal(run.out, "", "nothing was simulated");
  };
  usage(cli(file, "--press", "Click", "Me"), /^"Me" was not understood — a name with a space in it needs quotes: --press "Click Me"\r?\n$/);
  usage(cli(file, "--press=Click", "Me"), /"Me" was not understood.*--press "Click Me"/);
  usage(cli("--press", "Click", "Me", file), /"Me" was not understood.*--press "Click Me"/);
  usage(cli(file, "--trigger", "Count", "Now", "--json"), /"Now" was not understood — a name with a space in it needs quotes: --trigger "Count Now"/);
  usage(cli(file, "--fire", "my", "channel", "name"), /"channel name" was not understood — a name with a space in it needs quotes: --fire "my channel name"/);
  usage(cli(file, "--set", "clicks=1", "000"), /"000" was not understood — a value with a space in it needs quotes: --set "clicks=1 000"/);
  usage(cli(file, "--set", "clicks=1", "bonus=2"), /^"bonus=2" was not understood — every property needs a --set of its own: --set clicks=1 --set bonus=2\r?\n$/);
  usage(cli(file, "--press", "Click Me", "--fire", "clicked", "twice"), /"twice" was not understood.*--fire "clicked twice"/);
});

test("gkc simulate: a file after a flag is still the file, and two files are still two files", () => {
  const file = fromRoot("examples/hello.gkc");
  const after = cli("--press", "Click Me", file, "--json");
  assert.equal(after.code, 0, after.err);
  assert.equal(JSON.parse(after.out).properties.clicks, 1);
  for (const run of [cli(file, "--press", "Click Me", fromRoot("examples/welcome.gkc")), cli(file, fromRoot("examples/welcome.gkc"), "--press", "Click Me"), cli(file, "--press", "Click Me", "no-such-file.gkc")]) {
    assert.equal(run.code, 2, run.err + run.out);
    assert.match(run.err, /gkc simulate takes one file, but 2 were given/);
  }
});

// What simulate() is given is looked at before anything is played.
const CLICKS = 'property clicks = 0 at r0c0\nbutton "Go" transmits clicked at r0c1\ntrigger "Count" receives clicked at r0c2\nblocks "Count": property clicks = {clicks} + 1';

test("simulate(): one name counts as a list of one — it is never read letter by letter", () => {
  const actions = parseScript(CLICKS);
  for (const options of [{ press: "Go" }, { fire: "clicked" }, { trigger: "Count" }, { press: ["Go"] }, { events: [{ press: "Go" }] }]) {
    const sim = simulate(actions, options);
    assert.equal(sim.get("clicks"), 1, JSON.stringify(options));
    assertQuiet(sim);
  }
  assert.equal(simulate(actions, { press: "Go", trigger: "Count", fire: "clicked" }).get("clicks"), 3);
  assert.equal(simulate(actions, { events: [{ press: ["Go", "Go"] }, { fire: ["clicked"] }, { set: { clicks: 10 } }, { press: "Go" }] }).get("clicks"), 11);
});

test("simulate(): options that are null or left out count as none", () => {
  const actions = parseScript(CLICKS);
  for (const options of [null, undefined, {}, { press: null, trigger: null, fire: null, set: null, events: null, seconds: null, start: null }]) {
    const sim = simulate(actions, options);
    assert.equal(sim.get("clicks"), 0);
    assert.equal(sim.trace.length, 0);
    assertQuiet(sim);
  }
  assert.equal(GkcMap.simulate(CLICKS, null).get("clicks"), 0);
  assert.equal(new GkcSim(actions, null).press("Go").get("clicks"), 1);
});

test("simulate(): an option of the wrong kind is answered with one sentence and an example", async () => {
  const actions = parseScript(CLICKS);
  const cases = [
    [{ press: { name: "Go" } }, /^simulate: press takes a Button name or a list of names, for example press: \["Go"\]$/],
    [{ press: true }, /^simulate: press takes a Button name or a list of names/],
    [{ trigger: {} }, /^simulate: trigger takes a Trigger name or a list of names, for example trigger: \["Gate"\]$/],
    [{ fire: () => "clicked" }, /^simulate: fire takes a channel name or a list of names, for example fire: \["score-up"\]$/],
    [{ set: "clicks=5" }, /^simulate: set takes property names with their values in braces, for example set: \{ score: 5 \}$/],
    [{ set: ["clicks", 5] }, /^simulate: set takes property names with their values in braces/],
    [{ events: { press: "Go" } }, /^simulate: events takes a list, for example events: \[\{ press: "Go" \}, \{ seconds: 2 \}\]$/],
    [{ events: "start" }, /^simulate: events takes a list/],
    [{ events: [{ set: "clicks=5" }] }, /^simulate: the event "set" takes a property name and its value, for example \{ set: \["score", 5\] \}$/],
    [{ events: ["start"] }, /^simulate: unknown event "start" — an event is written in braces: use \{ start: true \}/],
    [{ events: [{}] }, /^simulate: unknown event \(it is empty\) — use \{ start: true \}/],
    ["start", /^The simulator's options are names with values in braces, for example simulate\(actions, \{ start: true, press: \["Go"\] \}\)$/],
    [["Go"], /^The simulator's options are names with values in braces/],
  ];
  for (const [options, pattern] of cases) {
    const err = await errorOf(() => simulate(actions, options));
    assert.match(err.message, pattern);
    assert.doesNotMatch(err.message, /undefined|NaN|not iterable|Cannot read|\[object/, err.message);
  }
  const play = await errorOf(() => new GkcSim(actions).play({ press: "Go" }));
  assert.match(play.message, /^play takes a list of events, for example play\(\[\{ press: "Go" \}, \{ seconds: 2 \}\]\)$/);
  const opts = await errorOf(() => new GkcSim(actions, 7));
  assert.match(opts.message, /^The simulator's options are names with values in braces, for example new GkcSim\(parseScript\(text\), \{ seed: 7 \}\)$/);
});

test("something that is not a list of commands is refused in words — never an empty map", async () => {
  const text = await errorOf(() => new GkcSim(CLICKS));
  assert.match(text.message, /^The simulator takes the commands of a script, not its text — write new GkcSim\(parseScript\(text\)\), or use GkcMap\.simulate\(text\)$/);
  const map = await errorOf(() => new GkcSim({ devices: [] }));
  assert.match(map.message, /^The simulator takes the commands of a script, not a JSON map — use GkcMap\.simulate\(map\), or write new GkcSim\(specToActions\(map\)\)$/);
  for (const nothing of [undefined, null, 42, true]) {
    assert.match((await errorOf(() => new GkcSim(nothing))).message, /^The simulator needs a script to play — write new GkcSim\(parseScript\(text\)\), or use GkcMap\.simulate\(text\)/);
    assert.match((await errorOf(() => simulate(nothing, { press: ["Go"] }))).message, /^The simulator needs a script to play/);
    const err = await errorOf(() => GkcMap.simulate(nothing, { press: ["Go"] }));
    assert.match(err.message, /^simulate\(\) needs a script to play: its text, the commands parseScript gives, or a JSON map — for example GkcMap\.simulate\(/);
  }
  assert.match((await errorOf(() => simulate(CLICKS, { press: ["Go"] }))).message, /not its text/);
  // An empty list is a script with nothing in it, and that is allowed.
  const empty = new GkcSim([]);
  assert.deepEqual(empty.properties, {});
  assertQuiet(empty);
});

test("GkcMap.simulate takes a JSON map too, checked the way runSpec checks it", async () => {
  const map = {
    devices: [
      { type: "property", name: "clicks", at: "r0c0", default: 0 },
      { type: "button", name: "Go", at: "r0c1", transmits: "clicked" },
      { type: "trigger", name: "Count", at: "r0c2", receives: "clicked", blocks: "property clicks = {clicks} + 1" },
    ],
  };
  const sim = GkcMap.simulate(map, { press: ["Go", "Go"] });
  assert.ok(sim instanceof GkcSim);
  assert.equal(sim.get("clicks"), 2);
  assertQuiet(sim);
  const example = GkcMap.simulate(JSON.parse(readText(fromRoot("examples/counter.map.json"))), { press: "Click Me" });
  assert.equal(example.get("clicks"), 1);
  const broken = await errorOf(() => GkcMap.simulate({ devices: [{ type: "flux capacitor", name: "X", at: "r0c0" }] }));
  assert.match(broken.message, /^Invalid map spec:\n - devices\[0\]\.type: "flux capacitor" is not a Gimkit Creative device/);
  const notAMap = await errorOf(() => GkcMap.simulate({ press: ["Go"] }));
  assert.match(notAMap.message, /^Invalid map spec:/);
  assert.match(notAMap.message, /devices: missing — a map spec needs a list of devices/);
});

// ------------------------------------------------------------------ the map: options
group("simulator: options are read the way the driver reads them");

test("a colour written as six digits is a colour, not a number", () => {
  const sim = build(`
    place text "Sign" at r0c0 { Text Color = 001122 }
    text "Hello" color 000000 at r0c1
    place text "Third" at r0c2 { Text Color = #abc }
    options "Third" { Text Color = 123456 }
    place text "Code" at r1c0 { Text = 007 }
  `);
  assertQuiet(sim);
  assert.equal(sim.lookup("Sign").options.color, "#001122");
  assert.equal(sim.lookup("Hello").options.color, "#000000");
  assert.equal(sim.lookup("Third").options.color, "#123456");
  assert.equal(sim.text("Code"), "007", "a text option keeps the words as they were written");
});

test("gkc simulate: a script with a six-digit colour gives no warning", () => {
  const file = path.join(process.env.GKC_OUTPUT_DIR || os.tmpdir(), "colour-option.gkc");
  fs.writeFileSync(file, 'place text "Sign" at r0c0 { Text Color = 001122; Text = Hi }\n');
  const run = cli(file, "--start", "--strict");
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /"Sign" → "Hi"/);
  assert.match(run.out, /0 warning\(s\)/);
});

test('"Default Value" written before "Property Type" means the default of that type', () => {
  const sim = build(`
    place property "typed" at r0c0 { Default Value = 25; Property Type = Number }
    place property "flag" at r0c1 { Default Value = No; Property Type = True/False }
    place property "word" at r0c2
    options "word" { Default Value = 12; Property Type = Number }
  `);
  assert.deepEqual(sim.properties, { typed: 25, flag: false, word: 12 });
  assert.equal(sim.lookup("typed").options.defaultValueText, "", "the text default was left alone");
  assertQuiet(sim);
});

test("a command with an option the editor refuses is left out whole, as in a run", () => {
  const sim = build(`
    property n = 0
    place trigger "T" at r0c0
    trigger "T" receives go
    options "T" { Max Triggers = 1; Warp Factor = 9 }
    blocks "T" { property n = {n} + 1 }
  `);
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 5\] option "T": Trigger has no option "Warp Factor".* — this command is left out of the simulation$/);
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 2, "Max Triggers stood in the refused command, so it was not set either");
});

test("a place the editor refuses leaves the device out, and the commands for that device", () => {
  const sim = build(`
    property n = 0
    place trigger "T" at r0c0 { Trigger Delay = 500 }
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    place trigger "Fine" at r0c1
    trigger "Fine" receives go
  `);
  assertWarns(sim, /^\[line 3\] place Trigger "T": Trigger option "Trigger Delay": 500 is above the maximum 120 — this command is left out of the simulation$/);
  assertWarns(sim, /^\[line 4\] trigger "T": the device it is for was never placed/);
  assertWarns(sim, /^\[line 5\] blocks "T": the device it is for was never placed/);
  assert.equal(sim.warnings.length, 3, JSON.stringify(sim.warnings));
  assert.deepEqual(sim.devices.map((d) => d.name), ["n", "Fine"]);
  sim.fire("go");
  assert.equal(sim.get("n"), 0);
});

test("after a refused place, a run leaves out the later commands for that position: the simulator does too, and says why", () => {
  const sim = build(`
    place trigger "T" at r0c0 { Warp Factor = 9 }
    trigger "Other" receives go at r0c0
    trigger "Fine" receives go at r0c1
  `);
  assert.deepEqual(sim.devices.map((d) => d.name), ["Fine"]);
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 3\] trigger "Other": the place command for this position \(r0c0\) was refused, and a run then leaves out every later command for that position — correct that place command, or use another position — this command is left out of the simulation$/);
});

// ------------------------------------------------------------------ the map: which device a command means
group("simulator: a command means the device a run would mean");

test("a command that names a device never lands on the device that stands at its position", () => {
  const sim = build(`
    property n = 0
    place trigger "A" at r0c0
    trigger "A" receives go
    blocks "A" { property n = {n} + 1 }
    option "B" "Max Triggers" = 1 at r0c0
    blocks "B" at r0c0 { property n = {n} + 100 }
  `);
  assertWarns(sim, /^\[line 6\] option "B": no device with that name in this script/);
  assertWarns(sim, /^\[line 7\] blocks "B": no device with that name in this script/);
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 2, '"A" kept its own code and got no Max Triggers');
});

test("two names on one spot are not one device: the second command is refused, with both names", () => {
  const sim = build(`
    property log = ""
    trigger "A" receives a at r0c0
    trigger "B" receives b at r0c0
    blocks "A" { property log = {log} + "A" }
    button "Go" transmits a at r0c1
    button "Stop" transmits b at r0c1
  `);
  assertWarns(sim, /^\[line 4\] trigger "B": Trigger "A" is already at r0c0 — "B" needs a position of its own \(to use that spot, remove "A" first\)/);
  assertWarns(sim, /^\[line 7\] button "Stop": Button "Go" is already at r0c1 — "Stop" needs a position of its own/);
  assert.deepEqual(sim.devices.map((d) => `${d.spec.name} ${d.name}`), ["Property log", "Trigger A", "Button Go"]);
  assert.equal(sim.lookup("A").options.triggerWhenReceivingOnChannel, "a", '"A" still receives its own channel');
  sim.press("Go").press("Stop").fire("b");
  assert.equal(sim.get("log"), "A");
  assertWarns(sim, /no Button named "Stop"/);
});

test("a device without a name on the spot is taken over, and gets the name", () => {
  const sim = build(`
    property n = 0
    place trigger at r0c0
    trigger "Gate" receives go at r0c0
    blocks "Gate" { property n = {n} + 1 }
    place button at r0c1
    button "Go" transmits go at r0c1
  `);
  assert.deepEqual(sim.devices.map((d) => `${d.spec.name} ${d.name}`), ["Property n", "Trigger Gate", "Button Go"]);
  sim.press("Go").trigger("Gate");
  assert.equal(sim.get("n"), 2);
  assertQuiet(sim);
});

test("a Property is found by the property it holds, a Text by the words it shows", () => {
  const sim = build(`
    place property at r0c0 { Property Name = lives; Property Type = Number }
    property lives = 3
    place text at r0c1 { Text = hi }
    text "hi" size 20
  `);
  assert.equal(sim.devices.length, 2);
  assert.equal(sim.get("lives"), 3);
  assert.equal(sim.lookup("hi").options.fontSize, 20);
  assertQuiet(sim);
});

test("a name that several devices answer to is not guessed at: the command is left out", () => {
  const sim = build(`
    place text at r0c0 { Text = Hi }
    place text at r0c1 { Text = Hi }
    text "Hi" size 20
    option "Hi" "Text Size" = 50 at r0c1
  `);
  assertWarns(sim, /^\[line 4\] text "Hi": 2 devices show the text "Hi" — give each a different name, or add "at <position>" to say which one/);
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assert.equal(sim.devices[1].options.fontSize, 50, "with a position, the one that stands there is meant");
  assert.notEqual(sim.devices[0].options.fontSize, 20, "the refused command changed neither");
  assert.notEqual(sim.devices[0].options.fontSize, 50);
});

test("a command at a position that means nothing is left out, with the forms a position can have", () => {
  const sim = build(`
    place trigger "A" at r0c0
    option "A" "Trigger Delay" = 3 at nowhere at all
  `);
  assertWarns(sim, /^\[line 3\] option "A": "nowhere at all" is not a position — write r0c1 \(row 0, column 1\), 400,300/);
  assert.equal(sim.lookup("A").options.triggerDelay || 0, 0);
});

// ------------------------------------------------------------------ the map: text
group("simulator: text commands");

test("the same words at two positions are two Text devices", () => {
  const sim = build(`
    text "Hello" at r0c0
    text "Hello" at r0c1
    blocks "Hello" on wave { text = "first" }
  `);
  assert.equal(sim.devices.length, 2);
  assert.deepEqual(sim.texts, { Hello: "Hello", "Hello at r0c1": "Hello" }, "the second one also says where it is");
  sim.fire("wave");
  assert.deepEqual(sim.texts, { Hello: "first", "Hello at r0c1": "Hello" }, "the name keeps meaning the first Text");
  assert.equal(sim.text("r0c1"), "Hello", "the second Text is reached by where it is");
  assert.ok(sim.trace.some((line) => /Text "Hello" shows "first"/.test(line)));
  assertQuiet(sim);
});

test("a text command that says where means the Text on that spot — and says so when that Text has another name", () => {
  const sim = build(`
    text "Hello" at r0c0
    text "Bye" at r0c0
  `);
  assert.equal(sim.devices.length, 1);
  assert.deepEqual(sim.texts, { Hello: "Bye" }, "one Text, as in a run: it keeps its name and shows the new words");
  assert.equal(sim.text("Bye"), "Bye", "its words also work as a name");
  assert.deepEqual(sim.warnings, ['[line 3] text "Bye": Text "Hello" is already at r0c0, so that Text now shows these words — a second Text needs a position of its own']);
  const again = build('text "Hello" at r0c0\ntext "Hello" size 40 at r0c0\nplace text at r0c1\ntext "Named here" at r0c1');
  assert.equal(again.devices.length, 2);
  assertQuiet(again);
});

test("a text command that does not say where finds the Text by its name, else by its words", () => {
  const sim = build(`
    place text "Sign" at r0c0 { Text = hi }
    text "hi" size 20
    text "Sign" color red
  `);
  assert.equal(sim.devices.length, 1);
  const { fontSize, color, text } = sim.lookup("Sign").options;
  assert.deepEqual({ fontSize, color, text }, { fontSize: 20, color: "#ff0000", text: "Sign" });
  assertQuiet(sim);
});

test("a Text whose words are the name of another device does not take that name away", () => {
  const sim = build(`
    property n = 0
    button "Go" transmits go at r0c0
    text "Go" at r0c1
    trigger "T" receives go at r0c2
    blocks "T" { property n = {n} + 1 }
  `);
  sim.press("Go");
  assert.equal(sim.get("n"), 1, '"Go" is still the Button');
  assert.deepEqual(sim.texts, { "Go at r0c1": "Go" });
  assertQuiet(sim);
});

// ------------------------------------------------------------------ the map: remove
group("simulator: remove forgets the device's names");

test("a command for a removed device does not land on the device that took its place", () => {
  const sim = build(`
    property n = 0
    place trigger "A" at r0c0
    remove "A"
    place trigger "B" at r0c0
    trigger "B" receives go
    option "A" "Max Triggers" = 1 at r0c0
    blocks "A" { property n = {n} + 100 }
    blocks "B" { property n = {n} + 1 }
  `);
  assertWarns(sim, /^\[line 7\] option "A": "A" was removed on line 4 — place it again before this command/);
  assertWarns(sim, /^\[line 8\] blocks "A": "A" was removed on line 4 — place it again before this command/);
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  sim.fire("go").fire("go");
  assert.equal(sim.get("n"), 2, '"B" has its own code only, and no Max Triggers');
});

test("a removed device is not taken to be on the map any more; with a position it is placed again", () => {
  const gone = build(`
    trigger "A" receives go at r0c0
    remove "A"
    trigger "A" receives go
    wire "A" -> "A"
  `);
  assert.equal(gone.devices.length, 0);
  assertWarns(gone, /^\[line 4\] trigger "A": "A" was removed on line 3 — place it again before this command/);
  assertWarns(gone, /^\[line 5\] wire "A" → "A": "A" was removed on line 3/);
  const back = build(`
    property n = 0
    trigger "A" receives go at r0c0
    remove "A"
    trigger "A" receives again at r0c0
    blocks "A" { property n = {n} + 1 }
  `);
  back.fire("go").fire("again");
  assert.equal(back.get("n"), 1);
  assert.equal(hasWarning(back, /was removed/), false);
});

test("remove by position forgets the names of the device that stood there", () => {
  const sim = build(`
    place trigger "A" at r0c0
    place button "Go" at r0c1
    wire "Go" -> "A"
    remove at r0c0
    option "A" "Trigger Delay" = 2
    trigger "A" receives go
  `);
  assert.deepEqual(sim.devices.map((d) => d.name), ["Go"]);
  assert.equal(sim.wires.length, 0, "its wire went with it");
  assertWarns(sim, /^\[line 6\] option "A": "A" was removed on line 5/);
  assertWarns(sim, /^\[line 7\] trigger "A": "A" was removed on line 5/);
});

test("after a remove the name is free: it can be another device", () => {
  const sim = build(`
    property n = 0
    place trigger "A" at r0c0
    blocks "A" { property n = {n} + 100 }
    remove "A"
    place button "A" at r0c0
    button "A" transmits go
    trigger "T" receives go at r0c1
    blocks "T" { property n = {n} + 1 }
  `);
  sim.press("A");
  assert.equal(sim.get("n"), 1);
  assert.deepEqual(sim.devices.map((d) => `${d.spec.name} ${d.name}`), ["Property n", "Button A", "Trigger T"]);
  assertQuiet(sim);
});

// ------------------------------------------------------------------ the map: unwire
group("simulator: unwire");

const WIRED = `
  property n = 0
  place trigger "A" at r0c0
  trigger "A" receives go
  place trigger "B" at r0c1
  blocks "B" { property n = {n} + 1 }
`;

test("unwire with the wire's own connections removes it", () => {
  for (const unwire of ['unwire "A" "Triggered" -> "B" "Trigger"', 'unwire "A" "Triggered" -> "B"', 'unwire "A" -> "B" "Trigger"', 'unwire "A" -> "B"']) {
    const sim = build(`${WIRED}\nwire "A" "Triggered" -> "B" "Trigger"\n${unwire}`);
    assert.equal(sim.wires.length, 0, unwire);
    sim.fire("go");
    assert.equal(sim.get("n"), 0, unwire);
    assertQuiet(sim);
  }
});

test("unwire with other connections leaves the wire alone, and says which connections it has", () => {
  const sim = build(`${WIRED}
    wire "A" -> "B" "Trigger"
    unwire "A" -> "B" "Activate trigger"
  `);
  assert.equal(sim.wires.length, 1);
  assert.equal(sim.warnings.length, 1, JSON.stringify(sim.warnings));
  assertWarns(sim, /^\[line 9\] unwire "A" → "B": the wire from "A" to "B" connects "Triggered" → "Trigger", not any output → "Activate trigger", so it stays — name those connections, or write unwire "A" -> "B"/);
  sim.fire("go");
  assert.equal(sim.get("n"), 1, "the wire still pulses");
});

test("unwire with a connection the device does not have, or a device the script does not have, removes nothing", () => {
  const sim = build(`${WIRED}
    wire "A" -> "B"
    unwire "A" -> "B" "No Such Input"
    unwire "A" -> "Nobody"
    unwire "B" -> "A"
  `);
  assert.equal(sim.wires.length, 1);
  assertWarns(sim, /^\[line 9\] unwire "A" → "B": Trigger has no input "No Such Input" — its inputs: "Trigger"/);
  assertWarns(sim, /^\[line 10\] unwire "A" → "Nobody": "Nobody" is not a device in this script — no wire is removed$/);
  assert.equal(sim.warnings.length, 2, "there is no wire from B to A: nothing to say");
});

// ------------------------------------------------------------------ the map: what the editor refuses
group("simulator: what the editor would refuse is left out");

test("a block code holds 75 blocks and a device 6 block codes: what goes over is left out", () => {
  const many = (n, line) => Array.from({ length: n }, () => line).join("\n");
  const sim = new GkcSim([
    ...parseScript('property n = 0 at r0c0\ntrigger "Grow" receives go at r0c1\nplace text "Sign" at r0c2'),
    { kind: "blocks", name: "Grow", program: many(10, "property n = {n} + 1") },
    { kind: "blocks", name: "Grow", clear: false, program: many(10, "property n = {n} + 1") },
    { kind: "blocks", name: "Grow", clear: false, program: "property n = {n} + 1000" },
    ...["a", "b", "c", "d", "e", "f", "g"].map((channel) => ({ kind: "blocks", name: "Sign", event: { kind: "channel", channel }, program: `text = "${channel}"` })),
  ]);
  assert.equal(sim.warnings.length, 2, JSON.stringify(sim.warnings));
  assertWarns(sim, /^blocks "Grow": with these, the block code would have 120 blocks; Gimkit allows 75 in one block code/);
  assertWarns(sim, /^blocks "Sign": Text "Sign" already has 6 block codes, and Gimkit allows 6 on one device/);
  sim.fire("go").fire("g").fire("f");
  assert.equal(sim.get("n"), 1010, "the first two parts ran; the append that did not fit is not there");
  assert.equal(sim.text("Sign"), "f");
});

test("more devices of a type than Gimkit allows, a name that is too long, a position outside the map", () => {
  const lines = Array.from({ length: 11 }, (_, i) => `place repeater "R${i}" at r${i}c0`);
  const sim = build([...lines, `place trigger "${"x".repeat(70)}" at r0c1`, 'place trigger "Far" at world 40000,100', 'place prop "Crate" at r0c2'].join("\n"));
  assert.equal(sim.devices.length, 10);
  assertWarns(sim, /^\[line 11\] place Repeater "R10": the map already has 10 Repeater devices, and Gimkit allows 10/);
  assertWarns(sim, /^\[line 12\] place Trigger "x+": the name is 70 characters long; Gimkit allows 64/);
  assertWarns(sim, /^\[line 13\] place Trigger "Far": world 40000,100 is outside the map/);
  assertWarns(sim, /^\[line 14\] place Prop "Crate": a Prop needs to know which prop — add \{ Prop = <prop name> \}/);
});

test("map memory is counted as the editor counts it, and a full map takes nothing more", () => {
  const costs = loadCatalog().costs;
  const trigger = deviceMemory(findDevice("trigger"));
  const sim = build(`
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" -> "B"
    blocks "B" { broadcast x }
    terrain "Grass" 240,240 to 249,243
    terrain "Grass" 240,240 wall
  `);
  assert.equal(sim.memory, trigger.first + trigger.next + costs.wire + costs.codeGrid + 39 * costs.nonCollidingTile + costs.collidingTile);
  const smaller = build(`
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" -> "B"
    blocks "B" { broadcast x }
    remove "B"
    terrain "Grass" 240,240 to 249,243
    terrain clear 240,240 to 249,243
  `);
  assert.equal(smaller.memory, trigger.first, "removing gives the memory back: the device, its block code, its wire, the tiles");
  // Six block codes on each Text: 33 Texts fill a map.
  const full = [];
  for (let i = 0; i < 34; i += 1) {
    full.push(`place text "S${i}" at r${i % 10}c${Math.floor(i / 10)}`);
    for (const channel of ["a", "b", "c", "d", "e", "f"]) full.push(`blocks "S${i}" on ${channel} { text = "${channel}" }`);
  }
  const big = build(full.join("\n"));
  assert.ok(big.memory <= loadCatalog().maxMemory);
  assertWarns(big, /blocks "S\d+": the map's memory is full: a block code would use 500, and [\d,]+ of 100,000 are already used/);
  assertWarns(big, /place Text "S33": the map's memory is full: a Text would use/);
  assert.equal(big.lookup("S33"), null);
});

test("terrain is not played; a terrain command the editor refuses is said", () => {
  const fine = build('terrain "Grass" 240,240 to 249,243\nterrain "Boardwalk" 240,240 wall layer 2\nterrain clear 245,240 to 249,243\nproperty n = 0');
  assertQuiet(fine);
  const sim = build('terrain "No Such Terrain" 1,1\nterrain "Grass" 600,600\nterrain "Grass" 10,10 layer 9');
  assertWarns(sim, /^\[line 1\] terrain "No Such Terrain": "No Such Terrain" is not a Gimkit terrain/);
  assertWarns(sim, /^\[line 2\] terrain "Grass": that is outside the map — its tiles go from 0 to 499 across and 0 to 499 down/);
  assertWarns(sim, /^\[line 3\] terrain "Grass": layer 9 does not exist — terrain layers are 1 \(bottom\) to 5 \(top\)/);
});

test('options "map" are the map\'s own options: they are checked, and nothing of them is played', () => {
  const sim = build('options "map" { Allow Solo Play = No; Game Clock = Count Up }\nproperty n = 0');
  assertQuiet(sim);
  assert.equal(sim.lookup("map").spec.name, "Map Options");
  const bad = build('options "map" { Nonsense = 1 }');
  assertWarns(bad, /^\[line 1\] option "map": Map Options has no option "Nonsense"/);
});

test("press, trigger and pulse without a name say what they need", () => {
  const sim = build("property n = 0");
  sim.press(undefined).trigger(null).pulse("");
  assert.deepEqual(sim.warnings, ["press: it needs the name of a Button", "trigger: it needs the name of a Trigger", "pulse: it needs the name of a device"]);
});

test("no warning of the map says undefined, NaN or shows raw data, whatever the commands are", () => {
  const odd = [
    { kind: "place" }, { kind: "place", at: "r0c0" }, { kind: "place", deviceType: 5, at: "r0c0" }, { kind: "place", deviceType: "Trigger" }, { kind: "place", deviceType: "Trigger", at: {} },
    { kind: "wire" }, { kind: "wire", from: "A" }, { kind: "unwire" }, { kind: "unwire", from: "A", to: null }, { kind: "option" }, { kind: "option", name: "T" }, { kind: "option", at: "r9c9", label: "Trigger Delay", value: 1 },
    { kind: "blocks" }, { kind: "blocks", at: { row: 1, col: 1 } }, { kind: "remove" }, { kind: "remove", at: "nowhere" }, { kind: "terrain" }, { kind: "terrain", terrain: "Grass" }, { kind: "terrain", terrain: "Grass", x1: 1.5, y1: 2 },
    { kind: "terrain", clear: true }, { kind: "text" }, { kind: "property", name: "p", propertyType: "Colour" }, { kind: "property", name: "q", default: 2.5, at: "r4c4" }, { kind: "trigger", name: "T", options: [null] }, { kind: "button", name: "B", options: "nonsense" }, null, 5, "x", { kind: "nope" },
  ];
  const sim = new GkcSim(odd);
  assert.ok(sim.loadWarnings.length >= 15, JSON.stringify(sim.loadWarnings));
  for (const w of sim.loadWarnings) assert.doesNotMatch(w, /undefined|NaN|\bnull\b|\[object|Cannot read|is not a function/, w);
});

// ------------------------------------------------------------------ the simulator's map is the rehearsal's map
group("simulator: the same map as a rehearsal");

/** Option values as they compare: no unset keys, numbers without floating-point noise (0.6 is stored as 0.6000000000000001). */
function tidyOptions(options) {
  const out = {};
  for (const key of Object.keys(options).sort()) {
    const value = options[key];
    if (value !== undefined) out[key] = typeof value === "number" ? Number(value.toFixed(9)) : value;
  }
  return out;
}

/** What is on the simulator's map after a script: the devices in the order they were placed, the wires, the block codes, the memory used. */
function mapOfSimulator(actions) {
  const sim = new GkcSim(actions);
  const call = (d) => `${d.spec.name} "${d.name}"`;
  return {
    devices: sim.devices.map((d) => ({ device: call(d), at: d.pos ? `${d.pos.x},${d.pos.y}` : "taken to be on the map already", options: tidyOptions(d.options) })),
    wires: sim.wires.map((w) => `${call(w.from)} ${w.outName} → ${call(w.to)} ${w.inName}`),
    codes: sim.devices.flatMap((d) => [...d.codes.values()].map((c) => `${call(d)} ${c.type}${c.value ? ` "${c.value}"` : ""}: ${c.pieces} blocks`)).sort(),
    memory: sim.memory,
  };
}

/**
 * The same for a rehearsal: the script run by the direct driver against the stand-in editor.
 * It runs with force, so that a command the check objects to is still tried one by one — and
 * refused, or not, by the driver itself.
 */
async function mapOfRehearsal(actions) {
  const map = GkcMap.rehearse({ quiet: true });
  await map.runner.run(actions, { force: true });
  const devices = await map.editor.devices();
  const byId = new Map(devices.map((d) => [d.id, d]));
  const call = (d) => `${findDevice(d.type).name} "${d.name || ""}"`;
  const connection = (list, id) => (list.find((c) => c.id === id) || { name: id }).name;
  return {
    devices: devices.map((d) => ({ device: call(d), at: `${d.x},${d.y}`, options: tidyOptions(d.options) })),
    wires: (await map.editor.wires()).map((w) => {
      const from = byId.get(w.startDevice);
      const to = byId.get(w.endDevice);
      return `${call(from)} ${connection(findDevice(from.type).wires.out, w.startConnection)} → ${call(to)} ${connection(findDevice(to.type).wires.in, w.endConnection)}`;
    }),
    codes: (await map.editor.grids()).map((g) => `${call(byId.get(g.deviceId))} ${g.triggerType}${g.triggerValue ? ` "${g.triggerValue}"` : ""}: ${describeWorkspace(g.json).pieces} blocks`).sort(),
    memory: (await map.editor.status()).memory.used,
  };
}

/**
 * Load the same script in the simulator and in a rehearsal, and compare what exists
 * afterwards. `load` gives the script's actions (fresh ones each time it is called).
 * Returns the map, so a test can also say how much was compared.
 */
async function assertSameMap(load, what) {
  const simulated = mapOfSimulator(load());
  const rehearsed = await mapOfRehearsal(load());
  assert.deepEqual(simulated, rehearsed, `${what}: the simulator's map (actual) is not the rehearsal's (expected)`);
  return simulated;
}

const EXAMPLES = fs.readdirSync(fromRoot("examples")).filter((f) => /\.(gkc|json)$/.test(f)).sort();

test("the examples folder has the scripts this group expects", () => {
  assert.ok(EXAMPLES.length >= 5, EXAMPLES.join(", "));
});

for (const file of EXAMPLES) {
  test(`examples/${file}: the simulator's map is the rehearsal's map`, async () => {
    const src = readText(fromRoot("examples", file));
    const map = await assertSameMap(() => (file.endsWith(".json") ? specToActions(parseSpecText(src)) : parseScript(src)), file);
    assert.ok(map.devices.length >= 3);
  });
}

test("the measured script: the simulator's map is the rehearsal's map", async () => {
  const map = await assertSameMap(() => parseScript(readText(MEASURED)), "measured.gkc");
  assert.equal(map.devices.length, 40);
  assert.equal(map.wires.length, 3);
  assert.equal(map.codes.length, 23);
});

const repeat = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join("\n");

/** Scripts of our own. Each one is about one thing a run does with a map; several make mistakes on purpose. */
const OWN_SCRIPTS = {
  "colours and texts as written": `
    place text "Sign" at r0c0 { Text Color = 001122 }
    text "Hello" color 000000 at r0c1
    options "Sign" { Text Color = ff8800 }
    place text "Third" at r0c2 { Text Color = #abc; Text = 007 }`,
  "Default Value before Property Type": `
    place property "typed" at r0c0 { Default Value = 25; Property Type = Number }
    place property "flag" at r0c1 { Default Value = Yes; Property Type = True/False }
    place property "word" at r0c2
    options "word" { Default Value = 12; Property Type = Number }
    options "typed" { Default Value = 7 }`,
  "two names on one spot": `
    trigger "A" receives a at r0c0
    trigger "B" receives b at r0c0
    blocks "B" { broadcast x }
    button "Go" transmits a at r0c1
    button "Stop" transmits b at r0c1`,
  "a named command and the device at its position": `
    place trigger "A" at r0c0
    option "B" "Trigger Delay" = 2 at r0c0
    place property n at r0c1
    property n = 0
    blocks "B" at r0c0 { property n = 1 }`,
  "devices without a name are taken over": `
    place trigger at r0c0
    trigger "A" receives go at r0c0
    place button at r0c1
    button "Go" transmits go at r0c1
    place text at r0c2
    text "Hi" at r0c2
    place property at r0c3
    property score = 0 at r0c3`,
  "the same words at several positions": `
    text "Hello" at r0c0
    text "Hello" at r0c1
    text "Hello" size 40 at r0c2
    blocks "Hello" on show { text = "first" }`,
  "a text command on a spot that has a Text": `
    text "Hello" at r0c0
    text "Bye" at r0c0
    place text "Sign" at r0c1 { Text = hi }
    text "hi" size 20
    text "Sign" color red`,
  "a Text whose words are another device's name": `
    property score = 0 at r0c0
    text "Score" at r0c1
    place trigger "T" at r0c2
    wire "T" -> "Score"
    blocks "Score" on show { text = "x" }
    button "Go" transmits go at r1c0
    text "Go" at r1c1
    options "Go" { Text Size = 40 }`,
  "texts that share their words, by name and by position": `
    place text at r0c0 { Text = Hi }
    place text at r0c1 { Text = Hi }
    text "Hi" size 20
    blocks "Hi" on x { text = "y" }
    option "Hi" "Text Size" = 50 at r0c1
    remove "Hi"`,
  "remove forgets the name": `
    place trigger "A" at r0c0
    trigger "A" receives go
    remove "A"
    option "A" "Trigger Delay" = 2
    blocks "A" { broadcast x }
    wire "A" -> "A"`,
  "a removed name and the next device on its spot": `
    place property n at r1c0
    property n = 0
    place trigger "A" at r0c0
    remove "A"
    place trigger "B" at r0c0
    blocks "A" { property n = 1 }
    option "A" "Max Triggers" = 3 at r0c0
    trigger "B" receives go`,
  "remove, then the name again": `
    place property n at r1c0
    property n = 0
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" -> "B"
    blocks "A" { property n = 1 }
    remove "A"
    place trigger "A" at r0c2
    trigger "A" receives again
    wire "B" -> "A"`,
  "remove by position": `
    place trigger "A" at r0c0
    place button "Go" at r0c1
    button "Go" transmits go
    wire "Go" -> "A"
    remove at r0c0
    remove at r1c1
    option "A" "Trigger Delay" = 2`,
  "unwire with the wire's own connections": `
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" "Triggered" -> "B" "Trigger"
    unwire "A" "Triggered" -> "B" "Trigger"`,
  "unwire with other connections": `
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" -> "B" "Activate trigger"
    unwire "A" -> "B" "Trigger"
    unwire "A" "Triggered" -> "B" "Deactivate trigger"`,
  "unwire with one connection named": `
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    place text "Sign" at r0c2
    wire "A" -> "B" "Deactivate trigger"
    wire "A" -> "Sign" "Hide text"
    unwire "A" "Triggered" -> "B"
    unwire "A" -> "Sign" "Show text"`,
  "unwire with a connection or a device that is not there": `
    place trigger "A" at r0c0
    place trigger "B" at r0c1
    wire "A" -> "B"
    unwire "A" -> "B" "No Such Input"
    unwire "B" -> "A"
    unwire "A" -> "Nobody"`,
  "a second wire takes the first one's place": `
    place button "Go" at r0c0
    place trigger "T" at r0c1
    wire "Go" -> "T" "Activate trigger"
    wire "Go" -> "T" "Trigger"
    wire "T" -> "Go" "Activate button"
    wire "T" -> "Nobody"
    wire "Go" "No Such Output" -> "T"`,
  "blocks append": `
    place property n at r0c0
    property n = 0
    place trigger "T" at r0c1
    trigger "T" receives go
    blocks "T" { property n = {n} + 1 }
    blocks "T" append { property n = {n} * 6 }
    blocks "T" when triggered append { broadcast done }
    place text "Sign" at r0c2
    blocks "Sign" on show append { text = "n is " + {n} }
    blocks "Sign" on show append { broadcast shown }
    blocks "Sign" when "On wire pulse" { text = "pulse" }`,
  "block code on a channel on a Trigger": `
    place property n at r0c0
    property n = 0
    place trigger "T" at r0c1
    blocks "T" on go { property n = {n} + 1 }
    blocks "T" on other { property n = 100 }
    place trigger "U" at r0c2
    trigger "U" receives a
    blocks "U" on a append { property n = 5 }`,
  "more block codes than a device holds": `
    place text "Sign" at r0c0
    blocks "Sign" on a { text = "a" }
    blocks "Sign" on b { text = "b" }
    blocks "Sign" on c { text = "c" }
    blocks "Sign" on d { text = "d" }
    blocks "Sign" on e { text = "e" }
    blocks "Sign" when "On wire pulse" { text = "w" }
    blocks "Sign" on g { text = "g" }
    blocks "Sign" on a append { text = "a2" }`,
  "block code on a device that has none": `
    place property n at r0c0
    property n = 0
    place button "Go" at r0c1
    blocks "n" { property n = 1 }
    blocks "Go" { property n = 2 }
    place counter "C" at r0c2
    blocks "C" on tick { property n = 3 }`,
  "placing a name twice": `
    place trigger "T" at r0c0 { Trigger Delay = 1 }
    place trigger "T" at r0c3 { Max Triggers = 4 }
    place button "T" at r0c4
    place counter "C" at r1c0
    place counter "C" at r1c0
    place trigger at r1c1
    place trigger at r1c1 { Trigger Delay = 5 }
    place trigger "Named" at r1c1`,
  "a place the editor refuses": `
    place trigger "T" at r0c0 { Warp Factor = 9 }
    trigger "T" receives go
    blocks "T" { broadcast x }
    place button "Go" at r0c1 { Radius = far }
    button "Go" transmits go at r0c1
    place trigger "Ok" at r0c2
    wire "Go" -> "Ok"`,
  "options the editor refuses": `
    place trigger "T" at r0c0
    trigger "T" receives go delay 500
    options "T" { Max Triggers = 2; Warp Factor = 9 }
    button "Go" transmits go at r0c1
    options "Go" { Radius = 150; Interaction Duration = 1 Second }
    property whole = 3 at r0c3`,
  "configured at another position than placed": `
    place button "Go" at r0c0
    button "Go" transmits a at r0c5
    trigger "T" receives a at r0c1
    trigger "T" receives b at r1c1
    property score = 0 at r0c2
    property score = 5 at r1c2
    place trigger "Here" at r0c5`,
  "positions by device name, in map coordinates, and none": `
    place trigger "A" at 300,300
    place trigger "B" at world 16000,16000
    trigger "C" receives go at world 16000,16000
    place button "Go" at "A"
    option "A" "Trigger Delay" = 3 at nowhere at all
    trigger "D" receives go at world 16200,16000`,
  "positions outside the map and close together": `
    place trigger "Far" at world 40000,100
    place trigger "Edge" at world 32000,32000
    place trigger "A" at 300,300
    place trigger at 310,300
    place trigger at 316,300
    place trigger "B" at 317,300
    trigger "C" receives c at 305,300
    trigger "D" receives d at 330,300`,
  "names whatever their capitals": `
    place trigger "Gate" at r0c0
    trigger "gate" receives open
    options "GATE" { Trigger Delay = 2 }
    place button "Open" at r0c1
    button "open" transmits open
    wire "OPEN" -> "gate"
    place trigger "gate" at r0c2`,
  "the map's own options": `
    options "map" { Allow Solo Play = No; Game Clock = Count Up }
    place trigger "T" at r0c0
    options "Map Options" { Nonsense = 1 }
    options "map settings" { Music Track = Spy }`,
  "a Lifecycle, a Counter and a Repeater": `
    place lifecycle "Start" at r0c0 { When event occurs, transmit on = begin }
    place counter "Count" at r0c1 { Increment counter when receiving on = begin }
    place repeater "Tick" at r0c2 { Task Interval = 2 }
    place trigger "T" at r0c3
    wire "Start" -> "T"
    wire "T" -> "Count"
    wire "T" -> "Tick"
    remove "Count"
    unwire "T" -> "Tick"`,
  "a Property found by the property it holds": `
    place property at r0c0 { Property Name = lives }
    property lives = 3
    options "lives" { When property value changes, transmit on = lives-changed }
    place trigger "T" at r0c1
    wire "lives" -> "T"
    remove "lives"
    option "lives" "Default Value" = 5`,
  "a name that is too long, and devices that cannot be placed": `
    place trigger "${"x".repeat(70)}" at r0c0
    place trigger "Fine" at r0c1
    place prop "Crate" at r0c2
    place dropped item "D" at r0c3
    trigger "${"y".repeat(70)}" receives go at r1c0`,
  "more devices of a type than Gimkit allows": `
    ${repeat(12, (i) => `place repeater "R${i}" at r${i}c0`)}
    wire "R11" -> "R0"
    place repeater "R3" at r3c1 { Task Interval = 2 }`,
  "terrain uses the map's memory": `
    terrain "Grass" 240,240 to 249,243
    terrain "Boardwalk" 240,240 wall
    terrain "Grass" 240,240 to 245,241 layer 2
    terrain "Grass" 240,240 to 249,243
    terrain clear 242,240 to 243,243
    terrain clear 241,240 layer 3
    terrain "No Such Terrain" 1,1
    terrain "Grass" 600,600
    terrain "Grass" 10,10 layer 9
    terrain "Dirt" 0,0 to 99,99
    terrain "Dirt" 0,0 to 49,49 wall
    terrain "Dirt" 60,60 wall
    terrain "Dirt" 499,499 layer 5
    place trigger "T" at r0c0`,
  "a map that runs out of memory": `
    ${repeat(34, (i) => `place text "S${i}" at r${i % 10}c${Math.floor(i / 10)}\n${repeat(6, (c) => `blocks "S${i}" on ${"abcdef"[c]} { text = "${"abcdef"[c]}" }`)}`)}
    place trigger "Late" at r9c9
    wire "Late" -> "S0"
    terrain "Grass" 0,0 to 20,20
    remove "S0"
    place trigger "After" at r8c9
    blocks "After" { broadcast x }
    wire "After" -> "S1"`,
  "everything at once": `
    layout origin 200,200 gap 100,80
    place lifecycle "Start" at r0c0 { When event occurs, transmit on = begin }
    property score = 0 at r0c1
    property name = "nobody" scope player at r0c2
    button "Add" transmits add at r1c0
    trigger "OnAdd" receives add delay 1 max 5 transmits added at r1c1
    trigger "OnStart" receives begin at r1c2
    text "Board" size 30 color blue at r2c0
    text "Board" at r2c1
    options "OnStart" { Trigger By Player Collision = No; Active On Game Start = Yes }
    wire "Add" "Button pressed" -> "OnStart" "Deactivate trigger"
    wire "OnAdd" -> "Board" "Run wire pulse block"
    blocks "OnAdd" { property score = {score} + 1 }
    blocks "OnAdd" append { broadcast show }
    blocks "Board" on show { text = "Score: " + {score} }
    blocks "Board" when "On wire pulse" { text = "pulse" }
    unwire "Add" -> "OnStart" "Deactivate trigger"
    remove "OnStart"
    trigger "OnStart" receives begin at r1c2`,
};

/** Scripts given as actions: what the script language cannot write (a command without a name, a program over the limit). */
const OWN_ACTIONS = {
  "commands without a name go by where they point": () => [
    { kind: "place", deviceType: "Trigger", at: "r0c0" },
    { kind: "option", at: "r0c0", changes: { "Trigger Delay": 2 } },
    { kind: "trigger", channel: "go", at: "r0c0" },
    { kind: "button", channel: "go", at: "r0c0" },
    { kind: "button", channel: "go", at: "r0c1" },
    { kind: "text", text: "", at: "r0c2" },
    { kind: "blocks", at: "r0c0", program: "broadcast x" },
    { kind: "remove", at: "r0c1" },
    { kind: "option", at: "r1c1", changes: { "Trigger Delay": 2 } },
  ],
  "a text with a name of its own": () => [
    { kind: "text", name: "Sign", text: "Hello", at: "r0c0" },
    { kind: "text", name: "Sign", text: "Bye" },
    { kind: "text", name: "Other", text: "Bye", at: "r0c1" },
    { kind: "text", text: "Bye", options: { "Text Size": 50 } },
  ],
  "options as an object, by key and by label": () => [
    { kind: "place", deviceType: "Trigger", name: "T", at: "r0c0", options: { triggerDelay: 2, "Max Triggers": 3 } },
    { kind: "trigger", name: "T", channel: "go", options: { "Visible In-Game": "No" } },
    { kind: "option", name: "T", label: "Active On Game Start", value: false },
  ],
  "more blocks than a block code holds": () => [
    { kind: "place", deviceType: "Property", name: "n", at: "r0c0" },
    { kind: "property", name: "n", default: 0 },
    { kind: "place", deviceType: "Trigger", name: "Big", at: "r0c1" },
    { kind: "blocks", name: "Big", program: repeat(30, () => "property n = {n} + 1") },
    { kind: "place", deviceType: "Trigger", name: "Grow", at: "r0c2" },
    { kind: "blocks", name: "Grow", program: repeat(10, () => "property n = {n} + 1") },
    { kind: "blocks", name: "Grow", clear: false, program: repeat(10, () => "property n = {n} + 2") },
    { kind: "blocks", name: "Grow", clear: false, program: "property n = 0" },
    { kind: "place", deviceType: "Trigger", name: "Fits", at: "r0c3" },
    { kind: "blocks", name: "Fits", program: repeat(12, () => "property n = {n} + 1") },
    { kind: "blocks", name: "Fits", clear: false, program: "property n = 0" },
  ],
};

test("there are at least 20 scripts of our own, and each parses", () => {
  assert.ok(Object.keys(OWN_SCRIPTS).length + Object.keys(OWN_ACTIONS).length >= 20);
  for (const [name, script] of Object.entries(OWN_SCRIPTS)) assert.ok(parseScript(script).length >= 3, name);
});

for (const [name, script] of Object.entries(OWN_SCRIPTS)) {
  test(`${name}: the simulator's map is the rehearsal's map`, async () => {
    await assertSameMap(() => parseScript(script), name);
  });
}
for (const [name, actions] of Object.entries(OWN_ACTIONS)) {
  test(`${name}: the simulator's map is the rehearsal's map`, async () => {
    await assertSameMap(actions, name);
  });
}

test("our own scripts build real maps: devices, wires and block codes are compared, not empty lists", async () => {
  const total = { devices: 0, wires: 0, codes: 0 };
  for (const script of Object.values(OWN_SCRIPTS)) {
    const map = mapOfSimulator(parseScript(script));
    total.devices += map.devices.length;
    total.wires += map.wires.length;
    total.codes += map.codes.length;
  }
  assert.ok(total.devices >= 100 && total.wires >= 10 && total.codes >= 200, JSON.stringify(total));
});

/**
 * A script of random commands on a handful of names and positions (the same seed gives the
 * same script). Property, button, trigger and text commands give a position, or name a
 * device the script placed as that type — see the test below for why. A line the script
 * language itself refuses (the same option written twice, say) is not kept.
 */
function randomScript(seed) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const NAMES = ["A", "B", "T", "Go", "Sign", "score"];
  const SPOTS = ["r0c0", "r0c1", "r0c2", "r1c0", "r1c1", "105,125", "world 16000,16000"];
  const OPTIONS = {
    trigger: ["Trigger Delay = 2", "Max Triggers = 3", "Active On Game Start = No", "When triggered, transmit on = ping"],
    button: ["Button Message = hi", "Radius = 150"],
    text: ["Text Size = 40", "Text = hi", "Text Color = 001122", "Text = Sign"],
    property: ["Property Type = Number", "Default Value = 5", "Property Name = score", "Default Value = Yes; Property Type = True/False"],
    counter: ["Starting Value = 3"],
  };
  const ANY = [...Object.values(OPTIONS).flat(), "Warp = 1"];
  const INPUTS = ["", "", "", ' "Trigger"', ' "Activate trigger"', ' "Run wire pulse block"', ' "Deactivate button"', ' "Hide text"', ' "Nope"'];
  const OUTPUTS = ["", "", "", ' "Triggered"', ' "Button pressed"'];
  const PROGRAMS = ["property score = {score} + 1", "broadcast ping", "set X = 1; property score = X", "broadcast go; broadcast x"];
  const EVENTS = ["", "", "", " on go", " on ping", " on a", " on b", " when triggered", ' when "On wire pulse"'];
  // Every second script starts from four placed devices, so that wires and block code have something to land on.
  const base = seed % 2 === 0 ? [["trigger", "A", "r0c0"], ["trigger", "B", "r0c1"], ["button", "Go", "r0c2"], ["text", "Sign", "r1c0"]] : [];
  const placed = new Map(base.map(([type, who]) => [who, type])); // name → the type its place command gave it
  const name = () => `"${pick(NAMES)}"`;
  /** A position, or nothing for a name the script placed as this type. */
  const where = (type, who) => (placed.get(who) === type && random() < 0.5 ? "" : ` at ${pick(SPOTS)}`);
  const lines = base.map(([type, who, spot]) => `place ${type} "${who}" at ${spot}`);
  const place = () => {
    const type = pick(Object.keys(OPTIONS));
    const who = pick(NAMES);
    if (random() < 0.85) placed.set(who, type);
    else return `place ${type} at ${pick(SPOTS)}`;
    return `place ${type} "${who}" at ${pick(SPOTS)}${random() < 0.4 ? ` { ${random() < 0.85 ? pick(OPTIONS[type]) : pick(ANY)} }` : ""}`;
  };
  for (let i = 0, n = 10 + Math.floor(random() * 20); i < n; i += 1) {
    const k = i < 4 && !base.length ? 0 : random();
    const who = pick(NAMES);
    if (k < 0.14) lines.push(place());
    else if (k < 0.19) lines.push(`property score = ${pick(["0", "5", '"hi"', "true"])}${where("property", "score")}`);
    else if (k < 0.25) lines.push(`button "${who}" transmits ${pick(["go", "ping"])}${where("button", who)}`);
    else if (k < 0.32) lines.push(`trigger "${who}" receives ${pick(["go", "ping"])}${random() < 0.3 ? " delay 1" : ""}${where("trigger", who)}`);
    else if (k < 0.39) lines.push(`text "${who}"${random() < 0.3 ? " size 30" : ""}${where("text", who)}`);
    else if (k < 0.46) lines.push(random() < 0.5 ? `option ${name()} "${pick(ANY).split(";")[0].split(" = ")[0]}" = ${pick(ANY).split(";")[0].split(" = ")[1]}${random() < 0.3 ? ` at ${pick(SPOTS)}` : ""}` : `options ${name()} { ${pick(ANY)}; ${pick(ANY)} }`);
    else if (k < 0.64) lines.push(`blocks ${name()}${pick(EVENTS)}${random() < 0.45 ? " append" : ""} { ${pick(PROGRAMS)} }`);
    else if (k < 0.8) lines.push(`wire ${name()}${pick(OUTPUTS)} -> ${name()}${pick(INPUTS)}`);
    else if (k < 0.89) lines.push(`unwire ${name()}${pick(OUTPUTS)} -> ${name()}${pick(INPUTS)}`);
    else if (random() < 0.7) {
      placed.delete(who);
      lines.push(`remove "${who}"`);
    } else lines.push(`remove at ${pick(SPOTS)}`);
  }
  return lines.filter(understood).join("\n");
}

/** True for a line the script language accepts. */
function understood(line) {
  try {
    parseScript(line);
    return true;
  } catch {
    return false;
  }
}

test("random scripts: the simulator's map is the rehearsal's map", async () => {
  const SCRIPTS = 150;
  let compared = 0;
  const built = { devices: 0, wires: 0, codes: 0 };
  for (let seed = 1; seed <= SCRIPTS; seed += 1) {
    const script = randomScript(seed);
    // The one difference on purpose: a command without a position for a device that is not there is
    // refused by a run, and taken to mean a device on the map already by the simulator. Those scripts are not compared.
    if (new GkcSim(parseScript(script)).assumed.length) continue;
    compared += 1;
    const map = await assertSameMap(() => parseScript(script), `random script ${seed}:\n${script}\n`);
    built.devices += map.devices.length;
    built.wires += map.wires.length;
    built.codes += map.codes.length;
  }
  // Measured when this was written: 144 of the 150 compared; they built 889 devices, 47 wires and 72 block codes.
  assert.ok(compared >= SCRIPTS * 0.6, `only ${compared} of ${SCRIPTS} random scripts could be compared`);
  assert.ok(built.devices >= compared * 2 && built.wires >= 20 && built.codes >= 35, `the random scripts built too little to compare: ${JSON.stringify(built)}`);
});

test("the one difference on purpose: a device the script did not place is taken to be on the map already", async () => {
  const script = 'property n = 0\ntrigger "T" receives go\nblocks "T" { property n = {n} + 1 }';
  const sim = build(script);
  sim.fire("go");
  assert.equal(sim.get("n"), 1, "the simulator plays it");
  assertQuiet(sim);
  assert.deepEqual(sim.assumed.map((d) => `${d.spec.name} ${d.name}`), ["Property n", "Trigger T"], "and keeps a list of the devices it took to be there");
  const rehearsed = await mapOfRehearsal(parseScript(script));
  assert.deepEqual(rehearsed.devices, [], "a run on an empty map refuses these commands: there is nothing to configure");
});

test("an option name the simulator does not know is refused with the name that was probably meant", async () => {
  const src = parseScript('button "Go" transmits go at r0c0');
  assert.match((await errorOf(() => simulate(src, { pres: ["Go"] }))).message, /^The simulator has no option "pres" — did you mean "press"\? It takes: set, start, press, /);
  assert.match((await errorOf(() => simulate(src, { trace: true }))).message, /^The simulator has no option "trace"\. It takes: /);
  assert.match((await errorOf(() => new GkcSim(src, { Seed: 3 }))).message, /no option "Seed" — did you mean "seed"\?/);
  assert.equal(simulate(src, { press: "Go", seed: 3, player: { team: 2 } }).warnings.length, 1);
});
