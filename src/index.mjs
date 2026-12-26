/**
 * Gimkit Creative SDK — public API.
 *
 *   import { GkcMap } from "gimkit-creative-sdk";
 *   const map = await GkcMap.open();                       // the map open in the SDK's Chrome
 *   await map.place("trigger", "Forward Pass", "r6c0");
 *   await map.trigger("Forward Pass", "nn-forward");
 *   await map.blocks("Forward Pass", `set A = {input1}; property output1 = A`);
 *   await map.wire("Run", "Forward Pass");
 *   await map.close();
 *
 * Or drive it with text:   await map.run(`place trigger "T1" at r0c0\ntrigger "T1" receives go`);
 * Print the plan offline:  GkcMap.dryRun().run(script)
 * Rehearse offline:        GkcMap.rehearse().run(script)   // runs for real against a stand-in editor
 *
 * Two drivers (opts.mode / GKC_MODE): "direct" (default) sends the editor's own messages
 * and confirms every change; "ui" clicks through the editor.
 */
import { GkcSession } from "./session.mjs";
import { GkcRunner, defaultMode } from "./runner.mjs";
import { Layout } from "./layout.mjs";
import { parseScript, parseCommand } from "./commands.mjs";
import { specToActions, validateSpec, parseSpecText } from "./spec.mjs";
import { normalizeDeviceType, describeAction, labelAction, DEVICE_TYPES, BLOCK_DEVICES, NO_BLOCKS_DEVICES } from "./actions.mjs";
import { parseProgram, formatProgram, estimateBlockCount, parseExpression, lintProgram, retypeProgram, compileBlocks, BLOCK_CAP } from "./blocks.mjs";
import { GkcSim, simulate } from "./simulate.mjs";
import { probeEditor } from "./probe.mjs";
import { DirectEditor, DirectError } from "./direct/editor.mjs";
import { FakeBridge } from "./direct/fake.mjs";
import { loadCatalog, allDevices, findDevice, suggestDevices, describeOption, findOptions } from "./catalog.mjs";

/** "direct" or "ui", however it is capitalised; anything else is a mistake worth saying. */
function modeOf(opts) {
  if (opts.mode === undefined || opts.mode === null) return defaultMode();
  const mode = String(opts.mode).toLowerCase();
  if (mode !== "direct" && mode !== "ui") throw new TypeError(`mode is "direct" (send the editor's own messages) or "ui" (click through the editor) — got ${JSON.stringify(opts.mode)}`);
  return mode;
}

const runnerOptions = (opts) => {
  if (opts.retries !== undefined && !(Number.isInteger(opts.retries) && opts.retries >= 0)) {
    throw new TypeError(`retries is a whole number, 0 or more (how often a command that was not confirmed is tried again) — got ${JSON.stringify(opts.retries)}`);
  }
  return runnerOptionsOf(opts);
};

const runnerOptionsOf = (opts) => ({
  retries: opts.retries ?? 2,
  layout: opts.layout || new Layout(),
  // quiet: true is the other way to say verbose: false (verbose wins when both are given).
  verbose: opts.verbose ?? !opts.quiet,
  stopOnFail: !!opts.stopOnFail,
  strict: !!opts.strict,
  // save: false leaves saving to the caller (map.editor.save(), or closing the session).
  save: opts.save !== false,
});

/** Reads position text the way the runner does ("r0c0", "400,300", "world 16000,16000"); it knows no device names. */
const POSITION_TEXT = new Layout();
/** True for a position: position text, or an object such as { row: 1, col: 2 }. A device's name is neither. */
const isPosition = (value) => (typeof value === "string" ? POSITION_TEXT.resolve(value) !== null : typeof value === "object" && value !== null);

/** Text handed to a verb (a script, a command line, a block program) must be text: say so in words. */
function needText(value, what) {
  if (typeof value !== "string") throw new TypeError(what);
  return value;
}
/** A name, a channel, the words of a Text: text that is not empty. */
function needWords(value, what) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(what);
  return value;
}
/** A verb's extras come in braces ({ at: "r0c0" }); anything else is answered with how to write them. */
function needExtras(value, how) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new TypeError(how);
  return value;
}

export class GkcMap {
  constructor(runner, session = null) {
    this.runner = runner;
    this.session = session;
    this.layout = runner.layout;
  }

