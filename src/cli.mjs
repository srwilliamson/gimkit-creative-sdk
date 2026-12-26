#!/usr/bin/env node
/**
 * gkc — Gimkit Creative SDK command line.
 *
 *   gkc run <file.gkc | map.json>   build it in the open map (direct driver; --ui for clicks)
 *   gkc plan <file>                 print what each command would do; touches nothing
 *   gkc rehearse <file>             run it against an offline stand-in editor
 *   gkc check <file>                static validation only (exit 1 on errors)
 *   gkc do "<command>" [...]        run command lines
 *   gkc repl                        interactive prompt
 *   gkc blocks "<program>"          compile a block program: pieces, warnings
 *   gkc simulate <file> ...         play the map offline, like a test game
 *   gkc devices [words]             list Gimkit Creative's devices
 *   gkc device <type>               one device: options, events, wires, blocks
 *   gkc maps                        the maps on the Creative dashboard
 *   gkc status                      what is open in the editor
 *   gkc save | leave                save the map now / save it and close the editing session
 *   gkc sniff                       print the messages the editor sends while you click
 *   gkc game start|end              start / end a test game in the open map
 *   gkc game press "Button" | show  press a button / read what devices show in the test game
 *   gkc catalog [--refresh]         the device catalog; --refresh re-reads it from the editor
 *   gkc catalog terrains|items|props|skins [words]   the names scripts can use
 *   gkc probe                       (ui) dump Blockly registry + sidebar labels
 *
 * "gkc help" lists every flag. Exit codes: 0 done, 1 something failed (a mistake in a
 * script, a failed command, the tool itself), 2 the command line was wrong.
 *
 * Env: GKC_HOST_URL, GKC_MAP, GKC_CDP_PORT, GKC_MODE=direct|ui, GKC_EMAIL/GKC_PASSWORD
 *      (unattended login), GKC_OUTPUT_DIR, GKC_PROFILE_DIR, GKC_LOGIN_TIMEOUT_MS,
 *      GKC_EDITOR_TIMEOUT_MS, GKC_ROLE_LEVEL (the account's level for the offline lists)
 */
import fs from "fs";
import path from "path";
import readline from "readline";
import { GkcMap, parseScript, parseProgram, formatProgram, compileBlocks, lintProgram, BLOCK_CAP, simulate, defaultMode } from "./index.mjs";
import { specToActions, validateSpec, parseSpecText } from "./spec.mjs";
import { CONFIG, log, setQuiet } from "./editor/config.mjs";
import { loadCatalog, setCatalog, allDevices, findDevice, suggestDevices, describeOption, deviceMemory, deviceMax, norm, CATALOG_FILE, deviceBlocked, optionBlocked, searchProps, displayOptionValue, startValue } from "./catalog.mjs";

const BOOL_FLAGS = new Set(["--dry-run", "--plan", "--rehearse", "--ui", "--stop-on-fail", "--strict", "--force", "--quiet", "--json", "--trace", "--help", "--refresh", "--no-save", "--all", "--start"]);
// Flags that take a value: their value must not leak into the positional list.
const VALUE_FLAGS = new Set(["--map", "--host", "--retries", "--output", "--at", "--on", "--seed", "--mode", "--seconds", "--device"]);
// Flags that may repeat: collected into arrays (gkc simulate reads them, in order, with simulateEvents).
const MULTI_FLAGS = new Set(["--set", "--press", "--fire", "--trigger"]);

/** The command line itself is wrong (an unknown flag, a missing file…): the message as it is, exit 2. */
class UsageError extends Error {}
/**
 * What the person wrote is wrong (a script, a map spec, a command line, a block program,
 * a name the map does not have): the message as it is, exit 1. Nothing is wrong with the tool.
 */
class ScriptError extends Error {}

/** Run `fn`, which reads something a person wrote; what it throws is their mistake to fix, not a failure of the tool. */
function reading(fn, hint = "") {
  try {
    return fn();
  } catch (err) {
    // A TypeError and its kind are the tool tripping over itself: that stays a failure.
    if (err instanceof UsageError || err instanceof ScriptError || err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError) throw err;
    throw Object.assign(new ScriptError(`${err.message}${hint ? `\n${hint}` : ""}`), { problems: err.problems || [err.message] });
  }
}

function parseArgs(argv) {
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "-h") {
      flags.set("--help", true);
      continue;
    }
    if (!a.startsWith("--") || a === "--") {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    const takesValue = VALUE_FLAGS.has(name) || MULTI_FLAGS.has(name);
    if (!takesValue && !BOOL_FLAGS.has(name)) throw new UsageError(`Unknown flag ${name} — see "gkc help"`);
    if (!takesValue) {
      if (eq > 0) throw new UsageError(`${name} takes no value`);
      flags.set(name, true);
      continue;
    }
    let value;
    if (eq > 0) value = a.slice(eq + 1);
    else {
      value = argv[i + 1];
      if (value === undefined || (value.startsWith("--") && (BOOL_FLAGS.has(value.split("=")[0]) || VALUE_FLAGS.has(value.split("=")[0]) || MULTI_FLAGS.has(value.split("=")[0])))) {
        throw new UsageError(`${name} needs a value`);
      }
      i += 1;
    }
    if (MULTI_FLAGS.has(name)) flags.set(name, [...(flags.get(name) || []), value]);
    else flags.set(name, value);
  }
  return { flags, positional };
}

let flags = new Map();
let positional = [];
const flagValue = (name) => (flags.has(name) ? flags.get(name) : undefined);

function wholeNumber(name, { min = 0, fallback } = {}) {
  const raw = flagValue(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`${name} needs a whole number of at least ${min}, got "${raw}"`);
  return n;
}

