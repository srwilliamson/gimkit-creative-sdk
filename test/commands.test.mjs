/**
 * The .gkc command language (src/commands.mjs): one line of text → one action.
 *
 * Ported from the old single-file suite. Changed on purpose since then: device types and
 * their options come from the catalog captured from the live editor, layout lines are
 * parsed strictly, "#" starts a comment like "//" does, and text options keep their words.
 */
import fs from "fs";
import { group, test, assert, fromRoot } from "./harness.mjs";
import { parseScript, parseCommand, parseProgram, normalizeDeviceType, DEVICE_TYPES, allDevices, findDevice, findOptions } from "../src/index.mjs";

// ------------------------------------------------------------------ the basic commands
group("commands: the command language");

test("place with quoted name and grid position", () => {
  const a = parseCommand('place trigger "Forward Pass" at r6c0');
  assert.equal(a.kind, "place");
  assert.equal(a.deviceType, "Trigger");
  assert.equal(a.name, "Forward Pass");
  assert.equal(a.at, "r6c0");
});

test("place with bare name and x,y", () => {
  const a = parseCommand("place property input1 at 400,300");
  assert.equal(a.deviceType, "Property");
  assert.equal(a.name, "input1");
  assert.equal(a.at, "400,300");
});

test("property with negative value, no position", () => {
  const a = parseCommand("property weight1-1 = -80");
  assert.equal(a.kind, "property");
  assert.equal(a.name, "weight1-1");
  assert.equal(a.default, -80);
  assert.equal(a.propertyType, "Number");
  assert.equal(a.at, null);
});

test("property text value infers Text type", () => {
  const a = parseCommand('property title = "hello" at r0c0');
  assert.equal(a.propertyType, "Text");
  assert.equal(a.default, "hello");
});

test("button transmits / trigger receives", () => {
  const b = parseCommand('button "Run NN" transmits nn-forward at r7c2');
  assert.deepEqual([b.kind, b.name, b.channel, b.at], ["button", "Run NN", "nn-forward", "r7c2"]);
  const t = parseCommand('trigger "Forward Pass" receives nn-forward');
  assert.deepEqual([t.kind, t.name, t.channel, t.at], ["trigger", "Forward Pass", "nn-forward", null]);
});

test("blocks one-liner and block form", () => {
  const one = parseCommand('blocks "Set input1=1": property input1 = 1');
  assert.equal(one.kind, "blocks");
  assert.equal(one.name, "Set input1=1");
  assert.equal(parseProgram(one.program).statements.length, 1);
  const multi = parseCommand('blocks "FP" at r6c0 {\n set A = {input1}\n property output1 = A\n}');
  assert.equal(multi.at, "r6c0");
  assert.equal(parseProgram(multi.program).statements.length, 2);
});

test("misc: wait / click / press / screenshot / layout", () => {
  assert.deepEqual(parseCommand("wait 2s"), { kind: "wait", ms: 2000 });
  assert.deepEqual(parseCommand("click 10,20"), { kind: "click", x: 10, y: 20 });
  assert.deepEqual(parseCommand("press E"), { kind: "press", key: "e" });
  assert.equal(parseCommand("screenshot done").name, "done");
  const l = parseCommand("layout origin 72,72 gap 95,68");
  assert.deepEqual([l.originX, l.originY, l.gapX, l.gapY], [72, 72, 95, 68]);
});

test("unknown command throws a helpful error", () => {
  assert.throws(() => parseCommand("frobnicate the map"), /Unknown command/);
});

test("wait accepts decimals in seconds and rejects fractional milliseconds", () => {
  assert.equal(parseCommand("wait 1.5s").ms, 1500);
  assert.equal(parseCommand("wait 500ms").ms, 500);
  assert.equal(parseCommand("wait 2 seconds").ms, 2000);
  assert.throws(() => parseCommand("wait 0.5"), /milliseconds must be whole/);
  assert.throws(() => parseCommand("wait forever"), /wait 1.5s/);
});

test("press maps friendly key names onto Playwright names", () => {
  assert.equal(parseCommand("press ctrl+z").key, "Control+z");
  assert.equal(parseCommand("press esc").key, "Escape");
});

