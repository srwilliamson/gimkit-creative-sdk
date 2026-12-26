/**
 * Property types for block code (src/proptypes.mjs): one rule for the parser's block count,
 * the check, the driver, the simulator and JSON maps.
 *
 * Found by an independent review: a type once said by a `property` line was kept after the
 * property was removed or retyped; a type said by `place property { Property Type = … }` or
 * held by the map was not counted; the simulator typed block code by another rule than the
 * build. Everything here runs offline, against the stand-in editor.
 */
import { group, test, assert, errorOf } from "./harness.mjs";
import { GkcMap, GkcRunner, parseScript, parseCommand, validateSpec } from "../src/index.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { FakeBridge } from "../src/direct/fake.mjs";
import { newPropTypeState, stepPropTypes, declaredPropTypes, resolvePropTypes } from "../src/proptypes.mjs";

const rehearse = () => GkcMap.rehearse({ verbose: false });
const session = (bridge) => new GkcMap(new GkcRunner({ editor: new DirectEditor(bridge, { timeoutMs: 1500, pollMs: 1 }), rehearsal: true, verbose: false }));
const script = (...lines) => lines.join("\n");
const show = (x) => JSON.stringify(x, null, 1);
const has = (list, ...parts) => list.some((m) => parts.every((p) => (p instanceof RegExp ? p.test(m) : m.includes(p))));
/** The block types of the one block code on the device called `name`, outermost first. */
async function builtOn(map, name) {
  const d = (await map.editor.devices()).find((x) => x.name === name);
  const grids = await map.editor.grids(d.id);
  return grids.map((g) => [...String(g.json).matchAll(/"type":"([A-Za-z0-9_]+)"/g)].map((m) => m[1]));
}
const types = (actions, onMap) => Object.fromEntries(resolvePropTypes(declaredPropTypes(typeof actions === "string" ? parseScript(actions) : actions), onMap));
const times = (n, line) => Array.from({ length: n }, () => line).join("\n");

// ------------------------------------------------------------------ the rule itself
group("property types: the rule");

test("every way a script says a type counts, and a later line overrides an earlier one", () => {
  assert.deepEqual(types("property n = 5 at r0c0"), { n: "Number" });
  assert.deepEqual(types('property t = "x" at r0c0'), { t: "Text" });
  assert.deepEqual(types('place property "n" at r0c0 { Property Type = Number }'), { n: "Number" });
  assert.deepEqual(types('place property "P" at r0c0 { Property Name = score; Property Type = True/False }'), { score: "True/False" });
  assert.deepEqual(types('place property "n" at r0c0 { valueType = number }'), { n: "Number" }, "the option's key works as its label does");
  assert.deepEqual(types(script("property n = 5 at r0c0", 'options "n" { Property Type = Text }')), { n: "Text" });
  assert.deepEqual(types(script("property n = 5 at r0c0", 'option "n" "Property Type" = Text')), { n: "Text" });
  assert.deepEqual(types(script('options "n" { Property Type = Text }', "property n = 5 at r0c0")), { n: "Number" }, "the later line wins");
});

test("a new Property placed without a type is Text, as Gimkit starts one; a place line for a property the script has keeps its type", () => {
  assert.deepEqual(types('place property "n" at r0c0'), { n: "Text" });
  assert.deepEqual(types('place property "n" at r0c0 { Default Value = 5 }'), { n: "Text" });
  assert.deepEqual(types(script("property n = 5 at r0c0", 'place property "n" at r0c0')), { n: "Number" });
  // …and where the map already holds it, the map decides
  assert.deepEqual(types('place property "n" at r0c0', new Map([["n", "Number"]])), { n: "Number" });
});

test("a removed property has no known type until it is placed again; a renamed one takes its type along", () => {
  assert.deepEqual(types(script("property n = 5 at r0c0", 'remove "n"')), {});
  assert.deepEqual(types(script("property n = 5 at r0c0", 'remove "n"'), new Map([["n", "Number"]])), {}, "not even the map's type: it is being removed");
  assert.deepEqual(types(script("property n = 5 at r0c0", 'remove "n"', 'place property "n" at r0c0')), { n: "Text" });
  assert.deepEqual(types(script("property n = 5 at r0c0", 'remove "n"', 'property n = "a" at r0c0')), { n: "Text" });
  assert.deepEqual(types(script('place property "P" at r0c0 { Property Name = a; Property Type = Number }', 'options "P" { Property Name = b }')), { b: "Number" });
});

test("where the script says nothing the map decides; what the script says goes over it", () => {
  const onMap = new Map([["score", "Number"], ["title", "Text"]]);
  assert.deepEqual(types('place trigger "T" at r0c0', onMap), { score: "Number", title: "Text" });
  assert.deepEqual(types('property score = "x" at r0c0', onMap), { score: "Text", title: "Text" });
  // an options line for a property that only the map holds is understood when the map's devices are given
  const state = declaredPropTypes(parseScript('options "score" { Property Type = Text }'), { devices: [["score", "score"]] });
  assert.deepEqual(Object.fromEntries(resolvePropTypes(state, onMap)), { score: "Text", title: "Text" });
});

