#!/usr/bin/env node
/**
 * Writes docs/DEVICES.md: every device type of Gimkit Creative that an ordinary account can
 * place, with its options, wire connections, block-code events, own blocks, memory cost and
 * limits — and a short list of the device types such an account cannot place.
 *
 *   node scripts/make-device-docs.mjs            write docs/DEVICES.md
 *   node scripts/make-device-docs.mjs --check    write nothing; exit 1 when the file is out of date
 *   node scripts/make-device-docs.mjs --stdout   print the page instead of writing it
 *
 * Everything comes from the SDK's own tables (src/data/catalog.json) through the functions
 * the SDK itself uses (src/catalog.mjs), so the page says what the SDK accepts. Before a
 * line is written it is tried: every device word goes through the command parser, every
 * choice through the option check, every event and wire name through the lookups, the wiring
 * of a Wire Repeater through the SDK's own wire rules, and every "write it as" block form
 * through the block compiler. A form that does not pass is not printed; the script says so
 * on standard error.
 *
 * Two things on the page are not in Gimkit's tables; they were measured on the real server
 * (docs/PROTOCOL.md): how a Wire Repeater is wired and that a pulse passes through it
 * (section 12), and that a number default outside its option's limits is stored as the
 * nearest limit (sections 1 and 5).
 *
 * The page has no date of its own and nothing random in it: running the script twice gives
 * the identical file.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  loadCatalog,
  allDevices,
  findDevice,
  deviceBlocked,
  optionBlocked,
  allowedChoices,
  deviceMemory,
  deviceMax,
  findEvent,
  defaultEvent,
  findWire,
  findOptions,
  requireOption,
  coerceOptionValue,
  displayOptionValue,
  channelDirection,
  blockSpec,
  findItem,
  findTerrain,
  setAccountRoleLevel,
} from "../src/catalog.mjs";
import { parseCommand, DEVICE_OPTIONS } from "../src/commands.mjs";
import { compileBlocks } from "../src/blocks.mjs";
import { resolveWireEnds } from "../src/direct/editor.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(here, "..", "docs", "DEVICES.md");

/** The page describes an ordinary map maker's account, whatever GKC_ROLE_LEVEL says in this shell. */
const ORDINARY_ROLE = 50;
setAccountRoleLevel(ORDINARY_ROLE);

const cat = loadCatalog();
const problems = []; // things the page could not say, told on standard error

