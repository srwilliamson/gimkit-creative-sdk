#!/usr/bin/env node
/**
 * Write AI-GUIDE.md: one long file with everything an AI assistant needs to write a working
 * .gkc script for someone — the rules, scripts that work, the whole language reference, and
 * every device with every setting, straight from the SDK's own tables.
 *
 *   node scripts/make-ai-guide.mjs           write AI-GUIDE.md
 *   node scripts/make-ai-guide.mjs --check   say whether AI-GUIDE.md is up to date (exit 1 if not)
 *
 * The hand-written parts are docs/ai/preface.md (the rules) and docs/ai/patterns.md (scripts
 * that work). Every script in them is checked here, with the same check as `gkc check`, and
 * the guide is not written while one of them has a mistake.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// The SDK writes logs and reports to GKC_OUTPUT_DIR: keep them out of the working folder.
process.env.GKC_OUTPUT_DIR = process.env.GKC_OUTPUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "gkc-ai-guide-"));
const { GkcMap } = await import("../src/index.mjs");
const { setQuiet } = await import("../src/editor/config.mjs");
const { loadCatalog, allDevices, deviceBlocked, optionBlocked, describeOption, describeChoices, displayOptionValue, startValue, deviceMemory, deviceMax, defaultEvent, channelDirection, coerceOptionValue } = await import("../src/catalog.mjs");
setQuiet(true);

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8").replace(/\r\n/g, "\n");
const OUT = path.join(ROOT, "AI-GUIDE.md");
const num = (n) => Number(n).toLocaleString("en-US");

// ------------------------------------------------------------------ the hand-written parts, with their scripts checked
const problems = [];
async function checked(file) {
  const text = read("docs", "ai", file);
  const blocks = [...text.matchAll(/```gkc\n([\s\S]*?)```/g)].map((m) => m[1]);
  for (const [i, src] of blocks.entries()) {
    const { errors, warnings } = await GkcMap.dryRun({ verbose: false }).check(src).catch((err) => ({ errors: [err.message], warnings: [] }));
    for (const e of errors) problems.push(`docs/ai/${file}, script ${i + 1}: ${e}`);
    for (const w of warnings) problems.push(`docs/ai/${file}, script ${i + 1} (warning — a guide's script has none): ${w}`);
    const built = await GkcMap.rehearse({ verbose: false }).run(src).catch((err) => ({ failed: [{ detail: err.message }] }));
    for (const f of built.failed) problems.push(`docs/ai/${file}, script ${i + 1} does not build: ${f.action || ""} ${f.detail}`);
  }
  return text.trimEnd();
}
const preface = await checked("preface.md");
const patterns = await checked("patterns.md");

// ------------------------------------------------------------------ Part 4: every device, compactly
const cat = loadCatalog();
const account = (d) => !deviceBlocked(d);
const devices = allDevices().filter((d) => d.id !== "mapOptions");
const placeable = devices.filter(account).sort((a, b) => a.name.localeCompare(b.name));
const refused = devices.filter((d) => !account(d)).sort((a, b) => a.name.localeCompare(b.name));
const mapOptions = allDevices().find((d) => d.id === "mapOptions");

const styleWords = (styles) => styles.map((s) => (s === "topDown" ? "top-down" : s)).join(" / ");
const anyOf = (list) => (list.length <= 1 ? list[0] || "" : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`);
const sentence = (text) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * "Only when …" in plain words, from Gimkit's hide rule (the wording of docs/DEVICES.md). The
 * rule lists groups; the setting is hidden when every condition of some group holds — so it
 * counts when, in every group, at least one condition does not hold.
 */