test("one command at a time: the same steps, taken as the commands come; other commands change nothing", () => {
  const state = newPropTypeState();
  stepPropTypes(state, parseCommand("property n = 5 at r0c0"));
  stepPropTypes(state, parseCommand('place trigger "T" at r0c1'));
  stepPropTypes(state, parseCommand('wire "A" -> "B"'));
  stepPropTypes(state, null);
  assert.deepEqual(Object.fromEntries(resolvePropTypes(state)), { n: "Number" });
  stepPropTypes(state, parseCommand('remove "n"'));
  assert.deepEqual(Object.fromEntries(resolvePropTypes(state)), {});
  stepPropTypes(state, parseCommand('remove "n"'));
  stepPropTypes(state, parseCommand('place property "n" at r0c0'));
  assert.deepEqual(Object.fromEntries(resolvePropTypes(state)), { n: "Text" });
});

// ------------------------------------------------------------------ built code follows it
group("property types: what is built");

test("a property removed and placed again as Text: number({n}) is built with its conversion, and the simulator agrees", async () => {
  const src = script("property n = 5 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'remove "n"', 'place property "n" at r0c0 { defaultValueText = 5 }', 'blocks "T" { property out = number({n}) + 1 }');
  const map = rehearse();
  assert.deepEqual((await map.check(src)).errors, []);
  assert.equal((await map.run(src)).failed.length, 0);
  const [built] = await builtOn(map, "T");
  assert.equal(built.filter((t) => t === "math_arithmetic").length, 2, `"5" * 1 + 1: two arithmetic blocks — ${built.join(" > ")}`);
  const sim = GkcMap.simulate(src, { trigger: ["T"] });
  assert.equal(sim.get("out"), 6);
});

test("retyped by an options line, with no remove: the same", async () => {
  const src = script("property n = 5 at r0c0", "property out = 0 at r0c3", 'place trigger "T" at r0c1', 'options "n" { Property Type = Text; Default Value = 5 }', 'blocks "T" { property out = number({n}) + 1 }');
  const map = rehearse();
  assert.equal((await map.run(src)).failed.length, 0);
  assert.equal((await builtOn(map, "T"))[0].filter((t) => t === "math_arithmetic").length, 2);
});

test("one command at a time: after remove and place the session does not remember the old type", async () => {
  const map = rehearse();
  for (const line of ["property n = 5 at r0c0", 'place trigger "T" at r0c1', 'remove "n"', 'place property "n" at r0c0']) assert.equal((await map.do(line)).ok, true, line);
  assert.deepEqual(Object.fromEntries(await map.knownPropTypes()), { n: "Text" });
  const text = await map.do('blocks "T" { property n = "hello" }');
  assert.equal(text.ok, true, text.detail);
  const num = await map.do('blocks "T" { set A = number({n}) + 1 }');
  assert.equal(num.ok, true, num.detail);
  assert.equal((await builtOn(map, "T"))[0].filter((t) => t === "math_arithmetic").length, 2);
});

test("a Number property placed AFTER the block code that reads it: the build and the simulator agree (len gets its create-text-with)", async () => {
  const src = script("property out = 0 at r0c2", 'place trigger "T" at r0c1', 'blocks "T" { property out = len({n}) }', 'place property "n" at r0c0 { Property Type = Number; defaultValueNumber = 12345 }');
  const map = rehearse();
  const checked = await map.check(src);
  assert.deepEqual(checked.errors, []);
  assert.equal((await map.run(src)).failed.length, 0);
  assert.ok((await builtOn(map, "T"))[0].includes("text_join"), "the built code makes the number text first");
  const sim = GkcMap.simulate(src, { trigger: ["T"] });
  assert.equal(sim.get("out"), 5);
  assert.deepEqual(sim.warnings, []);
  // the other way round: a property that is Text when the script is done gets none, in both
  const text = script("property out = 0 at r0c2", 'place trigger "T" at r0c1', 'blocks "T" { property out = len({n}) }', 'place property "n" at r0c0 { Property Type = Text; Default Value = hello }');
  const map2 = rehearse();
  await map2.run(text);
  assert.ok(!(await builtOn(map2, "T"))[0].includes("text_join"));
  assert.equal(GkcMap.simulate(text, { trigger: ["T"] }).get("out"), 5);
});

// ------------------------------------------------------------------ the 75-block count
group("property types: the block count");

const LEN18 = `${times(18, "  set A = len({n})")}\n  set Z = round(1)`; // 75 blocks untyped, 93 with n a Number
const NUM14 = `${times(14, "  set A = number({n})")}\n${times(3, "  set X = 1")}`; // 76 blocks untyped, 48 with n a Number

test("a Number property declared by a place line counts like one declared by a property line", async () => {
  const place = 'place property "n" at r0c0 { Property Type = Number }';
  const over = script(place, 'place trigger "T" at r0c1', `blocks "T" {\n${LEN18}\n}`, 'place trigger "After" at r0c2');
  assert.match((await errorOf(() => parseScript(over))).message, /^Line 3: blocks "T": Program needs 93 blocks/);
  const fits = script(place, 'place trigger "T" at r0c1', `blocks "T" {\n${NUM14}\n}`);
  const map = rehearse();
  assert.deepEqual((await map.check(fits)).errors, []);
  const report = await map.run(fits);
  assert.equal(report.failed.length, 0, show(report.failed));
  assert.equal((await builtOn(map, "T"))[0].length, 48);
});

test("a property the MAP holds counts too: the check refuses 93 blocks before anything runs, and builds the 48", async () => {
  const bridge = new FakeBridge();
  assert.equal((await session(bridge).run('place property "n" at r0c0 { Property Type = Number }')).failed.length, 0);
  // too many once n is known to be a Number: found by the check, nothing is built
  const over = script('place trigger "T" at r0c1', `blocks "T" {\n${LEN18}\n}`, 'place trigger "After" at r0c2');
  const second = session(bridge);
  const checked = await second.check(over);
  assert.ok(has(checked.errors, 'blocks "T"', "Program needs 93 blocks"), show(checked.errors));
  const sent = bridge.log.length;
  const refused = await second.run(over);
  assert.ok(refused.failed.length > 0);
  assert.equal(bridge.log.length, sent, "the run stops at the check: no trigger is placed around a block code that cannot be built");
  // few enough once n is known to be a Number: not refused by the parser, built as 48
  const fits = script('place trigger "U" at r1c1', `blocks "U" {\n${NUM14}\n}`);
  const third = session(bridge);
  assert.deepEqual((await third.check(fits)).errors, []);
  assert.equal((await third.run(fits)).failed.length, 0);
  assert.equal((await builtOn(third, "U"))[0].length, 48);
});

test("with no declaration anywhere the parser leaves the count to the check, which refuses what does not fit", async () => {
  const src = script('place trigger "T" at r0c1', `blocks "T" {\n${NUM14}\n}`);
  assert.doesNotThrow(() => parseScript(src));
  const { errors } = await GkcMap.dryRun({ verbose: false }).check(src);
  assert.ok(has(errors, 'blocks "T"', "Program needs 76 blocks"), show(errors));
  // …and a program that is too long whatever the types is still refused where it is read
  assert.match((await errorOf(() => parseScript(script('place trigger "T" at r0c1', `blocks "T" {\n${times(40, "  set A = 1")}\n}`)))).message, /Program needs 80 blocks/);
});

test("one command at a time: a line is counted with what the commands before it said and what the map holds", async () => {
  const map = rehearse();
  for (const line of ['place property "n" at r0c0 { Property Type = Number }', 'place trigger "T" at r0c1']) assert.equal((await map.do(line)).ok, true, line);
  // parsed the way the REPL and gkc do parse it: a line on its own, then run
  const [action] = parseScript(`blocks "T" {\n${NUM14}\n}`);
  const r = await map.act(action);
  assert.equal(r.ok, true, r.detail);
  assert.match(String(r.detail), /48 blocks/);
});

test("a JSON map: a property declared by a line of the then-list counts for the lines after it", () => {
  const body = `${Array.from({ length: 36 }, () => "set A = 1").join("; ")}; set B = number({p})`;
  const spec = { devices: [{ type: "button", name: "Go", at: "r0c2", transmits: "go" }, { type: "trigger", name: "T", at: "r0c1", receives: "go" }], then: ["property p = 0 at r0c0", `blocks "T" { ${body} }`] };
  assert.deepEqual(validateSpec(spec), []);
  // a Text property does not make it fit
  assert.ok(has(validateSpec({ ...spec, then: ['property p = "x" at r0c0', `blocks "T" { ${body} }`] }), "then[1]", "Program needs 77 blocks"));
});

test("the plan announces the blocks the run builds", async () => {
  const src = script("property n = 5 at r0c0", 'place trigger "T" at r0c1', 'blocks "T" {', "  set A = len({n})", "  set C = charat({n}, 1)", "}", 'place trigger "U" at r0c2', 'blocks "U" {', "  set B = number({n}) + 1", "}");
  const plan = GkcMap.dryRun({ verbose: false });
  await plan.run(src);
  const steps = plan.runner.results.flatMap((r) => r.steps || []).join("\n");
  assert.match(steps, /SET_CODE_GRID_JSON \(11 blocks/);
  assert.match(steps, /SET_CODE_GRID_JSON \(5 blocks/);
  const clicks = GkcMap.dryRun({ verbose: false, mode: "ui" });
  await clicks.run(src);
  const clickSteps = clicks.runner.results.flatMap((r) => r.steps || []).join("\n");
  assert.match(clickSteps, /2 statements → 11 blocks/);
  assert.match(clickSteps, /1 statements → 5 blocks/);
  const map = rehearse();
  await map.run(src);
  assert.deepEqual([(await builtOn(map, "T"))[0].length, (await builtOn(map, "U"))[0].length], [11, 5]);
});