// ---------------------------------------------------------------- small helpers
const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 20 }) : String(n));
const byName = (a, b) => a.name.localeCompare(b.name, "en");
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** Text that Markdown shows as it is (also inside a table cell). */
const esc = (s) => oneLine(s).replace(/[\\`*_|<>[\]~]/g, (ch) => (ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : `\\${ch}`));
/** Text in code style; a backtick or a bar inside it would break the cell, so those are spelled out. */
const code = (s) => `\`${oneLine(s).replace(/`/g, "'").replace(/\|/g, "\\|")}\``;
/** The anchor GitHub gives a heading. */
const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
const sentence = (s) => {
  const t = oneLine(s);
  return !t ? "" : /[.!?]$/.test(t) ? t : `${t}.`;
};
/** Gimkit's two kinds of map, in words. */
const styleWords = (styles) => styles.map((s) => (s === "topDown" ? "top-down" : s)).join(" / ");
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** "a", "a or b", "a, b or c". */
const anyOf = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`);

// ---------------------------------------------------------------- how a device is written
/** The word(s) a script writes after `place` for this device — tried in the command parser. */
function placeWord(d) {
  const plain = d.name.toLowerCase();
  for (const word of [plain, `"${d.name}"`]) {
    try {
      const action = parseCommand(`place ${word} "X" at r0c0`);
      if (action && action.deviceType === d.name) return word;
    } catch {
      /* try the next way of writing it */
    }
  }
  problems.push(`${d.name}: no way of writing its type was accepted by the command parser`);
  return `"${d.name}"`;
}

/** The four devices that have a command of their own: how it starts, and the kind of action it must give. */
const OWN_COMMAND = {
  property: { head: "property score = 0", kind: "property", sets: "its name, its type, what it starts as and its scope", extra: " Optional words after the value: `type Number` / `type Text` / `type True/False`, and `scope global` / `scope player` / `scope team`." },
  button: { head: 'button "Name" transmits <channel>', kind: "button", sets: "“When button pressed, transmit on”", words: "button" },
  trigger: { head: 'trigger "Name" receives <channel>', kind: "trigger", sets: "“Trigger when receiving on”", words: "trigger" },
  textBillboard: { head: 'text "Hello"', kind: "text", sets: "what the Text shows", words: "text" },
};

/** The line about a device's own command (Property, Button, Trigger, Text), with the words it takes — or null. */
function ownCommand(d) {
  const own = OWN_COMMAND[d.id];
  if (!own) return null;
  const table = own.words ? DEVICE_OPTIONS[own.words] || {} : {};
  const listed = [];
  const sample = [];
  const used = new Set();
  for (const [word, spec] of Object.entries(table)) {
    const option = d.options.find((o) => o.key === spec.option);
    if (!option) {
      problems.push(`${d.name}: the command word "${word}" sets an option the device does not have`);
      continue;
    }
    const value = spec.flag ? "" : option.type === "numberInput" ? " N" : option.type === "color" ? " <colour>" : option.kind === "channel" ? " <channel>" : ' "…"';
    const what = spec.flag ? `${esc(option.label)} = ${esc(displayOptionValue(option, coerceOptionValue(d, option, spec.value)))}` : esc(option.label);
    listed.push(`\`${word}${value}\` (${what})`);
    if (!used.has(spec.option)) {
      used.add(spec.option);
      sample.push(spec.flag ? word : `${word} ${option.type === "numberInput" ? String(option.min ?? 1) : option.type === "color" ? "#ff0000" : option.kind === "channel" ? "done" : '"Hi"'}`);
    }
  }
  // The command as the page shows it, with every word once, must be one the parser reads as this kind of command.
  const line = `${own.head.replace("<channel>", "go")}${sample.length ? ` ${sample.join(" ")}` : ""} at r0c0`;
  try {
    const action = parseCommand(line);
    if (!action || action.kind !== own.kind) throw new Error("read as another command");
  } catch (err) {
    problems.push(`${d.name}: its own command is not read by the parser (${line}): ${err.message}`);
    return null;
  }
  return `- **Its own command:** \`${own.head}\` sets ${own.sets} in one line. When the line ends with \`at <position>\` and the device is not on the map yet, it is placed there too (default driver).${listed.length ? ` Words that may follow: ${listed.join(", ")}.` : ""}${own.extra || ""}`;
}

// ---------------------------------------------------------------- options
/** A stored value the way the editor shows it. */
function shown(o, value) {
  if (value === undefined || value === null) return "—";
  if (value === "") return "(empty)";
  if (o.type === "select") {
    const hit = (o.choices || []).find(([v]) => v === value);
    return hit ? esc(hit[1]) : code(value);
  }
  if (o.type === "itemId") return findItem(value) ? esc(findItem(value).name) : code(value);
  if (o.type === "terrainId") return findTerrain(value) ? esc(findTerrain(value).name) : code(value);
  if (o.type === "skinId") {
    const skin = (cat.skins || []).find((x) => x.id === value);
    return skin ? esc(skin.name) : code(value);
  }
  if (o.type === "color") return code(value);
  if (typeof value === "number") return num(value);
  if (Array.isArray(value)) return value.length ? esc(value.join(", ")) : "(none)";
  return esc(displayOptionValue(o, value));
}

/**
 * What a device that has just been placed has for this option. Gimkit's server moves a number
 * that is outside the option's limits to the nearest limit (docs/PROTOCOL.md sections 1 and 5:
 * a Ball Capture Zone's table default of 200 is stored as 250), so that is what it starts as.
 */
function startsAs(o) {
  if (o.type === "numberInput" && typeof o.default === "number") {
    if (o.min !== undefined && o.default < o.min) return o.min;
    if (o.max !== undefined && o.default > o.max) return o.max;
  }
  return o.default;
}

/** The choices of a select option this account may pick, long lists shortened with the count. */
function choiceList(d, o) {
  const allowed = allowedChoices(o);
  // What the page says to write must be what the SDK accepts.
  if (!optionBlocked(d, o)) {
    for (const [value, label] of allowed) {
      let got;
      try {
        got = coerceOptionValue(d, o, String(label));
      } catch (err) {
        problems.push(`${d.name} / ${o.label}: the choice "${label}" is refused (${err.message})`);
        continue;
      }
      if (got !== value) problems.push(`${d.name} / ${o.label}: writing "${label}" picks another choice`);
    }
  }
  const names = allowed.map(([, label]) => esc(label));
  const text = names.length > 12 ? `${names.slice(0, 6).join(" · ")} · … · ${names[names.length - 1]} (${num(names.length)} choices)` : names.length === 2 ? names.join(" or ") : names.join(" · ");
  const notes = [];
  const staff = (o.choices || []).filter((c) => !allowed.includes(c));
  if (staff.length) notes.push(`Gimkit staff only: ${staff.map((c) => esc(c[1])).join(", ")}`);
  const styled = allowed.filter((c) => c[2] && c[2].styles);
  for (const c of styled) notes.push(`${esc(c[1])}: only in ${styleWords(c[2].styles)} maps`);
  return { text, notes };
}

