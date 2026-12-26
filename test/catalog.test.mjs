/**
 * The device catalog (src/catalog.mjs + src/data/catalog.json): looking devices and options
 * up by the words a person writes, turning written values into the values Gimkit stores,
 * and the limits the planner relies on.
 *
 * Everything here is offline. Expected values come from the catalog file itself and from
 * what was measured in the real editor (step rounding, literal text, wire connections).
 */
import fs from "fs";
import { group, test, assert } from "./harness.mjs";
import {
  CATALOG_FILE,
  loadCatalog,
  norm,
  closest,
  allDevices,
  findDevice,
  suggestDevices,
  deviceTypeWords,
  requireDevice,
  deviceMemory,
  deviceMax,
  defaultOptions,
  optionHidden,
  findOptions,
  requireOption,
  coerceOptionValue as coerceAsThisAccount,
  accountRoleLevel,
  setAccountRoleLevel,
  describeOption,
  displayOptionValue,
  channelDirection,
  optionsOfKind,
  findEvent,
  defaultEvent,
  findWire,
  blockSpec,
  findBlockType,
  blockAllowed,
  devicesWithBlock,
  findItem,
  findTerrain,
} from "../src/catalog.mjs";

const catalog = loadCatalog();

// These tests check Gimkit's tables themselves, so values are stored the way Gimkit's own staff
// could (role level 90). What an ordinary account may change is a separate rule.
function coerceOptionValue(...args) {
  const before = accountRoleLevel();
  setAccountRoleLevel(90);
  try {
    return coerceAsThisAccount(...args);
  } finally {
    setAccountRoleLevel(before);
  }
}

/** A device that must exist (a typo in a test should fail loudly, not pass on null). */
function dev(name) {
  const d = findDevice(name);
  assert.ok(d, `test setup: no device called "${name}"`);
  return d;
}

/** Store `value` in a device option, the way a script line "Label = value" would. */
function store(deviceName, label, value) {
  const d = dev(deviceName);
  return coerceOptionValue(d, requireOption(d, label), value);
}

/** The message of the error that storing `value` gives. */
function refusal(deviceName, label, value) {
  try {
    store(deviceName, label, value);
  } catch (err) {
    return err.message;
  }
  assert.fail(`${deviceName} "${label}" accepted ${JSON.stringify(value)}, expected an error`);
}

/** Every [device, option] pair in the catalog. */
function everyOption() {
  const out = [];
  for (const d of allDevices()) for (const o of d.options) out.push([d, o]);
  return out;
}

// ---------------------------------------------------------------- the data file
group("catalog: the data file");

test("the catalog file exists and loads once", () => {
  assert.ok(fs.existsSync(CATALOG_FILE), `${CATALOG_FILE} is missing`);
  assert.equal(loadCatalog(), catalog, "loadCatalog() should hand back the same object every time");
  assert.equal(catalog.version, 1);
});

test("it holds 100 devices, 129 block types and 1,071 options", () => {
  assert.equal(allDevices().length, 100);
  assert.equal(Object.keys(catalog.blocks).length, 129);
  assert.equal(everyOption().length, 1071);
});

test("the limits Gimkit enforces are the measured ones", () => {
  assert.equal(catalog.limits.blocksPerCodeGrid, 75);
  assert.equal(catalog.limits.codeGridsPerDevice, 6);
  assert.equal(catalog.limits.deviceMaxOnMapDefault, 5000);
  assert.equal(catalog.limits.collidingTiles, 2500);
  assert.equal(catalog.maxMemory, 100000);
});

test("the memory costs are the measured ones", () => {
  assert.equal(catalog.costs.wire, 10);
  assert.equal(catalog.costs.codeGrid, 500);
  assert.equal(catalog.costs.deviceInitialDefault, 10);
  assert.equal(catalog.costs.deviceSubsequentDefault, 10);
  assert.equal(catalog.costs.collidingTile, 3);
  assert.equal(catalog.costs.nonCollidingTile, 2);
});

test("device ids and device names are unique", () => {
  const ids = allDevices().map((d) => d.id);
  const names = allDevices().map((d) => norm(d.name));
  assert.equal(new Set(ids).size, ids.length, "two devices share an id");
  assert.equal(new Set(names).size, names.length, "two devices share a name");
});

test("every device has the parts the SDK reads", () => {
  for (const d of allDevices()) {
    assert.equal(typeof d.id, "string", `${d.name}: id`);
    assert.equal(typeof d.name, "string", `${d.id}: name`);
    assert.ok(Array.isArray(d.options), `${d.name}: options`);
    assert.ok(Array.isArray(d.events), `${d.name}: events`);
    assert.ok(Array.isArray(d.blocks), `${d.name}: blocks`);
    assert.ok(d.wires && Array.isArray(d.wires.in) && Array.isArray(d.wires.out), `${d.name}: wires`);
  }
});

test("option keys are unique inside a device (one known Gimkit duplicate)", () => {
  const duplicates = [];
  for (const d of allDevices()) {
    const seen = new Set();
    for (const o of d.options) {
      if (seen.has(o.key)) duplicates.push(`${d.name}/${o.key}`);
      seen.add(o.key);
    }
  }
  // Gimkit's own data lists this key twice (two labels for one setting); anything new is a
  // catalog-build mistake.
  assert.deepEqual(duplicates, ["Zombie Designer/runsFromObstacles"]);
});

test("every option has a known type", () => {
  const known = new Set(["textInput", "select", "numberInput", "color", "itemId", "skinId", "terrainId", "itemsList", "customAssetId"]);
  for (const [d, o] of everyOption()) assert.ok(known.has(o.type), `${d.name} "${o.label}" has type ${o.type}`);
});

test("every select has choices, and its default is one of them", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "select") continue;
    assert.ok(Array.isArray(o.choices) && o.choices.length > 0, `${d.name} "${o.label}" has no choices`);
    if (o.default !== undefined) {
      assert.ok(o.choices.some(([value]) => value === o.default), `${d.name} "${o.label}": default ${JSON.stringify(o.default)} is not a choice`);
    }
  }
});

test("no select lists the same choice label twice", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "select") continue;
    const labels = o.choices.map(([, label]) => String(label).toLowerCase());
    assert.equal(new Set(labels).size, labels.length, `${d.name} "${o.label}" repeats a choice label`);
  }
});

test("number limits make sense (min is never above max)", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "numberInput" || o.min === undefined || o.max === undefined) continue;
    assert.ok(o.min <= o.max, `${d.name} "${o.label}": min ${o.min} > max ${o.max}`);
  }
});

test("a hide rule points at an option of the same device (one known Gimkit slip)", () => {
  const broken = [];
  for (const [d, o] of everyOption()) {
    for (const any of o.hideIf || []) {
      for (const rule of any) if (!d.options.some((x) => x.key === rule.key)) broken.push(`${d.name}/${o.label}`);
    }
  }
  // Gimkit wrote this one rule with key and value swapped; the catalog copies it as it is.
  assert.deepEqual(broken, ["Vending Machine/Cast Shadow"]);
});

test("every block a device lists exists and is marked as a device block", () => {
  for (const d of allDevices()) {
    for (const type of d.blocks) {
      assert.ok(catalog.blocks[type], `${d.name} lists unknown block ${type}`);
      assert.ok(catalog.blocks[type].device, `${type} is listed by ${d.name} but not marked as a device block`);
    }
  }
});

test("every toolbox block exists and says which category it is in", () => {
  const categories = catalog.toolbox.map((c) => c.name);
  assert.deepEqual(categories, ["Essentials", "Logic", "Math", "Text", "Variables"]);
  let count = 0;
  for (const category of catalog.toolbox) {
    for (const type of category.types) {
      count += 1;
      assert.ok(catalog.blocks[type], `toolbox block ${type} is not in the block list`);
      assert.equal(catalog.blocks[type].toolbox, category.name, `${type} should say it is in ${category.name}`);
    }
  }
  assert.equal(count, 34);
});

