/**
 * Offline simulator: plays a script the way a real Gimkit Creative game plays the map —
 * no browser.
 *
 *   const sim = new GkcSim(parseScript(src));
 *   sim.start();                 // the game starts: every Lifecycle "Game Starts" transmits
 *   sim.press("Run");            // a player presses a Button
 *   sim.trigger("Pad");          // a player walks into a Trigger
 *   sim.fire("score-up");        // something transmits on a channel
 *   sim.set("score", 5);         // something sets a property
 *   sim.advance(3);              // three seconds pass (Trigger Delay)
 *   sim.snapshot();              // { properties, texts, log, warnings, … }
 *
 * Everything below was measured in live test games. The experiment is
 * test/fixtures/runtime/measured.gkc; measured.expected.json is what the real game showed.
 *
 *  - Messages wait in a line. A `broadcast` made by block code, and a Property's "when
 *    value changes" transmit, join the back of the line; the code that sent them runs to
 *    its end first, and so does every other receiver of the channel being delivered.
 *  - The receivers of a channel run in the order their devices were placed.
 *  - A device's own "transmit on" option does not wait in the line. A Trigger that is
 *    triggered waits its Trigger Delay, then transmits on its channel (those receivers run
 *    at once), then runs its own block code, then pulses its "Triggered" wire.
 *  - Triggers: Active On Game Start, activate / deactivate channels, Max Triggers.
 *  - Properties exist only where a Property device declares them. Reading another name
 *    gives undefined; writing one does nothing.
 *  - Block code is JavaScript underneath: a variable that was never set is undefined,
 *    "5" + 1 is "51", 1 / 0 is Infinity, = compares loosely, trig works in degrees, text
 *    positions count from 1, "change X by 1" on an unset variable gives 1, and every run
 *    of a block code starts with all its variables unset.
 *
 * Played devices: Trigger, Lifecycle (Game Starts), Property, Button, Text — and, on any
 * device, block code "on a channel" and block code run by a wire ("Run wire pulse block").
 * What another device type would do is skipped with one warning ("Counter is not
 * simulated"), never guessed.
 *
 * The map itself is built the way a run builds it (src/runner.mjs and
 * src/direct/actions.mjs), on the empty map a rehearsal starts from: the same rules say
 * which device a command means, what it places and what the editor refuses. A command a
 * run would refuse is left out, with a warning that says why. Two things differ, on purpose:
 *  - a property / button / trigger / text command for a device the script did not place,
 *    and that gives no position, is taken to mean a device that is on the map already (a
 *    run on an empty map would refuse it) — so a part of a map can be played;
 *  - block code is played as it is written, also where "gkc run" would refuse it for that
 *    device (a block the device does not have, for instance). The built map then has none
 *    of that block code; one warning for each thing a run refuses it for says so.
 *
 * Measured in a test game (2026-12-25): a text function that gets a NUMBER as it is — from a
 * variable, say — has no answer (len, randomchar: the result is unset, a sign shows
 * "undefined") or stops the block code at that point (charat, firstchar, lastchar, indexof,
 * substr). The simulator does the same and says so (see textGiven). A property the script
 * declares as a Number or True/False never gets there: the compiler puts "create text with"
 * around it. A random letter of an empty text is unset: joined to ONE other text it reads
 * "undefined" (also inside text(…)), a text of three or more pieces leaves it out, and a
 * text function that gets it (len(randomchar(""))) stops the block code. All measured.
 *
 * NOT measured live, so treat these with care:
 *  - an unset value stored in a property (property p = text(randomchar(""))): the simulator
 *    stores the text "undefined" and warns;
 *  - the last digits of sin, cos, tan and their inverses: computed with the formulas of the
 *    code Blockly writes for those blocks (x / 180 * π), as read in Gimkit's editor page;
 *  - the order in which ONE device handles a channel it listens to in two ways (here: its
 *    options in the editor's order, then its channel block code);
 *  - a Property's "Property value changed" wire (pulsed together with its transmit), a
 *    Lifecycle's wire (pulsed after its transmit), and the order of several wires leaving
 *    one device (the order they were made);
 *  - a Trigger switched off while it waits out its delay (here it still acts: whether it
 *    is active, and its Max Triggers, are looked at when the trigger arrives);
 *  - showing / hiding a Text and switching a Button on / off (played as the options say);
 *  - a text of three or more pieces with an unset piece (see joinText), and a value of the
 *    wrong type stored in a property (kept as it is);
 *  - block code on devices other than Trigger and Text (assumed to run the same way);
 *  - games with more than one player (player and team scope act like one shared value).
 */
import { parseProgram, formatProgram, retypeProgram, exprType, compileBlocks } from "./blocks.mjs";
import { catalogBlockCap } from "./blockjson.mjs";
import { findDevice, suggestDevices, defaultOptions, requireOption, coerceOptionValue, channelDirection, findBlockType, findWire, findTerrain, deviceMax, deviceMemory, deviceBlocked, loadCatalog } from "./catalog.mjs";
import { resolveBlockEvent, resolveWireEnds, optionOrder, LITERAL_OPTION_TYPES, TILE_SIZE, TERRAIN_LAYERS } from "./direct/editor.mjs";
import { POSITION_TOLERANCE, NAME_LIMIT, terrainIncomplete } from "./direct/actions.mjs";
import { FakeBridge } from "./direct/fake.mjs";
import { Layout } from "./layout.mjs";
import { declaredPropTypes, resolvePropTypes } from "./proptypes.mjs";

/** Block steps and deliveries one outside event may set off before it is called a loop. */
const MAX_STEPS = 10000;
/** How deep devices may trigger each other "at once" (transmit options, wires) before it is called a circle: about 200 devices in a row. */
const MAX_DEPTH = 400;
/** Delayed triggers one advance() may run. */
const MAX_TIMERS = 100000;
/** Most terrain tiles one command may paint (the driver's limit). */
const TERRAIN_FILL_LIMIT = 4000;

const VALUE_TYPE = { Number: "number", Text: "string", "True/False": "boolean" };
const TYPE_NAME = { number: "Number", string: "Text", boolean: "True/False" };
const DEFAULT_KEY = { number: "defaultValueNumber", string: "defaultValueText", boolean: "defaultValueBoolean" };
const MAP_NAMES = new Set(["map", "map options", "mapoptions", "map settings"]);
/** Devices whose block code has a "Set Text" block. */
const SET_TEXT_DEVICES = new Set(["textBillboard", "guiDevice"]);
const FEED_BLOCKS = {
  add_activity_feed_item_for_everyone: "everyone",
  add_activity_feed_item_for_triggering_player: "player",
  add_activity_feed_item_for_game_host: "host",
};

/** What a message on a channel makes a device do: device type → option key → input. */
const ON_CHANNEL = {
  trigger: { triggerWhenReceivingOnChannel: "trigger", activateChannel: "activate", deactivateChannel: "deactivate" },
  button: { activateChannel: "activate", deactivateChannel: "deactivate" },
  textBillboard: { showWhenReceivingFrom: "show", hideWhenReceivingFrom: "hide" },
};
/** What a wire pulse makes a device do: device type → connection id (from the catalog) → input. */
const ON_WIRE = {
  trigger: { trigger: "trigger", activate: "activate", deactivate: "deactivate" },
  button: { activate: "activate", deactivate: "deactivate" },
  textBillboard: { show: "show", hide: "hide" },
};
/** The wire input that runs a device's "On wire pulse" block code (the catalog's id for it). */
const RUN_CODE_INPUT = "codeGrid";
/** Device types whose own behaviour (options and wires) is played. */
const PLAYED = new Set(["trigger", "lifecycle", "property", "button", "textBillboard", "wireRepeater"]);

/** Script commands that build the map, and the method that applies each. Every other command (wait, click, screenshot, read…) changes nothing in a game. */
const LOADERS = {
  layout: "loadLayout",
  place: "loadPlace",
  property: "loadProperty",
  button: "loadButton",
  trigger: "loadTrigger",
  text: "loadText",
  option: "loadOption",
  blocks: "loadBlocks",
  wire: "loadWire",
  unwire: "loadUnwire",
  remove: "loadRemove",
  terrain: "loadTerrain", // nothing of it is played; it only uses the map's memory
};
/** Commands whose position is remembered for the device they name (the runner's list). */
const POSITIONAL = new Set(["place", "property", "button", "trigger", "text", "blocks", "option"]);

const lower = (s) => String(s ?? "").trim().toLowerCase();
/** Where a warning comes from: a script line (a JSON map's commands carry no line). */
const tag = (a) => (a && a.line ? `[line ${a.line}] ` : "");
/** True when the command itself says where its device is (`at …`), as the driver reads it. */
const saysWhere = (a) => a.at !== undefined && a.at !== null && a.at !== "" && Number.isFinite(a.x) && Number.isFinite(a.y);
/** A command's position as the script wrote it ("r0c1"), for messages and for devices without a name. */
const spotOf = (a) => (typeof a.at === "string" && a.at.trim() ? a.at.trim() : Number.isFinite(a.x) && Number.isFinite(a.y) ? `${a.world ? "world " : ""}${a.x},${a.y}` : "(no position)");
/** The runner's key for a position. */
const posKey = (p) => `${p.world ? "w" : ""}${p.x},${p.y}`;
/** The name a device answers to: its own, or for a Property the property it holds. */
const answersTo = (d) => d.name || (d.type === "property" ? d.options.propertyName : "") || "";
const count = (n) => Number(n).toLocaleString("en-US");
/** Names with values written in braces, like { score: 5 } — not a list, not text, not nothing. */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Something a person can type as a name: text that is not empty, or a number. */
const isName = (v) => (typeof v === "string" && v.trim() !== "") || (typeof v === "number" && Number.isFinite(v));
/** Variables that differ only by capital letters are one variable in Gimkit (the compiler and the editor merge them). */
const varKey = (name) => String(name).toLowerCase();

/** What a person may type for a True/False property. */
const TRUE_WORDS = new Set(["true", "yes", "on", "1"]);
const FALSE_WORDS = new Set(["false", "no", "off", "0"]);
/** fitType's answer for a value the property's type cannot hold. */
const NO_FIT = Symbol("no fit");

/** The functions whose block works on a text: Blockly writes value.length, value.charAt(…), value.indexOf(…) for them. */
const TEXT_FUNCTIONS = new Set(["len", "substr", "charat", "firstchar", "lastchar", "randomchar", "indexof", "lastindexof"]);
/** Given a number, these two text blocks have no answer; the others stop the block code (measured). */
const NO_ANSWER_FUNCTIONS = new Set(["len", "randomchar"]);
const NO_ANSWER = Symbol("no answer");
/** Thrown where a game's block code stops with an error: the rest of that block code does not run. */
class CodeStopped extends Error {}
/** An expression as a person writes it: len({n}). (Block code built by hand may hold anything: then just the function's name.) */
function written(e) {
  try {
    return formatProgram({ statements: [{ op: "setText", expr: e }] }).replace(/^text = /, "");
  } catch {
    return `${Array.isArray(e) && typeof e[0] === "string" ? e[0] : "a function"}(…)`;
  }
}
/** A kind of value, in words. */
const kindOf = (v) => (v === undefined || v === null ? "an unset value" : typeof v === "number" ? "a number" : typeof v === "boolean" ? "a true/false value" : typeof v === "string" ? "text" : "a value that is not text");

/** The events simulate() and play() understand, as a person writes them. */
const EVENT_NAMES = ["start", "set", "press", "trigger", "fire", "pulse", "seconds", "advance"];
const EVENT_FORMS = '{ start: true }, { press: "Button" }, { trigger: "Trigger" }, { fire: "channel" }, { set: ["property", value] } or { seconds: 2 }';

/** What to say when the simulator is given something that is not the list of a script's commands. */
function notCommands(given) {
  if (typeof given === "string") return "The simulator takes the commands of a script, not its text — write new GkcSim(parseScript(text)), or use GkcMap.simulate(text)";
  if (isRecord(given)) return "The simulator takes the commands of a script, not a JSON map — use GkcMap.simulate(map), or write new GkcSim(specToActions(map))";
  return "The simulator needs a script to play — write new GkcSim(parseScript(text)), or use GkcMap.simulate(text) with the script as text";
}