function usage() {
  console.log(`gkc — Gimkit Creative SDK

  gkc run <file.gkc|map.json>          build it in the map that is open in the SDK's Chrome
                                       (opens Chrome; sign in / open the map there if asked)
  gkc plan <file>                      print what each command would do; touches nothing
  gkc rehearse <file>                  run it against an offline stand-in editor that follows
                                       Gimkit's rules (limits, memory, block type checks)
  gkc check <file> [--json]            static check: syntax, devices, options, wires, block code
  gkc do "<command>" [...]             run one or more command lines
  gkc repl                             interactive command prompt
  gkc blocks "<program>" [--device T] [--json]
                                       compile a block program: block count, warnings (--device: check it
                                       against that device's own blocks; --json: the Blockly JSON)
  gkc simulate <file> [--start] [--press "Button"] [--trigger "Trigger"] [--fire channel]
               [--set name=value] [--seconds N] [--seed N] [--json] [--trace]
                                       play the map offline like a test game: the game starts, a player
                                       presses a button / walks into a trigger, a channel fires, a property
                                       is set, N seconds pass — in the order written, each as often as needed
                                       (--trace: list every step; --seed N: which random numbers the game
                                       draws, 1 unless told; gkc sim is the same command)
  gkc devices [words] [--all] [--json] list Gimkit Creative's devices (--all: also the ones this account cannot place)
  gkc device <type> [--json]           one device: every option, its block events, wires, blocks
  gkc maps [--json]                    your maps on the Creative dashboard
  gkc status [--all] [--json]          what is open in the editor: devices, wires, memory (--all: every name)
  gkc save                             save the open map now (Gimkit keeps unsaved changes only while the editor stays open)
  gkc leave                            save the map and close its editing session properly (do this before closing the
                                       window or opening the map somewhere else, so no old session overwrites your work)
  gkc sniff [--seconds N] [--json]     print every message the editor sends while you click in it (for 60 s
                                       unless --seconds says otherwise)
  gkc game start|end                   start / end a test game in the open map
  gkc game press "Button" [...]        press a button in the running test game (the player must stand next to it)
  gkc game show ["Device" ...] [--json]
                                       what devices show right now (no names: every Text)
  gkc catalog [--refresh]              the built-in device catalog; --refresh re-reads it from the open editor
  gkc catalog terrains|items|props|skins [words] [--json]
                                       the names scripts can use (gkc props <words> is short for the props list)
  gkc probe [--at r0c0|x,y|"Name"] [--on channel]
                                       (ui) dump Blockly registry + sidebar labels to probe.json
  gkc help                             this text (--help and -h print it too)

Flags: --ui            click through the editor instead of sending its messages (slower fallback);
                       --mode ui is the same, --mode direct asks for the editor's messages
       --dry-run       with run / do / repl: plan only (--plan is the same)
       --rehearse      with run / do / repl: use the offline stand-in editor
       --strict        warnings count as errors               --force      run despite validation errors
       --stop-on-fail  stop after the first failure           --retries N  repeat an unconfirmed step N times (2 unless told)
       --map "<name>"  the map to open, by its name on the Creative dashboard (re-opened when Gimkit ends the session)
       --host <url>    an editor address that is already open  --output <dir>  where reports and logs go
       --quiet         no progress lines                      --no-save    do not ask Gimkit to save at the end (not an undo:
                                                                           the changes stay in the open editing session, and
                                                                           Gimkit keeps them when that session ends)
       --json          where a command above shows [--json]: print JSON instead of text, and nothing else

Commands (see README):
  place trigger "Gate" at r1c0 { Trigger Delay = 2 }     property score = 5 scope player
  button "Run" transmits go message "Press me"            trigger "Gate" receives go hidden delay 1
  text "hi" size 24 color #ff0000 at r0c2                 options "Gate" { Max Triggers = 3; Visible In-Game = No }
  wire "Run" -> "Gate"                                    blocks "Gate" { set A = {score} + 1; property score = A }
  remove "Gate"                                           read "Gate"
  terrain "Grass" 240,240 to 249,243 wall layer 2         terrain clear 249,243
`);
}

function mode() {
  const m = flagValue("--mode");
  const asked = m === undefined ? null : String(m).toLowerCase();
  if (asked !== null && !["direct", "ui"].includes(asked)) throw new UsageError(`--mode is "direct" or "ui", got "${m}"`);
  if (flags.has("--ui")) {
    if (asked === "direct") throw new UsageError("--ui and --mode direct ask for different drivers — keep one of them");
    return "ui";
  }
  return asked === null ? defaultMode() : asked;
}

function runnerOpts() {
  return { stopOnFail: flags.has("--stop-on-fail"), strict: flags.has("--strict"), retries: wholeNumber("--retries", { fallback: undefined }), mode: mode(), save: !flags.has("--no-save") };
}

/** "dry" (plan), "rehearse" (offline stand-in) or "live". */
function target(cmd) {
  if (flags.has("--dry-run") || flags.has("--plan") || cmd === "plan") return "dry";
  if (flags.has("--rehearse") || cmd === "rehearse") return "rehearse";
  return "live";
}

/**
 * The options of a command that builds (run / plan / rehearse / do / repl). Called before
 * anything is read, announced or opened, so a flag that is wrong is the only thing printed.
 */
function buildOpts(cmd) {
  const opts = runnerOpts();
  if (target(cmd) === "rehearse" && opts.mode === "ui") {
    const asked = flags.has("--ui") ? "--ui" : flagValue("--mode") !== undefined ? `--mode ${flagValue("--mode")}` : null;
    throw new UsageError(asked ? `A rehearsal uses the direct driver — drop ${asked}` : 'A rehearsal uses the direct driver, but GKC_MODE is set to "ui" here — add --mode direct to rehearse');
  }
  return opts;
}