  /** The direct driver (place / options / block code / wires / start and end a test game), when there is one. */
  get editor() {
    return this.runner.editor;
  }

  /**
   * Connect to a live editor (the SDK's Chrome, or GKC_CDP_PORT).
   * opts.map: the map's name on the Creative dashboard (opened from there; without it the map
   * already open in the window is used). opts.mode: "direct" (default) or "ui".
   */
  static async open(opts = {}) {
    const mode = modeOf(opts);
    const session = new GkcSession({ ...opts, mode });
    const page = await session.open();
    await session.waitForEditor();
    const runner = new GkcRunner({ page, editor: mode === "direct" ? session.editor : null, mode, ...runnerOptions(opts) });
    return new GkcMap(runner, session);
  }

  /** Offline: prints what each command would do instead of doing it. */
  static dryRun(opts = {}) {
    return new GkcMap(new GkcRunner({ page: null, dryRun: true, mode: modeOf(opts), ...runnerOptions(opts) }));
  }

  /**
   * Offline rehearsal: runs the commands for real against an in-memory stand-in for the
   * editor that follows Gimkit's rules (limits, memory, block type checks). Catches what
   * a plan cannot: a refused block code, a wire to a connection that is not there…
   */
  static rehearse(opts = {}) {
    const editor = new DirectEditor(new FakeBridge(opts.fake || {}), { timeoutMs: 1500, pollMs: 1 });
    return new GkcMap(new GkcRunner({ page: null, editor, mode: "direct", rehearsal: true, ...runnerOptions(opts) }));
  }