/** The options of new GkcSim() and simulate(): left out (null counts as left out), or names with values in braces. */
function optionsGiven(options, example, known = null) {
  if (options === undefined || options === null) return {};
  if (!isRecord(options)) throw new TypeError(`The simulator's options are names with values in braces, for example ${example}`);
  // A name the simulator does not know would be dropped without a word (pres: instead of press:).
  for (const key of known ? Object.keys(options) : []) {
    if (known.includes(key)) continue;
    const near = known.find((k) => k.toLowerCase() === key.toLowerCase()) || known.find((k) => k.startsWith(key) || key.startsWith(k));
    throw new TypeError(`The simulator has no option "${key}"${near ? ` — did you mean "${near}"?` : "."} It takes: ${known.join(", ")}`);
  }
  return options;
}
const SIM_OPTIONS = ["seed", "player", "other", "live", "time", "teamScores", "maxSteps"];
const RUN_OPTIONS = ["set", "start", "press", "trigger", "fire", "seconds", "events", ...SIM_OPTIONS];

/** simulate()'s press / trigger / fire: one name counts as a list of one, nothing as an empty list. */
function namesGiven(value, option, what, example) {
  if (value === undefined || value === null) return [];
  if (typeof value === "string" || typeof value === "number") return [value];
  if (Array.isArray(value)) return value;
  throw new TypeError(`simulate: ${option} takes ${what} or a list of names, for example ${example}`);
}

/** How a command is called in a warning: place Trigger "Gate", wire "A" → "B", option "Gate", trigger at r0c2. */
function labelOf(a) {
  if (a.kind === "wire" || a.kind === "unwire") return `${a.kind} "${a.from ?? ""}" → "${a.to ?? ""}"`;
  if (a.kind === "terrain") return a.clear ? "terrain clear" : `terrain${typeof a.terrain === "string" && a.terrain.trim() ? ` "${a.terrain}"` : ""}`;
  const spec = a.kind === "place" && a.deviceType ? findDevice(a.deviceType) : null;
  const what = spec ? `place ${spec.name}` : a.kind;
  if (a.name) return `${what} "${a.name}"`;
  if (a.kind === "text" && a.text) return `${what} "${a.text}"`;
  return typeof a.at === "string" && a.at.trim() ? `${what} at ${a.at.trim()}` : what;
}

/**
 * A command a run would refuse. `message` says what is wrong and what to write instead;
 * `ending` says what the simulator does about it ("" when the message needs nothing more).
 */
class Refused extends Error {
  constructor(message, ending = "this command is left out of the simulation") {
    super(message);
    this.name = "Refused";
    this.ending = ending;
  }
}
/** A value as a person would write it (JSON has no way to write undefined, NaN or Infinity). */
const show = (v) => (v === undefined ? "undefined" : typeof v === "number" && !Number.isFinite(v) ? String(v) : JSON.stringify(v));
/**
 * How a device is called in messages: Trigger "Gate", or Trigger at r1c0 when it has no name.
 * A second device with a name another one has (the same words on two Texts) also says where it is.
 */
const who = (d) => (d.name ? `${d.spec.name} "${d.name}"${d.twin ? ` at ${d.spot}` : ""}` : `${d.spec.name} at ${d.spot}`);
/** The name a device goes by in results (texts, log); see GkcSim.nameDevices. */
const keyOf = (d) => d.key || d.name || `${d.spec.name} at ${d.spot}`;
const sameValue = (a, b) => a === b || (a !== a && b !== b);
/** Game time to the millionth of a second, so 0.1 + 0.2 reads 0.3. */
const tidy = (seconds) => Math.round(seconds * 1e6) / 1e6;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Script option entries ([{ option, value }] from `trigger … max 2`, or { label: value }) → { labelOrKey: value }. */
function optionChanges(options) {
  if (!options) return {};
  const unreadable = () => new Refused('its options are not written as names with values — write them like { "Trigger Delay": 2 }');
  if (typeof options !== "object") throw unreadable();
  if (!Array.isArray(options)) return { ...options };
  const out = {};
  for (const o of options) {
    if (!o || typeof o !== "object") throw unreadable();
    out[o.option || o.display || o.label || o.key] = o.value;
  }
  return out;
}

/** The pieces of a text join, flattened the way the block compiler builds one "create text with" block. */
function joinPieces(e, out = []) {
  if (Array.isArray(e) && e[0] === "join") {
    joinPieces(e[1], out);
    joinPieces(e[2], out);
  } else if (Array.isArray(e) && e[0] === "tostr") joinPieces(e[1], out);
  else out.push(e);
  return out;
}

/** Blockly's own prime test (the "is prime" block). */
function isPrime(n) {
  if (n === 2 || n === 3) return true;
  if (Number.isNaN(n) || n <= 1 || n % 1 !== 0 || n % 2 === 0 || n % 3 === 0) return false;
  for (let x = 6; x <= Math.sqrt(n) + 1; x += 6) if (n % (x - 1) === 0 || n % (x + 1) === 0) return false;
  return true;
}

/** How a device starts a game. */
function initialState(d) {
  const o = d.options;
  if (d.type === "trigger") return { active: o.activeOnGameStart !== false, count: 0 };
  if (d.type === "button") return { active: o.activeOnStart !== false };
  if (d.type === "textBillboard") return { text: String(o.text ?? ""), visible: o.visibleOnGameStart !== "No" };
  if (d.type === "guiDevice") return { text: String(o.text ?? "") };
  return {};
}

export class GkcSim {
  /**
   * @param {object[]} actions parsed script actions (parseScript / specToActions output)
   * @param {object} [opts]
   * @param {number} [opts.seed]       seed for random()
   * @param {object} [opts.player]     { name, team, score, … } for the player.* blocks
   * @param {object} [opts.other]      { name, team, … } for the other.* blocks
   * @param {boolean} [opts.live]      a live game (true) or an assignment (false)
   * @param {number} [opts.time]       seconds already played when the simulation begins
   * @param {object} [opts.teamScores] { teamNumber: score }
   * @param {number} [opts.maxSteps]   how much one event may set off before it is stopped as a loop
   */
  constructor(actions, opts) {
    // A script's text, a JSON map or nothing at all must not quietly become an empty map.
    if (!Array.isArray(actions)) throw new TypeError(notCommands(actions));
    const { seed = 1, player = {}, other = null, live = true, time = 0, teamScores = {}, maxSteps = MAX_STEPS } = optionsGiven(opts, "new GkcSim(parseScript(text), { seed: 7 })", SIM_OPTIONS);
    this.seed = seed;
    this.player = { name: "Player", id: "player-1", team: 1, score: 0, health: 100, shield: 0, ...(isRecord(player) ? player : {}) };
    this.other = { name: "Other", id: "player-2", team: 2, ...(isRecord(other) ? other : {}) };
    this.live = live;
    this.time = time;
    this.teamScores = { ...(isRecord(teamScores) ? teamScores : {}) };
    // Anything but a count of 1 or more would stop every event before it began.
    this.maxSteps = Number.isFinite(maxSteps) && maxSteps >= 1 ? Math.floor(maxSteps) : MAX_STEPS;
    this.devices = []; // in the order they were placed: that is the order receivers run in
    this.wires = []; // { from, to, out, in, inName }
    this.ids = new Map(); // script name (lower) → device, like the direct driver remembers them
    this.layout = new Layout(); // name → the position its command gave, like the runner remembers them
    this.assumed = []; // devices a command set up without placing them or saying where: taken to be on the map already
    this.gone = new Map(); // names (lower) the script removed and has not placed again → the line of the remove
    this.failedNames = new Set(); // names (lower) whose place command was refused
    this.failedSpots = new Set(); // positions whose place command was refused
    this.tiles = new Map(); // terrain tiles: "layer_x_y" → { terrain, wall }
    this.memory = 0; // map memory the map uses, counted as the editor counts it
    // The map a rehearsal starts from: the stand-in editor's camera (through it a script's screen
    // positions become map coordinates), the map's size in tiles, its style and its memory.
    const standIn = new FakeBridge();
    this.site = { camera: standIn.cam, world: standIn.world, mapStyle: standIn.mapStyle, maxMemory: standIn.maxMemory };
    this.warnings = [];
    this.load(actions);
    this.nameDevices();
    this.indexChannels();
    this.checkMap();
    this.loadWarnings = [...this.warnings];
    this.reset();
  }

  warn(msg) {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }

  /** One line in the log of what happened, indented by how deep inside other things it happened. */
  note(type, text, extra = {}) {
    this.log.push({ t: this.clock, type, text: `${"  ".repeat(this.depth)}${text}`, ...extra });
  }

  // ---------------------------------------------------------------- building the map
  load(actions) {
    // Property types said anywhere in the script type the block code, as they do in a real run
    // (src/proptypes.mjs): the types the map has when the script is done, whichever line says them.
    this.buildTypes = resolvePropTypes(declaredPropTypes(actions.filter((a) => a && typeof a === "object")));
    for (const a of actions) {
      if (!a || typeof a !== "object" || !LOADERS[a.kind]) continue;
      if (a.kind === "layout") this.loadLayout(a);
      else this.loadOne(a);
    }
  }

  /**
   * One command, the way the runner runs one: find where it points, apply it, and remember
   * the position of the device it names. A command a run would refuse must not stop the
   * simulation of everything else: it is left out, with a warning that says why.
   */
  loadOne(action) {
    const a = this.resolve(action);
    const hasPos = Number.isFinite(a.x) && Number.isFinite(a.y);
    const names = [a.name, a.from, a.to].filter(Boolean).map((n) => String(n).toLowerCase());
    if (a.badPosition) return this.leaveOut(a, new Refused(a.badPosition));
    // A device whose place command was refused is not there for the commands after it. A run also
    // leaves out every later command that points at the position of a refused place.
    if (a.kind !== "place" && names.some((n) => this.failedNames.has(n))) {
      return this.leaveOut(a, new Refused("the device it is for was never placed (its place command was refused)"));
    }
    if (a.kind !== "place" && hasPos && this.failedSpots.has(posKey(a))) {
      return this.leaveOut(a, new Refused(`the place command for this position (${spotOf(a)}) was refused, and a run then leaves out every later command for that position — correct that place command, or use another position`));
    }
    if (a.kind === "place" && !hasPos) return this.leaveOut(a, new Refused('it does not say where the device goes — add a position, like "at r0c0" (row 0, column 0) or "at 400,300"'));
    try {
      this[LOADERS[a.kind]](a);
    } catch (err) {
      this.leaveOut(a, err);
      // The commands for a device that was never placed are pointless — unless a device with that name is there already.
      if (a.kind === "place" && !(a.name && (this.layout.lookup(a.name) || this.devices.some((d) => lower(d.name) === lower(a.name))))) {
        if (![...this.layout.named.values()].some((p) => posKey(p) === posKey(a))) this.failedSpots.add(posKey(a));
        if (a.name) this.failedNames.add(String(a.name).toLowerCase());
      }
      return undefined;
    }
    // Only placing gives a name its position; a text's words count as a name while nothing else has it.
    if (hasPos && POSITIONAL.has(a.kind)) {
      const pos = { x: a.x, y: a.y, ...(a.world ? { world: true } : {}) };
      if (a.name && (a.kind === "place" || !this.layout.lookup(a.name))) this.layout.remember(a.name, pos, a.deviceType || a.kind);
      if (a.kind === "text" && a.text && !this.layout.lookup(a.text)) this.layout.remember(a.text, pos, "Text");
    }
    if (a.kind === "place") {
      this.failedSpots.delete(posKey(a));
      if (a.name) this.failedNames.delete(String(a.name).toLowerCase());
    }
    return undefined;
  }

  /** Say why a command is not in the simulation. */
  leaveOut(a, err) {
    const ending = err instanceof Refused ? err.ending : "this command is left out of the simulation";
    const why = String((err && err.message) || err).replace(/^(un)?wire: /, "");
    this.warn(`${tag(a)}${labelOf(a)}: ${why}${ending ? ` — ${ending}` : ""}`);
  }

  /**
   * Where a command points, like the runner works it out: its own position (`at …`), else
   * the remembered position of the device it names. Returns a copy with x / y filled in.
   */
  resolve(action) {
    const a = { ...action };
    if (Number.isFinite(a.x) && Number.isFinite(a.y)) return a;
    if (a.at !== undefined && a.at !== null && a.at !== "") {
      const pos = this.layout.resolve(a.at);
      if (pos) Object.assign(a, { x: pos.x, y: pos.y, ...(pos.world ? { world: true } : {}) });
      else a.badPosition = `${typeof a.at === "string" ? `"${a.at}"` : "the position given"} is not a position — write r0c1 (row 0, column 1), 400,300 (screen pixels), world 16000,16000 (map coordinates) or the name of a device placed earlier`;
      return a;
    }
    const named = a.name ? this.layout.lookup(a.name) : null;
    if (named) Object.assign(a, { x: named.x, y: named.y, ...(named.world ? { world: true } : {}) });
    return a;
  }