async function openMap(cmd) {
  const t = target(cmd);
  const opts = buildOpts(cmd);
  if (t === "dry") return GkcMap.dryRun(opts);
  if (t === "rehearse") return GkcMap.rehearse(opts);
  return GkcMap.open({ map: process.env.GKC_MAP || null, hostUrl: process.env.GKC_HOST_URL || null, auto: true, ...opts });
}

/** Standard output as it was when the command started: with --json it carries the JSON and nothing else. */
const stdout = console.log.bind(console);
const printJson = (value, replacer = null) => stdout(JSON.stringify(value, replacer, 2));

/** --json given to a command that has no JSON to print is refused, never ignored. */
function refuseJson(what, instead) {
  if (flags.has("--json")) throw new UsageError(`${what} has no --json output — ${instead}`);
}
/** A build writes its report as a JSON file whatever the flags: say where, and what to type instead. */
const reportIsAFile = (cmd) => `run it without --json: it writes its report as a JSON file anyway (${path.join(CONFIG.outputDir, target(cmd) === "live" ? "run-report.json" : "plan-report.json")})`;

/** These commands read one file: a second name must not be dropped without a word. */
function oneFile(cmd) {
  if (positional.length > 2) throw new UsageError(`gkc ${cmd} takes one file, but ${positional.length - 1} were given (${positional.slice(1).join(", ")}) — run it once for each`);
}

async function openLive(what) {
  if (target() !== "live") throw new UsageError(`gkc ${what} needs the live editor (drop --dry-run / --rehearse)`);
  const map = await GkcMap.open({ map: process.env.GKC_MAP || null, hostUrl: process.env.GKC_HOST_URL || null, auto: true, ...runnerOpts(), mode: "direct" });
  return map;
}

const closeMap = (map) => map.close({ save: !flags.has("--no-save") });

/** Exit code from a run report; with --quiet the failures still reach the terminal. */
function finish(report) {
  if (flags.has("--quiet")) {
    for (const f of report.failed) console.error(`✗ ${f.action && !["validate", "run"].includes(f.action) ? `${f.action}: ` : ""}${f.detail || "failed"}`);
  }
  process.exitCode = report.failed.length || report.skipped ? 1 : 0;
}

/** The actions of a script (.gkc) or a map spec (.json). A mistake in the file is the person's to fix: a ScriptError. */
function loadActionsFromFile(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new UsageError(`No such file: ${file}`);
  if (fs.statSync(abs).isDirectory()) throw new UsageError(`${file} is a folder — name the .gkc or .json file to read`);
  const bytes = fs.readFileSync(abs);
  // A file is normally UTF-8. Windows PowerShell's ">" writes UTF-16 with a mark at the start
  // (FF FE, or FE FF for the other byte order): read that too.
  let src;
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) src = bytes.subarray(2).toString("utf16le");
  else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) src = Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  else src = bytes.toString("utf8");
  return reading(() => {
    if (/\.json$/i.test(abs)) {
      const spec = parseSpecText(src); // strips a BOM, explains broken JSON
      const errors = validateSpec(spec, { mode: mode() });
      if (errors.length) throw Object.assign(new Error(`Invalid map spec:\n - ${errors.join("\n - ")}`), { problems: errors });
      return specToActions(spec);
    }
    return parseScript(src);
  }, `Nothing was changed — correct ${path.basename(file)} and run the command again.`);
}

/**
 * The value of --set name=value, as it was typed: only a pair of quotes around it is taken
 * away. What it means depends on the property's type, which only the simulator knows — for a
 * Text property 007 stays "007", for a Number property it is 7, for a True/False property
 * yes / no, on / off, 1 / 0 and true / false are understood.
 */
function simValue(raw) {
  return raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
}

/**
 * gkc simulate my.gkc --press Click Me: the shell hands over Click and Me as two words, so
 * Me is left over and would be taken for a second file. Words that come straight after the
 * value of --press / --trigger / --fire / --set, and that are not a file, belong to that
 * name: the answer is the quoted form to type. (A word that exists as a file, or is written
 * like one — .gkc, .json — is a file: `gkc simulate --press Go my.gkc` stays right.)
 */
function unquotedName(argv) {
  const isFile = (word) => /\.(gkc|json)$/i.test(word) || fs.existsSync(path.resolve(word));
  const names = []; // one for each --press / --trigger / --fire / --set: { flag, words: [its value, then the words left over after it] }
  let open = null; // the name that a word coming next would belong to
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--") && a !== "--") {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(0, eq) : a;
      open = null;
      if (MULTI_FLAGS.has(name)) names.push((open = { flag: name, words: [eq > 0 ? a.slice(eq + 1) : String(argv[(i += 1)])] }));
      else if (VALUE_FLAGS.has(name) && eq < 0) i += 1;
    } else if (open && a !== "-h" && !isFile(a)) open.words.push(a);
    else open = null;
  }
  const cut = names.find((n) => n.words.length > 1);
  if (!cut) return;
  const left = cut.words.slice(1);
  // --set a=1 b=2 is two properties, not one value with a space in it.
  if (cut.flag === "--set" && left.every((word) => word.indexOf("=") > 0)) {
    throw new UsageError(`"${left.join(" ")}" was not understood — every property needs a --set of its own: ${cut.words.map((word) => `--set ${word}`).join(" ")}`);
  }
  throw new UsageError(`"${left.join(" ")}" was not understood — a ${cut.flag === "--set" ? "value" : "name"} with a space in it needs quotes: ${cut.flag} "${cut.words.join(" ")}"`);
}

const SIMULATE_USAGE = 'gkc simulate <file> [--start] [--press "Button"] [--trigger "Trigger"] [--fire channel] [--set name=value] [--seconds N] [--seed N] [--json] [--trace]';

/**
 * What happens in the simulated game, in the order it was written on the command line
 * (--start --press "Go" --seconds 2 is not the same game as --seconds 2 --start --press "Go").
 */