test("a block is a statement exactly when it has no output", () => {
  for (const [type, spec] of Object.entries(catalog.blocks)) {
    if (/^procedures_def/.test(type)) continue; // function definitions are neither
    assert.equal(spec.statement, spec.out === undefined, `${type}: statement=${spec.statement} but out=${JSON.stringify(spec.out)}`);
  }
});

test("a device with device blocks has somewhere to put them", () => {
  for (const d of allDevices()) {
    if (!d.blocks.length) continue;
    assert.ok(d.events.length > 0 || d.channelBlocks, `${d.name} has device blocks but no block event`);
  }
});

test("wire connections and block events are unique inside a device", () => {
  for (const d of allDevices()) {
    for (const side of ["in", "out"]) {
      const ids = d.wires[side].map((w) => w.id);
      assert.equal(new Set(ids).size, ids.length, `${d.name} repeats a wire ${side} connection`);
    }
    const events = d.events.map((e) => e.type);
    assert.equal(new Set(events).size, events.length, `${d.name} repeats a block event`);
  }
});

// ---------------------------------------------------------------- devices by name
group("catalog: finding a device");

const DEVICE_WORDS = [
  // the exact id and name, any capitals, stray spaces
  ["trigger", "Trigger"],
  ["Trigger", "Trigger"],
  ["TRIGGER", "Trigger"],
  [" trigger ", "Trigger"],
  ["textBillboard", "Text"],
  ["guiDevice", "Game Overlay"],
  ["gameOverlay", "Game Overlay"],
  ["game overlay", "Game Overlay"],
  ["itemGranter", "Item Granter"],
  ["item granter", "Item Granter"],
  ["mapOptions", "Map Options"],
  ["Pop-Up", "Popup"],
  ["pop up", "Popup"],
  // plurals and the word "device"
  ["triggers", "Trigger"],
  ["buttons", "Button"],
  ["counters", "Counter"],
  ["zones", "Zone"],
  ["props", "Prop"],
  ["Trigger Device", "Trigger"],
  // the short words people use
  ["text", "Text"],
  ["label", "Text"],
  ["sign", "Text"],
  ["overlay", "Game Overlay"],
  ["hud", "Game Overlay"],
  ["spawn", "Spawn Pad"],
  ["spawnpad", "Spawn Pad"],
  ["spawn point", "Spawn Pad"],
  ["granter", "Item Granter"],
  ["ko", "Knockout Manager"],
  ["ko manager", "Knockout Manager"],
  ["wire", "Wire Repeater"],
  ["map", "Map Options"],
  ["map settings", "Map Options"],
  ["timer", "Countdown"],
  ["random", "RNG"],
  ["question", "Questioner"],
  ["camera", "Camera View"],
  ["laser", "Laser Beam"],
  ["vending", "Vending Machine"],
  ["popup", "Popup"],
  ["proximity", "Player Proximity"],
  ["speed", "Speed Modifier"],
  // a common misspelling that is accepted on purpose
  ["lifecyle", "Lifecycle"],
  // two different devices with close names stay apart
  ["end of game", "End of Game Widget"],
  ["end game", "End Game"],
  ["prop", "Prop"],
  ["property", "Property"],
  ["camera point", "Camera Point"],
  ["repeater", "Repeater"],
  ["wire repeater", "Wire Repeater"],
];

for (const [word, expected] of DEVICE_WORDS) {
  test(`"${word}" is the ${expected} device`, () => {
    const found = findDevice(word);
    assert.ok(found, `findDevice("${word}") found nothing`);
    assert.equal(found.name, expected);
  });
}

test("every device is found by its id, its name, its name in capitals and its plural", () => {
  for (const d of allDevices()) {
    assert.equal(findDevice(d.id), d, `by id ${d.id}`);
    assert.equal(findDevice(d.name), d, `by name ${d.name}`);
    assert.equal(findDevice(d.name.toUpperCase()), d, `by ${d.name.toUpperCase()}`);
    assert.equal(findDevice(`${d.name.toLowerCase()}s`), d, `by ${d.name.toLowerCase()}s`);
  }
});

test("a device object is handed back as it is", () => {
  const trigger = dev("trigger");
  assert.equal(findDevice(trigger), trigger);
});

for (const nothing of ["", " ", null, undefined, 5, "triger", "buton", "zzzz", "s", "device", "class", "dialog"]) {
  test(`${JSON.stringify(nothing)} is not a device (no guessing)`, () => {
    assert.equal(findDevice(nothing), null);
  });
}

test("plural and 'device' forms of a name find the device", () => {
  assert.equal(findDevice("properties").id, "property");
  assert.equal(findDevice("Triggers").id, "trigger");
  assert.equal(findDevice("property device").id, "property");
  assert.equal(findDevice("trigger devices").id, "trigger");
});

group("catalog: suggestions for a misspelled device");

test("one misspelled word of a longer name is still suggested", () => {
  assert.ok(suggestDevices("lazer").some((n) => /Laser/.test(n)), JSON.stringify(suggestDevices("lazer")));
});

const SUGGESTIONS = [
  ["triger", ["Trigger"]],
  ["buton", ["Button"]],
  ["counterr", ["Counter"]],
  ["teleport", ["Teleporter"]],
  ["text bilboard", ["Text"]],
  ["notifcation", ["Notification"]],
  ["knockout", ["Knockout Manager"]],
  ["reapeter", ["Repeater"]],
  ["vending machin", ["Vending Machine"]],
  ["checkr", ["Checker"]],
  ["prop", ["Prop", "Property"]],
  ["zzzz", []],
  ["", []],
];

for (const [word, expected] of SUGGESTIONS) {
  test(`"${word}" suggests ${expected.length ? expected.join(", ") : "nothing"}`, () => {
    assert.deepEqual(suggestDevices(word), expected);
  });
}

test("a vague word suggests every device it could be", () => {
  const names = suggestDevices("item");
  for (const expected of ["Item Granter", "Item Spawner", "Item Image", "Dropped Item"]) assert.ok(names.includes(expected), `"item" should suggest ${expected}`);
});

test("requireDevice gives the device, or an error that names the closest one", () => {
  assert.equal(requireDevice("trigger").name, "Trigger");
  assert.throws(() => requireDevice("triger"), /Unknown device type "triger" — did you mean "Trigger"\?.*gkc devices/);
  assert.throws(() => requireDevice("zzzz"), /Unknown device type "zzzz" \(run "gkc devices" for the full list\)/);
  assert.throws(() => requireDevice(""), /Unknown device type ""/);
});

test("deviceTypeWords maps every accepted spelling to the device name", () => {
  const words = deviceTypeWords();
  assert.equal(words.trigger, "Trigger");
  assert.equal(words["item granter"], "Item Granter");
  assert.equal(words.itemgranter, "Item Granter");
  assert.equal(words["ko manager"], "Knockout Manager");
  assert.equal(words.label, "Text");
  assert.equal(words.map, "Map Options");
  assert.equal(words["end of game"], "End of Game Widget");
  // Every word in the table must lead back to a real device.
  const names = new Set(allDevices().map((d) => d.name));
  for (const [word, name] of Object.entries(words)) assert.ok(names.has(name), `"${word}" maps to "${name}", which is not a device`);
  for (const d of allDevices()) assert.equal(words[d.name.toLowerCase()], d.name, `${d.name} is missing from the table`);
});

// ---------------------------------------------------------------- options by label or key
group("catalog: finding an option");

const TRIGGER_OPTIONS = [
  ["Trigger Delay", "triggerDelay"],
  ["trigger delay", "triggerDelay"],
  ["triggerDelay", "triggerDelay"],
  ["TRIGGERDELAY", "triggerDelay"],
  ["delay", "triggerDelay"],
  ["Max Triggers", "maxTriggers"],
  ["Visible In-Game", "visibleInGame"],
  ["visible", "visibleInGame"],
  ["visibleInGame", "visibleInGame"],
  ["When triggered, transmit on", "channelToTrigger"],
  ["when triggered transmit on", "channelToTrigger"],
  ["channelToTrigger", "channelToTrigger"],
  ["transmit", "channelToTrigger"],
  ["Trigger when receiving on", "triggerWhenReceivingOnChannel"],
  ["Activate when receiving on", "activateChannel"],
  ["Deactivate when receiving on", "deactivateChannel"],
  ["Allowed Team", "team"],
  ["team", "team"],
  ["Max Triggers Scope", "scope"],
  ["scope", "scope"],
  ["Active Scope", "activeScope"],
];