function numberRange(o) {
  const whole = o.step === 1;
  const what = whole ? "a whole number" : "a number";
  let range = "";
  if (o.min !== undefined && o.max !== undefined) range = ` from ${num(o.min)} to ${num(o.max)}`;
  else if (o.min !== undefined) range = `, ${num(o.min)} or more`;
  else if (o.max !== undefined) range = `, ${num(o.max)} or less`;
  const step = o.step && !whole ? `, in steps of ${num(o.step)}` : "";
  return `${what}${range}${step}${o.allowEmpty ? ", or `none`" : ""}`;
}

/** What a script may write for this option: { text, notes }. */
function accepts(d, o) {
  const notes = [];
  switch (o.type) {
    case "select": {
      const list = choiceList(d, o);
      return list;
    }
    case "numberInput":
      return { text: numberRange(o), notes };
    case "textInput": {
      const dir = channelDirection(o);
      const what = o.kind === "channel" ? `a channel name${dir === "in" ? " (the device listens on it)" : dir === "out" ? " (the device sends on it)" : ""}` : o.kind === "property" ? "the name of a property" : "text";
      return { text: `${what}${o.maxLength ? `, up to ${num(o.maxLength)} characters` : ""}`, notes };
    }
    case "color":
      return { text: "a colour: `#rrggbb`, or a name such as `red`", notes };
    case "itemId":
      return { text: "the name of an item, or `none`", notes };
    case "terrainId":
      return { text: "the name of a terrain", notes };
    case "skinId":
      return { text: "the name of a skin, or `none`", notes };
    case "itemsList":
      return { text: `names of items with commas between them${o.maxItems ? ` (at most ${num(o.maxItems)})` : ""}, or \`none\``, notes };
    default:
      return { text: o.type === "customAssetId" ? "the id of a custom asset (passed on as written; the SDK does not check it)" : `${esc(o.type)} (passed on as written; the SDK does not check it)`, notes };
  }
}

/** A value a hide rule compares with, as the editor shows it. */
function ruleValue(d, key, value) {
  const o = d.options.find((x) => x.key === key);
  if (!o) return code(value);
  if (o.type === "select") {
    const hit = (o.choices || []).find(([v]) => v === value);
    if (hit) return esc(hit[1]);
  }
  return typeof value === "number" ? num(value) : esc(String(value));
}

/**
 * "Shown only when …" from Gimkit's hide rule. The rule lists groups; the option is hidden
 * when every condition of some group holds — so it is shown when, in every group, at least
 * one condition does not hold. A condition on something the device has no option for can
 * never hold (Gimkit's own table has one such slip), so it is left out.
 */
function shownWhen(d, o) {
  if (!o.hideIf) return "";
  const has = (key) => d.options.some((x) => x.key === key);
  const label = (key) => {
    const o2 = d.options.find((x) => x.key === key);
    const shared = d.options.filter((x) => x.label === o2.label).length > 1;
    return `“${esc(o2.label)}”${shared ? ` (${code(key)})` : ""}`;
  };
  const not = (c) => {
    const v = c.value;
    const unset = v === undefined || v === null;
    switch (c.compare || "EQUAL") {
      case "NOT_EQUAL":
        return unset ? `${label(c.key)} is not set` : `${label(c.key)} is ${ruleValue(d, c.key, v)}`;
      case "EQUAL":
        return unset ? `${label(c.key)} is set` : `${label(c.key)} is not ${ruleValue(d, c.key, v)}`;
      case "LESS_THAN":
        return `${label(c.key)} is ${ruleValue(d, c.key, v)} or more`;
      case "GREATER_THAN":
        return `${label(c.key)} is ${ruleValue(d, c.key, v)} or less`;
      case "LESS_THAN_OR_EQUAL":
        return `${label(c.key)} is more than ${ruleValue(d, c.key, v)}`;
      case "GREATER_THAN_OR_EQUAL":
        return `${label(c.key)} is less than ${ruleValue(d, c.key, v)}`;
      default:
        return null;
    }
  };
  const parts = [];
  for (const group of o.hideIf) {
    if (group.some((c) => !has(c.key))) continue; // this group can never hide the option
    const alternatives = group.map(not);
    if (alternatives.some((a) => a === null)) {
      problems.push(`${d.name} / ${o.label}: a hide rule the page cannot put in words (${JSON.stringify(group)})`);
      continue;
    }
    // Several conditions on one option ("is not A" and "is not B") read better as "is A or B".
    const sameKey = group.length > 1 && group.every((c) => c.key === group[0].key && c.compare === "NOT_EQUAL");
    const text = sameKey ? `${label(group[0].key)} is ${anyOf(group.map((c) => ruleValue(d, c.key, c.value)))}` : anyOf(alternatives);
    parts.push(group.length > 1 && !sameKey ? `(${text})` : text);
  }
  return parts.length ? `Shown only when ${parts.join(" and ")}.` : "";
}