function simulateEvents(argv) {
  const events = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) continue;
    const eq = argv[i].indexOf("=");
    const name = eq > 0 ? argv[i].slice(0, eq) : argv[i];
    const takesValue = VALUE_FLAGS.has(name) || MULTI_FLAGS.has(name);
    const value = !takesValue ? "" : eq > 0 ? argv[i].slice(eq + 1) : String(argv[(i += 1)]);
    if (name === "--start") events.push({ start: true });
    else if (name === "--press") events.push({ press: value });
    else if (name === "--trigger") events.push({ trigger: value });
    else if (name === "--fire") events.push({ fire: value });
    else if (name === "--seconds") {
      const seconds = Number(value);
      if (value.trim() === "" || !Number.isFinite(seconds) || seconds < 0) throw new UsageError(`--seconds needs a number of seconds (0 or more), got "${value}"`);
      events.push({ seconds });
    } else if (name === "--set") {
      const at = value.indexOf("=");
      if (at <= 0) throw new UsageError(`--set needs name=value, got "${value}"`);
      events.push({ set: [value.slice(0, at), simValue(value.slice(at + 1))] });
    }
  }
  return events;
}

/** JSON cannot hold undefined, NaN or Infinity — exactly the values block code mistakes produce — so they are written as words. */
const notJson = (value) => value === undefined || (typeof value === "number" && !Number.isFinite(value));
const simJson = (key, value) => (notJson(value) ? String(value) : value);

/** Who an activity feed line is for, when it is not everyone. */
const FEED_FOR = { player: "only for the triggering player", host: "only for the game host" };

function printSimulation(snap, withTrace) {
  console.log(Object.keys(snap.properties).length ? "Properties:" : "Properties: none");
  for (const [k, v] of Object.entries(snap.properties)) console.log(`  ${k} = ${notJson(v) ? String(v) : JSON.stringify(v)}`);
  if (Object.keys(snap.texts).length) {
    console.log("Text devices:");
    for (const [k, v] of Object.entries(snap.texts)) console.log(`  "${k}" → ${JSON.stringify(v)}${snap.hidden.includes(k) ? "  (hidden)" : ""}`);
  }
  // What the players were shown apart from the Texts, in the order it happened.
  if (snap.notifications.length) {
    console.log("Notifications:");
    for (const n of snap.notifications) console.log(`  ${JSON.stringify(n.title)}: ${JSON.stringify(n.content)}`);
  }
  if (snap.feed.length) {
    console.log("Activity feed:");
    for (const f of snap.feed) console.log(`  ${JSON.stringify(f.text)}${FEED_FOR[f.target] ? `  (${FEED_FOR[f.target]})` : ""}`);
  }
  if (withTrace) {
    console.log("What happened:");
    for (const e of snap.log) console.log(`  ${String(e.t).padStart(4)} s  ${e.text}`);
  }
  for (const w of snap.waiting) console.log(`… still waiting at ${snap.time} s: ${w.what} (due at ${w.at} s — add --seconds N to let time pass)`);
  for (const w of snap.warnings) console.log(`! ${w}`);
  console.log(`${snap.log.length} things happened in ${snap.time} s of game time, ${snap.warnings.length} warning(s)`);
}

/** `gkc catalog terrains|items|props|skins [words]`: the names a script can use, filtered by words. */
function listThings(kind, words) {
  const c = loadCatalog();
  const lists = { terrains: c.terrains, terrain: c.terrains, items: c.items, item: c.items, props: c.props, prop: c.props, skins: c.skins, skin: c.skins };
  const table = Object.hasOwn(lists, String(kind).toLowerCase()) ? lists[String(kind).toLowerCase()] : null;
  if (!table) throw new UsageError(`gkc catalog terrains|items|props|skins [words]   (not "${kind}")`);
  const plural = /s$/i.test(kind) ? kind.toLowerCase() : `${kind.toLowerCase()}s`;
  const want = words.map(norm).filter(Boolean);
  const list = (plural === "props" ? searchProps(words) : table.filter((t) => want.every((w) => norm(`${t.name} ${t.id}`).includes(w)))).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (flags.has("--json")) return printJson(list);
  if (!table.length) return console.log(`The catalog has no ${plural} yet — "gkc catalog --refresh" reads them from the open editor.`);
  const names = new Map();
  for (const t of list) names.set(t.name, (names.get(t.name) || 0) + 1);
  for (const t of list) {
    const limits = [t.role > 50 ? "Gimkit staff only" : "", t.styles ? `${t.styles.join("/")} maps only` : "", t.blockedStyles ? `not in ${t.blockedStyles.join("/")} maps` : ""].filter(Boolean).join(", ");
    // The id is what tells apart things that share a name, so show it whenever it differs from the name.
    console.log(`${String(t.name).padEnd(34)} ${t.id !== t.name ? t.id : ""}${limits ? `  [${limits}]` : ""}`.trimEnd());
  }
  console.log(`${list.length} of ${table.length} ${plural}${want.length ? ` matching "${words.join(" ")}"` : ""}.${plural === "props" ? ' Place one with:  place prop "Name" at <position> { Prop = <name or id> }' : plural === "terrains" ? ' Paint with:  terrain "<name>" X,Y to X2,Y2' : ""}`);
}

/** For a setting that shares its label with others: the condition under which this one is shown, in words. */
function shownWhen(device, option) {
  const groups = option.hideIf || [];
  // The common shape: hidden unless one other setting has one value ("hide if Property Type is not Number").
  if (groups.length === 1 && groups[0].length === 1 && groups[0][0].compare === "NOT_EQUAL") {
    const other = device.options.find((x) => x.key === groups[0][0].key);
    if (other) return `when ${other.label} is ${displayOptionValue(other, groups[0][0].value)}`;
  }
  return "write this key to mean exactly this one";
}