for (const [written, key] of TRIGGER_OPTIONS) {
  test(`Trigger "${written}" is the ${key} option`, () => {
    assert.equal(requireOption(dev("trigger"), written).key, key);
  });
}

test("every option is found by its own label and by its own key", () => {
  for (const [d, o] of everyOption()) {
    const byLabel = findOptions(d, o.label);
    assert.ok(byLabel.length > 0, `${d.name}: label "${o.label}" finds nothing`);
    assert.ok(byLabel.some((hit) => hit.key === o.key), `${d.name}: label "${o.label}" does not find ${o.key}`);
    assert.ok(!byLabel[0].ambiguous, `${d.name}: its own label "${o.label}" is called ambiguous`);
    assert.ok(findOptions(d, o.key).some((hit) => hit.key === o.key), `${d.name}: key ${o.key} does not find itself`);
    assert.doesNotThrow(() => requireOption(d, o.label), `${d.name}: requireOption("${o.label}")`);
  }
});

test("a word that fits several options is refused with the full labels", () => {
  const trigger = dev("trigger");
  assert.throws(() => requireOption(trigger, "max"), /"max" matches several Trigger options: "Max Triggers", "Max Triggers Scope" — use the full label/);
  assert.throws(() => requireOption(trigger, "receiving"), /matches several Trigger options: "Trigger when receiving on", "Activate when receiving on", "Deactivate when receiving on"/);
  assert.ok(findOptions(trigger, "max").every((hit) => hit.ambiguous), "each candidate should be marked ambiguous");
});

test("an unknown option is refused, with the closest label when there is one", () => {
  const trigger = dev("trigger");
  assert.throws(() => requireOption(trigger, "trigger dealy"), /Trigger has no option "trigger dealy" — did you mean "Trigger Delay"\?.*gkc device trigger/);
  assert.throws(() => requireOption(trigger, "bogus"), /Trigger has no option "bogus" \("gkc device trigger" lists its options\)/);
  assert.throws(() => requireOption(trigger, ""), /Trigger has no option ""/);
  assert.deepEqual(findOptions(trigger, "bogus"), []);
});

test("Property has three \"Default Value\" options and the property type picks one", () => {
  const property = dev("property");
  assert.deepEqual(findOptions(property, "Default Value").map((o) => o.key).sort(), ["defaultValueBoolean", "defaultValueNumber", "defaultValueText"]);
  assert.equal(requireOption(property, "Default Value", { valueType: "number" }).key, "defaultValueNumber");
  assert.equal(requireOption(property, "Default Value", { valueType: "string" }).key, "defaultValueText");
  assert.equal(requireOption(property, "Default Value", { valueType: "boolean" }).key, "defaultValueBoolean");
  // A fresh Property device is a Text property, so that is the one with nothing else known.
  assert.equal(requireOption(property, "Default Value").key, "defaultValueText");
  assert.equal(requireOption(property, "defaultValueNumber").key, "defaultValueNumber");
});

test("options that share a label are still reachable one by one through their key", () => {
  const checker = dev("checker");
  assert.equal(findOptions(checker, "Item").length, 5);
  for (const n of [1, 2, 3, 4, 5]) assert.equal(requireOption(checker, `check${n}ItemId`).key, `check${n}ItemId`);
});

test("optionsOfKind lists the channel and property options of a device", () => {
  assert.deepEqual(optionsOfKind(dev("trigger"), "channel").map((o) => o.key), ["channelToTrigger", "triggerWhenReceivingOnChannel", "activateChannel", "deactivateChannel"]);
  assert.deepEqual(optionsOfKind(dev("counter"), "property").map((o) => o.key), ["property"]);
  assert.deepEqual(optionsOfKind(dev("map"), "property").map((o) => o.key), ["propertyResource"]);
  assert.deepEqual(optionsOfKind(dev("trigger"), "property"), []);
});

test("defaultOptions gives what a freshly placed device holds", () => {
  assert.deepEqual(defaultOptions(dev("property")), {
    propertyName: "",
    valueType: "string",
    defaultValueText: "",
    defaultValueNumber: 0,
    defaultValueBoolean: true,
    propertyType: "global",
    whenValueChangesBroadcastOnChannel: "",
    broadcastValueChangesOnGameStart: false,
  });
  const trigger = defaultOptions(dev("trigger"));
  assert.equal(trigger.visibleInGame, true);
  assert.equal(trigger.team, "__ANY_TEAM__");
  assert.equal(trigger.channelToTrigger, "");
  // Options with no default (the delay, the trigger limit) are simply not set.
  assert.ok(!("triggerDelay" in trigger), "Trigger Delay has no default and should be left out");
  assert.ok(!("maxTriggers" in trigger), "Max Triggers has no default and should be left out");
});

test("optionHidden follows the option's hide rules", () => {
  const trigger = dev("trigger");
  const scope = requireOption(trigger, "Max Triggers Scope");
  assert.equal(optionHidden(scope, {}), true, "hidden while Max Triggers is not set");
  assert.equal(optionHidden(scope, { maxTriggers: 3 }), false, "shown once Max Triggers is set");
  assert.equal(optionHidden(requireOption(trigger, "Trigger Delay"), {}), false, "an option with no rule is never hidden");
  const property = dev("property");
  const numberDefault = requireOption(property, "defaultValueNumber");
  assert.equal(optionHidden(numberDefault, { valueType: "string" }), true);
  assert.equal(optionHidden(numberDefault, { valueType: "number" }), false);
});

// ---------------------------------------------------------------- text options
group("catalog: text values");

test("text is stored exactly as written", () => {
  assert.equal(store("trigger", "When triggered, transmit on", "go"), "go");
  assert.equal(store("trigger", "When triggered, transmit on", "No"), "No", "the word No is text here, not a switch");
  assert.equal(store("trigger", "When triggered, transmit on", "007"), "007");
  assert.equal(store("trigger", "When triggered, transmit on", "none"), "none");
  assert.equal(store("trigger", "When triggered, transmit on", "  padded  "), "  padded  ");
  assert.equal(store("text", "Text", "Hello # world // not a comment"), "Hello # world // not a comment");
  assert.equal(store("trigger", "When triggered, transmit on", ""), "");
});

test("a number or a switch given to a text option becomes its text", () => {
  assert.equal(store("trigger", "When triggered, transmit on", 7), "7");
  assert.equal(store("trigger", "When triggered, transmit on", true), "true");
  assert.equal(store("trigger", "When triggered, transmit on", false), "false");
  assert.equal(store("trigger", "When triggered, transmit on", null), "");
  assert.equal(store("trigger", "When triggered, transmit on", undefined), "");
});

test("text longer than the option allows is refused with both lengths", () => {
  assert.equal(store("trigger", "When triggered, transmit on", "x".repeat(100)).length, 100);
  assert.match(refusal("trigger", "When triggered, transmit on", "x".repeat(101)), /Trigger option "When triggered, transmit on": 101 characters, the limit is 100/);
  assert.equal(store("text", "Text", "y".repeat(256)).length, 256);
  assert.match(refusal("text", "Text", "y".repeat(257)), /257 characters, the limit is 256/);
});

// ---------------------------------------------------------------- number options
group("catalog: number values");

test("numbers and number-looking text are stored as numbers", () => {
  assert.equal(store("trigger", "Trigger Delay", 0), 0);
  assert.equal(store("trigger", "Trigger Delay", 120), 120);
  assert.equal(store("trigger", "Trigger Delay", "2"), 2);
  assert.equal(store("trigger", "Trigger Delay", "2.5"), 2.5);
  assert.equal(store("trigger", "Trigger Delay", " 3 "), 3);
});