function optionRows(d) {
  const labelCount = new Map();
  for (const o of d.options) labelCount.set(o.label, (labelCount.get(o.label) || 0) + 1);
  const rows = [];
  for (const o of d.options) {
    const shared = labelCount.get(o.label) > 1;
    // The label must lead to this option (or, for a shared label, to one of its twins).
    const hits = findOptions(d, o.label);
    if (!hits.length || hits[0].ambiguous || !hits.some((h) => h.key === o.key)) problems.push(`${d.name}: the label "${o.label}" does not lead to its option`);
    else if (requireOption(d, o.key).key !== o.key) problems.push(`${d.name}: the name ${o.key} does not lead to its option`);
    const a = accepts(d, o);
    const notes = [];
    if (o.description) notes.push(sentence(esc(o.description)));
    if (optionBlocked(d, o)) notes.push("**Gimkit staff only** — an ordinary account cannot change it.");
    const when = shownWhen(d, o);
    if (when) notes.push(when);
    if (o.styles) notes.push(`Only in ${styleWords(o.styles)} maps.`);
    if (o.hidden) notes.push("*Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same.");
    if (o.itemTypes) notes.push(`Items of this kind only: ${o.itemTypes.map(esc).join(", ")}.`);
    for (const n of a.notes) notes.push(sentence(n));
    if (shared) notes.push(`Shares its label with ${plural(labelCount.get(o.label) - 1, "other option")}: write ${code(o.key)} to mean exactly this one.`);
    const start = startsAs(o);
    if (start !== o.default) notes.push(`Gimkit's own table gives ${shown(o, o.default)} here, which is outside the limits; Gimkit moves it to the nearest limit, so a device that is placed has ${shown(o, start)}.`);
    rows.push(`| ${esc(o.label)}${shared ? `<br>${code(o.key)}` : ""} | ${a.text} | ${shown(o, start)} | ${notes.join(" ")} |`);
  }
  return rows;
}

// ---------------------------------------------------------------- block code
/** Device types whose one block code runs "when triggered" and that can be triggered by a channel. */
const triggeredByChannel = (d) => !d.channelBlocks && d.options.some((o) => o.key === "triggerWhenReceivingOnChannel") && d.events.some((e) => e.type === "WHEN_TRIGGERED");

function eventWords(d) {
  const words = [];
  for (const e of d.events) {
    const name = e.name.replace(/\.+$/, "");
    if (findEvent(d, name) !== e) {
      problems.push(`${d.name}: the event name "${name}" does not lead to its event`);
      continue;
    }
    words.push({ event: e, text: e.type === "WHEN_TRIGGERED" && /^when triggered$/i.test(name) ? "`when triggered`" : `\`when "${name}"\`` });
  }
  return words;
}

/** Shorter ways the block language has for some device blocks. Each is compiled before it is printed. */
const SHORT_FORMS = {
  set_billboard_text: 'text = "Hello"',
  set_gui_text: 'text = "Hello"',
  set_text_color: 'textcolor("#ff0000")',
  send_custom_notification: 'notify("Title", "Content")',
  damage_custom: "damage(10)",
  grant_health_custom: "heal(10)",
  grant: "grant()",
  grant_custom: "grant(5)",
  set_header: 'header("Hello")',
  set_content: 'content("Hello")',
  get_amount: "set X = amount()",
  player_position_detector_player_x_position: "set X = playerx()",
  player_position_detector_player_y_position: "set Y = playery()",
  get_current_prop_health: "set H = prophealth()",
  get_current_prop_health_percent: "set H = prophealthpercent()",
  get_max_prop_health: "set H = propmaxhealth()",
  knockout_manager_other_character_name: "set N = other.name",
  knockout_manager_other_character_id: "set N = other.id",
  knockout_manager_other_character_team_number: "set N = other.team",
  knockout_manager_other_character_get_property: 'set V = other.prop("score")',
  knockout_manager_other_character_set_property: "other property score = 1",
  knockout_manager_other_character_message_broadcaster: 'other broadcast "knocked-out"',
  tag_zone_other_character_name: "set N = other.name",
  tag_zone_other_character_team_number: "set N = other.team",
};