function printDevice(d) {
  const mem = deviceMemory(d);
  console.log(`${d.name}  (id: ${d.id})`);
  if (d.description) console.log(`  ${d.description}`);
  const blocked = deviceBlocked(d);
  if (blocked) console.log(`  ! ${blocked}`);
  else if (d.styles) console.log(`  only in ${d.styles.join(" / ")} maps`);
  console.log(`  memory: ${mem.first} for the first, ${mem.next} for each more · up to ${deviceMax(d)} per map`);
  const events = [...d.events.map((e) => `when "${e.name.replace(/\.+$/, "")}"`), ...(d.channelBlocks ? ["on <channel>"] : [])];
  console.log(`  block code: ${events.length ? events.join(", ") : "none (put the code on a Trigger)"}`);
  if (d.blocks && d.blocks.length) console.log(`  its own blocks: ${d.blocks.map((type) => (loadCatalog().blocks[type] || { label: type }).label.replace(/\s+/g, " ").trim()).join(" · ")}`);
  const wire = (list) => (list.length ? list.map((w) => `"${w.name}"`).join(", ") : "none");
  if (d.id === "wireRepeater") {
    // Measured live: a wire starts or ends at a repeater without a connection name, and a pulse passes straight through.
    console.log('  wires: any wire can start or end here, with no connection name on this side — wire "Button" -> "Repeater", wire "Repeater" -> "Sign" "Run wire pulse block"');
  } else {
    console.log(`  wires out: ${wire(d.wires.out)}`);
    console.log(`  wires in:  ${wire(d.wires.in)}`);
  }
  console.log(`  options (${d.options.length}) — set with:  options "Name" { Label = value }`);
  for (const o of d.options) {
    const twins = d.options.filter((x) => x.label === o.label);
    // The default in the words a script writes (Yes, Any Team, Normal), not as Gimkit stores it.
    // A default of nothing (no text, an empty list) is not worth a note.
    // (Gimkit's server moves a number outside the option's limits to the nearest limit: a Ball Capture
    // Zone's table default of 200 is stored as 250. That is what a placed device has.)
    const starts = startValue(o);
    const def = o.default === undefined || o.default === "" || (Array.isArray(o.default) && !o.default.length) ? "" : `  [default ${displayOptionValue(o, starts)}]`;
    // Several settings can share a label: say when each one is the one in use.
    const when = twins.length > 1 ? `${o.key} — ${shownWhen(d, o)}` : "";
    console.log(`    ${o.label}${when ? ` (${when})` : ""}: ${describeOption(o)}${def}${optionBlocked(d, o) ? "  (Gimkit staff only — cannot be changed)" : ""}`);
  }
}