  /** Map coordinates of a command's position. Screen pixels go through the camera a rehearsal uses. */
  worldOf(a) {
    if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return null;
    if (a.world) return { x: Math.round(a.x), y: Math.round(a.y) };
    const cam = this.site.camera;
    return { x: Math.round(cam.x + a.x / cam.zoom), y: Math.round(cam.y + a.y / cam.zoom) };
  }

  /** The devices of one type (all types when null) within reach of a map position, nearest first. */
  devicesAt(pos, type = null) {
    if (!pos) return [];
    return this.devices
      .filter((d) => d.pos && (!type || d.type === type))
      .map((d) => ({ d, dist: Math.hypot(d.pos.x - pos.x, d.pos.y - pos.y) }))
      .filter((x) => x.dist <= POSITION_TOLERANCE)
      .sort((p, q) => p.dist - q.dist)
      .map((x) => x.d);
  }

  /**
   * The device a command means, found the way the direct driver finds it. A command that
   * names its device means the device with that name: one this script already used under
   * it, else a device with that name, else the Property holding that property name, else
   * the Text showing those words. It never means some other device that happens to stand
   * where the command points. Only a command without a name is looked up by position.
   * Several devices answering to one name is an error (with `lenient`, a warning and the first one).
   */
  find(a, { type = null, name = a.name, lenient = false } = {}) {
    const ofType = type ? this.devices.filter((d) => d.type === type) : this.devices;
    const pos = this.worldOf(a);
    const pick = (list, what) => {
      if (list.length <= 1) return list[0] || null;
      const [here] = this.devicesAt(pos).filter((d) => list.includes(d));
      if (here) return here;
      if (!lenient) throw new Refused(`${list.length} devices ${what} — give each a different name, or add "at <position>" to say which one`);
      this.warn(`${list.length} devices ${what} — the simulator uses the first one; give each a different name`);
      return list[0];
    };
    if (name) {
      const named = ofType.filter((d) => lower(d.name) === lower(name));
      const known = this.ids.get(lower(name));
      // (As in the driver: a device CALLED that comes before one that was only reached by the word.)
      if (known && ofType.includes(known) && (lower(known.name) === lower(name) || !named.length)) return known;
      const byName = pick(named, `are named "${name}"`);
      if (byName) return byName;
      if (!type || type === "property") {
        const byProp = pick(this.devices.filter((d) => d.type === "property" && d.options.propertyName === name), `hold the property "${name}"`);
        if (byProp) return byProp;
      }
      if (!type || type === "textBillboard") {
        const byText = pick(this.devices.filter((d) => d.type === "textBillboard" && d.options.text === name), `show the text "${name}"`);
        if (byText) return byText;
      }
      return null;
    }
    return this.devicesAt(pos).find((d) => ofType.includes(d)) || null;
  }

  /** A device by what a person calls it while the game runs: its name, or where it is ("r0c1") when it has none. */
  lookup(ref, type = null) {
    const name = String(ref ?? "");
    if (!name) return null;
    const named = this.find({ name }, { type, name, lenient: true });
    if (named) return named;
    // Not a device's name: a position ("r0c1", "400,300") means the device that stands there.
    const pos = this.layout.lookup(name) ? null : this.layout.resolve(name);
    return pos ? this.find(pos, { type, name: null }) : null;
  }

  remember(name, d) {
    if (!name) return d;
    this.ids.set(lower(name), d);
    this.gone.delete(lower(name));
    return d;
  }

  /** What to say about a name no device answers to. */
  noDevice(name, a, ending) {
    const line = name ? this.gone.get(lower(name)) : undefined;
    if (line !== undefined) return new Refused(`"${name}" was removed ${line ? `on line ${line}` : "earlier in the script"} — place it again before this command`, ending);
    if (name) return new Refused(a.kind === "wire" || a.kind === "unwire" ? `"${name}" is not a device in this script` : "no device with that name in this script", ending);
    if (a.kind === "wire" || a.kind === "unwire") return new Refused(`it needs the names of two devices, like ${a.kind} "Button" -> "Trigger"`, ending);
    return new Refused(Number.isFinite(a.x) && Number.isFinite(a.y) ? `no device at ${spotOf(a)} in this script` : "it does not say which device — give the device's name", ending);
  }

  /** Throws when something does not fit in the map's memory any more. */
  needMemory(cost, what) {
    const max = this.site.maxMemory;
    if (max != null && this.memory + cost > max) throw new Refused(`the map's memory is full: ${what} would use ${count(cost)}, and ${count(this.memory)} of ${count(max)} are already used`);
  }

  add(spec, { name = "", pos = null, spot = "(no position)", options = {}, bare = false }) {
    const d = { type: spec.id, spec, name: name ? String(name) : "", pos, spot, options: bare ? {} : { ...defaultOptions(spec) }, codes: new Map(), state: {} };
    this.memory += this.devices.some((x) => x.type === spec.id) ? deviceMemory(spec).next : deviceMemory(spec).first;
    this.setOptions(d, options);
    this.devices.push(d);
    return d;
  }

  /** A new device at a position — unless the editor would refuse it (the type's limit, memory, a device only Gimkit's staff may place…). */
  placeNew(spec, { name = "", pos, spot, options = {} }) {
    const sameType = this.devices.filter((d) => d.type === spec.id).length;
    const max = deviceMax(spec);
    if (sameType >= max) throw new Refused(`the map already has ${count(sameType)} ${spec.name} devices, and Gimkit allows ${count(max)}`);
    this.needMemory(sameType ? deviceMemory(spec).next : deviceMemory(spec).first, `a ${spec.name}`);
    const blocked = deviceBlocked(spec, { mapStyle: this.site.mapStyle });
    if (blocked) throw new Refused(blocked);
    if (spec.id === "prop" && !options.propId) throw new Refused('a Prop needs to know which prop — add { Prop = <prop name> } ("gkc props <words>" searches them)');
    const { width, height } = this.site.world;
    if (pos.x < 0 || pos.y < 0 || pos.x > width * TILE_SIZE || pos.y > height * TILE_SIZE) throw new Refused(`${spot} is outside the map`);
    return this.add(spec, { name, pos, spot, options });
  }