/** Does this program compile for the device, without a complaint, into (among others) this block? */
function compilesTo(program, d, type) {
  try {
    const r = compileBlocks(program, { device: d.id });
    return r.errors.length === 0 && r.blockTypes.includes(type);
  } catch {
    return false;
  }
}

const sampleFor = (check) => ((check || []).includes("Number") ? "5" : (check || []).includes("Boolean") ? "true" : '"Hello"');

/** How to write one of the device's own blocks: the short form if there is one, else by the block's name. */
function blockForm(d, type) {
  const spec = blockSpec(type);
  const name = spec.label.split("?")[0].trim() || spec.label.replace(/\s*\?/g, "").trim();
  const values = spec.inputs.filter((i) => i.kind === "value");
  const tries = [];
  if (SHORT_FORMS[type]) tries.push(SHORT_FORMS[type]);
  if (spec.out === undefined) {
    const args = [...values.map((i) => sampleFor(i.check)), ...(spec.fields || []).map((f) => (f.kind === "colour" ? '"#ff0000"' : f.options ? JSON.stringify(f.options[0]) : JSON.stringify(f.default ?? "")))];
    tries.push(`block "${name}"${args.length ? ` ${args.join(", ")}` : ""}`);
  } else {
    tries.push(`set X = ${type}(${values.map((i) => sampleFor(i.check)).join(", ")})`);
  }
  const form = tries.find((t) => compilesTo(t, d, type));
  if (!form) problems.push(`${d.name}: no way of writing its block "${name}" compiled`);
  const kindOf = (check) => (!check || check.length !== 1 ? "a value" : check[0] === "Number" ? "a number" : check[0] === "Boolean" ? "true or false" : check[0] === "String" ? "text" : "a value");
  const takes = [...values.map((i) => kindOf(i.check)), ...(spec.fields || []).map((f) => (f.kind === "colour" ? "a colour" : "a setting"))];
  const out = spec.out === undefined ? null : spec.out === "any" || spec.out.length > 1 ? "a value" : spec.out[0] === "Number" ? "a number" : spec.out[0] === "Boolean" ? "true or false" : "text";
  const does = out ? `gives ${out}${takes.length ? `; takes ${takes.join(", ")}` : ""}` : `does something${takes.length ? `; takes ${takes.join(", ")}` : ""}`;
  return { name, does, form };
}

// ---------------------------------------------------------------- wires of a Wire Repeater
/**
 * How a Wire Repeater is wired. Gimkit's table lists no connections for it: a wire starts or
 * ends at a repeater without naming one (measured on the real editor, docs/PROTOCOL.md
 * section 12). Each line is tried through the SDK's own wire rules before it is printed;
 * when they say something else, the plain "none" lines are printed and the script says so.
 */
function repeaterWires(d) {
  const button = findDevice("button");
  const text = findDevice("text");
  const samples = [`wire "Button" -> "Name"`, `wire "Name" -> "Sign" "Run wire pulse block"`, `wire "Name" -> "Other Repeater"`];
  try {
    for (const line of samples) if (parseCommand(line).kind !== "wire") throw new Error(`${line} is not read as a wire`);
    const into = resolveWireEnds(button, d);
    const outOf = resolveWireEnds(d, text, null, "Run wire pulse block");
    const between = resolveWireEnds(d, d);
    const named = [into.inn.id, outOf.out.id, between.out.id, between.inn.id].filter((id) => id !== undefined && id !== null);
    if (named.length) throw new Error("a connection is used on the repeater's side");
    if (!into.out.id || !outOf.inn.id) throw new Error("the other device's side has no connection");
    let refused = false;
    try {
      resolveWireEnds(button, d, null, "Trigger");
    } catch {
      refused = true;
    }
    if (!refused) throw new Error("a connection named on the repeater's side is accepted");
  } catch (err) {
    problems.push(`${d.name}: its wiring is not what this page would say (${err.message})`);
    return null;
  }
  return [
    `- **Wires:** a wire can start or end at a Wire Repeater, and names nothing on this side — a repeater has no named connections: ${samples.map((x) => code(x)).join(", ")}. The other device's side is written as always. A connection named on the repeater's side is an error.`,
    `- **In a game** a pulse that arrives passes straight through. Measured in a test game ([PROTOCOL.md](PROTOCOL.md), section 12): a Button press went Button → Repeater → Repeater → Text and ran the Text's “On wire pulse” block code. Its two options were measured too: **Delay** holds the pulse back for that many seconds, and **Allowed Team** lets only that team's pulses through (the one player of a test game is on Team 1). ${code("gkc simulate")} plays a repeater the same way.`,
    `- **What it is for:** Gimkit keeps one wire from a device to another, so a second input of the same device is reached through a repeater: ${code(`wire "A" -> "B" "<one input>"`)}, ${code(`wire "A" -> "Name"`)}, ${code(`wire "Name" -> "B" "<another input>"`)}. Each wire costs ${num((cat.costs || {}).wire)} memory, also to or from a repeater.`,
  ];
}

