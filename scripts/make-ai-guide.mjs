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
const { loadCatalog, allDevices, deviceBlocked, optionBlocked, describeOption, displayOptionValue, startValue, deviceMemory, deviceMax, defaultEvent } = await import("../src/catalog.mjs");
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

function optionLine(d, o) {
  const twins = d.options.filter((x) => x.label === o.label);
  const start = o.default === undefined || o.default === "" || (Array.isArray(o.default) && !o.default.length) ? "" : ` Starts as ${displayOptionValue(o, startValue(o))}.`;
  const which = twins.length > 1 ? ` (written as the key \`${o.key}\` when the label alone is not enough)` : "";
  return `  - \`${o.label}\`${which}: ${describeOption(o)}.${start}`;
}
function deviceEntry(d) {
  const mem = deviceMemory(d);
  const max = deviceMax(d);
  const L = [`### ${d.name}`, ""];
  if (d.description) L.push(`${d.description}.`.replace(/\.\.$/, "."), "");
  L.push(`- Place it: \`place ${d.name.toLowerCase()} "Name" at world x,y\``);
  L.push(`- Memory: ${num(mem.first)}${mem.next !== mem.first ? ` for the first, ${num(mem.next)} for each more` : " each"}${Number.isFinite(max) ? `; at most ${num(max)} in a map` : ""}.`);
  const own = defaultEvent(d);
  const events = (d.events || []).map((e) => `"${e.name.replace(/\.+$/, "")}"`);
  if (!events.length && !d.channelBlocks) L.push("- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.");
  else {
    const parts = [];
    if (events.length) parts.push(`on its events ${events.join(", ")}${own ? ` (\`blocks "Name" { … }\` means "${own.name.replace(/\.+$/, "")}"; another one: \`blocks "Name" when "<event>" { … }\`)` : ' (name one: `blocks "Name" when "<event>" { … }`)'}`);
    if (d.channelBlocks) parts.push('on a channel: `blocks "Name" on <channel> { … }`');
    L.push(`- Block code runs ${parts.join("; and ")}.`);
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
  "How to read a setting: `Label`: what it takes (a number with its range, yes/no, one of the choices, text, a channel name). “Starts as” is the value a new device has, so a setting you do not write keeps that value.",
  "",
  "A setting that takes a **channel name** is how a device sends or receives: the ones called “… transmit on” send, the ones called “… when receiving on” receive.",
  "",
  ...placeable.map(deviceEntry).flatMap((e) => [e, ""]),
  "## Settings of the map itself",
  "",
  'Written as `options "map" { Label = value; … }`.',
  "",
  ...(mapOptions ? mapOptions.options.filter((o) => !optionBlocked(mapOptions, o)).map((o) => optionLine(mapOptions, o)) : []),
].join("\n");

// ------------------------------------------------------------------ Part 5: terrain, and what cannot be placed
const floors = cat.terrains.map((t) => t.name).sort((a, b) => a.localeCompare(b));
const part5 = [
  "# Part 5 — Terrain names, and what cannot be placed",
  "",
  "## Terrain",
  "",
  `\`terrain "Name" x1,y1 to x2,y2\` — tile numbers, one tile is 64 pixels (world 16000 is tile 250). The ${floors.length} terrains:`,
  "",
  floors.join(", ") + ".",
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
  .replace(/\[([^\]]+)\]\((?:DEVICES|PROTOCOL)\.md(?:#[^)]*)?\)/g, "$1 (Part 4 of this file)")
  .replace(/\[([^\]]+)\]\(\.\.\/README\.md(?:#[^)]*)?\)/g, "$1");
const part3 = ["# Part 3 — The complete language reference", "", "This is the SDK's own reference for the `.gkc` language, whole. Where it says DEVICES.md, Part 4 of this file has the same facts. Where it shows `gkc …` commands typed in a terminal, the person using the extension does the same with the Check and Build buttons.", "", language.trim()].join("\n");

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