async function main() {
  ({ flags, positional } = parseArgs(process.argv.slice(2)));
  const cmd = positional[0];
  if (flagValue("--host")) process.env.GKC_HOST_URL = flagValue("--host");
  if (flagValue("--map")) process.env.GKC_MAP = flagValue("--map");
  if (flagValue("--output")) CONFIG.outputDir = path.resolve(flagValue("--output"));
  if (flags.has("--quiet")) setQuiet(true);
  if (!cmd || flags.has("--help") || cmd === "help") return usage();
  // --json: standard output carries the JSON (printJson) and nothing else; progress lines,
  // which a person waiting for a map to open still needs, go to standard error.
  if (flags.has("--json")) console.log = console.error.bind(console);

  if (cmd === "devices") {
    const words = positional.slice(1).map(norm).filter(Boolean);
    const list = allDevices()
      .filter((d) => words.every((w) => norm(`${d.name} ${d.id} ${d.description || ""}`).includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const usable = list.filter((d) => !deviceBlocked(d));
    const shown = flags.has("--all") ? list : usable;
    if (flags.has("--json")) {
      // The same devices as the text list; canPlace (and the reason when it is false) says what [cannot be placed] says there.
      return printJson(
        shown.map((d) => {
          const blocked = deviceBlocked(d);
          return { name: d.name, id: d.id, options: d.options.length, blockCode: !!(d.events.length > 0 || d.channelBlocks), wiresIn: d.wires.in.length, wiresOut: d.wires.out.length, canPlace: !blocked, ...(blocked ? { reason: blocked } : {}) };
        }),
      );
    }
    for (const d of shown) {
      const code = d.events.length || d.channelBlocks ? "block code" : "";
      const note = deviceBlocked(d) ? "[cannot be placed] " : d.styles ? `[${d.styles.join("/")} maps only] ` : "";
      console.log(`${d.name.padEnd(28)} ${String(d.options.length).padStart(3)} options  ${code.padEnd(11)} ${note}${d.description ? d.description.replace(/\s+/g, " ").slice(0, 70) : ""}`.trimEnd());
    }
    console.log(`${shown.length} device(s). "gkc device <name>" shows every option, event and wire.`);
    if (!flags.has("--all") && usable.length < list.length) console.log(`${list.length - usable.length} more exist in Gimkit's tables but cannot be placed with this account (staff-only or made by players in a game) — "gkc devices --all" lists them too.`);
    return;
  }

  if (cmd === "device") {
    const name = positional.slice(1).join(" ");
    if (!name) throw new UsageError("gkc device <type> [--json]   e.g. gkc device trigger");
    const d = findDevice(name);
    if (!d) {
      const near = suggestDevices(name);
      throw new UsageError(`"${name}" is not a Gimkit Creative device${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} ("gkc devices" lists all)`);
    }
    // In the JSON "default" is Gimkit's table value; "startsAs" is added where a placed device differs from it.
    if (flags.has("--json")) printJson({ ...d, options: d.options.map((o) => (startValue(o) === o.default ? o : { ...o, startsAs: startValue(o) })) });
    else printDevice(d);
    return;
  }

  if (cmd === "blocks") {
    const src = positional.slice(1).join(" ");
    if (!src.trim()) throw new UsageError('gkc blocks "<program>" [--device <type>] [--json]   e.g. gkc blocks "set A = {score} + 1; property score = A"');
    const deviceName = flagValue("--device");
    const device = deviceName ? findDevice(deviceName) : null;
    if (deviceName && !device) {
      const near = suggestDevices(deviceName);
      throw new UsageError(`--device: "${deviceName}" is not a Gimkit Creative device${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} ("gkc devices" lists all)`);
    }
    const { prog, lint, compiled } = reading(() => {
      const parsed = parseProgram(src);
      return { prog: parsed, lint: lintProgram(parsed, device ? { device: device.id } : {}), compiled: compileBlocks(parsed, device ? { device: device.id } : {}) };
    });
    if (flags.has("--json")) {
      printJson(compiled.workspace);
    } else {
      console.log(formatProgram(prog));
      console.log(`\n${prog.statements.length} statement(s), ${compiled.pieces} blocks (Gimkit allows ${BLOCK_CAP} per block code)`);
    }
    const problems = [...new Set([...lint.errors, ...compiled.errors])];
    for (const e of problems) console.error(`✗ ${e}`);
    for (const w of [...new Set([...lint.warnings, ...compiled.warnings])]) console.error(`! ${w}`);
    process.exitCode = problems.length ? 1 : 0;
    return;
  }

  if (cmd === "check") {
    const file = positional[1];
    oneFile(cmd);
    if (!file) throw new UsageError("gkc check <file> [--strict] [--json]");
    const opts = runnerOpts();
    let actions = [];
    let checked = { errors: [], warnings: [], memory: 0 };
    try {
      actions = loadActionsFromFile(file);
      checked = await GkcMap.dryRun({ verbose: false, ...opts }).runner.validate(actions);
    } catch (err) {
      // With --json a file that cannot be read as a script is one more failed check, told in the same object.
      if (!(err instanceof ScriptError) || !flags.has("--json")) throw err;
      checked.errors.push(...err.problems);
    }
    const { errors, warnings, memory } = checked;
    const bad = errors.length + (flags.has("--strict") ? warnings.length : 0);
    if (flags.has("--json")) printJson({ ok: !bad, actions: actions.length, memory, errors, warnings });
    else {
      for (const e of errors) console.log(`✗ ${e}`);
      for (const w of warnings) console.log(`! ${w}`);
      console.log(`${actions.length} actions, about ${memory.toLocaleString("en-US")} of ${loadCatalog().maxMemory.toLocaleString("en-US")} map memory, ${errors.length} error(s), ${warnings.length} warning(s) — ${bad ? "FAIL" : "OK"}`);
    }
    process.exitCode = bad ? 1 : 0;
    return;
  }

  if (cmd === "simulate" || cmd === "sim") {
    const file = positional[1];
    unquotedName(process.argv.slice(2));
    oneFile(cmd);
    if (!file) throw new UsageError(SIMULATE_USAGE);
    const events = simulateEvents(process.argv.slice(2));
    const seed = wholeNumber("--seed", { fallback: 1 });
    const actions = loadActionsFromFile(file);
    if (!events.length) console.error('Nothing was asked to happen, so this is the map before the game starts — add --start (and --seconds N), --press "Button", --trigger "Trigger" or --fire channel.');
    const snap = reading(() => simulate(actions, { events, seed }).snapshot());
    if (flags.has("--json")) printJson(snap, simJson);
    else printSimulation(snap, flags.has("--trace"));
    process.exitCode = snap.warnings.length && flags.has("--strict") ? 1 : 0;
    return;
  }

  if (cmd === "props") return listThings("props", positional.slice(1));
  if (cmd === "catalog") {
    if (!flags.has("--refresh") && positional[1]) return listThings(positional[1], positional.slice(2));
    refuseJson(`gkc catalog${flags.has("--refresh") ? " --refresh" : ""}`, "name a list to get it as JSON: gkc catalog terrains|items|props|skins [words] --json");
    if (!flags.has("--refresh")) {
      const c = loadCatalog();
      const options = c.devices.reduce((n, d) => n + d.options.length, 0);
      console.log(`Gimkit Creative catalog (captured ${c.capturedAt || "?"}): ${c.devices.length} devices, ${options} options, ${Object.keys(c.blocks).length} blocks, ${c.items.length} items, ${c.terrains.length} terrains, ${(c.props || []).length} props, ${(c.skins || []).length} skins.`);
      console.log('Lists: "gkc devices", "gkc catalog terrains|items|props|skins [words]".');
      console.log(`Limits: ${c.limits.blocksPerCodeGrid} blocks per block code, ${c.limits.codeGridsPerDevice} block codes per device, map memory ${c.maxMemory.toLocaleString("en-US")}.`);
      console.log(`File: ${CATALOG_FILE}\n"gkc catalog --refresh" re-reads it from the open editor (after a Gimkit update).`);
      return;
    }
    const map = await openLive("catalog --refresh");
    const { buildCatalog, stringifyCatalog } = await import("./catalog-build.mjs");
    const raw = await map.editor.catalogRaw();
    const previous = loadCatalog();
    const next = buildCatalog(raw, previous, { capturedAt: new Date().toISOString().slice(0, 10) });
    const names = (c) => new Set(c.devices.map((d) => d.name));
    const added = [...names(next)].filter((n) => !names(previous).has(n));
    const gone = [...names(previous)].filter((n) => !names(next).has(n));
    fs.writeFileSync(CATALOG_FILE, stringifyCatalog(next));
    setCatalog(next);
    console.log(`Catalog refreshed: ${next.devices.length} devices, ${Object.keys(next.blocks).length} blocks → ${CATALOG_FILE}`);
    if (added.length) console.log(`  new devices: ${added.join(", ")}`);
    if (gone.length) console.log(`  no longer there: ${gone.join(", ")}`);
    await map.close({ save: false });
    return;
  }

  if (cmd === "maps") {
    // Lists the maps on the Creative dashboard, in a tab of its own (an open editor is left alone).
    const { connectAndOpenGimkit } = await import("./editor/browser-launch.mjs");
    const { listDashboardMaps } = await import("./editor/dashboard.mjs");
    const { ensureGimkitAuth } = await import("./editor/gkc-login.mjs");
    const s = await connectAndOpenGimkit();
    const tab = await s.context.newPage();
    try {
      await tab.goto(CONFIG.creativeUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
      await ensureGimkitAuth(tab, { returnTo: CONFIG.creativeUrl });
      const maps = await listDashboardMaps(tab);
      if (flags.has("--json")) printJson(maps);
      else {
        for (const n of maps.names) console.log(n);
        console.log(`${maps.names.length} map(s)${maps.slots ? ` · ${maps.slots}` : ""}. Open one with:  gkc run <file> --map "<name>"`);
      }
    } finally {
      await tab.close().catch(() => {});
    }
    return;
  }

  if (cmd === "save" || cmd === "leave") {
    refuseJson(`gkc ${cmd}`, "it only reports that it is done");
    const map = await openLive(cmd);
    const s = await map.editor.status();
    if (s.phase !== "preGame") throw new ScriptError(`The map is in "${s.phase}" mode — end the test game first (gkc game end), then ${cmd}.`);
    if (cmd === "save") {
      await map.editor.save();
      console.log(`Saved: ${s.counts.devices} devices, ${s.counts.wires} wires, memory ${s.memory.used.toLocaleString("en-US")} / ${s.memory.max.toLocaleString("en-US")}.`);
      await map.close({ save: false });
    } else {
      await map.close({ leave: true });
      console.log(map.session.left ? "The map is saved and its editing session is closed. The Chrome tab shows your maps." : "No open editing session was found in the Chrome window — nothing to close.");
    }
    return;
  }

  if (cmd === "status") {
    const map = await openLive("status");
    const s = await map.editor.status();
    const devices = await map.editor.devices();
    if (flags.has("--json")) printJson({ ...s, devices: devices.map((d) => ({ id: d.id, type: d.type, name: d.name, x: d.x, y: d.y })) });
    else {
      console.log(`Map ${s.phase === "preGame" ? "open for editing" : `in "${s.phase}" mode`} · ${s.mapStyle} · ${s.counts.devices} devices, ${s.counts.wires} wires · memory ${s.memory.used.toLocaleString("en-US")} / ${s.memory.max.toLocaleString("en-US")}`);
      const byType = new Map();
      for (const d of devices) byType.set(d.type, [...(byType.get(d.type) || []), d]);
      for (const [type, list] of [...byType].sort()) {
        const spec = findDevice(type);
        const named = list.map((d) => d.name || (type === "property" ? d.options.propertyName : "")).filter(Boolean);
        console.log(`  ${String(list.length).padStart(3)} × ${(spec ? spec.name : type).padEnd(22)} ${flags.has("--all") ? named.join(", ") : named.slice(0, 8).join(", ") + (named.length > 8 ? ` … (+${named.length - 8}, --all)` : "")}`.trimEnd());
      }
    }
    await map.close({ save: false });
    return;
  }

  if (cmd === "sniff") {
    const seconds = wholeNumber("--seconds", { min: 1, fallback: 60 });
    const map = await openLive("sniff");
    const bridge = map.editor.bridge;
    await bridge.call("record", true);
    console.log(`Recording what the editor sends for ${seconds} s — click around in the Gimkit window (Ctrl+C stops early).`);
    let stop = false;
    const onSigint = () => {
      stop = true;
    };
    process.once("SIGINT", onSigint);
    const all = [];
    const until = Date.now() + seconds * 1000;
    try {
      while (!stop && Date.now() < until) {
        for (const m of await bridge.call("recorded")) {
          all.push(m);
          // --json: one message per line on standard output, as before.
          stdout(flags.has("--json") ? JSON.stringify(m) : `${new Date(m.at).toISOString().slice(11, 23)}  ${m.type}  ${m.payload === undefined ? "" : JSON.stringify(m.payload)}`);
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      process.removeListener("SIGINT", onSigint);
      await bridge.call("record", false).catch(() => {});
    }
    const file = path.join(CONFIG.outputDir, "sniff.json");
    fs.mkdirSync(CONFIG.outputDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
    console.log(`${all.length} message(s) → ${file}`);
    await map.close({ save: false });
    return;
  }

  if (cmd === "game") {
    const what = positional[1];
    const names = positional.slice(2);
    if (!["start", "end", "press", "show"].includes(what) || (what === "press" && !names.length)) throw new UsageError('gkc game start | gkc game press "Button" [...] | gkc game show ["Device" ...] [--json] | gkc game end');
    if (what !== "show") refuseJson(`gkc game ${what}`, 'only "gkc game show" has one');
    // A game can only be ended from "game" mode, which the normal "ready to edit" wait refuses: attach without it.
    const { GkcSession } = await import("./session.mjs");
    const { DirectEditor, DirectError } = await import("./direct/editor.mjs");
    const session = new GkcSession({ map: process.env.GKC_MAP || null, hostUrl: process.env.GKC_HOST_URL || null, mode: "direct" });
    const editor = DirectEditor.forPage(await session.open());
    await editor.ready(60000);
    try {
      if (what === "press") {
        for (const name of names) {
          const r = await editor.pressButton((await editor.deviceNamed(name, { type: "button" })).id);
          console.log(`Pressed "${name}"${r.distance === null ? "" : ` (the player is ${r.distance} away)`}.`);
          await new Promise((res) => setTimeout(res, 400));
        }
      } else if (what === "show") {
        // No names: every Text on the map, which is what a game mostly shows.
        const devices = names.length ? await Promise.all(names.map((n) => editor.deviceNamed(n))) : (await editor.devices()).filter((d) => d.type === "textBillboard");
        const rows = [];
        for (const d of devices) rows.push({ name: d.name || d.options.text || d.id, type: d.type, ...(await editor.deviceState(d.id)) });
        if (flags.has("--json")) printJson(rows);
        else if (!rows.length) console.log("No Text devices on the map.");
        else for (const r of rows) console.log(`${String(r.name).padEnd(24)} ${Object.entries(r).filter(([k]) => k !== "name" && k !== "type").map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ") || "(nothing to show outside a game)"}`);
      } else {
        const s = what === "start" ? await editor.startGame() : await editor.endGame();
        console.log(what === "start" ? `Test game running (${s.phase}). "gkc game press", "gkc game show" act in it; "gkc game end" stops it and restores the map.` : `Back in the editor (${s.phase}).`);
      }
    } catch (err) {
      // What the editor answers here (no game is running, no Button with that name, the player
      // stands too far away) is for the person to put right; the tool itself is fine.
      if (err instanceof DirectError) throw new ScriptError(err.message);
      throw err;
    } finally {
      await session.close({ save: false });
    }
    return;
  }

  if (cmd === "probe") {
    if (target() !== "live") throw new UsageError("gkc probe needs a live editor (drop --dry-run / --rehearse)");
    const map = await GkcMap.open({ map: process.env.GKC_MAP || null, hostUrl: process.env.GKC_HOST_URL || null, auto: true, ...runnerOpts(), mode: "ui" });
    const on = flagValue("--on");
    const r = await map.probe({ at: flagValue("--at"), event: on ? { kind: "channel", channel: on } : null });
    printJson(r); // what probe found is printed as JSON with or without --json
    await map.close();
    return;
  }

  if (cmd === "run" || cmd === "plan" || cmd === "rehearse") {
    const file = positional[1];
    oneFile(cmd);
    if (!file) throw new UsageError(`gkc ${cmd} <file>`);
    // Everything the command line can get wrong is found before the work is announced.
    refuseJson(`gkc ${cmd}`, reportIsAFile(cmd));
    const opts = buildOpts(cmd);
    const actions = loadActionsFromFile(file);
    const t = target(cmd);
    log(`${t === "dry" ? "Planning" : t === "rehearse" ? "Rehearsing" : "Running"} ${actions.length} actions from ${file}${t === "live" ? ` (${opts.mode} driver)` : ""}`);
    const map = await openMap(cmd);
    // What a read line finds is printed with --quiet too, as "gkc do --quiet" prints it.
    map.runner.printReads = flags.has("--quiet") && !flags.has("--json");
    const report = await map.runner.run(actions, { force: flags.has("--force") });
    await closeMap(map);
    finish(report);
    return;
  }

  if (cmd === "do") {
    const lines = positional.slice(1);
    if (!lines.length) throw new UsageError('gkc do "<command>" [...]');
    refuseJson("gkc do", reportIsAFile(cmd));
    buildOpts(cmd);
    // Same reading as a script: comments, blank lines, line numbers (the line is the place of the command among those given).
    let actions;
    try {
      actions = reading(() => parseScript(lines.join("\n")), "Nothing was changed — correct that command and run it again.");
    } catch (err) {
      // A command typed without quotes arrives as separate words: say so when the words together are one command.
      const joined = lines.join(" ");
      let whole = false;
      if (lines.length > 1 && !lines.some((l) => /\s/.test(l))) {
        try {
          whole = parseScript(joined).length === 1;
        } catch {
          whole = false;
        }
      }
      if (whole) throw new UsageError(`Put the whole command in quotes, so it arrives as one piece:  gkc do "${joined}"   (each quoted piece is one command)`);
      throw err;
    }
    const map = await openMap(cmd);
    for (const a of actions) {
      const r = await map.act(a);
      // What a read found is the point of the command: with --quiet it still reaches the terminal.
      if (flags.has("--quiet") && r && r.ok && Array.isArray(r.lines)) console.log(r.lines.join("\n"));
    }
    const report = map.report();
    await closeMap(map);
    finish(report);
    return;
  }

  if (cmd === "repl") {
    refuseJson("gkc repl", "it is a prompt for typing commands");
    const map = await openMap(cmd);
    const t = target(cmd);
    console.log(`gkc repl ${t === "dry" ? "(plan only) " : t === "rehearse" ? "(rehearsal) " : ""}— type commands, "report", or "exit"`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "gkc> " });
    // One line at a time: a pasted block must not drive several actions at once.
    let queue = Promise.resolve();
    let closing = false;
    const handle = async (line) => {
      const l = line.trim();
      if (!l || closing) return;
      if (l === "exit" || l === "quit") {
        closing = true;
        rl.close();
        return;
      }
      if (l === "report") {
        map.report();
        return;
      }
      try {
        for (const a of parseScript(l)) await map.act(a);
      } catch (err) {
        console.log(`error: ${err.message}`);
      }
    };
    rl.prompt();
    rl.on("line", (line) => {
      queue = queue.then(() => handle(line)).then(() => {
        if (!closing) rl.prompt();
      });
    });
    await new Promise((r) => rl.on("close", r));
    await queue;
    await closeMap(map);
    return;
  }

  throw new UsageError(`Unknown command "${cmd}" — see "gkc help"`);
}

main()
  // Exit explicitly: an attached CDP connection can keep Node alive after "Leaving
  // Chrome open", so a finished run never returned to the shell.
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    // A mistake in the command line (exit 2) or in what was written (exit 1) is said as it is.
    // "FATAL" is kept for the tool itself failing: no browser, a lost connection, a crash.
    const mistake = err instanceof UsageError || err instanceof ScriptError || !!(err && err.userMistake);
    console.error(mistake ? err.message : `FATAL: ${err && err.message ? err.message : err}`);
    process.exit(err instanceof UsageError ? 2 : 1);
  });