  setOptions(d, values) {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete d.options[key];
      else d.options[key] = value;
    }
  }

  /**
   * Script option names and values → the keys and values the editor stores, the way the
   * driver resolves them (so "Max Triggers" and maxTriggers, "No" and false all work). A
   * name several options share — a Property's three "Default Value"s — is resolved after the
   * others of the set, so the one that fits the "Property Type" written with it is meant.
   * Throws on an option or a value the editor would refuse: the whole command is then left out.
   */
  resolveOptions(spec, changes, current = {}, literal = null) {
    const entries = Object.entries(changes || {});
    const found = {}; // key → value, as they are resolved
    const keys = new Array(entries.length);
    for (const i of optionOrder(spec, entries.map(([name]) => name))) {
      const [name, raw] = entries[i];
      const option = requireOption(spec, name, { ...current, ...found });
      // Two names in one command that mean one option: the check refuses it, so does the simulator.
      const twin = entries.find(([other], j) => j !== i && keys[j] === option.key);
      if (twin) throw new Refused(`"${twin[0]}" and "${name}" both set the ${spec.name} option "${option.label}" — keep one`);
      keys[i] = option.key;
      // A text or colour option wants the words as the script wrote them (Yes stays "Yes", 007 stays "007", 001122 is a colour).
      const asWritten = LITERAL_OPTION_TYPES.has(option.type) && literal && typeof literal[name] === "string" ? literal[name] : raw;
      found[option.key] = coerceOptionValue(spec, option, asWritten);
      keys[i] = option.key;
    }
    const values = {};
    for (const key of keys) values[key] = found[key];
    return values;
  }

  loadLayout(a) {
    const L = this.layout;
    if (a.originX != null) L.originX = a.originX;
    if (a.originY != null) L.originY = a.originY;
    if (a.gapX != null) L.gapX = a.gapX;
    if (a.gapY != null) L.gapY = a.gapY;
    if (a.fitRows && a.fitCols) L.fitToViewport({ width: 1500, height: 900 }, a.fitRows, a.fitCols);
  }

  loadPlace(a) {
    if (typeof a.deviceType !== "string" || !a.deviceType.trim()) throw new Refused('it does not say which device to place — write it like: place trigger "Gate" at r0c0');
    const spec = findDevice(a.deviceType);
    if (!spec) {
      const near = suggestDevices(a.deviceType);
      throw new Refused(`"${a.deviceType}" is not a Gimkit Creative device${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} ("gkc devices" lists them)`);
    }
    const name = a.name ? String(a.name) : "";
    if (name.length > NAME_LIMIT) throw new Refused(`the name is ${name.length} characters long; Gimkit allows ${NAME_LIMIT}`);
    const pos = this.worldOf(a);
    const values = this.resolveOptions(spec, optionChanges(a.options), {}, a.raw);
    if (name) {
      const sameName = this.devices.filter((d) => lower(d.name) === lower(name));
      const other = sameName.find((d) => d.type !== spec.id);
      if (other) throw new Refused(`a ${other.spec.name} named "${name}" is already there — pick another name for this ${spec.name}`);
      if (sameName.length > 1) throw new Refused(`${sameName.length} ${spec.name} devices are already named "${name}" — give each a different name`);
      if (sameName.length === 1) {
        // Placed again under its name: the same device, moved to where this command says, with these options.
        const d = sameName[0];
        d.pos = pos;
        d.spot = spotOf(a);
        this.setOptions(d, values);
        return this.remember(name, d);
      }
    }
    const here = this.devices.filter((d) => d.type === spec.id && d.pos && Math.hypot(d.pos.x - pos.x, d.pos.y - pos.y) <= POSITION_TOLERANCE);
    if (here.length && !name) return this.setOptions(here[0], values);
    const answersTo = (d) => d.name || (d.type === "property" ? d.options.propertyName : "") || "";
    const onSpot = name ? here.find((d) => answersTo(d) && Math.hypot(d.pos.x - pos.x, d.pos.y - pos.y) <= 1) : null;
    if (onSpot) throw new Refused(`${spec.name} "${answersTo(onSpot)}" is already at ${spotOf(a)} — "${name}" needs a position of its own (to use that spot, remove "${answersTo(onSpot)}" first)`);
    if (here.length && !here[0].name) {
      // A device of this type without a name stands there: it is this one, and gets the name.
      here[0].name = name;
      this.setOptions(here[0], values);
      return this.remember(name, here[0]);
    }
    if (spec.id === "property" && name && values.propertyName === undefined) values.propertyName = name;
    return this.remember(name, this.placeNew(spec, { name, pos, spot: spotOf(a), options: values }));
  }

  /**
   * A command that configures one device (property / button / trigger / text). When the
   * device is not there yet and the command says where it goes, it is placed there —
   * unless that spot already holds a device of the type: one without a name is taken over
   * and named, one that answers to another name is an error (two names, one spot).
   * Without a position, a run would refuse the command; the simulator takes the device to
   * be on the map already.
   */
  configure(a, type, fixed, { name = a.name, find = null } = {}) {
    const spec = findDevice(type);
    const changes = { ...fixed, ...optionChanges(a.options) };
    const given = name ? String(name).slice(0, NAME_LIMIT) : "";
    let d = find ? find() : this.find(a, { type, name });
    let pos = null;
    if (!d && saysWhere(a)) {
      pos = this.worldOf(a);
      const [here] = this.devicesAt(pos, type);
      const other = here ? answersTo(here) : "";
      if (other) throw new Refused(`${spec.name} "${other}" is already at ${spotOf(a)} — ${name ? `"${name}"` : `this ${spec.name}`} needs a position of its own (to use that spot, remove "${other}" first)`);
      d = here || null;
    } else if (!d && name && this.gone.has(lower(name))) {
      throw this.noDevice(name, a);
    }
    if (!d) {
      const values = this.resolveOptions(spec, changes, {}, a.raw);
      if (pos) d = this.placeNew(spec, { name: given, pos, spot: spotOf(a), options: values });
      else {
        d = this.add(spec, { name: given, options: values });
        this.assumed.push(d);
      }
    } else {
      this.setOptions(d, this.resolveOptions(spec, changes, d.options, a.raw));
      if (given && !d.name) d.name = given;
    }
    return this.remember(name, d);
  }

  loadProperty(a) {
    const valueType = VALUE_TYPE[a.propertyType || "Number"];
    if (!valueType) throw new Refused(`"${a.propertyType}" is not a property type — use Number, Text or True/False`);
    const fixed = { propertyName: a.name, valueType, propertyType: a.scope || "global" };
    if (a.default !== undefined && a.default !== null) fixed[DEFAULT_KEY[valueType]] = a.default;
    return this.configure(a, "property", fixed);
  }

  loadButton(a) {
    this.configure(a, "button", { channel: a.channel });
  }

  loadTrigger(a) {
    this.configure(a, "trigger", { triggerWhenReceivingOnChannel: a.channel });
  }

  /**
   * The Text a text command means. A command that says where means the Text on that spot:
   * the one with this name or these words, else whichever Text is there (its words are
   * replaced) — so the same words at another position are another Text. A command that
   * does not say where finds the Text by its name, else by the words it shows.
   */
  findText(a) {
    const type = "textBillboard";
    if (saysWhere(a)) {
      const here = this.devicesAt(this.worldOf(a), type);
      const mine = (d) => (a.name && lower(d.name) === lower(a.name)) || (a.text !== undefined && d.options.text === a.text);
      return here.find(mine) || here[0] || null;
    }
    return this.find(a, { type, name: a.name }) || (a.text !== a.name ? this.find(a, { type, name: a.text }) : null);
  }

  loadText(a) {
    const taken = a.name ? this.ids.get(lower(a.name)) : null;
    const there = this.findText(a);
    // The Text on that spot has another name and other words: a run changes its words, and the
    // check of a whole script remarks on it (a second sign may have been meant) — so it is said here too.
    const answers = there && ((a.name && lower(there.name) === lower(a.name)) || (a.text !== undefined && there.options.text === a.text));
    const other = saysWhere(a) && there && there.name && !answers ? there.name : "";
    const d = this.configure(a, "textBillboard", { text: a.text }, { name: a.name, find: () => there });
    if (other) this.warn(`${tag(a)}${labelOf(a)}: Text "${other}" is already at ${spotOf(a)}, so that Text now shows these words — a second Text needs a position of its own`);
    // The name keeps meaning the device that had it; the text's words also work as a name while no other device has them.
    if (taken && taken !== d) this.remember(a.name, taken);
    if (a.text && !this.ids.has(lower(a.text))) this.remember(a.text, d);
  }

  /** The map's own options live on one device that is made the first time they are set. */
  mapOptionsDevice() {
    return this.devices.find((d) => d.type === "mapOptions") || this.add(findDevice("mapOptions"), { pos: { x: 0, y: 0 }, spot: "0,0", bare: true });
  }

  loadOption(a) {
    if (!a.changes && (a.label === undefined || a.label === null || a.label === "")) throw new Refused('it does not say which option — write it like: option "Gate" "Trigger Delay" = 2');
    const changes = a.changes || { [a.label]: a.value };
    let d = this.find(a);
    if (!d && MAP_NAMES.has(lower(a.name))) d = this.mapOptionsDevice();
    if (!d) throw this.noDevice(a.name, a, "the simulator leaves the option out");
    this.setOptions(d, this.resolveOptions(d.spec, changes, d.options, a.raw));
    this.remember(a.name, d);
  }

  /**
   * Property types for typing block code: what the script says, taken as a whole — the same for
   * every block code, wherever it stands, and the same when it is built as when it is played.
   */
  propTypes() {
    return this.buildTypes || new Map();
  }

  /**
   * Which block code of the device a blocks command means — the same choice the direct
   * driver makes, so `blocks "T" { }` and `blocks "T" when triggered { }` are one code.
   */
  codeTarget(d, a) {
    const spec = d.spec;
    let event = a.event || null;
    // "on <channel>" on a Trigger: its one block code runs when it is triggered, so the Trigger must receive that channel.
    const triggered = spec.options.some((o) => o.key === "triggerWhenReceivingOnChannel") && spec.events.some((e) => e.type === "WHEN_TRIGGERED");
    if (event && event.kind === "channel" && !spec.channelBlocks && triggered) {
      const current = d.options.triggerWhenReceivingOnChannel || "";
      if (current && current !== event.channel) {
        throw new Refused(`${who(d)} is triggered by channel "${current}", so its block code cannot run on "${event.channel}" — a ${spec.name} has one block code; use another ${spec.name} for "${event.channel}"`);
      }
      d.options.triggerWhenReceivingOnChannel = event.channel;
      event = { kind: "triggered" };
    }
    let t;
    try {
      t = resolveBlockEvent(d.type, event);
    } catch (err) {
      if (event || d.codes.size !== 1) throw err;
      return [...d.codes.values()][0];
    }
    const key = `${t.triggerType}:${t.triggerValue}`;
    return d.codes.get(key) || { key, type: t.triggerType, value: t.triggerValue, label: t.label, statements: null, pieces: 0 };
  }

  /**
   * The program as a run builds it for this device (the direct driver's own compile): how
   * many blocks it is in the editor, and everything "gkc run" refuses it for — a block this
   * device does not have, a value of the wrong kind. Too many blocks is not in that list:
   * loadBlocks counts them itself. A program that cannot be built at all counts 0 blocks.
   */
  buildBlocks(d, program) {
    try {
      const built = compileBlocks(program, { device: d.type, propTypes: this.propTypes() });
      return { blocks: built.pieces || 0, refused: built.errors.filter((e) => !/^Program needs \d+ blocks/.test(e)) };
    } catch {
      return { blocks: 0, refused: [] };
    }
  }

  loadBlocks(a) {
    const d = this.find(a);
    if (!d) throw this.noDevice(a.name, a, "its block code is not simulated");
    if (!d.spec.events.length && !d.spec.channelBlocks) throw new Refused(`a ${d.spec.name} has no block code in Gimkit Creative — put the code on a Trigger`, "");
    const code = this.codeTarget(d, a);
    const program = retypeProgram(parseProgram(a.ast || a.program, { lint: false }), this.propTypes());
    // What the editor refuses: more blocks than one block code holds, more block codes than one device holds, a full map.
    const cat = loadCatalog();
    const cap = catalogBlockCap();
    const { blocks, refused } = this.buildBlocks(d, program);
    if (blocks > cap) throw new Refused(`this block code needs ${blocks} blocks; Gimkit allows ${cap} in one block code — split it across several Triggers`);
    if (!d.codes.has(code.key)) {
      const max = cat.limits.codeGridsPerDevice || 6;
      if (d.codes.size >= max) throw new Refused(`${who(d)} already has ${d.codes.size} block codes, and Gimkit allows ${max} on one device`);
      this.needMemory(cat.costs.codeGrid || 0, "a block code");
    }
    // One block code per device and event: a plain blocks command replaces it, "append" adds to its end.
    const append = a.clear === false && !!code.statements;
    if (append && code.pieces + blocks > cap) throw new Refused(`with these, the block code would have ${code.pieces + blocks} blocks; Gimkit allows ${cap} in one block code — split it across several Triggers`);
    if (!d.codes.has(code.key)) this.memory += cat.costs.codeGrid || 0;
    // Block code a run would refuse for this device is still played (see the header): say so, once for each thing it is refused for.
    for (const why of refused) this.warn(`${tag(a)}${labelOf(a)}: ${why} — gkc run refuses this block code, so the built map will not have it; the simulator plays it as written`);
    code.refused = refused.length > 0 || (append && !!code.refused);
    code.statements = append ? [...code.statements, ...program.statements] : program.statements;
    code.pieces = append ? code.pieces + blocks : blocks;
    d.codes.set(code.key, code);
    this.remember(a.name, d);
    if (!this.canRun(d, code)) this.notSimulated(d.spec, `the "${code.label}" block code of ${who(d)} never runs here`);
    return d;
  }

  /** The two devices a wire command names. */
  wireEnds(a) {
    const from = this.find({ name: a.from, x: a.x, y: a.y, world: a.world }, { name: a.from });
    const to = this.find({ name: a.to }, { name: a.to });
    const ending = a.kind === "wire" ? "the wire is left out of the simulation" : "no wire is removed";
    if (!from) throw this.noDevice(a.from, a, ending);
    if (!to) throw this.noDevice(a.to, a, ending);
    return { from, to };
  }

  loadWire(a) {
    const { from, to } = this.wireEnds(a);
    const ends = resolveWireEnds(from.spec, to.spec, a.fromConnection, a.toConnection);
    const wire = { from, to, out: ends.out.id, outName: ends.out.name, in: ends.inn.id, inName: ends.inn.name };
    // Measured: Gimkit keeps ONE wire from a device to another; a second one takes the first one's place.
    const at = this.wires.findIndex((w) => w.from === from && w.to === to);
    if (at < 0) {
      const cost = loadCatalog().costs.wire || 0;
      this.needMemory(cost, "a wire");
      this.memory += cost;
      return this.wires.push(wire);
    }
    const old = this.wires[at];
    if (old.out !== wire.out || old.in !== wire.in) {
      this.warn(`${tag(a)}${labelOf(a)}: Gimkit keeps one wire from a device to another, so this wire (${wire.outName} → ${wire.inName}) replaces the earlier one (${old.outName} → ${old.inName}) — use another device in between for the second connection`);
    }
    this.wires[at] = wire;
    return undefined;
  }

  /**
   * unwire "A" -> "B" removes the wire from A to B whatever it connects. With a connection
   * named, only a wire that uses it is removed: a wire with other connections stays, and
   * that is said.
   */
  loadUnwire(a) {
    const { from, to } = this.wireEnds(a);
    const there = this.wires.filter((w) => w.from === from && w.to === to);
    let fits = () => true;
    if (a.fromConnection || a.toConnection) {
      const ends = resolveWireEnds(from.spec, to.spec, a.fromConnection, a.toConnection);
      fits = (w) => (!a.fromConnection || w.out === ends.out.id) && (!a.toConnection || w.in === ends.inn.id);
      const others = there.filter((w) => !fits(w));
      if (others.length === there.length && others.length) {
        const has = others.map((w) => `"${w.outName}" → "${w.inName}"`).join(" and ");
        const asked = [a.fromConnection ? `"${ends.out.name}"` : "any output", a.toConnection ? `"${ends.inn.name}"` : "any input"].join(" → ");
        throw new Refused(`the wire from "${a.from}" to "${a.to}" connects ${has}, not ${asked}, so it stays — name those connections, or write unwire "${a.from}" -> "${a.to}" to remove the wire whatever it connects`, "");
      }
    }
    const removed = there.filter(fits);
    this.wires = this.wires.filter((w) => !removed.includes(w));
    this.memory -= removed.length * (loadCatalog().costs.wire || 0);
  }

  /**
   * remove takes the device out, with its block codes and its wires, and its names are
   * forgotten: a later command that still uses one does not land on another device.
   */
  loadRemove(a) {
    const d = this.find(a);
    const names = new Set(a.name ? [String(a.name).toLowerCase()] : []);
    if (d) {
      const cat = loadCatalog();
      for (const [name, known] of [...this.ids]) {
        if (known !== d) continue;
        names.add(name);
        this.ids.delete(name);
      }
      this.devices = this.devices.filter((x) => x !== d);
      const wires = this.wires.filter((w) => w.from === d || w.to === d);
      this.wires = this.wires.filter((w) => !wires.includes(w));
      this.memory -= this.devices.some((x) => x.type === d.type) ? deviceMemory(d.spec).next : deviceMemory(d.spec).first;
      this.memory -= d.codes.size * (cat.costs.codeGrid || 0) + wires.length * (cat.costs.wire || 0);
    }
    for (const name of names) {
      this.layout.forget(name);
      this.gone.set(lower(name), a.line || 0);
    }
  }

  /** Terrain: nothing of it is played, but every tile uses map memory, and the editor refuses what does not fit. */
  loadTerrain(a) {
    const incomplete = terrainIncomplete(a);
    if (incomplete) throw new Refused(incomplete);
    const cat = loadCatalog();
    const costs = cat.costs || {};
    const each = (wall) => (wall ? costs.collidingTile : costs.nonCollidingTile) || 0;
    const corners = [a.x1, a.y1, a.x2 ?? a.x1, a.y2 ?? a.y1];
    const { width, height } = this.site.world;
    const terrain = a.clear ? null : findTerrain(a.terrain);
    if (!a.clear && !terrain) throw new Refused(`"${a.terrain}" is not a Gimkit terrain ("gkc catalog terrains" lists them)`);
    if (terrain && terrain.blockedStyles && terrain.blockedStyles.includes(this.site.mapStyle)) throw new Refused(`${terrain.name} terrain does not exist in this kind of map`);
    if (corners.some((v) => !Number.isInteger(v))) throw new Refused(`terrain positions are whole tile numbers (a tile is ${TILE_SIZE} pixels of the map)`);
    const box = { x1: Math.min(corners[0], corners[2]), y1: Math.min(corners[1], corners[3]), x2: Math.max(corners[0], corners[2]), y2: Math.max(corners[1], corners[3]) };
    if (box.x1 < 0 || box.y1 < 0 || box.x2 > width - 1 || box.y2 > height - 1) throw new Refused(`that is outside the map — its tiles go from 0 to ${width - 1} across and 0 to ${height - 1} down`);
    const layer = a.layer ?? (a.clear ? null : TERRAIN_LAYERS.default);
    if (layer !== null && !(Number.isInteger(layer) && layer >= TERRAIN_LAYERS.min && layer <= TERRAIN_LAYERS.max)) {
      throw new Refused(`layer ${layer} does not exist — terrain layers are ${TERRAIN_LAYERS.min} (bottom) to ${TERRAIN_LAYERS.max} (top)`);
    }
    const inBox = (t) => t.x >= box.x1 && t.x <= box.x2 && t.y >= box.y1 && t.y <= box.y2;
    if (a.clear) {
      for (const [key, t] of [...this.tiles]) {
        if (!inBox(t) || (layer !== null && t.layer !== layer)) continue;
        this.tiles.delete(key);
        this.memory -= each(t.wall);
      }
      return;
    }
    const cells = (box.x2 - box.x1 + 1) * (box.y2 - box.y1 + 1);
    if (cells > TERRAIN_FILL_LIMIT) throw new Refused(`that is ${count(cells)} tiles in one command — the limit is ${count(TERRAIN_FILL_LIMIT)}; paint it in smaller boxes`);
    const wall = !!a.wall;
    const todo = [];
    for (let y = box.y1; y <= box.y2; y += 1) {
      for (let x = box.x1; x <= box.x2; x += 1) {
        const old = this.tiles.get(`${layer}_${x}_${y}`);
        if (!(old && old.terrain === terrain.id && old.wall === wall)) todo.push({ x, y, old });
      }
    }
    const replaced = todo.filter((c) => c.old);
    this.needMemory(todo.length * each(wall) - replaced.reduce((n, c) => n + each(c.old.wall), 0), `painting ${count(todo.length)} ${terrain.name} ${todo.length === 1 ? "tile" : "tiles"}`);
    const wallLimit = (cat.limits || {}).collidingTiles;
    if (wall && wallLimit && todo.length) {
      const walls = [...this.tiles.values()].filter((t) => t.wall).length;
      const added = todo.length - replaced.filter((c) => c.old.wall).length;
      if (walls + added > wallLimit) throw new Refused(`Gimkit allows ${count(wallLimit)} wall tiles on a map: there are ${count(walls)}, and this would add ${count(added)}`);
    }
    for (const c of todo) {
      if (c.old) this.memory -= each(c.old.wall);
      this.tiles.set(`${layer}_${c.x}_${c.y}`, { x: c.x, y: c.y, layer, terrain: terrain.id, wall });
      this.memory += each(wall);
    }
  }

  /**
   * The name each device goes by in the results: its own name, or where it is when it has
   * none. A later device with a name that is taken (the same words on a second Text) goes by
   * its name and where it is, so that every device shows up.
   */
  nameDevices() {
    const used = new Set();
    for (const d of this.devices) {
      const plain = d.name || `${d.spec.name} at ${d.spot}`;
      d.twin = used.has(plain);
      const base = d.twin && d.name ? `${d.name} at ${d.spot}` : plain;
      let key = base;
      for (let n = 2; used.has(key); n += 1) key = `${base} (${n})`;
      used.add(key);
      d.key = key;
    }
  }

  /** Block codes the simulator can start: on a channel, a Trigger's "When triggered", and "On wire pulse". */
  canRun(d, code) {
    if (code.type === "channel_radio") return true;
    if (code.type === "WHEN_TRIGGERED") return d.type === "trigger";
    return code.type === "wire" && d.spec.wires.in.some((c) => c.id === RUN_CODE_INPUT);
  }

  /** What this map would quietly not do in the simulator: say it once, before anything runs. */
  checkMap() {
    for (const d of this.devices) {
      const wiredIn = this.wires.filter((w) => w.to === d);
      const wiredOut = this.wires.some((w) => w.from === d);
      const channels = d.spec.options.some((o) => channelDirection(o) && d.options[o.key]);
      const connected = channels || wiredOut || wiredIn.length > 0;
      if (!PLAYED.has(d.type) && connected) this.notSimulated(d.spec);
      if (d.type === "lifecycle" && connected && d.options.event !== "Game Starts") {
        this.warn(`${who(d)} waits for "${d.options.event}" — the simulator only plays the game start, so this Lifecycle never transmits here`);
      }
      if (d.type === "property" && d.options.broadcastValueChangesOnGameStart === true) {
        this.warn(`${who(d)}: "Broadcast value changes on game start" was not measured in a live game — the simulator transmits only when the value changes`);
      }
      if (d.type === "trigger") this.checkTrigger(d, wiredIn, wiredOut);
    }
  }

  /** A Trigger that does something but that nothing can ever trigger is almost always a forgotten "receives". */
  checkTrigger(d, wiredIn, wiredOut) {
    const does = d.codes.size > 0 || !!d.options.channelToTrigger || wiredOut;
    const reachable = d.options.triggeredByPlayerCollision !== false || !!d.options.triggerWhenReceivingOnChannel || wiredIn.some((w) => w.in === "trigger");
    if (does && !reachable) {
      this.warn(`${who(d)} can never be triggered: it ignores players ("Trigger By Player Collision" is No), it receives no channel, and no wire leads to its "Trigger" input`);
    }
  }

  /** Who listens on each channel, in the order the devices were placed. */
  indexChannels() {
    this.hearers = new Map(); // channel → [{ d, option } | { d, code }]
    const add = (channel, entry) => {
      if (channel === undefined || channel === null || channel === "") return;
      const key = String(channel);
      if (!this.hearers.has(key)) this.hearers.set(key, []);
      this.hearers.get(key).push(entry);
    };
    for (const d of this.devices) {
      for (const option of d.spec.options) if (channelDirection(option) === "in") add(d.options[option.key], { d, option });
      for (const code of d.codes.values()) if (code.type === "channel_radio") add(code.value, { d, code });
    }
  }

  /** One warning per device type the simulator does not play; what was skipped goes in the log. */
  notSimulated(spec, what = "") {
    this.warn(`${spec.name} is not simulated — the simulator skips what a ${spec.name} device does by itself (it plays Trigger, Lifecycle, Property, Button, Text and Wire Repeater devices, and block code that runs on a channel or a wire pulse)`);
    if (what && this.log) this.note("skip", `not simulated: ${what}`);
  }

  // ---------------------------------------------------------------- a game
  /** Back to the moment before the game starts: defaults, nothing triggered, time 0. */
  reset() {
    this.rand = mulberry32(this.seed);
    this.warnings = [...this.loadWarnings];
    this.log = [];
    this.feed = []; // activity feed lines: { target, text }
    this.notifications = []; // { title, content }
    this.clock = 0; // seconds of game time simulated so far
    this.started = false;
    this.queue = []; // messages waiting their turn, first in first out
    this.timers = []; // delayed triggers: { at, seq, label, run }
    this.timerSeq = 0;
    this.inEvent = false;
    this.halted = false;
    this.depth = 0;
    this.props = new Map(); // exact property name → { name, type, value, device }
    for (const d of this.devices) {
      d.state = initialState(d);
      if (d.type === "property") this.declare(d);
    }
    return this;
  }

  declare(d) {
    const name = d.options.propertyName;
    if (!name) return this.warn(`A Property device${d.name ? ` ("${d.name}")` : ` at ${d.spot}`} has no Property Name, so block code cannot read or write it`);
    if (this.props.has(name)) return this.warn(`Two Property devices are both called "${name}" — the simulator uses the first one`);
    const valueType = DEFAULT_KEY[d.options.valueType] ? d.options.valueType : "string";
    return this.props.set(name, { name, type: TYPE_NAME[valueType], value: d.options[DEFAULT_KEY[valueType]], device: d });
  }

  /**
   * One thing happening from outside (the game starts, a press, a delay running out): do
   * it, then deliver every message it queued, first in first out. Each event gets a fresh
   * budget, so a map that broadcasts to itself for ever stops this event only.
   */
  event(label, fn) {
    if (this.inEvent) {
      fn();
      return this;
    }
    this.inEvent = true;
    this.halted = false;
    this.budget = this.maxSteps;
    this.cause = label;
    this.recent = [];
    this.depth = 0;
    this.note("event", label);
    try {
      this.nest(fn);
      while (this.queue.length && !this.halted) this.nest(this.queue.shift());
    } finally {
      this.queue.length = 0; // only a stopped loop leaves anything behind
      this.inEvent = false;
      this.depth = 0;
    }
    return this;
  }

  /** Run something that happens "inside" the current step; stops a circle of devices triggering each other at once. */
  nest(fn) {
    if (this.halted) return;
    if (this.depth >= MAX_DEPTH) {
      this.halt(`Stopped: ${this.cause} set off devices that trigger each other in a circle${this.trail()} — the rest of it was dropped. Look for a Trigger that transmits on the channel it receives, or wires that lead back to where they started.`);
      return;
    }
    this.depth += 1;
    try {
      fn();
    } finally {
      this.depth -= 1;
    }
  }

  /** Count one step against the event's budget. False once the budget is used up. */
  spend() {
    if (this.halted) return false;
    this.budget -= 1;
    if (this.budget >= 0) return true;
    // The simulator cannot tell a loop that never ends from one that would have ended later: it says what it knows.
    const limit = count(this.maxSteps);
    this.halt(
      `Stopped at ${limit} steps: ${this.cause} set off more than the simulator plays for one event — ${limit} statements of block code, messages and wire pulses${this.trail()}. The rest was dropped, and the values shown are from that moment. If this was never meant to end, look for block code that broadcasts on a channel that leads back to itself; a loop that is meant to end later than this cannot be played to its end here.`,
    );
    return false;
  }

  halt(message) {
    this.halted = true;
    this.warn(message);
    this.note("stop", message);
  }

  trail() {
    return this.recent.length ? ` (last channels: ${this.recent.map((c) => `"${c}"`).join(" → ")})` : "";
  }

  /** The game starts: every Lifecycle device set to "Game Starts" transmits on its channel. */
  start() {
    if (this.started) {
      this.warn("start: the game is already running — reset() takes it back to before the start");
      return this;
    }
    this.started = true;
    return this.event("the game starts", () => {
      for (const d of this.devices) if (d.type === "lifecycle" && d.options.event === "Game Starts") this.announce(d, d.options.transmitOnChannel, "eventOccurs");
    });
  }

  /** press / trigger / pulse was asked for a device that is not in the script: say so, and do nothing. */
  nobody(verb, what, ref) {
    const name = typeof ref === "string" || typeof ref === "number" ? String(ref).trim() : "";
    this.warn(name ? `${verb}: no ${what} named "${name}" in this script` : `${verb}: it needs the name of a ${what}`);
    return this;
  }

  /** A player presses a Button: it transmits on its channel, then pulses its wire. */
  press(buttonName) {
    const d = this.lookup(buttonName, "button");
    if (!d) return this.nobody("press", "Button", buttonName);
    return this.event(`a player presses ${who(d)}`, () => {
      if (!d.state.active) {
        this.warn(`press: ${who(d)} is not active at this point, so pressing it does nothing`);
        return this.note("skip", `${who(d)} is not active — the press does nothing`, { device: keyOf(d) });
      }
      return this.announce(d, d.options.channel, "pressed");
    });
  }

  /** A player walks into a Trigger. */
  trigger(triggerName) {
    const d = this.lookup(triggerName, "trigger");
    if (!d) return this.nobody("trigger", "Trigger", triggerName);
    return this.event(`a player walks into ${who(d)}`, () => {
      if (d.options.triggeredByPlayerCollision === false) {
        this.warn(`trigger: ${who(d)} has "Trigger By Player Collision" set to No, so a player walking into it does nothing — fire the channel it receives, or pulse its wire`);
        return this.note("skip", `${who(d)} ignores players walking into it`, { device: keyOf(d) });
      }
      return this.triggerDevice(d, "a player");
    });
  }

  /** Something transmits on a channel. */
  fire(channel) {
    if (!(typeof channel === "string" ? channel !== "" : isName(channel))) {
      this.warn('fire: it needs the name of a channel, for example fire("score-up")');
      return this;
    }
    const name = String(channel);
    return this.event(`something transmits on "${name}"`, () => this.deliver(name));
  }

  /**
   * Something sets a property during the game. Like a write from block code, a new value
   * makes the Property device transmit on its "when value changes" channel. The value is
   * what a person typed: it is fitted to the property's type first (see fitType).
   */
  set(name, value) {
    if (!isName(name) || value === undefined || value === null) {
      this.warn('set: it needs the name of a property and a value, for example set("score", 5)');
      return this;
    }
    const p = this.props.get(String(name));
    if (!p) {
      this.warn(`set: no Property device declares "${name}", so nothing was stored (Gimkit ignores a write to a property that does not exist)${this.caseHint(name)}`);
      return this;
    }
    const fitted = this.fitType(p, value);
    if (fitted === NO_FIT) {
      const given = typeof value === "string" ? `"${value}"` : typeof value === "number" && Number.isFinite(value) ? String(value) : "that value";
      this.warn(`set: the True/False property "${p.name}" cannot hold ${given} — write true or false (yes / no, on / off and 1 / 0 mean the same); "${p.name}" keeps its value`);
      return this;
    }
    return this.event(`property "${p.name}" is set to ${show(fitted)}`, () => this.writeProp(p.name, fitted, "set"));
  }

  /** A property's value right now (undefined when no Property device declares it). */
  get(name) {
    const p = this.props.get(name);
    return p ? p.value : undefined;
  }

  /**
   * What a Text device (or a Game Overlay) shows right now. The device is found by the name
   * the results print for it (the keys of `texts`, "Hello at r0c1" for a second Text with the
   * same words), then among the devices that show text — a Button called "Start" does not
   * hide the sign "Start" next to it — and then like any device: its name, or where it is.
   */
  text(deviceName) {
    const name = String(deviceName ?? "");
    if (!name.trim()) return undefined;
    const showing = this.devices.filter((d) => d.state.text !== undefined);
    const printed = showing.find((d) => keyOf(d) === name) || showing.find((d) => lower(keyOf(d)) === lower(name));
    if (printed) return printed.state.text;
    for (const type of SET_TEXT_DEVICES) {
      const d = this.lookup(name, type);
      if (d) return d.state.text;
    }
    const d = this.lookup(name);
    return d ? d.state.text : undefined;
  }

  /** A wire pulse arrives at one of a device's inputs ("Trigger", "Run wire pulse block"…) — to test a device on its own. */
  pulse(deviceName, input = null) {
    const d = this.lookup(deviceName);
    if (!d) return this.nobody("pulse", "device", deviceName);
    if (d.type === "wireRepeater") {
      // A wire ends at a repeater without naming an input, and the pulse goes straight on.
      if (input) {
        this.warn(`pulse: a Wire Repeater has no named inputs — leave "${input}" out (a wire simply ends at the repeater)`);
        return this;
      }
      return this.event(`a wire pulse reaches ${who(d)}`, () => this.wireInput(d, undefined, "", "a wire pulse"));
    }
    const conn = input ? findWire(d.spec, "in", input) : d.spec.wires.in[0];
    if (!conn) {
      const inputs = d.spec.wires.in.map((c) => `"${c.name}"`).join(", ") || "none";
      this.warn(`pulse: ${who(d)} has no wire input${input ? ` "${input}"` : ""} — its inputs: ${inputs}`);
      return this;
    }
    return this.event(`a wire pulse reaches ${who(d)} (${conn.name})`, () => this.wireInput(d, conn.id, conn.name, "a wire pulse"));
  }

  /** Let game time pass: Triggers waiting out their Trigger Delay act when their time comes. */
  advance(seconds) {
    const s = typeof seconds === "number" ? seconds : typeof seconds === "string" && seconds.trim() !== "" ? Number(seconds) : NaN;
    if (!Number.isFinite(s) || s < 0) throw new Error(`advance needs a number of seconds (0 or more), got ${show(seconds)}`);
    const until = tidy(this.clock + s);
    for (let ran = 0; ; ran += 1) {
      const next = this.takeTimer(until);
      if (!next) break;
      if (ran >= MAX_TIMERS) {
        this.timers.push(next); // not run: it stays waiting
        this.warn(`advance: more than ${MAX_TIMERS} delayed triggers came due within ${s} s — stopped at ${this.clock} s of game time`);
        return this;
      }
      this.clock = Math.max(this.clock, next.at);
      this.event(next.label, next.run);
    }
    this.clock = until;
    return this;
  }

  /** The earliest waiting timer that is due by `until` (ties: the one set first). */
  takeTimer(until) {
    let best = -1;
    for (let i = 0; i < this.timers.length; i += 1) {
      const t = this.timers[i];
      if (t.at > until + 1e-9) continue;
      if (best < 0 || t.at < this.timers[best].at || (t.at === this.timers[best].at && t.seq < this.timers[best].seq)) best = i;
    }
    return best < 0 ? null : this.timers.splice(best, 1)[0];
  }

  /**
   * Events in the order given: { start: true } | { press } | { trigger } | { fire } |
   * { set: [name, value] } | { seconds } | { pulse: [device, input] }. A press, trigger or
   * fire may also name several, in a list; a set may also be written { set: { name: value } }.
   */
  play(events) {
    if (events === undefined || events === null) return this;
    if (!Array.isArray(events)) throw new TypeError('play takes a list of events, for example play([{ press: "Go" }, { seconds: 2 }])');
    const each = (value) => (Array.isArray(value) ? value : [value]);
    for (const e of events) {
      if (!e) continue;
      if (!isRecord(e)) throw new Error(`simulate: unknown event ${typeof e === "string" ? `"${e}"` : "(not written in braces)"} — an event is written in braces: use ${EVENT_FORMS}`);
      // One thing per event. A second name in the same braces would be dropped without a word.
      const names = Object.keys(e).filter((k) => e[k] !== undefined);
      const known = names.filter((k) => EVENT_NAMES.includes(k));
      const strange = names.filter((k) => !EVENT_NAMES.includes(k));
      if (known.length && strange.length) throw new Error(`simulate: an event says "${strange[0]}" next to "${known[0]}" — "${strange[0]}" is not something that can happen. Use ${EVENT_FORMS}`);
      if (known.length > 1) throw new Error(`simulate: one thing per event — this one says ${known.map((k) => `"${k}"`).join(" and ")}. Write them one after the other: ${known.map((k) => `{ ${k}: … }`).join(", ")}`);
      if (e.start) this.start();
      else if (e.set !== undefined && e.set !== null) {
        if (Array.isArray(e.set) && e.set.length >= 1 && e.set.length <= 2) this.set(e.set[0], e.set[1]);
        else if (isRecord(e.set)) for (const [name, value] of Object.entries(e.set)) this.set(name, value);
        else throw new TypeError('simulate: the event "set" takes a property name and its value, for example { set: ["score", 5] }');
      } else if (e.press !== undefined) for (const name of each(e.press)) this.press(name);
      else if (e.trigger !== undefined) for (const name of each(e.trigger)) this.trigger(name);
      else if (e.fire !== undefined) for (const channel of each(e.fire)) this.fire(channel);
      else if (e.pulse !== undefined && e.pulse !== null) this.pulse(...each(e.pulse).slice(0, 2));
      else if (e.seconds !== undefined || e.advance !== undefined) this.advance(e.seconds ?? e.advance);
      else {
        const names = Object.keys(e).map((k) => `"${k}"`).join(", ");
        throw new Error(`simulate: unknown event ${names ? `(it says ${names})` : "(it is empty)"} — use ${EVENT_FORMS}`);
      }
    }
    return this;
  }

  // ---------------------------------------------------------------- results
  get properties() {
    const out = {};
    for (const [name, p] of this.props) out[name] = p.value;
    return out;
  }

  /** What every Text device shows, by device name (an unnamed one by where it is). */
  get texts() {
    const out = {};
    for (const d of this.devices) if (d.state.text !== undefined) out[keyOf(d)] = d.state.text;
    return out;
  }

  /** The log as plain lines. */
  get trace() {
    return this.log.map((e) => e.text);
  }

  snapshot() {
    return {
      time: this.clock,
      started: this.started,
      properties: this.properties,
      texts: this.texts,
      hidden: this.devices.filter((d) => d.state.visible === false).map(keyOf),
      waiting: [...this.timers].sort((a, b) => a.at - b.at || a.seq - b.seq).map((t) => ({ at: t.at, what: t.label })),
      feed: [...this.feed],
      notifications: [...this.notifications],
      warnings: [...this.warnings],
      log: this.log.map((e) => ({ ...e })),
      trace: this.trace,
    };
  }

  // ---------------------------------------------------------------- messages, triggers, wires
  /** A message on a channel reaches its receivers, in the order their devices were placed. */
  deliver(channel, from = null) {
    if (!this.spend()) return;
    this.recent = [...this.recent.slice(-5), channel];
    const hearers = this.hearers.get(channel) || [];
    this.note("channel", `channel "${channel}"${from ? ` from ${who(from)}` : ""}`, { channel });
    if (!hearers.length) {
      this.warn(this.unheard(channel));
      return;
    }
    this.nest(() => {
      for (const h of hearers) {
        if (this.halted) return;
        if (h.code) this.runCode(h.d, h.code);
        else this.onChannel(h.d, h.option, channel);
      }
    });
  }

  /** Receivers that exist but are inactive or at their max do not count as "nothing". */
  unheard(channel) {
    const twin = [...this.hearers.keys()].find((c) => c !== channel && c.toLowerCase() === channel.toLowerCase());
    return `channel "${channel}" is received by nothing${twin ? ` — channel names are case-sensitive, and it is "${twin}" that has a receiver` : ""}`;
  }

  caseHint(name) {
    const twin = [...this.props.keys()].find((n) => n.toLowerCase() === String(name).toLowerCase());
    return twin ? ` — property names are case-sensitive; did you mean "${twin}"?` : "";
  }

  onChannel(d, option, channel) {
    const input = (ON_CHANNEL[d.type] || {})[option.key];
    if (!input) return this.notSimulated(d.spec, `${who(d)} received channel "${channel}" ("${option.label}")`);
    return this.input(d, input, `channel "${channel}"`);
  }

  /** A device's own announcement: it transmits now (its receivers run at once), then pulses its wire. */
  announce(d, channel, output) {
    if (channel !== undefined && channel !== null && channel !== "") this.deliver(String(channel), d);
    this.pulseOut(d, output);
  }

  pulseOut(d, output) {
    for (const w of this.wires) {
      if (this.halted) return;
      if (w.from === d && w.out === output) this.wireInput(w.to, w.in, w.inName, `a wire from ${who(d)}`);
    }
  }

  wireInput(d, connection, connectionName, cause) {
    if (!this.spend()) return undefined;
    if (d.type === "wireRepeater") return this.relay(d, cause);
    this.note("wire", `${cause} reaches ${who(d)} (${connectionName})`, { device: keyOf(d) });
    const input = connection === RUN_CODE_INPUT ? "code" : (ON_WIRE[d.type] || {})[connection];
    if (!input) return this.notSimulated(d.spec, `${cause} reached ${who(d)} ("${connectionName}")`);
    return this.nest(() => this.input(d, input, cause));
  }

  /**
   * A Wire Repeater passes a pulse on to every wire that leaves it. Measured in a test game
   * (docs/PROTOCOL.md section 12): at once with Delay 0, after its Delay otherwise, and not
   * at all when its Allowed Team is another team than the player's.
   */
  relay(d, cause) {
    const device = keyOf(d);
    const team = d.options.team;
    if (team !== undefined && team !== "__ANY_TEAM__" && String(team) !== String(this.player.team)) {
      return this.note("skip", `${who(d)} only passes pulses from Team ${team} — the player is on Team ${this.player.team}, so ${cause} stops here`, { device });
    }
    const pass = () => this.pulseOut(d, undefined);
    const delay = Number(d.options.delaySeconds) || 0;
    if (delay <= 0) {
      this.note("wire", `${cause} passes through ${who(d)}`, { device });
      return this.nest(pass);
    }
    this.note("wait", `${cause} reaches ${who(d)} — it passes the pulse on in ${delay} s`, { device });
    this.timers.push({ at: tidy(this.clock + delay), seq: (this.timerSeq += 1), label: `${who(d)} passes the pulse on after its ${delay} s Delay`, run: pass });
    return undefined;
  }

  /** One of the things a channel or a wire can make a device do. */
  input(d, input, cause) {
    const st = d.state;
    const device = keyOf(d);
    switch (input) {
      case "trigger":
        return this.triggerDevice(d, cause);
      case "activate":
      case "deactivate":
        st.active = input === "activate";
        return this.note("state", `${who(d)} is now ${st.active ? "active" : "not active"} (${cause})`, { device });
      case "show":
      case "hide":
        st.visible = input === "show";
        return this.note("state", `${who(d)} is now ${st.visible ? "shown" : "hidden"} (${cause})`, { device });
      default:
        return this.runCode(d, d.codes.get("wire:"));
    }
  }

  /** Something triggers a Trigger: ignored while it is not active or at its Max Triggers. */
  triggerDevice(d, cause) {
    const st = d.state;
    const device = keyOf(d);
    if (!st.active) return this.note("skip", `${who(d)} is not active — ${cause} is ignored`, { device });
    const max = d.options.maxTriggers;
    if (Number.isFinite(max) && st.count >= max) return this.note("skip", `${who(d)} has been triggered ${st.count} time(s), its Max Triggers — ${cause} is ignored`, { device });
    st.count += 1;
    const delay = Number(d.options.triggerDelay) || 0;
    if (delay <= 0) {
      this.note("trigger", `${who(d)} is triggered by ${cause}`, { device });
      return this.nest(() => this.actTrigger(d));
    }
    this.note("wait", `${who(d)} is triggered by ${cause} — it acts in ${delay} s`, { device });
    this.timers.push({ at: tidy(this.clock + delay), seq: (this.timerSeq += 1), label: `${who(d)} acts after its ${delay} s Trigger Delay`, run: () => this.actTrigger(d) });
    return undefined;
  }

  /** Measured order: its "When triggered, transmit on" channel, then its own block code, then its wire. */
  actTrigger(d) {
    const channel = d.options.channelToTrigger;
    if (channel) this.deliver(String(channel), d);
    this.runCode(d, d.codes.get("WHEN_TRIGGERED:"));
    this.pulseOut(d, "triggered");
  }

  // ---------------------------------------------------------------- properties
  /**
   * set() takes what a person typed and fits it to the property's type. A Text property
   * keeps the characters as they are (007 stays "007", 5 becomes "5"); a Number property
   * reads "5" as 5; a True/False property understands true / false, yes / no, on / off and
   * 1 / 0 — anything else it cannot hold (NO_FIT).
   */
  fitType(p, value) {
    if (p.type === "Text") return String(value);
    if (p.type === "True/False") {
      if (typeof value === "boolean") return value;
      const word = typeof value === "string" ? value.trim().toLowerCase() : typeof value === "number" ? String(value) : "";
      return TRUE_WORDS.has(word) ? true : FALSE_WORDS.has(word) ? false : NO_FIT;
    }
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    return value;
  }

  readProp(name, where) {
    const p = this.props.get(name);
    if (p) return p.value;
    this.warn(`${where}: reads property {${name}} that no Property device declares — Gimkit gives undefined${this.caseHint(name)}`);
    return undefined;
  }

  /**
   * Store a value in a property. A NEW value makes the Property device transmit on its
   * "when value changes" channel; that message waits its turn like a broadcast.
   */
  writeProp(name, raw, where) {
    const p = this.props.get(name);
    if (!p) {
      this.warn(`${where}: writes property "${name}" that no Property device declares — Gimkit ignores the write, so nothing was stored${this.caseHint(name)}`);
      return this.note("skip", `property ${name} = ${show(raw)} is ignored: no Property device declares "${name}"`, { property: name });
    }
    const value = raw === 0 ? 0 : raw; // no negative zero: it would show as 0 anyway
    if (TYPE_NAME[typeof value] !== p.type) {
      this.warn(`${where}: stores ${value === undefined ? "an unset value" : show(value)} in the ${p.type} property "${name}" — what Gimkit does with a value of another type was not measured; the simulator keeps it as it is`);
    }
    if (sameValue(p.value, value)) return this.note("set", `property ${name} stays ${show(value)}`, { property: name, value });
    p.value = value;
    this.note("set", `property ${name} = ${show(value)}`, { property: name, value });
    const channel = p.device.options.whenValueChangesBroadcastOnChannel;
    const wired = this.wires.some((w) => w.from === p.device && w.out === "triggered");
    if (channel || wired) this.queue.push(() => this.announce(p.device, channel, "triggered"));
    return undefined;
  }

  // ---------------------------------------------------------------- block code
  /** One run of a block code. Its variables start unset every time. */
  runCode(d, code) {
    if (!code || this.halted) return;
    this.note("run", `${who(d)} runs its block code (${code.label})`, { device: keyOf(d), code: code.key });
    // Variables are kept by their name in small letters: Score and score are one variable in Gimkit.
    const ctx = { vars: new Map(), device: d, code, where: d.name ? `blocks "${d.name}"` : `blocks on the ${who(d)}` };
    this.nest(() => {
      try {
        this.exec(code.statements, ctx);
      } catch (err) {
        if (!(err instanceof CodeStopped)) throw err;
        this.note("skip", `${who(d)}'s block code stops here — the rest of it does not run`, { device: keyOf(d), code: code.key });
      }
    });
  }

  /** JavaScript's number conversion, as - * / and the maths blocks apply it. */
  number(v, ctx) {
    if (typeof v === "number") return v;
    const n = Number(v);
    if (Number.isNaN(n)) this.warn(`${ctx.where}: ${v === undefined ? "an unset value" : show(v)} is used as a number — Gimkit gives NaN ("not a number")`);
    return n;
  }

  /**
   * A value where Gimkit wants true/false. The compiler spells a number block out as
   * "is not 0"; anything else is used as JavaScript would use it (0, "", undefined: false).
   */
  condition(e, ctx) {
    const v = this.evalExpr(e, ctx);
    // eslint-disable-next-line eqeqeq
    return exprType(e) === "number" ? v != 0 : v;
  }

  /**
   * "create text with". Blockly writes two pieces as String(a) + String(b) — measured:
   * "v=" + V with V unset shows "v=undefined" — and three or more as [a, b, c].join(""),
   * where JavaScript leaves an unset piece out. The longer form was not measured live.
   */
  joinText(e, ctx) {
    const written_ = joinPieces(e);
    const noLetter = []; // which pieces were a random letter of an EMPTY text
    const pieces = written_.map((x, i) => {
      this.emptyLetter = false;
      const value = this.evalExpr(x, ctx);
      noLetter[i] = value === undefined && this.emptyLetter && Array.isArray(x) && x[0] === "randomchar";
      return value;
    });
    if (pieces.length <= 2) {
      // A random letter of an empty text, joined as it is: the one unset value that comes with no
      // warning of its own (an unset variable or property, or a text function without an answer, has one).
      const letter = written_.find((x, i) => noLetter[i]);
      if (letter) this.warn(`${ctx.where}: ${written(letter)} is a random letter of an empty text — no letter at all: joined to one other text it reads "undefined" (measured in a test game). Check that the text is not empty first`);
      return pieces.map(String).join("");
    }
    if (pieces.some((v) => v === undefined)) {
      this.warn(`${ctx.where}: a text made of ${pieces.length} pieces has an unset piece — a text of three or more pieces leaves it out, and two pieces show "undefined" (both measured in a test game)`);
    }
    return pieces.join("");
  }

  /**
   * The text a text function (len, charat, …) works on: its first value. Gimkit's text blocks
   * are made for text. Where the compiler knows a value is a number or true/false it puts a
   * "create text with" block in between, and String() is exactly that. A property or a
   * variable goes into the block as it is — and when it holds something that is not text,
   * what the game does was not measured (Blockly's code for these blocks is value.length,
   * value.charAt(…): no answer, or an error, for a number). The same goes for the unset
   * value a text block can pass on: randomchar of an empty text is no letter at all, and
   * text(…) around a block that already counts as text adds no block. The simulator turns
   * the value into text and carries on, as it always did, and says so.
   */
  textGiven(e, ctx) {
    // text(…) around a block that already counts as text is left out by the compiler: the function gets what is inside.
    let given = Array.isArray(e[1]) ? e[1] : [];
    while (given[0] === "tostr" && exprType(given[1]) === "text") given = given[1];
    const value = this.evalExpr(given.length ? given : e[1], ctx);
    if (typeof value === "string") return value;
    // A property the script declares as a Number or True/False: the compiler puts "create text
    // with" around it (also inside number(…), which is built as the property's own block).
    const prop = given[0] === "prop" ? given : given[0] === "tonum" && Array.isArray(given[1]) && given[1][0] === "prop" ? given[1] : null;
    const declared = prop ? this.propTypes().get(prop[1]) || "" : "";
    if (prop && declared && !/text/i.test(declared)) return String(value);
    const straight = given[0] === "prop" || given[0] === "var";
    if (!straight && exprType(given) !== "text") return String(value); // the compiler made it text
    const gets = `${ctx.where}: ${written(e)} gets ${kindOf(value)}, but Gimkit's text blocks only work on text`;
    const stops = `${gets} — in a game the block code stops at this point and the rest of it does not run (measured).`;
    if (value === undefined) {
      // An unset value in a text block (measured with a random letter of an empty text): every text block stops there.
      if (straight) this.warn(`${stops} Write ${written([e[0], ["tostr", e[1]], ...e.slice(2)])}`);
      else if (given[0] === "randomchar") this.warn(`${stops} A random letter of an empty text is no letter at all, and text(…) around it changes nothing: check that the text is not empty first`);
      else this.warn(stops);
      throw new CodeStopped();
    }
    // A number (or true/false) that reaches the block as it is. Measured in a test game with a number.
    const fix = straight ? ` Write ${written([e[0], ["tostr", e[1]], ...e.slice(2)])}` : "";
    if (NO_ANSWER_FUNCTIONS.has(e[0])) {
      this.warn(`${gets} — in a game it has no answer then: the result is unset, and a sign would show "undefined" (measured).${fix}`);
      return NO_ANSWER;
    }
    this.warn(`${stops}${fix}`);
    throw new CodeStopped();
  }

  /**
   * text(x): "create text with" of one piece, which is String(x) — measured. Around a block
   * that already counts as text (randomchar, substr, player.name…) the compiler adds no
   * block at all, so there text(…) changes nothing in the built map. That only shows when
   * such a block gives something that is not text: randomchar of an empty text. The
   * simulator still makes it text, as it always did, and says that this was not measured.
   */
  textOf(e, ctx) {
    const value = this.evalExpr(e[1], ctx);
    if (typeof value !== "string" && exprType(e[1]) === "text") {
      const letter = Array.isArray(e[1]) && e[1][0] === "randomchar" && value === undefined;
      this.warn(
        `${ctx.where}: ${written(e)} gets ${kindOf(value)}, and text(…) adds no block around a value that already counts as text, so the value stays unset: joined to one other text it reads "undefined" (measured). What a game does with an unset value on its own was not measured; the simulator turns it into the text "undefined" and carries on.${letter ? " A random letter of an empty text is no letter at all: check that the text is not empty first" : ""}`,
      );
    }
    return String(value);
  }

  /** A text function on its text, the way Blockly's code for its block works it out (positions count from 1). */
  textFunction(e, text, ctx) {
    const n = (x) => this.number(this.evalExpr(x, ctx), ctx);
    switch (e[0]) {
      case "len":
        return text.length;
      case "substr":
        return text.slice(n(e[2]) - 1, n(e[3]));
      case "charat":
        return text.charAt(n(e[2]) - 1);
      case "firstchar":
        return text.charAt(0);
      case "lastchar":
        return text.slice(-1);
      case "randomchar":
        if (!text.length) this.emptyLetter = true; // no letter at all: see joinText
        return text[Math.floor(this.rand() * text.length)];
      case "indexof":
        return text.indexOf(String(this.evalExpr(e[2], ctx))) + 1;
      default:
        return text.lastIndexOf(String(this.evalExpr(e[2], ctx))) + 1;
    }
  }

  evalExpr(e, ctx) {
    if (!Array.isArray(e)) return e;
    const [k] = e;
    const ev = (x) => this.evalExpr(x, ctx);
    const n = (x) => this.number(ev(x), ctx);
    if (TEXT_FUNCTIONS.has(k)) {
      const given = this.textGiven(e, ctx);
      return given === NO_ANSWER ? undefined : this.textFunction(e, given, ctx);
    }
    switch (k) {
      case "num":
      case "text":
      case "bool":
        return e[1];
      case "prop":
        return this.readProp(e[1], ctx.where);
      case "var":
        if (!ctx.vars.has(varKey(e[1]))) this.warn(`${ctx.where}: variable "${e[1]}" is read before it is set — Gimkit gives undefined (variables start unset on every run)`);
        return ctx.vars.get(varKey(e[1]));
      case "player":
        return this.player[e[1]];
      case "other":
        return this.other[e[1]];
      case "otherprop":
        this.warn(`${ctx.where}: other.prop() is not simulated (undefined)`);
        return undefined;
      case "game":
        return e[1] === "live" ? !!this.live : e[1] === "assignment" ? !this.live : this.time + this.clock;
      case "teamscore":
        return this.teamScores[n(e[1])] ?? 0;
      case "+": {
        const a = ev(e[1]);
        const b = ev(e[2]);
        if (typeof a === "string" || typeof b === "string") {
          if (typeof a !== typeof b) this.warn(`${ctx.where}: + with text joins instead of adding (${show(a)} + ${show(b)} gives ${show(a + b)})`);
          return a + b;
        }
        return this.number(a, ctx) + this.number(b, ctx);
      }
      case "-":
        return n(e[1]) - n(e[2]);
      case "*":
        return n(e[1]) * n(e[2]);
      case "/": {
        const a = n(e[1]);
        const b = n(e[2]);
        if (b === 0) this.warn(`${ctx.where}: division by zero — Gimkit gives ${a / b}`);
        return a / b;
      }
      case "^":
        return Math.pow(n(e[1]), n(e[2]));
      case "%": {
        // Gimkit never runs the remainder block, so it is compiled as a - b * floor(a / b).
        const a = n(e[1]);
        const b = n(e[2]);
        if (b === 0) this.warn(`${ctx.where}: modulo by zero — Gimkit gives NaN ("not a number")`);
        return a - b * Math.floor(a / b);
      }
      case "join":
        return this.joinText(e, ctx);
      case "cmp": {
        const a = ev(e[2]);
        const b = ev(e[3]);
        /* eslint-disable eqeqeq */
        switch (e[1]) {
          case "<":
            return a < b;
          case ">":
            return a > b;
          case "<=":
            return a <= b;
          case ">=":
            return a >= b;
          case "!=":
            return a != b;
          default:
            return a == b;
        }
      }
      case "and": {
        const a = this.condition(e[1], ctx);
        return a ? this.condition(e[2], ctx) : a;
      }
      case "or": {
        const a = this.condition(e[1], ctx);
        return a ? a : this.condition(e[2], ctx);
      }
      case "not":
        return ev(e[1]) == false; // Gimkit never runs the "not" block, so it is compiled as "x = false"
      /* eslint-enable eqeqeq */
      case "round":
        return Math.round(n(e[1]));
      case "floor":
        return Math.floor(n(e[1]));
      case "ceil":
        return Math.ceil(n(e[1]));
      case "abs":
        return Math.abs(n(e[1]));
      case "sqrt":
        return Math.sqrt(n(e[1]));
      case "neg":
        return -n(e[1]);
      case "ln":
        return Math.log(n(e[1]));
      case "log10":
        return Math.log(n(e[1])) / Math.log(10);
      case "exp":
        return Math.exp(n(e[1]));
      case "pow10":
        return Math.pow(10, n(e[1]));
      // Degrees, in the order the code Blockly writes for these blocks works them out: the last digits depend on it.
      case "sin":
        return Math.sin((n(e[1]) / 180) * Math.PI);
      case "cos":
        return Math.cos((n(e[1]) / 180) * Math.PI);
      case "tan":
        return Math.tan((n(e[1]) / 180) * Math.PI);
      case "asin":
        return (Math.asin(n(e[1])) / Math.PI) * 180;
      case "acos":
        return (Math.acos(n(e[1])) / Math.PI) * 180;
      case "atan":
        return (Math.atan(n(e[1])) / Math.PI) * 180;
      case "is": {
        const v = n(e[2]);
        if (e[1] === "even") return v % 2 === 0;
        if (e[1] === "odd") return v % 2 === 1;
        if (e[1] === "whole") return v % 1 === 0;
        if (e[1] === "positive") return v > 0;
        if (e[1] === "negative") return v < 0;
        return isPrime(v);
      }
      case "divisible":
        return n(e[1]) % n(e[2]) === 0;
      case "random": {
        let lo = n(e[1]);
        let hi = n(e[2]);
        if (lo > hi) [lo, hi] = [hi, lo];
        return Math.floor(this.rand() * (hi - lo + 1) + lo);
      }
      case "tostr":
        return this.textOf(e, ctx);
      case "tonum":
        return n(e[1]); // compiled as x * 1
      case "commas": {
        const [int, frac] = String(n(e[1])).split(".");
        return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? `.${frac}` : "");
      }
      case "call":
        this.warn(`${ctx.where}: ${e[1]}() is not simulated — the simulator uses 0 for it`);
        return 0;
      default:
        this.warn(`${ctx.where}: expression "${k}" is not simulated — the simulator uses 0 for it`);
        return 0;
    }
  }

  /** `text = …`: what the device shows from now on. */
  /**
   * A statement whose whole value is a random letter of an EMPTY text: there is no such letter,
   * the value is unset, and a sign shows "undefined" (measured). Joined to other text or inside
   * text(…) or another text function it has a warning of its own; here it had none.
   */
  noLetter(expr, value, ctx) {
    // (Only when the text really was empty: a random letter of a NUMBER is unset for another reason, said elsewhere.)
    if (value !== undefined || !this.emptyLetter || !Array.isArray(expr) || expr[0] !== "randomchar") return;
    this.warn(`${ctx.where}: ${written(expr)} is a random letter of an empty text — no letter at all: the value is unset, and a sign shows "undefined" (measured in a test game). Check that the text is not empty first`);
  }

  showText(ctx, value) {
    const d = ctx.device;
    if (!SET_TEXT_DEVICES.has(d.type)) {
      // A run refuses a block code with this in it, and the warning for that was given when the map was built: no second one.
      if (!(ctx.code && ctx.code.refused)) this.warn(`${ctx.where}: "text = …" on a ${d.spec.name} — only Text and Game Overlay devices have Set Text, so nothing is shown`);
      this.note("skip", `"text = …" shows nothing: a ${d.spec.name} has no Set Text`, { device: keyOf(d) });
      return;
    }
    d.state.text = String(value);
    this.note("text", `${who(d)} shows ${JSON.stringify(d.state.text)}`, { device: keyOf(d), value: d.state.text });
  }

  /** A broadcast from block code waits in the line: the code that sent it runs to its end first. */
  broadcast(ctx, channel) {
    this.note("broadcast", `broadcast "${channel}" (waits its turn)`, { channel });
    this.queue.push(() => this.deliver(channel, ctx.device));
  }

  /** A block written by its name: the few the simulator knows; the rest is reported. */
  genericBlock(s, ctx) {
    const args = (s.args || []).map((a) => this.evalExpr(a.expr, ctx));
    const type = findBlockType(s.name) || s.name;
    if (type === "send_custom_notification") {
      this.notifications.push({ title: String(args[0]), content: String(args[1]) });
      this.note("notify", `notification ${JSON.stringify(String(args[0]))}: ${JSON.stringify(String(args[1]))}`);
    } else if (type === "set_billboard_text" || type === "set_gui_text") this.showText(ctx, args[0]);
    else if (type === "set_property" && args.length === 2) this.writeProp(String(args[0]), args[1], ctx.where);
    else if (type === "message_broadcaster" && args.length === 1) this.broadcast(ctx, String(args[0]));
    else if (FEED_BLOCKS[type]) this.addFeed(FEED_BLOCKS[type], args[0]);
    else this.warn(`${ctx.where}: block "${s.name}" is not simulated`);
  }

  addFeed(target, value) {
    const text = String(value);
    this.feed.push({ target, text });
    this.note("feed", `activity feed (${target}): ${JSON.stringify(text)}`);
  }

  exec(statements, ctx) {
    for (const s of statements || []) {
      if (!this.spend()) return;
      switch (s.op) {
        case "declare":
          ctx.vars.set(varKey(s.name), 0); // `var X` is compiled as "set X to 0"
          break;
        case "setVar": {
          this.emptyLetter = false;
          const value = this.evalExpr(s.expr, ctx);
          this.noLetter(s.expr, value, ctx);
          ctx.vars.set(varKey(s.name), value);
          break;
        }
        case "change": {
          // Blockly: X = (typeof X == "number" ? X : 0) + delta
          const cur = ctx.vars.get(varKey(s.name));
          ctx.vars.set(varKey(s.name), (typeof cur === "number" ? cur : 0) + this.evalExpr(s.expr, ctx));
          break;
        }
        case "setProp":
        case "setPropRound": {
          let v = this.evalExpr(s.expr, ctx);
          if (s.other) {
            this.warn(`${ctx.where}: "other property ${s.prop}" is not simulated`);
            break;
          }
          if (s.op === "setPropRound") v = Math.round(this.number(v, ctx));
          this.writeProp(s.prop, v, ctx.where);
          break;
        }
        case "setText": {
          this.emptyLetter = false;
          const value = this.evalExpr(s.expr, ctx);
          this.noLetter(s.expr, value, ctx);
          this.showText(ctx, value);
          break;
        }
        case "broadcast":
          if (s.other) this.warn(`${ctx.where}: "other broadcast" runs as the other player — simulated as a normal broadcast`);
          this.broadcast(ctx, s.expr ? String(this.evalExpr(s.expr, ctx)) : String(s.channel));
          break;
        case "feed":
          this.addFeed(s.target, this.evalExpr(s.expr, ctx));
          break;
        case "block":
          this.genericBlock(s, ctx);
          break;
        case "if":
          if (this.condition(s.cond, ctx)) this.exec(s.then, ctx);
          else if (s.else) this.exec(s.else, ctx);
          break;
        default:
          this.warn(`${ctx.where}: statement "${s.op}" is not simulated (${formatProgram({ statements: [s] })})`);
      }
    }
  }
}