test("an option without a step keeps decimals (measured: Trigger Delay 1.5, Text Rotation 10.5)", () => {
  assert.equal(store("trigger", "Trigger Delay", 1.5), 1.5);
  assert.equal(store("text", "Rotation", 10.5), 10.5);
  assert.equal(store("achievement", "Custom Duration (seconds)", 30.5), 30.5);
});

test("a number outside the limits is refused and the limit is named", () => {
  assert.match(refusal("trigger", "Trigger Delay", -1), /Trigger option "Trigger Delay": -1 is below the minimum 0/);
  assert.match(refusal("trigger", "Trigger Delay", 121), /Trigger option "Trigger Delay": 121 is above the maximum 120/);
  assert.match(refusal("trigger", "Trigger Delay", 120.5), /120\.5 is above the maximum 120/);
  assert.match(refusal("trigger", "Max Triggers", 0), /0 is below the minimum 1/);
  assert.match(refusal("trigger", "Max Triggers", 101), /101 is above the maximum 100/);
  assert.match(refusal("text", "Text Size", 5), /Text option "Text Size": 5 is below the minimum 6/);
  assert.match(refusal("text", "Text Size", 145), /145 is above the maximum 144/);
  assert.match(refusal("property", "defaultValueNumber", 100000000000), /above the maximum 99999999999/);
  assert.match(refusal("property", "defaultValueNumber", -100000000000), /below the minimum -99999999999/);
});

test("the limits themselves are allowed", () => {
  assert.equal(store("text", "Text Size", 6), 6);
  assert.equal(store("text", "Text Size", 144), 144);
  assert.equal(store("property", "defaultValueNumber", 99999999999), 99999999999);
  assert.equal(store("property", "defaultValueNumber", -99999999999), -99999999999);
});

test("something that is not a number is refused", () => {
  assert.match(refusal("trigger", "Trigger Delay", "abc"), /Trigger option "Trigger Delay": "abc" is not a number/);
  assert.match(refusal("trigger", "Trigger Delay", "1,5"), /"1,5" is not a number/);
  assert.match(refusal("trigger", "Trigger Delay", true), /is not a number/);
  assert.match(refusal("trigger", "Trigger Delay", NaN), /is not a number/);
  assert.match(refusal("trigger", "Trigger Delay", Infinity), /is not a number/);
});

test("an option that may be empty accepts the words for empty", () => {
  for (const empty of ["", null, undefined, "none", "empty"]) {
    assert.equal(store("trigger", "Trigger Delay", empty), undefined, `Trigger Delay = ${JSON.stringify(empty)}`);
    assert.equal(store("trigger", "Max Triggers", empty), undefined, `Max Triggers = ${JSON.stringify(empty)}`);
  }
});

test("an option that needs a number says so when it is left empty", () => {
  assert.match(refusal("achievement", "Custom Duration (seconds)", ""), /Achievement option "Custom Duration \(seconds\)": needs a number/);
  assert.match(refusal("achievement", "Custom Duration (seconds)", null), /needs a number/);
  assert.match(refusal("text", "Text Size", ""), /needs a number/);
});

// Gimkit keeps some numbers in steps and silently stores the rounded value. A script that
// writes an off-step number would not get what it says, so that is an error which names the
// value Gimkit would have stored. The rounded values below were measured in the editor.
const OFF_STEP = [
  // [device, option, written, step, what Gimkit would store]
  ["property", "defaultValueNumber", 2.5, 1, 3],
  ["property", "defaultValueNumber", 22.4, 1, 22],
  ["property", "defaultValueNumber", -2.5, 1, -2],
  ["property", "defaultValueNumber", 0.4, 1, 0],
  ["text", "Text Size", 20.5, 1, 21],
  ["text", "Stroke Width", 2.4, 1, 2],
  ["barrier", "Alpha", 0.555, 0.01, 0.56],
  ["text", "Alpha", 0.333, 0.01, 0.33],
  ["air vent", "Force Multiplier", 1.15, 0.1, 1.1],
  ["bounce pad", "Force", 0.57, 0.05, 0.55],
  ["repeater", "Task Interval", 1.25, 0.5, 1.5],
  ["voice line", "Volume", 0.1234, 0.001, 0.123],
  ["gadget blaster", "Sequence Step Interval (Milliseconds)", 60, 25, 50],
  ["movement zone", "Movement Distance", 175, 50, 200],
];

for (const [deviceName, label, written, step, stored] of OFF_STEP) {
  test(`${deviceName} "${label}" = ${written} is refused: steps of ${step} would store ${stored}`, () => {
    const option = requireOption(dev(deviceName), label);
    assert.equal(option.step, step, "test setup: the catalog step changed");
    const message = refusal(deviceName, label, written);
    assert.ok(message.includes(`Gimkit keeps this in steps of ${step}, so ${written} would be stored as ${stored} — write ${stored}`), message);
    assert.ok(message.includes(`option "${option.label}"`), `the message should name the option: ${message}`);
    // The value the message tells the person to write must itself be accepted.
    assert.equal(store(deviceName, label, stored), stored);
  });
}

test("a whole-number option points at the workaround for fractions", () => {
  assert.match(refusal("property", "defaultValueNumber", 2.5), /scale the number and divide in block code/);
  // A decimal step needs no such hint.
  assert.doesNotMatch(refusal("barrier", "Alpha", 0.555), /scale the number/);
});

test("numbers that sit on the step are accepted, also where floating point is inexact", () => {
  for (const ok of [0.01, 0.07, 0.29, 0.3, 0.56, 0.57, 0.58, 1]) assert.equal(store("barrier", "Alpha", ok), ok, `Alpha ${ok}`);
  for (const ok of [0.5, 0.6, 0.7, 0.3 + 0.4, 1.1, 1.7, 1.9, 2]) assert.equal(store("air vent", "Force Multiplier", ok), ok, `Force Multiplier ${ok}`);
  for (const ok of [0.5, 0.55, 1.15, 1.35, 2]) assert.equal(store("bounce pad", "Force", ok), ok, `Force ${ok}`);
  for (const ok of [0, 0.123, 0.5, 1]) assert.equal(store("voice line", "Volume", ok), ok, `Volume ${ok}`);
  for (const ok of [25, 50, 300000]) assert.equal(store("gadget blaster", "Sequence Step Interval (Milliseconds)", ok), ok);
  for (const ok of [100, 150, 5000]) assert.equal(store("movement zone", "Movement Distance", ok), ok);
  for (const ok of [0, -80, 12, 99999999999]) assert.equal(store("property", "defaultValueNumber", ok), ok);
});

test("every stepped option accepts its own minimum, maximum and default", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "numberInput" || !o.step) continue;
    for (const edge of ["min", "max"]) {
      if (o[edge] === undefined) continue;
      assert.doesNotThrow(() => coerceOptionValue(d, o, o[edge]), `${d.name} "${o.label}": its own ${edge} ${o[edge]} (step ${o.step})`);
    }
  }
});

test("a number is written in plain digits: no hex, no exponent", () => {
  assert.equal(store("trigger", "Trigger Delay", "2"), 2);
  assert.equal(store("trigger", "Trigger Delay", "0.5"), 0.5);
  assert.equal(store("trigger", "Trigger Delay", ".5"), 0.5);
  for (const bad of ["0x10", "1e2", "2 seconds", "two"]) {
    assert.match(refusal("trigger", "Trigger Delay", bad), /is not a number — write it in digits/, bad);
  }
});

// ---------------------------------------------------------------- choices
group("catalog: choices");

test("a choice is picked by its label, in any capitals", () => {
  assert.equal(store("trigger", "Allowed Team", "Any Team"), "__ANY_TEAM__");
  assert.equal(store("trigger", "Allowed Team", "any team"), "__ANY_TEAM__");
  assert.equal(store("trigger", "Allowed Team", "Team 1"), "1");
  assert.equal(store("trigger", "Allowed Team", "team 1"), "1");
  assert.equal(store("trigger", "Allowed Team", "Team 60"), "60");
  assert.equal(store("trigger", "Allowed Mode Type", "Live Game"), "liveGame");
  assert.equal(store("trigger", "Allowed Mode Type", "live game"), "liveGame");
  assert.equal(store("property", "Property Type", "Number"), "number");
  assert.equal(store("property", "Property Type", "Text"), "string");
  assert.equal(store("property", "Property Type", "True/False"), "boolean");
  assert.equal(store("vending machine", "Interaction Duration", "Instant"), 0);
  assert.equal(store("vending machine", "Interaction Duration", "3 Seconds"), 3);
});