// ---------------------------------------------------------------- one device
function deviceSection(d) {
  const lines = [];
  const mem = deviceMemory(d);
  const max = deviceMax(d);
  const isMap = d.id === "mapOptions";
  const word = isMap ? null : placeWord(d);
  lines.push(`## ${d.name}`, "");
  if (d.description) lines.push(sentence(esc(d.description)), "");
  else if (d.id === "prop") lines.push("Gimkit's tables give no description. A Prop is one of Gimkit's ready-made pieces of scenery, such as “Tree (Red)” or “3D Printer”.", "");

  if (isMap) {
    lines.push("Every map has these options once. They are not a device to place: write `option map \"Label\" = value`, or several at once with `options map { Label = value }`.", "");
  } else if (d.id === "prop") {
    lines.push(`- **In a script:** \`place ${word} "Name" at r0c0 { Prop = <name of the prop> }\` — a Prop must be told which prop it shows. \`gkc props <words>\` searches the ${num((cat.props || []).length)} props.`);
  } else {
    lines.push(`- **In a script:** \`place ${word} "Name" at r0c0\``);
  }
  const own = ownCommand(d);
  if (own) lines.push(own);
  if (!isMap) {
    lines.push(`- **Memory:** ${mem.first === mem.next ? `${num(mem.first)} for each one` : `${num(mem.first)} for the first, ${num(mem.next)} for each one after it`}. **At most** ${num(max)} in a map.`);
  }
  if (d.styles) lines.push(`- **Only in ${styleWords(d.styles)} maps.**`);
  if (d.seasonTicket) lines.push("- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.");

  // wires
  const wireNames = (dir) => {
    const list = d.wires[dir] || [];
    for (const w of list) if (findWire(d, dir, w.name) !== w) problems.push(`${d.name}: the wire name "${w.name}" does not lead to its connection`);
    return list.length ? list.map((w) => `"${esc(w.name)}"`).join(", ") : "none";
  };
  const repeater = d.id === "wireRepeater" ? repeaterWires(d) : null;
  if (repeater) lines.push(...repeater);
  else if (!isMap) {
    lines.push(`- **Wires out** (what it can start a wire with): ${wireNames("out")}`);
    lines.push(`- **Wires in** (what a wire can make it do): ${wireNames("in")}`);
  }

  // block code
  const events = eventWords(d);
  if (!isMap) {
    if (!events.length && !d.channelBlocks) lines.push("- **Block code:** none. Put the code on a Trigger and let this device trigger it.");
    else {
      const all = [...events.map((e) => e.text), ...(d.channelBlocks ? ["`on <channel>`"] : [])];
      const dflt = defaultEvent(d);
      const dfltWord = dflt ? (events.find((e) => e.event === dflt) || {}).text : null;
      let note = "";
      if (dfltWord && all.length === 1) note = " — a `blocks` command that names no event means this one";
      else if (dfltWord) note = ` — a \`blocks\` command that names no event means ${dfltWord}`;
      else if (all.length === 1 && d.channelBlocks) note = " — a `blocks` command must name the channel";
      else if (all.length > 1) note = " — a `blocks` command must say which";
      lines.push(`- **Block code runs:** ${all.join(", ")}${note}.${triggeredByChannel(d) ? " `on <channel>` is also accepted here and means the channel that triggers the device." : ""}`);
    }
  }
  lines.push("");

  // own blocks
  if (d.blocks.length) {
    lines.push(`### Its own blocks`, "", "Besides the blocks every block code has, block code on this device can use:", "", "| Block | What it does | Write it as |", "|---|---|---|");
    for (const type of d.blocks) {
      const b = blockForm(d, type);
      lines.push(`| ${esc(b.name)} | ${b.does} | ${b.form ? code(b.form) : "—"} |`);
    }
    lines.push("");
  }

  // options
  lines.push(`### Options (${num(d.options.length)})`, "");
  if (d.options.length) lines.push("| Option | What to write | Starts as | What it does |", "|---|---|---|---|", ...optionRows(d), "");
  else lines.push("None.", "");
  lines.push("[Back to the list](#the-devices)", "");
  return lines;
}