function onlyWhen(d, o) {
  if (!o.hideIf) return "";
  const has = (key) => d.options.some((x) => x.key === key);
  const label = (key) => {
    const o2 = d.options.find((x) => x.key === key);
    const shared = d.options.filter((x) => x.label === o2.label).length > 1;
    return `\`${o2.label}\`${shared ? ` (\`${key}\`)` : ""}`;
  };
  const shownValue = (key, value) => {
    const o2 = d.options.find((x) => x.key === key);
    if (o2 && o2.type === "select") {
      const hit = (o2.choices || []).find(([v]) => v === value);
      if (hit) return String(hit[1]);
    }
    return typeof value === "number" ? num(value) : String(value);
  };
  const not = (c) => {
    const v = c.value;
    const unset = v === undefined || v === null;
    switch (c.compare || "EQUAL") {
      case "NOT_EQUAL":
        return unset ? `${label(c.key)} is not set` : `${label(c.key)} is ${shownValue(c.key, v)}`;
      case "EQUAL":
        return unset ? `${label(c.key)} is set` : `${label(c.key)} is not ${shownValue(c.key, v)}`;
      case "LESS_THAN":
        return `${label(c.key)} is ${shownValue(c.key, v)} or more`;
      case "GREATER_THAN":
        return `${label(c.key)} is ${shownValue(c.key, v)} or less`;
      case "LESS_THAN_OR_EQUAL":
        return `${label(c.key)} is more than ${shownValue(c.key, v)}`;
      case "GREATER_THAN_OR_EQUAL":
        return `${label(c.key)} is less than ${shownValue(c.key, v)}`;
      default:
        return null;
    }
  };
  const parts = [];
  // A condition on a setting that is not printed (Gimkit keeps it for its staff) cannot be
  // written and is met by every device an ordinary account places: it is left out.
  const printed = (key) => {
    const o2 = d.options.find((x) => x.key === key);
    return !!o2 && !optionBlocked(d, o2);
  };
  for (const whole of o.hideIf) {
    if (whole.some((c) => !has(c.key))) continue; // this group can never hide the setting
    const group = whole.filter((c) => printed(c.key));
    if (!group.length) continue;
    const alternatives = group.map(not);
    if (alternatives.some((a) => a === null)) continue;
    const sameKey = group.length > 1 && group.every((c) => c.key === group[0].key && c.compare === "NOT_EQUAL");
    const text = sameKey ? `${label(group[0].key)} is ${anyOf(group.map((c) => shownValue(c.key, c.value)))}` : anyOf(alternatives);
    parts.push(group.length > 1 && !sameKey ? `(${text})` : text);
  }
  return parts.length ? ` *Only when ${parts.join(" and ")}.*` : "";
}

/** What a setting takes: every choice (an assistant has to pick one of them, exactly), a range with its step, text. */
function takes(o) {
  if (o.type === "select") {
    const all = describeChoices(o, 1e6);
    return all.includes(" · ") ? all : all.split(", ").join(" · ");
  }
  let text = describeOption(o);
  if (o.type === "numberInput" && o.step && o.step !== 1) text += `, in steps of ${o.step}`;
  const way = channelDirection(o);
  if (way) text += way === "out" ? " (the device sends on it)" : " (the device listens on it)";
  return text;
}

function optionLine(d, o) {
  const twins = d.options.filter((x) => x.label === o.label);
  // "Starts as" is printed only when a script could write that very value (not an internal id).
  let start = "";
  if (!(o.default === undefined || o.default === "" || (Array.isArray(o.default) && !o.default.length))) {
    const shown = displayOptionValue(o, startValue(o));
    try {
      coerceOptionValue(d, o, shown);
      start = ` Starts as ${shown}.`;
    } catch {
      /* a start value no script can write */
    }
  }
  const which = twins.length > 1 ? ` (written as the key \`${o.key}\` when the label alone is not enough)` : "";
  const what = o.description ? ` ${sentence(String(o.description))}` : "";
  const where = o.styles ? ` Only in ${styleWords(o.styles)} maps.` : "";
  return `  - \`${o.label}\`${which}: ${takes(o)}.${start}${what}${onlyWhen(d, o)}${where}`;
}

/** A device's own blocks, as docs/DEVICES.md lists them (name, what it does, how to write it). */
const ownBlocks = new Map();
{
  const pages = read("docs", "DEVICES.md").split(/^## /m);
  for (const page of pages) {
    const name = page.slice(0, page.indexOf("\n")).trim();
    const at = page.indexOf("### Its own blocks");
    if (at < 0) continue;
    const rows = [];
    for (const line of page.slice(at).split("\n").slice(1)) {
      if (line.startsWith("### ")) break;
      const m = line.match(/^\| (.+?) \| (.+?) \| `(.+)` \|$/);
      if (m && m[1] !== "Block") rows.push({ name: m[1], does: m[2], form: m[3] });
    }
    if (rows.length) ownBlocks.set(name, rows);
  }
}
function deviceEntry(d) {
  const mem = deviceMemory(d);
  const max = deviceMax(d);
  const L = [`### ${d.name}`, ""];
  if (d.description) L.push(sentence(String(d.description)), "");
  if (d.id === "prop") L.push('- Place it: `place prop "Name" at world x,y { Prop = <a prop name from Part 5> }` — a Prop must be told which prop it shows.');
  else L.push(`- Place it: \`place ${d.name.toLowerCase()} "Name" at world x,y\``);
  if (d.styles && !d.styles.includes("topDown")) L.push(`- **Only in ${styleWords(d.styles)} maps.** An ordinary Creative map is top-down: there the build refuses this device. Ask the person which kind of map they have before using it.`);
  if (d.seasonTicket) L.push("- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.");
  L.push(`- Memory: ${num(mem.first)}${mem.next !== mem.first ? ` for the first, ${num(mem.next)} for each more` : " each"}${Number.isFinite(max) ? `; at most ${num(max)} in a map` : ""}.`);
  const own = defaultEvent(d);
  const events = (d.events || []).map((e) => `"${e.name.replace(/\.+$/, "")}"`);
  if (!events.length && !d.channelBlocks) L.push("- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.");
  else {
    const parts = [];
    if (events.length) parts.push(`on its events ${events.join(", ")}${own ? ` (\`blocks "Name" { … }\` means "${own.name.replace(/\.+$/, "")}"; another one: \`blocks "Name" when "<event>" { … }\`)` : ' (name one: `blocks "Name" when "<event>" { … }`)'}`);
    if (d.channelBlocks) parts.push('on a channel: `blocks "Name" on <channel> { … }`');
    L.push(`- Block code runs ${parts.join("; and ")}.`);
    const special = ownBlocks.get(d.name) || [];
    if (special.length) {
      L.push("- Its own blocks (only in block code on this device, besides the blocks every block code has):");
      for (const b of special) L.push(`  - ${b.name} — ${b.does}: \`${b.form}\``);
    }
  }
  const ends = (list) => (list && list.length ? list.map((c) => `"${c.name}"`).join(", ") : "none");
  if (d.id === "wireRepeater") L.push('- Wires: a wire may start or end here without naming anything: `wire "A" -> "Name"`, `wire "Name" -> "B" "<input of B>"`.');
  else L.push(`- Wires out: ${ends(d.wires && d.wires.out)}. Wires in: ${ends(d.wires && d.wires.in)}.`);
  const usable = d.options.filter((o) => !optionBlocked(d, o));
  if (!usable.length) L.push("- Settings: none.");
  else {
    L.push(`- Settings (\`{ Label = value; … }\` on the place line, or \`options "Name" { … }\`):`);
    for (const o of usable) L.push(optionLine(d, o));
  }
  return L.join("\n");
}

const part4 = [
  "# Part 4 — Every device you can place",
  "",
  `These are the ${placeable.length} kinds of device an ordinary account can place, in alphabetical order, with every setting it can change. Names of settings are written exactly as Gimkit shows them; copy them. A setting that is not listed for a device does not exist for it.`,
  "",
  "How to read a setting: `Label`: what it takes — a number with its range (and its step, when it has one), yes/no, text, a channel name, or its choices, separated by · (write one of them, exactly as printed; every choice is listed). “Starts as” is the value a new device has, so a setting you do not write keeps that value. Then what the setting does, in Gimkit's own words.",
  "",
  "*Only when …* — Gimkit's editor shows the setting only while another setting has that value, and it has an effect only then. Write both settings (the build warns about one that has no effect).",
  "",
  "A setting that takes a **channel name** says which way it goes: *(the device sends on it)* or *(the device listens on it)*.",
  "",
  ...placeable.map(deviceEntry).flatMap((e) => [e, ""]),
  "## Settings of the map itself",
  "",
  "Written as `options map { Label = value; … }`.",
  "",
  ...(mapOptions ? mapOptions.options.filter((o) => !optionBlocked(mapOptions, o)).map((o) => optionLine(mapOptions, o)) : []),
].join("\n");

// ------------------------------------------------------------------ Part 5: terrain, and what cannot be placed
const floors = cat.terrains.map((t) => t.name).sort((a, b) => a.localeCompare(b));
// Only names the Check accepts where the guide says they go (some props and skins are kept for Gimkit's staff).
const optionOf = (deviceName, test) => {
  const d = allDevices().find((x) => x.name === deviceName);
  const o = d && d.options.find(test);
  return d && o ? [d, o] : null;
};
const accepted = (where, name) => {
  if (!where) return true;
  try {
    coerceOptionValue(where[0], where[1], name);
    return true;
  } catch {
    return false;
  }
};
const namesOf = (list, where) => [...new Set((list || []).map((x) => String(x.name || "").trim()).filter((n) => n && accepted(where, n)))].sort((a, b) => a.localeCompare(b));
const items = namesOf(cat.items, optionOf("Item Granter", (o) => o.type === "itemId"));
const props = namesOf(cat.props, optionOf("Prop", (o) => /^prop( ?id)?$/i.test(o.label)));
const skins = namesOf(cat.skins, allDevices().map((d) => [d, d.options.find((o) => o.type === "skinId")]).find(([, o]) => o) || null);
const part5 = [
  "# Part 5 — Names to copy, and what cannot be placed",
  "",
  "A setting that takes an *item name*, a *terrain name* or a *skin name*, and a Prop's `Prop` setting, take one of the names below, spelled exactly (capital letters and brackets included). A name that is not in these lists is refused by the Check — do not guess one.",
  "",
  "## Terrain",
  "",
  `\`terrain "Name" x1,y1 to x2,y2\` — tile numbers, one tile is 64 pixels (world 16000 is tile 250). The ${floors.length} terrains:`,
  "",
  floors.join(", ") + ".",
  "",
  "## Items",
  "",
  `For settings that take an item name (an Item Granter's \`Item To Grant\`, a Vending Machine's \`Required Item\` and \`Granted Item\`, …). The ${items.length} items:`,
  "",
  items.join(" · ") + ".",
  "",
  "## Props",
  "",
  `For \`place prop "Name" at world x,y { Prop = <prop name> }\`. The ${num(props.length)} props:`,
  "",
  props.join(" · ") + ".",
  "",
  "## Skins",
  "",
  `For settings that take a skin name (what a Character or a Sentry looks like). The ${skins.length} skins:`,
  "",
  skins.join(" · ") + ".",
  "",
  "## Devices an ordinary account cannot place",
  "",
  "Gimkit keeps these for its own staff, or makes them itself during a game. A script that places one is refused by the Check. Do not use them, and tell the person when what they ask for needs one.",
  "",
  refused.map((d) => d.name).join(", ") + ".",
  "",
  "## Limits, once more",
  "",
  `- ${num(cat.maxMemory)} map memory in all; a block code costs ${num(cat.costs.codeGrid)}, a wire ${cat.costs.wire}, a floor tile ${cat.costs.nonCollidingTile}, a wall tile ${cat.costs.collidingTile}.`,
  `- ${cat.limits.blocksPerCodeGrid} blocks in one block code; ${cat.limits.codeGridsPerDevice} block codes on one device.`,
  `- ${num(cat.limits.collidingTiles)} wall tiles in a map.`,
  "- A device's name: 64 characters. A channel name: 100. What a Text shows: 256.",
  "- One wire from a device to another device.",
].join("\n");

// ------------------------------------------------------------------ Part 3: the language reference, whole
const language = read("docs", "LANGUAGE.md")
  .replace(/^# .*\n/, "")
  // Links to the other documents lead nowhere from this one file: keep their words.
  .replace(/\[([^\]]+)\]\(DEVICES\.md(?:#[^)]*)?\)/g, "$1 (Part 4 of this file)")
  .replace(/\[([^\]]+)\]\(PROTOCOL\.md(?:#[^)]*)?\)/g, "$1 (the SDK's notes of what was measured on the real editor; they are not part of this file)")
  .replace(/\[([^\]]+)\]\(\.\.\/README\.md(?:#[^)]*)?\)/g, "$1");
const part3 = ["# Part 3 — The complete language reference", "", "This is the SDK's own reference for the `.gkc` language, whole. Where it says DEVICES.md, Part 4 of this file has the same facts. Where it shows `gkc …` commands typed in a terminal, the person using the extension does the same with the Check and Build buttons; where it says `gkc devices`, `gkc device <name>`, `gkc props <words>` or `gkc catalog terrains` lists something, that list is in Part 4 or Part 5 of this file. JSON maps are mentioned in places; they are not described here.", "", language.trim()].join("\n");

const guide = [preface, "", "---", "", patterns, "", "---", "", part3, "", "---", "", part4, "", "---", "", part5, ""].join("\n");

if (problems.length) {
  console.error(`AI-GUIDE.md was not written: ${problems.length} problem(s) in its scripts.\n - ${problems.join("\n - ")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : null;
  if (now === guide) console.log("AI-GUIDE.md is up to date.");
  else {
    console.error("AI-GUIDE.md is not up to date — run: npm run docs:ai");
    process.exit(1);
  }
} else {
  fs.writeFileSync(OUT, guide);
  console.log(`AI-GUIDE.md  (${Math.round(Buffer.byteLength(guide) / 1024)} KB, ${guide.split("\n").length} lines; ${placeable.length} devices, ${floors.length} terrains)`);
}