test("a choice is picked by the value Gimkit stores", () => {
  assert.equal(store("trigger", "Allowed Team", "__ANY_TEAM__"), "__ANY_TEAM__");
  assert.equal(store("trigger", "Allowed Team", "1"), "1");
  assert.equal(store("trigger", "Allowed Team", 1), "1", "the number 1 is team \"1\"");
  assert.equal(store("trigger", "Allowed Team", 60), "60");
  assert.equal(store("trigger", "Allowed Mode Type", "liveGame"), "liveGame");
  assert.equal(store("property", "Property Type", "string"), "string");
  assert.equal(store("property", "Property Type", "boolean"), "boolean");
  assert.equal(store("vending machine", "Interaction Duration", 5), 5);
  assert.equal(store("vending machine", "Interaction Duration", "3"), 3, "the text 3 is the number choice 3");
});

test("Team 6 is Team 6, not Team 60 or Team 61", () => {
  assert.equal(store("trigger", "Allowed Team", "Team 6"), "6");
  assert.equal(store("trigger", "Allowed Team", "6"), "6");
});

test("a value that is not a choice is refused and the choices are listed", () => {
  assert.match(refusal("trigger", "Max Triggers Scope", "everyone"), /Trigger option "Max Triggers Scope": "everyone" is not one of its choices \(choices: global, player, team\)/);
  assert.match(refusal("vending machine", "Interaction Duration", 2), /"2" is not one of its choices \(choices: Instant, 1 Second, 3 Seconds, 5 Seconds\)/);
  assert.match(refusal("trigger", "Allowed Team", "Team 61"), /"Team 61" is not one of its choices/);
  assert.match(refusal("trigger", "Allowed Team", "61"), /"61" is not one of its choices/);
});

test("a long list of choices is shortened in the error", () => {
  const message = refusal("trigger", "Allowed Team", "Team 99");
  assert.match(message, /\(61 choices\)/);
  assert.ok(message.length < 400, `the message lists too much: ${message.length} characters`);
});

test("a near miss names the closest choices", () => {
  assert.match(refusal("vending machine", "Interaction Duration", "second"), /did you mean "1 Second", "3 Seconds", "5 Seconds"\?/);
  assert.match(refusal("trigger", "Allowed Mode Type", "a"), /did you mean "All", "Assignment", "Live Game"\?/);
});

test("every choice of every select is found by the value Gimkit stores", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "select") continue;
    // Its values are also the labels of the OTHER choice, and the label wins; it has its own test.
    if (d.name === "Ball Capture Zone" && o.label === "Goal Side") continue;
    for (const [value] of o.choices) {
      assert.equal(coerceOptionValue(d, o, value), value, `${d.name} "${o.label}": value ${JSON.stringify(value)}`);
    }
  }
});

test("every choice of every select is found by the label Gimkit shows", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "select") continue;
    // One Gimkit option has labels that are also the values of the OTHER choice; it has its own test.
    if (d.name === "Ball Capture Zone" && o.label === "Goal Side") continue;
    for (const [value, label] of o.choices) {
      assert.equal(coerceOptionValue(d, o, label), value, `${d.name} "${o.label}": label ${JSON.stringify(label)}`);
      assert.equal(coerceOptionValue(d, o, String(label).toLowerCase()), value, `${d.name} "${o.label}": label ${JSON.stringify(String(label).toLowerCase())}`);
    }
  }
});

test("the label a person sees wins over an internal value with the same spelling (Goal Side)", () => {
  // Gimkit stores "Left" for the choice it SHOWS as "Right" (the goal faces the other way).
  // A person picks from the labels on screen, so writing Right must select the choice shown
  // as Right.
  const zone = dev("ball capture zone");
  const side = requireOption(zone, "Goal Side");
  assert.deepEqual(side.choices, [["Left", "Right"], ["Right", "Left"]], "test setup: the catalog changed");
  assert.equal(displayOptionValue(side, coerceOptionValue(zone, side, "Right")), "Right");
  assert.equal(displayOptionValue(side, coerceOptionValue(zone, side, "Left")), "Left");
});

group("catalog: yes / no choices");

for (const yes of [true, "Yes", "yes", "YES", "true", "on", "enabled", "y"]) {
  test(`${JSON.stringify(yes)} switches a Yes/No option on`, () => {
    assert.equal(store("trigger", "Visible In-Game", yes), true);
  });
}

for (const no of [false, "No", "no", "NO", "false", "off", "disabled", "n"]) {
  test(`${JSON.stringify(no)} switches a Yes/No option off`, () => {
    assert.equal(store("trigger", "Visible In-Game", no), false);
  });
}

test("anything else is refused for a Yes/No option", () => {
  assert.match(refusal("trigger", "Visible In-Game", "maybe"), /Trigger option "Visible In-Game": "maybe" is not one of its choices \(choices: Yes, No\)/);
  assert.match(refusal("trigger", "Visible In-Game", ""), /is not one of its choices/);
  assert.match(refusal("trigger", "Visible In-Game", null), /is not one of its choices/);
});

test("a True/False property default accepts the same words", () => {
  assert.equal(store("property", "defaultValueBoolean", true), true);
  assert.equal(store("property", "defaultValueBoolean", "False"), false);
  assert.equal(store("property", "defaultValueBoolean", "yes"), true);
  assert.equal(store("property", "defaultValueBoolean", "No"), false);
});

// ---------------------------------------------------------------- colours
group("catalog: colours");

const COLOURS = [
  ["#ff0000", "#ff0000"],
  ["#FF0000", "#ff0000"],
  ["ff0000", "#ff0000"],
  ["#f00", "#ff0000"],
  ["f00", "#ff0000"],
  [" #abcdef ", "#abcdef"],
  ["#ff000080", "#ff000080"],
  ["red", "#ff0000"],
  ["Red", "#ff0000"],
  ["RED", "#ff0000"],
  ["green", "#00ff00"],
  ["black", "#000000"],
  ["white", "#ffffff"],
  ["orange", "#ff8800"],
  ["purple", "#9d34e6"],
  ["gray", "#808080"],
  ["grey", "#808080"],
];

for (const [written, stored] of COLOURS) {
  test(`colour ${JSON.stringify(written)} is stored as ${stored}`, () => {
    assert.equal(store("text", "Text Color", written), stored);
  });
}