test("wires, removing, option blocks and map positions (commands the direct driver added)", () => {
  assert.deepEqual(parseCommand('wire "Run" -> "Gate"'), { kind: "wire", from: "Run", to: "Gate" });
  assert.deepEqual(parseCommand('wire "Run" "Button pressed" -> "Gate" "Deactivate trigger"'), { kind: "wire", from: "Run", to: "Gate", fromConnection: "Button pressed", toConnection: "Deactivate trigger" });
  assert.deepEqual(parseCommand('unwire "Run" -> "Gate"'), { kind: "unwire", from: "Run", to: "Gate" });
  assert.throws(() => parseCommand('wire "Run" "Gate"'), /expected: wire "From Device"/);
  assert.deepEqual(parseCommand('remove "Old Trigger"'), { kind: "remove", name: "Old Trigger", at: null });
  assert.equal(parseCommand("remove at r0c0").at, "r0c0");
  const several = parseCommand('options "Gate" { Trigger Delay = 2; Max Triggers = 1 }');
  assert.deepEqual([several.kind, several.name, { ...several.changes }], ["option", "Gate", { "Trigger Delay": 2, "Max Triggers": 1 }]);
  const placed = parseCommand('place lifecycle "Start" at r0c1 {\n  Event = Game Starts\n  "When event occurs, transmit on" = start\n}');
  assert.deepEqual([placed.deviceType, placed.name, placed.at], ["Lifecycle", "Start", "r0c1"]);
  assert.deepEqual({ ...placed.options }, { Event: "Game Starts", "When event occurs, transmit on": "start" });
  assert.equal(parseCommand('place trigger "Far" at world 16000,16000').at, "world 16000,16000");
});

// ------------------------------------------------------------------ names, quotes, positions
group("commands: names, quotes and positions");

test("multi-word device types without a name (item granter, wire repeater)", () => {
  const a = parseCommand("place item granter at r0c0");
  assert.equal(a.deviceType, "Item Granter");
  assert.equal(a.name, undefined);
  const b = parseCommand('place wire repeater "WR" at r0c1');
  assert.deepEqual([b.deviceType, b.name], ["Wire Repeater", "WR"]);
});

test("unquoted multi-word device names are rejected with the quoted form suggested", () => {
  assert.throws(() => parseCommand("place trigger Forward Pass at r0c0"), /must be quoted.*"Forward Pass"/);
  assert.throws(() => parseCommand("property player score = 0 at r0c0"), /must be quoted/);
});

test('a text containing " at " keeps its content intact', () => {
  assert.equal(parseCommand('place text "Look at me" at r0c0').name, "Look at me");
  assert.equal(parseCommand('text "Meet at 5" at r0c0').text, "Meet at 5");
});

test("braces inside quotes do not open a blocks body", () => {
  const actions = parseScript('text "a { b" at r0c0\nplace trigger "T" at r1c0\ntext "c } d" at r2c0');
  assert.deepEqual(actions.map((a) => a.kind), ["text", "place", "text"]);
  assert.equal(actions[0].text, "a { b");
});

test("property defaults beyond 2^53 carry a warning; text with size and at keeps content", () => {
  assert.match(parseCommand("property p = 9007199254740993").warning, /beyond the exact integer range/);
  assert.equal(parseCommand("property p = 5").warning, undefined);
  const t = parseCommand('text "net_output → check at the Property" size 20 at r9c1');
  assert.equal(t.text, "net_output → check at the Property");
  assert.equal(t.at, "r9c1");
});

// ------------------------------------------------------------------ device types
group("commands: device types");

test("device type normalization", () => {
  assert.equal(normalizeDeviceType("trigger"), "Trigger");
  assert.equal(normalizeDeviceType("item granter"), "Item Granter");
  assert.equal(normalizeDeviceType("Zone"), "Zone");
  assert.equal(normalizeDeviceType("mystery thing"), "Mystery Thing");
});