  // ---- verbs ------------------------------------------------------------
  // Every verb returns a promise and never throws at the call itself: a mistake in what it
  // was given is a failed result or a rejected promise, so map.do(line).catch(…) always works.
  /** Every verb is checked like a script line first; a problem is a failed result and nothing is touched. */
  async act(action) {
    return this.runner.runChecked(action);
  }
  /**
   * place("trigger", "T1", "r0c0", { "Trigger Delay": 2 }) — options by the label in the editor.
   * place("trigger", "r0c0") places a device without a name: with no third argument, a
   * position in second place is where the device goes, not also what it is called.
   */
  async place(type, name, at, options) {
    needWords(type, 'place() needs the kind of device as text, for example map.place("trigger", "Gate", "r0c0")');
    if ((at === undefined || at === null) && isPosition(name)) [name, at] = [undefined, name];
    if (name === "") name = undefined; // an empty name is no name
    if (name !== undefined && name !== null) needWords(name, 'place() needs the device\'s name as text, for example map.place("trigger", "Gate", "r0c0")');
    if (options !== undefined && options !== null) needExtras(options, 'place() takes its options in braces, for example map.place("trigger", "Gate", "r0c0", { "Trigger Delay": 2 })');
    return this.act({ kind: "place", deviceType: normalizeDeviceType(type), name, at, ...(options ? { options } : {}) });
  }
  async property(name, value, opts) {
    const how = 'property() needs a name and a starting value (a number, text, or true / false), for example map.property("score", 0, { at: "r0c0" })';
    needWords(name, how);
    if (!["number", "string", "boolean"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value))) throw new TypeError(how);
    // A position given as plain text is taken as { at }.
    const { at, type, scope } = typeof opts === "string" ? { at: opts } : needExtras(opts, 'property() takes its extras in braces: map.property("score", 0, { at: "r0c0", scope: "player" })');
    const inferred = typeof value === "number" ? "Number" : typeof value === "boolean" ? "True/False" : "Text";
    return this.act({ kind: "property", name, default: value, propertyType: type || inferred, scope: scope || "global", at });
  }
  async button(name, channel, at) {
    const how = 'button() needs the button\'s name and the channel it transmits on, for example map.button("Go", "start", "r0c0")';
    if (typeof channel === "number" && Number.isFinite(channel)) channel = String(channel); // a channel called 1 is the channel "1"
    needWords(name, how);
    needWords(channel, how);
    // The commonest slip: the position where the channel belongs.
    if ((at === undefined || at === null) && isPosition(channel)) throw new TypeError(`button("${name}", "${channel}") has a position where the channel belongs — ${how}`);
    return this.act({ kind: "button", name, channel, at });
  }
  async trigger(name, channel, at) {
    const how = 'trigger() needs the trigger\'s name and the channel it listens to, for example map.trigger("Gate", "start", "r0c1")';
    if (typeof channel === "number" && Number.isFinite(channel)) channel = String(channel);
    needWords(name, how);
    needWords(channel, how);
    // The commonest slip: the position where the channel belongs.
    if ((at === undefined || at === null) && isPosition(channel)) throw new TypeError(`trigger("${name}", "${channel}") has a position where the channel belongs — ${how}`);
    return this.act({ kind: "trigger", name, channel, at });
  }
  async text(content, at) {
    // A number is the obvious thing to put on a sign: it is shown as written.
    if (typeof content === "number" && Number.isFinite(content)) content = String(content);
    needWords(content, 'text() needs the words to show, for example map.text("Hello", "r0c0")');
    return this.act({ kind: "text", text: content, name: content, at });
  }
  /** Set one option by its label: option("Forward Pass", "Trigger Delay", 2). */
  async option(name, label, value, at) {
    const how = 'option() needs the device\'s name, the label of the setting and its value, for example map.option("Gate", "Trigger Delay", 2)';
    // Without a name the device is the one at the position given.
    if (at === undefined || at === null || (name !== undefined && name !== null)) needWords(name, how);
    needWords(label, how);
    if (value === undefined) throw new TypeError(how);
    return this.act({ kind: "option", name, label, value, at });
  }
  /** Set several options at once: options("Forward Pass", { "Trigger Delay": 2, "Visible In-Game": "No" }). "map" names the map's own options. */
  async options(name, changes, at) {
    const how = 'options() needs the device\'s name and the changes in braces, for example map.options("Gate", { "Trigger Delay": 2 })';
    if (at === undefined || at === null || (name !== undefined && name !== null)) needWords(name, how);
    if (!changes || typeof changes !== "object" || Array.isArray(changes) || !Object.keys(changes).length) throw new TypeError(how);
    return this.act({ kind: "option", name, changes, at });
  }
  /** Wire one device's output to another's input: wire("Run", "Gate", { out: "Button pressed", in: "Trigger" }). */
  async wire(from, to, opts, ...more) {
    const how = 'wire() needs the two device names; connection names go in braces: map.wire("Run", "Gate", { out: "Button pressed", in: "Trigger" })';
    needWords(from, how);
    needWords(to, how);
    if (more.length) throw new TypeError(how);
    const { out, in: inn } = needExtras(opts, how);
    return this.act({ kind: "wire", from, to, ...(out ? { fromConnection: out } : {}), ...(inn ? { toConnection: inn } : {}) });
  }
  /** Remove the wire from one device to another; { out, in } name its connections, as in wire(). */
  async unwire(from, to, opts, ...more) {
    const how = 'unwire() needs the two device names; connection names go in braces: map.unwire("Run", "Gate", { out: "Button pressed", in: "Trigger" })';
    needWords(from, how);
    needWords(to, how);
    if (more.length) throw new TypeError(how);
    const { out, in: inn } = needExtras(opts, how);
    return this.act({ kind: "unwire", from, to, ...(out ? { fromConnection: out } : {}), ...(inn ? { toConnection: inn } : {}) });
  }
  /**
   * Paint terrain. Positions are tile numbers (a tile is 64 map pixels), layers 1–5 (default 3):
   *   terrain("Grass", { x: 240, y: 240 })                                  one tile
   *   terrain("Boardwalk", { x: 240, y: 240, x2: 249, y2: 243, wall: true, layer: 2 })
   */
  async terrain(name, opts) {
    const { x, y, x2 = x, y2 = y, wall = false, layer } = needExtras(opts, 'terrain() takes the tiles in braces: map.terrain("Grass", { x: 240, y: 240, x2: 249, y2: 243 })');
    return this.act({ kind: "terrain", terrain: name, x1: x, y1: y, x2, y2, ...(wall ? { wall: true } : {}), ...(layer !== undefined ? { layer } : {}) });
  }
  /** Remove terrain from a box of tiles — one layer, or every layer when none is given. */
  async clearTerrain(opts) {
    const { x, y, x2 = x, y2 = y, layer } = needExtras(opts, "clearTerrain() takes the tiles in braces: map.clearTerrain({ x: 240, y: 240, x2: 249, y2: 243 })");
    return this.act({ kind: "terrain", clear: true, x1: x, y1: y, x2, y2, ...(layer !== undefined ? { layer } : {}) });
  }
  /** Remove a device (with its block code and wires). */
  async remove(name) {
    needWords(name, 'remove() needs the device\'s name as text, for example map.remove("Gate")');
    return this.act({ kind: "remove", name });
  }
  /**
   * Build block code on a device. Replaces existing code unless { append: true }.
   * `on: "<channel>"` targets the "when receiving on channel" block code, `when: "triggered"` the trigger event.
   */
  async blocks(name, program, opts) {
    // A position given as plain text is taken as { at }.
    const { at, append = false, clear, on, when } = typeof opts === "string" ? { at: opts } : needExtras(opts, 'blocks() takes its extras in braces: map.blocks("Gate", "set A = 1", { on: "start", append: true })');
    // Without a name the device is the one at the position given, as for option().
    if (at === undefined || at === null || (name !== undefined && name !== null)) needWords(name, 'blocks() needs the device\'s name and the block program as text, for example map.blocks("Gate", "set A = 1")');
    // A forgotten program must not pass for an empty one, which would wipe the device's block code.
    if (program === undefined || program === null) throw new TypeError('blocks() needs the block program as text, for example map.blocks("Gate", "set A = 1")');
    let ast;
    try {
      ast = parseProgram(program, { appended: !!append || clear === false });
    } catch (err) {
      // Whether a program fits in 75 blocks depends on the types of its properties; the check
      // that follows knows the properties this session set up and those on the map, and counts then.
      if (!/Program needs \d+ blocks/.test(err.message)) throw err;
      ast = parseProgram(program, { appended: !!append || clear === false, lint: false });
      const counted = lintProgram(ast, { appended: !!append || clear === false, countTypes: await this.knownPropTypes() });
      if (counted.errors.some((e) => /Program needs \d+ blocks/.test(e))) throw err; // too long whatever the types
    }
    const event = on ? { kind: "channel", channel: on } : when === "triggered" ? { kind: "triggered" } : when ? { kind: "custom", label: when } : undefined;
    return this.act({ kind: "blocks", name, program, ast, clear: clear ?? !append, at, warnings: lintProgram(ast, { appended: !!append || clear === false }).warnings, ...(event ? { event } : {}) });
  }
  // ---- a test game in the live map (direct driver) ----
  /** Start a test game, as the editor's Start button does. End it with endGame(). */
  async startGame() {
    return this.liveEditor("startGame").startGame();
  }
  /** End the test game and put the map back the way it was before the game. */
  async endGame() {
    return this.liveEditor("endGame").endGame();
  }
  /**
   * Press a Button during a test game, by its name. Gimkit only counts a press while the
   * player stands within the button's Radius, so put the button (or a Spawn Pad) where the
   * player starts — with no Spawn Pad that is the middle of the map.
   */
  async press(name) {
    const editor = this.liveEditor("press");
    needText(name, 'press() needs the name of a Button, for example map.press("Go")');
    return editor.pressButton((await editor.deviceNamed(name, { type: "button" })).id);
  }
  /** What a device shows or holds right now in the game, e.g. { text: "Score: 3" } for a Text. */
  async shown(name) {
    const editor = this.liveEditor("shown");
    needText(name, 'shown() needs the name of a device, for example map.shown("Score")');
    return editor.deviceState((await editor.deviceNamed(name)).id);
  }
  liveEditor(verb) {
    if (!this.editor) throw new Error(`${verb}() needs the direct driver on a live map (GkcMap.open() without mode "ui") or a rehearsal`);
    return this.editor;
  }

  /**
   * Offline simulation: returns a GkcSim. Takes `.gkc` script text, the commands parseScript
   * gives, or a JSON map (the object runSpec takes; it is checked the same way first).
   * Anything else is refused in words — it must not quietly become an empty map.
   */
  static simulate(script, opts) {
    if (typeof script === "string") return simulate(parseScript(script), opts);
    if (Array.isArray(script)) return simulate(script, opts);
    if (script === null || typeof script !== "object") {
      throw new TypeError("simulate() needs a script to play: its text, the commands parseScript gives, or a JSON map — for example GkcMap.simulate('button \"Go\" transmits go', { press: [\"Go\"] })");
    }
    const errors = validateSpec(script);
    if (errors.length) throw new Error(`Invalid map spec:\n - ${errors.join("\n - ")}`);
    return simulate(specToActions(script), opts);
  }
  /** Dump Blockly registry / sidebar labels of the live editor to build-output/probe.json (clicks through the editor). */
  async probe(opts) {
    return probeEditor(this.runner.page, this.runner.layout, opts);
  }
  /** What a device is set to: read("Gate") by name, read("r0c0") or read({ row: 0, col: 0 }) by position. */
  async read(nameOrAt) {
    if (nameOrAt === undefined || nameOrAt === null || (typeof nameOrAt !== "string" && typeof nameOrAt !== "object")) {
      throw new TypeError('read() needs a device\'s name or a position, for example map.read("Gate") or map.read("r0c0")');
    }
    // Text is a name — unless it reads as a position and no device answers to it.
    const byName = typeof nameOrAt === "string" && (!isPosition(nameOrAt) || !!this.runner.layout.lookup(nameOrAt) || (await this.runner.onMap(nameOrAt)));
    return this.runner.runOne({ kind: "read", name: byName ? nameOrAt : undefined, at: byName ? undefined : nameOrAt });
  }
  async wait(ms) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) throw new TypeError("wait() needs a number of milliseconds (0 or more), for example map.wait(500)");
    return this.runner.runOne({ kind: "wait", ms });
  }
  async screenshot(name) {
    return this.runner.runOne({ kind: "screenshot", name });
  }

  /** Run `.gkc` script text (validated first; opts: { validate, force }). */
  async run(script, opts) {
    return this.runner.runScript(needText(script, "run() needs the script as text, for example map.run('place trigger \"Gate\" at r0c0')"), opts);
  }
  /** Static-check `.gkc` script text without executing: { errors, warnings, memory }. */
  async check(script) {
    return this.runner.validate(parseScript(needText(script, "check() needs the script as text, for example map.check('place trigger \"Gate\" at r0c0')")));
  }
  /** Run a single command line, checked like a script line. Blank lines and comments do nothing. */
  async do(line) {
    return this.act(parseCommand(needText(line, "do() needs one command line as text, for example map.do('place trigger \"Gate\" at r0c0')"), { propTypes: await this.knownPropTypes() }));
  }
  /** The types of the properties this session set up one at a time, and of those on the map (for counting blocks). */
  async knownPropTypes() {
    const types = new Map(this.runner.sessionPropTypes || []);
    if (this.runner.direct) {
      const onMap = await this.runner.direct.knownPropTypes().catch(() => new Map());
      for (const [name, type] of onMap) if (!types.has(name)) types.set(name, type);
    }
    return types;
  }
  /** Run a JSON map spec (an object, or its JSON text). */
  async runSpec(spec, opts) {
    if (typeof spec === "string") spec = parseSpecText(spec);
    const errors = validateSpec(spec, { mode: this.runner.mode });
    if (errors.length) throw new Error(`Invalid map spec:\n - ${errors.join("\n - ")}`);
    return this.runner.run(specToActions(spec), opts);
  }

  report() {
    return this.runner.report();
  }

  async close(opts) {
    if (this.session) await this.session.close(opts);
  }
}

export {
  GkcSession,
  GkcRunner,
  defaultMode,
  Layout,
  parseScript,
  parseCommand,
  specToActions,
  validateSpec,
  parseSpecText,
  normalizeDeviceType,
  describeAction,
  labelAction,
  DEVICE_TYPES,
  BLOCK_DEVICES,
  NO_BLOCKS_DEVICES,
  parseProgram,
  formatProgram,
  estimateBlockCount,
  parseExpression,
  lintProgram,
  retypeProgram,
  compileBlocks,
  BLOCK_CAP,
  GkcSim,
  simulate,
  probeEditor,
  DirectEditor,
  DirectError,
  FakeBridge,
  loadCatalog,
  allDevices,
  findDevice,
  suggestDevices,
  describeOption,
  findOptions,
};