for (const bad of ["#ff00", "#gggggg", "rgb(255,0,0)", "transparent", "", null, undefined, true]) {
  test(`${JSON.stringify(bad)} is not a colour`, () => {
    assert.match(refusal("text", "Text Color", bad), /Text option "Text Color": .* is not a color — use #rrggbb or a name \(black, white, red/);
  });
}

test("a plain number is not a colour", () => {
  // 255 is not a way anyone writes a colour; reading it as the short hex "#255" stores a
  // dark teal nobody asked for.
  assert.throws(() => store("text", "Text Color", 255), /is not a color/);
});

test("every colour option accepts its own default (stored in lowercase)", () => {
  for (const [d, o] of everyOption()) {
    if (o.type !== "color" || o.default === undefined) continue;
    assert.equal(coerceOptionValue(d, o, o.default), String(o.default).toLowerCase(), `${d.name} "${o.label}"`);
  }
});

// ---------------------------------------------------------------- items, terrain, skins
group("catalog: items, terrain and skins");

test("an item is picked by its name or its id, in any capitals", () => {
  assert.equal(store("item granter", "Item", "Banana"), "banana");
  assert.equal(store("item granter", "Item", "banana"), "banana");
  assert.equal(store("item granter", "Item", "BANANA"), "banana");
  assert.equal(store("item granter", "Item", "Beach Fish"), "beach-fish");
  assert.equal(store("item granter", "Item", "beach-fish"), "beach-fish");
});

test("an unknown item is refused, with the closest name when there is one", () => {
  assert.match(refusal("item granter", "Item", "bananna"), /Item Granter option "Item To Grant": unknown item "bananna" — did you mean "Banana"\?/);
  assert.match(refusal("item granter", "Item", "nothing-like-this"), /unknown item "nothing-like-this"/);
});

test("an item option can be cleared", () => {
  for (const empty of ["", "none", null, undefined]) assert.equal(store("item granter", "Item", empty), undefined, JSON.stringify(empty));
});

test("a terrain is picked by the name Gimkit shows or by its id", () => {
  assert.equal(store("map", "Background Terrain", "Grass"), "Grass");
  assert.equal(store("map", "Background Terrain", "grass"), "Grass");
  assert.equal(store("map", "Background Terrain", "Blastball Court"), "Concrete Blastball Field");
  assert.equal(store("map", "Background Terrain", "Concrete Blastball Field"), "Concrete Blastball Field");
  assert.match(refusal("map", "Background Terrain", "gras"), /unknown terrain "gras" — did you mean "Grass"/);
});

test("a skin is picked by the Gim's name or by its id", () => {
  assert.equal(store("character", "Gim", "Adam"), "character_atom");
  assert.equal(store("character", "Gim", "adam"), "character_atom");
  assert.equal(store("character", "Gim", "character_atom"), "character_atom");
  assert.equal(store("character", "Gim", "Admiral Pulsar"), "character_astroCaptain");
  assert.match(refusal("character", "Gim", "nobody"), /Character option "Gim": unknown skin "nobody"/);
});

test("a list of items is written with commas, or given as a list", () => {
  assert.deepEqual(store("chest", "Items", "banana"), ["banana"]);
  assert.deepEqual(store("chest", "Items", "Banana, Bait"), ["banana", "bait"]);
  assert.deepEqual(store("chest", "Items", ["banana", "bait"]), ["banana", "bait"]);
  assert.deepEqual(store("chest", "Items", ""), []);
  assert.deepEqual(store("chest", "Items", []), []);
});

test("a list of items has a size limit and checks every name", () => {
  assert.equal(store("chest", "Items", "banana,bait,banana,bait,banana").length, 5);
  assert.match(refusal("chest", "Items", "banana,bait,banana,bait,banana,bait"), /Chest option "Items": 6 items, the limit is 5/);
  assert.match(refusal("chest", "Items", "banana, nope"), /unknown item "nope"/);
});

test("\"none\" empties a list of items, as it empties a single item", () => {
  assert.deepEqual(store("chest", "Items", "none"), []);
});

test("findItem and findTerrain give the catalog entry or null", () => {
  assert.equal(findItem("Banana").id, "banana");
  assert.equal(findItem("banana").name, "Banana");
  assert.equal(findItem("nope"), null);
  assert.equal(findTerrain("Grass").id, "Grass");
  assert.equal(findTerrain("Blastball Court").id, "Concrete Blastball Field");
  assert.equal(findTerrain("nope"), null);
});

// ---------------------------------------------------------------- every default
group("catalog: a device's own defaults");

test("every option accepts its own default value (six known Gimkit exceptions)", () => {
  const refused = [];
  for (const [d, o] of everyOption()) {
    if (o.default === undefined) continue;
    // Its stored values are the labels of the OTHER choice, and a written word is read as a label.
    if (d.name === "Ball Capture Zone" && o.label === "Goal Side") continue;
    try {
      const stored = coerceOptionValue(d, o, o.default);
      const same = o.type === "color" ? stored === String(o.default).toLowerCase() : JSON.stringify(stored) === JSON.stringify(o.default);
      assert.ok(same, `${d.name} "${o.label}": default ${JSON.stringify(o.default)} came back as ${JSON.stringify(stored)}`);
    } catch (err) {
      if (err instanceof assert.AssertionError) throw err;
      refused.push(`${d.name}/${o.label}`);
    }
  }
  // Gimkit's own data: these zones start smaller than the smallest size their settings
  // allow, and the platformer floor terrain is not in the terrain list.
  assert.deepEqual(refused, [
    "Ball Capture Zone/Width",
    "Ball Capture Zone/Height",
    "Blocking Zone/Width",
    "Blocking Zone/Height",
    "Map Options/Floor Terrain",
    // A Prop starts with no prop chosen, and Gimkit refuses a Prop without one.
    "Prop/Prop ID",
  ]);
});

// ---------------------------------------------------------------- describing options
group("catalog: describing options to a person");

test("describeOption says what may be written", () => {
  const trigger = dev("trigger");
  assert.equal(describeOption(requireOption(trigger, "Trigger Delay")), "0 to 120, or none");
  assert.equal(describeOption(requireOption(trigger, "Max Triggers")), "1 to 100, or none");
  assert.equal(describeOption(requireOption(trigger, "Visible In-Game")), "Yes, No");
  assert.equal(describeOption(requireOption(trigger, "When triggered, transmit on")), "channel name (max 100)");
  assert.match(describeOption(requireOption(trigger, "Allowed Team")), /^Any Team, Team 1, Team 2.*\(61 choices\)$/);
  assert.equal(describeOption(requireOption(dev("text"), "Text Color")), "color (#rrggbb)");
  assert.equal(describeOption(requireOption(dev("item granter"), "Item")), "item name");
  assert.equal(describeOption(requireOption(dev("chest"), "Items")), "list of items");
  assert.equal(describeOption(requireOption(dev("map"), "Background Terrain")), "terrain name");
  assert.equal(describeOption(requireOption(dev("character"), "Gim")), "skin name");
  assert.equal(describeOption(requireOption(dev("property"), "Property Name")), "property name (max 64)");
});

test("displayOptionValue shows a stored value the way Gimkit labels it", () => {
  const trigger = dev("trigger");
  assert.equal(displayOptionValue(requireOption(trigger, "Visible In-Game"), true), "Yes");
  assert.equal(displayOptionValue(requireOption(trigger, "Visible In-Game"), false), "No");
  assert.equal(displayOptionValue(requireOption(trigger, "Allowed Team"), "1"), "Team 1");
  assert.equal(displayOptionValue(requireOption(trigger, "Allowed Team"), "__ANY_TEAM__"), "Any Team");
  assert.equal(displayOptionValue(requireOption(trigger, "Trigger Delay"), 2), "2");
  assert.equal(displayOptionValue(requireOption(trigger, "Trigger Delay"), undefined), "(none)");
  assert.equal(displayOptionValue(requireOption(trigger, "When triggered, transmit on"), "go"), "go");
});

// ---------------------------------------------------------------- channel direction
group("catalog: which way a channel option points");

const CHANNELS = [
  ["trigger", "When triggered, transmit on", "out"],
  ["trigger", "Trigger when receiving on", "in"],
  ["trigger", "Activate when receiving on", "in"],
  ["trigger", "Deactivate when receiving on", "in"],
  ["button", "When button pressed, transmit on", "out"],
  ["button", "Activate button when receiving on", "in"],
  ["counter", "Increment counter when receiving on", "in"],
  ["counter", "Reset counter when receiving on", "in"],
  ["counter", "When target reached, transmit on", "out"],
  ["lifecycle", "When event occurs, transmit on", "out"],
  ["item granter", "Grant item when receiving on", "in"],
  ["text", "Show text when receiving on", "in"],
  ["text", "Hide text when receiving on", "in"],
  ["property", "When property value changes, transmit on", "out"],
  ["repeater", "Start repeater when receiving on", "in"],
  ["checker", "When the check passes, transmit on", "out"],
  ["checker", "When the check fails, transmit on", "out"],
  // labels that do not follow the usual wording
  ["chest", "When Opened Channel", "out"],
  ["countdown", "When Ends, Transmit On...", "out"],
  ["zombie invasion", "Start New Wave Channel", "in"],
  ["zombie invasion", "On Wave End Channel", "out"],
  ["assignment checkpoint", "Apply action when receiving on channel...", "in"],
];

for (const [deviceName, label, direction] of CHANNELS) {
  test(`${deviceName} "${label}" ${direction === "out" ? "sends" : "listens"}`, () => {
    assert.equal(channelDirection(requireOption(dev(deviceName), label)), direction);
  });
}

test("every channel option has a direction (one Gimkit option is mislabelled as a channel)", () => {
  const counts = { in: 0, out: 0 };
  const unknown = [];
  for (const [d, o] of everyOption()) {
    if (o.kind !== "channel") continue;
    const direction = channelDirection(o);
    if (direction === "in" || direction === "out") counts[direction] += 1;
    else unknown.push(`${d.name}/${o.label}`);
  }
  // "Target Device ID" holds a device id; Gimkit files it under channels by mistake.
  assert.deepEqual(unknown, ["Zombie Invasion/Target Device ID"]);
  assert.deepEqual(counts, { in: 136, out: 76 });
});

test("the label and the description of a channel option agree about its direction", () => {
  for (const [d, o] of everyOption()) {
    if (o.kind !== "channel" || !o.description) continue;
    const text = o.description.toLowerCase();
    const saysIn = /when receiving|receives a signal|when the device receives/.test(text);
    const saysOut = /transmit|sends a signal|device sends/.test(text);
    if (saysIn === saysOut) continue; // the description does not settle it
    assert.equal(channelDirection(o), saysIn ? "in" : "out", `${d.name} "${o.label}": ${o.description}`);
  }
});

test("an option that is not a channel has no direction", () => {
  assert.equal(channelDirection(requireOption(dev("trigger"), "Trigger Delay")), null);
  assert.equal(channelDirection(requireOption(dev("text"), "Text")), null);
  assert.equal(channelDirection(null), null);
  assert.equal(channelDirection(undefined), null);
});

test("every channel option is a text option", () => {
  for (const [d, o] of everyOption()) {
    if (o.kind === "channel") assert.equal(o.type, "textInput", `${d.name} "${o.label}"`);
  }
});

// ---------------------------------------------------------------- wires
group("catalog: wire connections");

test("Trigger has the measured wire connections", () => {
  const trigger = dev("trigger");
  assert.deepEqual(trigger.wires.in.map((w) => w.id), ["trigger", "activate", "deactivate"]);
  assert.deepEqual(trigger.wires.out.map((w) => w.id), ["triggered"]);
});

test("Text can be wired to run its block code", () => {
  const wire = findWire(dev("text"), "in", "Run wire pulse block");
  assert.deepEqual(wire, { id: "codeGrid", name: "Run wire pulse block" });
});

const WIRES = [
  ["trigger", "in", "Trigger", "trigger"],
  ["trigger", "in", "trigger", "trigger"],
  ["trigger", "in", "Activate trigger", "activate"],
  ["trigger", "in", "activate", "activate"],
  ["trigger", "in", "Deactivate trigger", "deactivate"],
  ["trigger", "in", "deactivate", "deactivate"],
  ["trigger", "out", "Triggered", "triggered"],
  ["trigger", "out", "triggered", "triggered"],
  ["button", "out", "Button pressed", "pressed"],
  ["button", "out", "pressed", "pressed"],
  ["button", "in", "Activate button", "activate"],
  ["counter", "in", "Increment counter", "increment"],
  ["counter", "in", "increment", "increment"],
  ["counter", "in", "Reset counter", "reset"],
  ["counter", "out", "Target value reached", "reachedTarget"],
  ["text", "in", "Show text", "show"],
  ["text", "in", "pulse", "codeGrid"],
  ["relay", "in", "Trigger relay", "trigger"],
  ["relay", "out", "Relay trigger", "triggered"],
  ["repeater", "out", "Repeater runs task", "action"],
  ["lifecycle", "out", "Event occurs", "eventOccurs"],
  ["property", "out", "Property value changed", "triggered"],
  ["item granter", "in", "Grant item", "grant"],
];

for (const [deviceName, side, written, id] of WIRES) {
  test(`${deviceName} ${side === "in" ? "input" : "output"} "${written}" is the ${id} connection`, () => {
    const wire = findWire(dev(deviceName), side, written);
    assert.ok(wire, "no connection found");
    assert.equal(wire.id, id);
  });
}

test("with no name, the only connection on that side is used", () => {
  assert.equal(findWire(dev("trigger"), "out").id, "triggered");
  assert.equal(findWire(dev("trigger"), "out", "").id, "triggered");
  assert.equal(findWire(dev("button"), "out").id, "pressed");
  assert.equal(findWire(dev("counter"), "out").id, "reachedTarget");
});

test("with no name and several connections, nothing is guessed", () => {
  assert.equal(findWire(dev("trigger"), "in"), null);
  assert.equal(findWire(dev("counter"), "in"), null);
  assert.equal(findWire(dev("text"), "in"), null);
});

test("an unknown connection, an empty side or a wrong side gives null", () => {
  assert.equal(findWire(dev("trigger"), "in", "bogus"), null);
  assert.equal(findWire(dev("text"), "out"), null, "Text has no outputs");
  assert.equal(findWire(dev("property"), "in"), null, "Property has no inputs");
  assert.equal(findWire(dev("trigger"), "sideways", "x"), null);
  assert.equal(findWire(dev("trigger"), "in", "Triggered"), null, "an output name is not an input");
});

test("every connection is found by its own id and its own name", () => {
  for (const d of allDevices()) {
    for (const side of ["in", "out"]) {
      for (const w of d.wires[side]) {
        assert.deepEqual(findWire(d, side, w.id), w, `${d.name} ${side} by id ${w.id}`);
        assert.deepEqual(findWire(d, side, w.name), w, `${d.name} ${side} by name "${w.name}"`);
        assert.deepEqual(findWire(d, side, w.name.toUpperCase()), w, `${d.name} ${side} by "${w.name.toUpperCase()}"`);
      }
    }
  }
});

// ---------------------------------------------------------------- block events
group("catalog: block events");

const EVENTS = [
  ["trigger", "When triggered", "WHEN_TRIGGERED"],
  ["trigger", "When triggered...", "WHEN_TRIGGERED"],
  ["trigger", "triggered", "WHEN_TRIGGERED"],
  ["trigger", "WHEN_TRIGGERED", "WHEN_TRIGGERED"],
  ["text", "wire", "wire"],
  ["text", "On wire pulse", "wire"],
  ["text", "wire pulse", "wire"],
  ["item granter", "When item granted to player", "WHEN_GRANTED"],
  ["item granter", "granted", "WHEN_GRANTED"],
  ["questioner", "answered correctly", "whenQuestionAnsweredCorrectly"],
  ["questioner", "When question answered incorrectly...", "whenQuestionAnsweredIncorrectly"],
  ["tag zone", "tags", "onTags"],
  ["tag zone", "tagged", "onTagged"],
  ["player proximity", "found", "onFound"],
  ["player proximity", "On match lost", "onLost"],
  ["knockout manager", "knockout", "onKnockout"],
  ["countdown", "tick", "OnTick"],
];

for (const [deviceName, written, type] of EVENTS) {
  test(`${deviceName} event "${written}" is ${type}`, () => {
    const event = findEvent(dev(deviceName), written);
    assert.ok(event, "no event found");
    assert.equal(event.type, type);
  });
}

test("a word that fits two events, or none, gives null", () => {
  assert.equal(findEvent(dev("questioner"), "answered"), null, "correctly or incorrectly?");
  assert.equal(findEvent(dev("tag zone"), "player"), null);
  assert.equal(findEvent(dev("trigger"), "wire"), null, "Trigger has no wire-pulse block code");
  assert.equal(findEvent(dev("trigger"), ""), null);
  assert.equal(findEvent(dev("property"), "anything"), null);
});

test("every event is found by its own type and its own name", () => {
  for (const d of allDevices()) {
    for (const e of d.events) {
      assert.deepEqual(findEvent(d, e.type), e, `${d.name} by type ${e.type}`);
      assert.deepEqual(findEvent(d, e.name), e, `${d.name} by name "${e.name}"`);
    }
  }
});

test("defaultEvent is the device's own event when it has exactly one", () => {
  assert.equal(defaultEvent(dev("trigger")).type, "WHEN_TRIGGERED");
  assert.equal(defaultEvent(dev("item granter")).type, "WHEN_GRANTED");
  assert.equal(defaultEvent(dev("knockout manager")).type, "onKnockout");
  assert.equal(defaultEvent(dev("countdown")).type, "OnTick");
  assert.equal(defaultEvent(dev("questioner")), null, "two events: the script must say which");
  assert.equal(defaultEvent(dev("tag zone")), null);
  assert.equal(defaultEvent(dev("property")), null, "no block events at all");
  assert.equal(defaultEvent(dev("text")), null, "a wire pulse is not a default: Text code usually runs on a channel");
});

// ---------------------------------------------------------------- limits and memory
group("catalog: how many devices, and what they cost");

const DEVICE_LIMITS = [
  // [device, most on a map, memory for the first, memory for each more]
  ["trigger", 5000, 40, 40],
  ["property", 128, 10, 10],
  ["button", 300, 50, 50],
  ["text", 400, 60, 60],
  ["counter", 512, 25, 25],
  ["lifecycle", 16, 50, 50],
  ["end game", 16, 10, 10],
  ["zone", 64, 300, 200],
  ["character", 300, 200, 200],
  ["map", 1, 0, 0],
  ["prop", 5000, 10, 10],
];

for (const [deviceName, max, first, next] of DEVICE_LIMITS) {
  test(`${deviceName}: at most ${max}, memory ${first} then ${next}`, () => {
    assert.equal(deviceMax(dev(deviceName)), max);
    assert.deepEqual(deviceMemory(dev(deviceName)), { first, next });
  });
}

test("every device has a sensible limit and cost", () => {
  for (const d of allDevices()) {
    const max = deviceMax(d);
    const memory = deviceMemory(d);
    assert.ok(Number.isInteger(max) && max >= 1, `${d.name}: max ${max}`);
    assert.ok(Number.isFinite(memory.first) && memory.first >= 0, `${d.name}: first ${memory.first}`);
    assert.ok(Number.isFinite(memory.next) && memory.next >= 0, `${d.name}: next ${memory.next}`);
    assert.ok(memory.first <= catalog.maxMemory, `${d.name}: one device costs more than a whole map holds`);
  }
});

// ---------------------------------------------------------------- blocks
group("catalog: block types");

test("blockSpec describes a block's inputs, fields and output", () => {
  const setProperty = blockSpec("set_property");
  assert.equal(setProperty.statement, true);
  assert.deepEqual(setProperty.inputs.map((i) => i.name), ["set_property", "value"]);
  assert.equal(setProperty.toolbox, "Essentials");
  const getProperty = blockSpec("get_property");
  assert.equal(getProperty.statement, false);
  assert.deepEqual(getProperty.out, ["String", "Number", "Boolean"]);
  const arithmetic = blockSpec("math_arithmetic");
  assert.deepEqual(arithmetic.fields[0].options, ["ADD", "MINUS", "MULTIPLY", "DIVIDE", "POWER"]);
  assert.deepEqual(arithmetic.out, ["Number"]);
  assert.equal(blockSpec("nope"), null);
});

const BLOCK_LABELS = [
  ["Send Notification", "send_custom_notification"],
  ["send notification", "send_custom_notification"],
  ["send_custom_notification", "send_custom_notification"],
  ["Broadcast Message On Channel", "message_broadcaster"],
  ["Get Property", "get_property"],
  ["Set Property", "set_property"],
  ["Grant Player Selected Item", "grant"],
  ["grant", "grant"],
  ["Triggering Player's Name", "current_character_name"],
  ["triggering players name", "current_character_name"],
  ["Other Player's Name", "other_character_name"],
  ["controls_if", "controls_if"],
  ["CONTROLS_IF", "controls_if"],
  ["Get Minutes", "get_minutes"],
  ["Set Header", "set_header"],
  ["Convert Number To Text (With Commas)", "number_with_commas"],
  ["random integer", "math_random_int"],
  ["Seconds Into Game", "seconds_into_game"],
  ["is a live game", "is_a_live_game"],
];

for (const [written, type] of BLOCK_LABELS) {
  test(`block "${written}" is ${type}`, () => {
    assert.equal(findBlockType(written), type);
  });
}

test("every block type is found by its own id", () => {
  for (const type of Object.keys(catalog.blocks)) assert.equal(findBlockType(type), type);
});

test("an unknown or empty block name gives null", () => {
  for (const nothing of ["nope", "", null, undefined, "?"]) assert.equal(findBlockType(nothing), null, JSON.stringify(nothing));
});

test("when two blocks share a label, the one that can run is chosen", () => {
  // "length of" is both the Text block (in the toolbox) and the list block (not in the
  // toolbox, so code using it never runs). Only the first is useful to a script.
  assert.equal(findBlockType("length of"), "text_length");
});

test("only toolbox blocks, variable blocks and the device's own blocks are allowed", () => {
  for (const ok of ["set_property", "get_property", "message_broadcaster", "controls_if", "logic_compare", "math_arithmetic", "text_join", "variables_set", "variables_get", "math_change"]) {
    assert.equal(blockAllowed(ok, null), true, `${ok} should be allowed`);
  }
  for (const never of ["math_modulo", "logic_negate", "text_append", "controls_repeat_ext", "lists_length", "text_reverse", "variables_get_dynamic", "question_answering_streak", "nope"]) {
    assert.equal(blockAllowed(never, null), false, `${never} should not be allowed`);
  }
});

test("a device block is allowed on its own device only", () => {
  assert.equal(blockAllowed("set_billboard_text", dev("text")), true);
  assert.equal(blockAllowed("set_billboard_text", dev("trigger")), false);
  assert.equal(blockAllowed("grant", dev("item granter")), true);
  assert.equal(blockAllowed("grant", dev("trigger")), false);
  assert.equal(blockAllowed("set_gui_text", dev("game overlay")), true);
  assert.equal(blockAllowed("set_gui_text", dev("text")), false);
  assert.equal(blockAllowed("controls_if", dev("property")), true, "toolbox blocks work everywhere");
});

test("every toolbox block is allowed everywhere, and every device block on its device", () => {
  for (const category of catalog.toolbox) for (const type of category.types) assert.equal(blockAllowed(type, null), true, type);
  for (const d of allDevices()) for (const type of d.blocks) assert.equal(blockAllowed(type, d), true, `${type} on ${d.name}`);
});

test("devicesWithBlock lists the devices that own a block", () => {
  assert.deepEqual(devicesWithBlock("grant").map((d) => d.name), ["Item Granter"]);
  assert.deepEqual(devicesWithBlock("set_billboard_text").map((d) => d.name), ["Text"]);
  assert.deepEqual(devicesWithBlock("set_property"), [], "a toolbox block belongs to no device");
  assert.deepEqual(devicesWithBlock("nope"), []);
});

// ---------------------------------------------------------------- small helpers
group("catalog: helpers");

test("norm keeps letters and digits only, in lowercase", () => {
  assert.equal(norm("Game Overlay"), "gameoverlay");
  assert.equal(norm("gameOverlay"), "gameoverlay");
  assert.equal(norm("game-overlay"), "gameoverlay");
  assert.equal(norm("Visible In-Game"), "visibleingame");
  assert.equal(norm(5), "5");
  assert.equal(norm(null), "");
  assert.equal(norm(undefined), "");
});

test("closest ranks the nearest names first and respects the limit", () => {
  assert.ok(closest("triger", ["Trigger", "Counter", "Text"]).includes("Trigger"));
  assert.equal(closest("Text", ["Trigger", "Text", "Text Box"])[0], "Text");
  assert.deepEqual(closest("", ["a"]), []);
  assert.equal(closest("team", ["Team 1", "Team 2", "Team 3", "Team 4", "Team 5"], 2).length, 2);
  assert.deepEqual(closest("zzzz", ["Trigger", "Counter"]), []);
});