test("device types: quoted, unknown multi-word with quoted name, unnamed multi-word, full Gimkit list", () => {
  assert.deepEqual(parseCommand('place "Damage Boost" "DB" at r0c0'), { kind: "place", deviceType: "Damage Boost", name: "DB", at: "r0c0", quotedType: true });
  assert.equal(parseCommand('place damage boost "DB" at r0c0').name, "DB");
  assert.equal(parseCommand("place damage boost at r0c0").deviceType, "Damage Boost");
  assert.equal(parseCommand('place "Some Future Device" "X" at r0c0').deviceType, "Some Future Device");
  const unknown = parseCommand("place mystery gadget at r0c0");
  assert.equal(unknown.deviceType, "Mystery Gadget");
  assert.equal(unknown.unknownType, true);
  // The list is Gimkit's own now (the catalog captured from the live editor), not a
  // hand-written one: the old list's "Voting" and "Queue" are not Gimkit devices.
  const names = allDevices().map((d) => d.name);
  assert.ok(names.length >= 100, `the catalog lists ${names.length} devices`);
  for (const t of names) {
    assert.equal(parseCommand(`place ${t.toLowerCase()} "X" at r0c0`).deviceType, t, t);
    assert.equal(parseCommand(`place ${t.toLowerCase()} at r0c0`).unknownType, undefined, t);
    assert.equal(DEVICE_TYPES[t.toLowerCase()], t);
  }
  for (const t of ["Knockout Manager", "Speed Modifier", "Health Granter", "Inventory Item Manager", "Item Spawner", "Camera Point", "Crafting Table", "Crafting Recipe", "Damager", "End of Game Widget", "Flag", "Flag Capture Zone", "Image", "Laser Beam Manager", "Movement Meter", "Player Appearance Modifier", "Respawn", "Starting Inventory", "Team Settings", "Team Switcher", "Waypoint", "XP Granter", "Checkpoint", "Ball", "Ball Capture Zone", "Dialogue"]) {
    assert.ok(names.includes(t), `${t} is a Gimkit device`);
  }
  assert.equal(normalizeDeviceType("ko manager"), "Knockout Manager");
  assert.equal(normalizeDeviceType("end game widget"), "End of Game Widget");
  // Gimkit calls it "Cosmos Modifier"; the old spelling still finds it.
  assert.equal(normalizeDeviceType("cosmetic modifier"), "Cosmos Modifier");
});

// ------------------------------------------------------------------ properties
group("commands: properties");

test("property defaults must be integers; type/scope validated and consistent", () => {
  assert.throws(() => parseCommand("property w = 0.82 at r0c0"), /not an integer.*82/);
  assert.throws(() => parseCommand("property t = 5 type Text at r0c0"), /is Number but type Text/);
  assert.throws(() => parseCommand("property t = 5 scope everyone at r0c0"), /Unknown property scope/);
  assert.throws(() => parseCommand("property t = 5 type Fancy at r0c0"), /Unknown property type/);
  const a = parseCommand('property t = "hi" type text scope Player at r0c0');
  assert.deepEqual([a.propertyType, a.scope], ["Text", "player"]);
  const b = parseCommand("property flag = true at r0c0");
  assert.deepEqual([b.propertyType, b.default], ["True/False", true]);
});

test("property with an expression hints at blocks", () => {
  assert.throws(() => parseCommand("property x = {a} + 1 at r0c0"), /use blocks/);
});

test('a quoted default stays text, whatever the word ("No", "5", "true")', () => {
  for (const word of ["No", "5", "true"]) {
    const a = parseCommand(`property answer = "${word}"`);
    assert.deepEqual([a.propertyType, a.default], ["Text", word]);
  }
});

// ------------------------------------------------------------------ options
group("commands: options");

test("trigger / button / text options with dedicated syntax", () => {
  const t = parseCommand('trigger "Step" receives go hidden delay 2 max 1 at r0c0');
  assert.deepEqual(t.options.map((o) => [o.key, o.value, o.kind]), [["hidden", "No", "select"], ["delay", 2, "number"], ["max", 1, "number"]]);
  assert.equal(t.channel, "go");
  const b = parseCommand('button "B" transmits go message "Press me"');
  assert.deepEqual(b.options.map((o) => [o.key, o.value]), [["message", "Press me"]]);
  const x = parseCommand('text "Hi there" size 32 at r0c0');
  assert.equal(x.text, "Hi there");
  assert.deepEqual(x.options.map((o) => [o.key, o.value]), [["size", 32]]);
  assert.throws(() => parseCommand('trigger "T" receives go bounce 3'), /Unknown trigger option "bounce".*allowed: hidden/);
  assert.throws(() => parseCommand('trigger "T" receives go delay soon'), /needs a number/);
  assert.equal(parseCommand('trigger "T" receives go').options, undefined);
});

test("every option with dedicated syntax is a real option of that device", () => {
  // The old test checked the shape of a hand-written table. What matters is that each
  // short word ends up on an option Gimkit has, under the label the editor shows.
  const written = {
    trigger: parseCommand('trigger "T" receives go hidden delay 2 max 1 transmits done').options,
    button: parseCommand('button "B" transmits go message "Hi" hidden').options,
    text: parseCommand('text "Hi" size 32 color #ff0000').options,
  };
  for (const [type, options] of Object.entries(written)) {
    for (const o of options) {
      const hits = findOptions(findDevice(type), o.option);
      assert.equal(hits.length, 1, `${type} "${o.key}" → option ${o.option}`);
      assert.equal(hits[0].label, o.display, `${type} "${o.key}"`);
    }
  }
});