/**
 * Build the map and play events in one call.
 *
 *   simulate(actions, { start: true, seconds: 5 })
 *   simulate(actions, { set: { input1: 1 }, press: ["Run NN"] })
 *   simulate(actions, { events: [{ start: true }, { press: "Go" }, { seconds: 2 }, { fire: "tick" }] })
 *
 * The named options happen in this order: set, start, press, trigger, fire, seconds;
 * then `events`, in the order given. Returns the GkcSim (properties, texts, log, warnings).
 *
 * press, trigger and fire take a list of names; one name counts as a list of one. Options
 * that are left out or null count as none. An option of the wrong kind is answered with a
 * sentence and an example before anything is played — never read letter by letter.
 */
export function simulate(actions, options) {
  if (!Array.isArray(actions)) throw new TypeError(notCommands(actions));
  const { set, start = false, press, trigger, fire, seconds = 0, events, ...simOptions } = optionsGiven(options, 'simulate(actions, { start: true, press: ["Go"] })', RUN_OPTIONS);
  if (set !== undefined && set !== null && !isRecord(set)) throw new TypeError("simulate: set takes property names with their values in braces, for example set: { score: 5 }");
  const buttons = namesGiven(press, "press", "a Button name", 'press: ["Go"]');
  const triggers = namesGiven(trigger, "trigger", "a Trigger name", 'trigger: ["Gate"]');
  const channels = namesGiven(fire, "fire", "a channel name", 'fire: ["score-up"]');
  if (events !== undefined && events !== null && !Array.isArray(events)) throw new TypeError('simulate: events takes a list, for example events: [{ press: "Go" }, { seconds: 2 }]');
  const sim = new GkcSim(actions, simOptions);
  for (const [name, value] of Object.entries(set || {})) sim.set(name, value);
  if (start) sim.start();
  for (const button of buttons) sim.press(button);
  for (const name of triggers) sim.trigger(name);
  for (const channel of channels) sim.fire(channel);
  if (seconds) sim.advance(seconds);
  return sim.play(events);
}