// ---------------------------------------------------------------- the page
function build() {
  const all = allDevices();
  const usable = all.filter((d) => !deviceBlocked(d)).sort(byName);
  const blocked = all.filter((d) => deviceBlocked(d)).sort(byName);
  const optionCount = usable.reduce((n, d) => n + d.options.length, 0);
  const costs = cat.costs || {};
  const limits = cat.limits || {};
  const L = [];

  L.push("# Devices", "");
  L.push("<!-- GENERATED FILE. Do not edit it by hand: change scripts/make-device-docs.mjs and run `npm run docs:devices`. -->", "");
  L.push(`Every device an ordinary Gimkit account can put in a Gimkit Creative map with this SDK — ${num(usable.length)} of them — and everything a script can set on each: its ${num(optionCount)} options, its wire connections, when its block code runs, and the blocks only it has. At the end is the list of the ${num(blocked.length)} device types an ordinary account cannot place.`, "");
  L.push(`This page is written by a script (\`npm run docs:devices\`, which runs \`node scripts/make-device-docs.mjs\`) from the SDK's copy of Gimkit's own tables, read from the editor on ${cat.capturedAt || "an unknown date"}. It says the same as \`gkc device <name>\`. After a Gimkit update, \`gkc catalog --refresh\` reads the tables again and the script writes this page again.`, "");
  L.push("The command language itself is in [LANGUAGE.md](LANGUAGE.md); getting started is in the [README](../README.md).", "");

  L.push("## How to read a device's section", "");
  L.push("**Placing it.** Each section starts with the line that places the device. Any way of writing the name works (`item granter`, `Item Granter`, `itemgranter`); the name in quotes is the name *you* give this one device, so that later lines can find it.", "");
  L.push("**Setting its options.** Write the label from the *Option* column and a value from the *What to write* column — when you place the device, or later:", "");
  L.push("```gkc", 'place trigger "Gate" at r0c0 { Trigger Delay = 2; Max Triggers = 3 }', 'options "Gate" { Visible In-Game = No }', 'option "Gate" "Active On Game Start" = No', "```", "");
  L.push("- Capital letters and spaces in a label do not matter. A label may be shortened as long as it still means one option only (`Delay` for a Trigger's “Trigger Delay”).");
  L.push("- Write an option once in a command. The same option twice — also under two spellings, such as `Trigger Delay` and `Delay` — is refused.");
  L.push("- An option that holds text keeps the words exactly as written (`Yes` stays the word “Yes”, `007` stays “007”). An apostrophe inside a word is a letter: `Text = Don't touch` needs no quotes.");
  L.push("- *Yes or No* can also be written `true` / `false` or `on` / `off`. For a list of choices, write the choice as it is shown here.");
  L.push("- A *channel name* or the *name of a property* is any text you choose. Capital letters count: `Go` and `go` are two different channels.");
  L.push("- A *colour* is `#rrggbb` (for example `#ff0000`) or one of these names: black, white, red, green, blue, yellow, orange, purple, pink, gray, cyan, magenta, brown.");
  L.push("- Names of items, terrains and skins are listed by `gkc catalog items`, `gkc catalog terrains` and `gkc catalog skins`.");
  L.push("- A number outside the limits shown, or a choice that is not in the list, is refused by `gkc check` before anything is built. So is a number that does not fit the option's steps (Gimkit would round it without saying so).");
  L.push("- **Gimkit staff only** marks what Gimkit keeps for its own staff. Gimkit ignores such a change from an ordinary account without any message, so the SDK refuses it and says why.");
  L.push("- *Shown only when …*: Gimkit's editor hides the option unless another option has that value. A script can still write it, but it then has no effect, and the SDK warns about that during the run.");
  L.push("- When several options of one device share a label, the label alone means the one the editor would show; the name in `code style` under the label means exactly that option.", "");
  L.push(`**Memory.** A map has ${num(cat.maxMemory)} memory. Each device costs what its section says; on top of that every block code costs ${num(costs.codeGrid)} (however small it is), every wire ${num(costs.wire)}, a floor tile of terrain ${num(costs.nonCollidingTile)} and a wall tile ${num(costs.collidingTile)}. \`gkc check\` adds a script up and says how much it needs.`, "");
  L.push(`**Other limits.** ${num(limits.blocksPerCodeGrid)} blocks in one block code, ${num(limits.codeGridsPerDevice)} block codes on one device, ${num(limits.collidingTiles)} wall tiles in a map, and for each device type the number its section gives.`, "");
  L.push("**Wires.** `wire \"From\" \"output\" -> \"To\" \"input\"` connects one of the *wires out* of a device to one of the *wires in* of another. A side that is not named uses the first connection listed here. Gimkit keeps one wire from a device to another. The [Wire Repeater](#wire-repeater) is the one exception to the names: a wire starts or ends at it without a connection name.", "");
  L.push("**Block code.** `blocks \"Name\" when \"On wire pulse\" { … }` or `blocks \"Name\" on some-channel { … }` writes the code that runs at that moment. The blocks every block code can use are in [LANGUAGE.md](LANGUAGE.md#the-block-code-language); *Its own blocks* lists what only this device adds.", "");

  L.push("## The devices", "");
  L.push("| Device | What Gimkit says it does | Options | Block code |", "|---|---|---|---|");
  for (const d of usable) {
    const has = d.events.length > 0 || d.channelBlocks;
    L.push(`| [${esc(d.name)}](#${slug(d.name)}) | ${d.description ? esc(d.description) : "—"}${d.styles ? ` *(${styleWords(d.styles)} maps only)*` : ""} | ${num(d.options.length)} | ${has ? "yes" : "—"} |`);
  }
  L.push("");

  for (const d of usable) L.push(...deviceSection(d));

  L.push("## Devices an ordinary account cannot place", "");
  L.push(`Gimkit's tables hold ${num(all.length)} device types. An ordinary account has what Gimkit calls role level ${ORDINARY_ROLE}; the ${num(blocked.length)} below need more, or are not placed from the editor at all. This was measured in a real top-down map with an ordinary account ([PROTOCOL.md](PROTOCOL.md), section 5): Gimkit's server ignored every attempt to place one of these, without any message. (The platformer-only ones carry the same staff mark but were not tried.) The SDK therefore refuses them in \`gkc check\`, before anything is built. \`gkc devices --all\` lists them and \`gkc device <name>\` still shows what each would offer.`, "");
  L.push("| Device | What Gimkit says it does | Why it cannot be placed |", "|---|---|---|");
  for (const d of blocked) {
    const staff = d.role && d.role > ORDINARY_ROLE;
    const why = staff ? `Only for Gimkit's own staff (role level ${d.role}).${d.styles ? ` It also exists only in ${styleWords(d.styles)} maps.` : ""}` : sentence(esc(deviceBlocked(d)));
    L.push(`| ${esc(d.name)} | ${d.description ? esc(d.description) : "—"} | ${why} |`);
  }
  L.push("");
  return `${L.join("\n")}`.replace(/\n{3,}/g, "\n\n").replace(/\s*$/, "\n");
}

const page = build();
const args = new Set(process.argv.slice(2));
const unknown = [...args].filter((a) => !["--check", "--stdout"].includes(a));
if (unknown.length) {
  console.error(`Unknown option ${unknown.join(", ")} — this script takes --check (compare only) or --stdout (print only), or nothing.`);
  process.exit(2);
}
for (const p of problems) console.error(`! ${p}`);
if (args.has("--stdout")) {
  process.stdout.write(page);
} else if (args.has("--check")) {
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8").replace(/\r\n/g, "\n") : null;
  if (current === page) console.log("docs/DEVICES.md is up to date.");
  else {
    console.error(current === null ? "docs/DEVICES.md does not exist yet — run: npm run docs:devices" : "docs/DEVICES.md is out of date — run: npm run docs:devices");
    process.exitCode = 1;
  }
} else {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, page);
  const devices = allDevices().filter((d) => !deviceBlocked(d)).length;
  console.log(`Wrote docs/DEVICES.md: ${devices} devices, ${page.split("\n").length - 1} lines.`);
}
if (problems.length) process.exitCode = 1;