test('a trigger "receives" the channel that triggers it and "transmits" the one it sends', () => {
  const t = parseCommand('trigger "Step" receives go transmits done');
  assert.equal(t.channel, "go");
  assert.deepEqual(t.options.map((o) => [o.key, o.display, o.value]), [["transmits", "When triggered, transmit on", "done"]]);
});

test("text options keep the words as written: No stays the text No, 5 the text 5", () => {
  // yes/no/on/off used to become true/false and a number-looking word a number,
  // even for options that hold text.
  assert.equal(parseCommand('button "B" transmits go message No').options[0].value, "No");
  assert.equal(parseCommand('button "B" transmits go message 5').options[0].value, "5");
  assert.equal(parseCommand('text "Hi" color #ff0000 at r0c0').options[0].value, "#ff0000");
});

test('generic option "Device" "Label" = value', () => {
  // `raw` is new: the words as written, so an option that holds text gets them unchanged.
  assert.deepEqual(parseCommand('option "Forward Pass" "Trigger Delay" = 2'), { kind: "option", name: "Forward Pass", label: "Trigger Delay", value: 2, raw: { "Trigger Delay": "2" }, at: null });
  assert.deepEqual(parseCommand('option "Forward Pass" "Visible In-Game" = no at r1c0').value, false);
  assert.equal(parseCommand('option "B" "Button Message" = "Go now"').value, "Go now");
  assert.deepEqual(parseCommand('option "B" "Button Message" = No').raw, { "Button Message": "No" });
  assert.throws(() => parseCommand('option "B" Message = 1'), /expected: option "Device Name" "Sidebar Label" = value/);
});

// ------------------------------------------------------------------ blocks command
group("commands: the blocks command");

test("blocks: replace by default, append keyword, name containing 'clear' is not a flag", () => {
  assert.equal(parseCommand('blocks "Clear Score": property s = 0').clear, true);
  assert.equal(parseCommand('blocks "T" append { property s = 0 }').clear, false);
  assert.equal(parseCommand('blocks "T" at r1c1 append: property s = 0').clear, false);
  assert.equal(parseCommand('blocks "T" replace { property s = 0 }').clear, true);
});

test("blocks programs are parsed eagerly so a typo fails before anything is sent", () => {
  assert.throws(() => parseCommand('blocks "T": frobnicate x'), /blocks "T": Cannot parse block statement/);
  assert.throws(() => parseCommand('blocks "T" { }'), /empty program/);
  const ok = parseCommand('blocks "T": property s = 1');
  assert.equal(ok.ast.statements.length, 1);
  assert.deepEqual(ok.warnings, []);
});

test("blocks header: on <channel>, when triggered, append, at with spaces, one-liner with {prop}", () => {
  const a = parseCommand('blocks "R" on nn-done { text = "a" + {x} }');
  assert.deepEqual(a.event, { kind: "channel", channel: "nn-done" });
  assert.equal(a.clear, true);
  const b = parseCommand('blocks "R" when triggered append: set A = {in}');
  assert.deepEqual(b.event, { kind: "triggered" });
  assert.equal(b.clear, false);
  assert.deepEqual(b.ast.statements[0].expr, ["prop", "in"]);
  const c = parseCommand('blocks "R" at 100, 200 when receiving on channel "my ch" { set A = 1 }');
  assert.equal(c.at, "100,200");
  assert.deepEqual(c.event, { kind: "channel", channel: "my ch" });
  const d = parseCommand('blocks "Z" when "Player Enters Zone" { set A = 1 }');
  assert.deepEqual(d.event, { kind: "custom", label: "Player Enters Zone" });
  assert.equal(parseCommand('blocks "R" { set A = 1 }').event, undefined);
  assert.throws(() => parseCommand('blocks "R" sideways { set A = 1 }'), /unexpected "sideways"/);
  assert.throws(() => parseCommand('blocks "R" on { set A = 1 }'), /"on" needs a channel/);
});

// ------------------------------------------------------------------ layout command
group("commands: the layout command");

test("layout: origin, gap and fit", () => {
  assert.deepEqual(parseCommand("layout origin 10,20"), { kind: "layout", originX: 10, originY: 20 });
  assert.deepEqual(parseCommand("layout gap 80,60"), { kind: "layout", gapX: 80, gapY: 60 });
  assert.deepEqual(parseCommand("layout fit 6x4"), { kind: "layout", fitRows: 6, fitCols: 4 });
  assert.deepEqual(parseCommand("layout fit 6 rows x 4 cols"), { kind: "layout", fitRows: 6, fitCols: 4 });
});

test("layout is parsed strictly: a word it does not know is an error, not skipped", () => {
  // A misspelt part used to be dropped without a word as long as another part parsed.
  assert.throws(() => parseCommand("layout origin 72,72 gpa 95,68"), /did not understand "gpa 95,68"/);
  assert.throws(() => parseCommand("layout banana"), /did not understand "banana".*layout origin X,Y gap X,Y/);
  assert.throws(() => parseCommand("layout origin 10,10 extra"), /did not understand "extra"/);
  // "fit" works out the origin and the gap, so it cannot be mixed with them; an empty grid is nothing.
  assert.throws(() => parseCommand("layout fit 3x3 origin 1,1"), /use it on its own/);
  assert.throws(() => parseCommand("layout fit 0x0"), /at least 1 row and 1 column/);
  assert.throws(() => parseCommand("layout gap 0,5"), /at least 1/);
});

// ------------------------------------------------------------------ whole scripts
group("commands: whole scripts and comments");

test("parseScript reports the line number and rejects an unclosed blocks body", () => {
  assert.throws(() => parseScript('place trigger "T" at r0c0\n\nproperty w = 0.5 at r1c0'), /Error: Line 3:/);
  assert.throws(() => parseScript('blocks "T" {\n set A = 1\n'), /unclosed "\{"/);
});

test("an error inside a blocks body names the line of that statement in the file", () => {
  const script = 'place trigger "T" at r0c0\nblocks "T" {\n  set A = 1\n  frobnicate x\n}';
  assert.throws(() => parseScript(script), /Line 4: blocks "T": Cannot parse block statement starting with "frobnicate"/);
});

test("// inside a quoted string is not a comment", () => {
  const [a] = parseScript('text "see http://x.y/z" at r0c0');
  assert.equal(a.text, "see http://x.y/z");
});

test("# and // start a comment at the start of a line or after a space", () => {
  const actions = parseScript('# a title\n   // indented\nplace trigger "T" at r0c0 # the trigger\nplace button "B" at r0c1 // the button\n');
  assert.deepEqual(actions.map((a) => [a.kind, a.name, a.at, a.line]), [["place", "T", "r0c0", 3], ["place", "B", "r0c1", 4]]);
});

test("#ff0000, https://… and anything inside quotes or a {property} name are not comments", () => {
  const [colour] = parseScript('text "Hi" color #ff0000 at r0c0');
  assert.deepEqual([colour.options[0].value, colour.at], ["#ff0000", "r0c0"]);
  assert.equal(parseScript('text "see https://x.y/z" at r0c0')[0].text, "see https://x.y/z");
  assert.equal(parseScript('text "Room #1 // east" at r0c0')[0].text, "Room #1 // east");
  const [, code] = parseScript('place trigger "T" at r0c0\nblocks "T": property {score #1} = {score #1} + 1 # count');
  assert.deepEqual(code.ast.statements[0], { op: "setProp", prop: "score #1", expr: ["+", ["prop", "score #1"], ["num", 1]] });
});

test("a brace inside a comment does not open or close a blocks body", () => {
  const actions = parseScript('blocks "T" {\n  set A = 1 # not a } brace\n  set B = 2 // nor { this\n}\nplace trigger "T" at r0c0');
  assert.deepEqual(actions.map((a) => a.kind), ["blocks", "place"]);
  assert.equal(actions[0].ast.statements.length, 2);
});

test("parseScript keeps multi-line blocks together and skips comments", () => {
  const actions = parseScript(fs.readFileSync(fromRoot("examples/xor-nn.gkc"), "utf8"));
  const kinds = actions.reduce((m, a) => ((m[a.kind] = (m[a.kind] || 0) + 1), m), {});
  assert.equal(kinds.place, 27);
  assert.equal(kinds.text, 3);
  assert.equal(kinds.property, 14);
  assert.equal(kinds.button, 5);
  assert.equal(kinds.trigger, 5);
  assert.equal(kinds.blocks, 6);
  assert.equal(kinds.layout, 1);
  const display = actions.find((a) => a.kind === "blocks" && a.event);
  assert.deepEqual(display.event, { kind: "channel", channel: "nn-done" });
});
