/**
 * Runner: resolves positions, validates a whole script against what Gimkit Creative
 * really has (devices, options, block events, wires, limits), executes the actions and
 * writes a report.
 *
 * Two drivers:
 *   direct (default)  sends the editor's own messages and confirms each change in the
 *                     editor's state — src/direct/. Fast, exact, covers every device.
 *   ui                clicks through the editor — src/actions.mjs. Slower fallback.
 *
 * Without a live editor the runner plans (dry run: prints what it would do) or
 * rehearses (runs the script for real against an in-memory stand-in editor).
 *
 * Safety rails (all on by default):
 *  - validate(actions) runs a whole-script pass BEFORE touching the map.
 *  - a device whose `place` failed marks every later command on it as skipped.
 *  - stopOnFail aborts the remaining actions after the first failure.
 */
import fs from "fs";
import path from "path";
import { CONFIG, log, getViewport } from "./editor/config.mjs";
import { Layout } from "./layout.mjs";
import { describeAction, labelAction, executeAction, deviceExistsAt, uiSupport } from "./actions.mjs";
import { parseScript } from "./commands.mjs";
import { parseProgram, lintProgram, retypeProgram, BLOCK_CAP } from "./blocks.mjs";
import { findDevice, suggestDevices, requireOption, coerceOptionValue, defaultOptions, deviceBlocked, deviceMemory, deviceMax, loadCatalog, channelDirection, findTerrain, suggestTerrains } from "./catalog.mjs";
import { DirectRun, executeDirect, DIRECT_KINDS, terrainIncomplete, unknownCommand } from "./direct/actions.mjs";
import { newPropTypeState, stepPropTypes, declaredPropTypes, resolvePropTypes, copyPropTypeState } from "./proptypes.mjs";
import { resolveBlockEvent, resolveWireEnds, optionOrder, LITERAL_OPTION_TYPES, TILE_SIZE, TERRAIN_LAYERS } from "./direct/editor.mjs";

const POSITIONAL = ["place", "property", "button", "trigger", "text", "blocks", "read", "option"];
const RETRIED = ["property", "button", "trigger", "blocks", "text", "option"];
const KIND_DEVICE = { property: "Property", button: "Button", trigger: "Trigger", text: "Text" };
/** Every kind of action there is ("layout" is done by the runner itself). */
const KNOWN_KINDS = new Set(["layout", ...DIRECT_KINDS]);
/** A default Gimkit map is 500 × 500 terrain tiles; a connected editor says what its map really has. */
const DEFAULT_MAP_TILES = { width: 500, height: 500 };
/** Click-driver failures that repeating cannot fix. */
/** Action kinds that change the map (so a live run that did any of them ends with a save). */
const CHANGES_MAP = new Set(["place", "property", "button", "trigger", "text", "option", "blocks", "wire", "unwire", "remove", "terrain"]);
const NO_RETRY = /wrong-device|placed-but-not-found|label-not-found|no-blocks-tab|over-block-cap|device-type-not-found|needs the direct driver|^Program needs|is only available|is not in Gimkit|block-count-mismatch/i;
/** Gimkit's limit on Property devices per map (from the editor's schema). */
export const PROPERTY_LIMIT = deviceMax(findDevice("property"));

export function defaultMode() {
  return String(process.env.GKC_MODE || "").toLowerCase() === "ui" ? "ui" : "direct";
}

function safeLabel(a) {
  // A terrain command that does not name a terrain: say so, not the word "undefined".
  if (a && a.kind === "terrain" && !a.clear && (typeof a.terrain !== "string" || !a.terrain.trim())) return "terrain (no name given)";
  try {
    return labelAction(a);
  } catch {
    return `${a.kind}${a.name ? ` "${a.name}"` : ""}`;
  }
}

/** { label: value } for an action's options, whichever form they were written in. */
function optionPairs(a) {
  if (a.kind === "option") return Object.entries(a.changes || { [a.label]: a.value });
  if (!a.options) return [];
  if (Array.isArray(a.options)) return a.options.map((o) => [o.option || o.display || o.key, o.value]);
  return Object.entries(a.options);
}

/**
 * What a place line's device also answers to, besides its name: a Text the words it shows, a
 * Property the property it holds — the driver finds a device that way (see find() in
 * src/direct/actions.mjs). "" when the line says neither.
 */
function answersBy(a) {
  if (a.kind !== "place" || !["Text", "Property"].includes(a.deviceType)) return "";
  const spec = findDevice(a.deviceType);
  const wanted = a.deviceType === "Text" ? "text" : "propertyName";
  for (const [label, value] of optionPairs(a)) {
    try {
      if (requireOption(spec, label).key !== wanted) continue;
    } catch {
      continue;
    }
    const written = a.raw && typeof a.raw[label] === "string" ? a.raw[label] : value;
    return written === undefined || written === null ? "" : String(written);
  }
  return "";
}

export class GkcRunner {
  /**
   * @param {object} opts
   * @param {import('playwright').Page|null} opts.page     live editor page (null offline)
   * @param {import('./direct/editor.mjs').DirectEditor|null} opts.editor  direct driver (live, or a rehearsal's stand-in)
   * @param {"direct"|"ui"} opts.mode                      which driver; defaults to direct (GKC_MODE=ui for clicks)
   * @param {boolean} opts.dryRun                          print the plan instead of executing
   * @param {boolean} opts.rehearsal                       the editor is a stand-in: nothing real changes
   * @param {number}  opts.retries                         per-action retries
   * @param {Layout}  opts.layout
   * @param {boolean} opts.stopOnFail                      abort after the first failed action
   * @param {boolean} opts.strict                          treat validation warnings as errors
   */
  constructor({ page = null, editor = null, mode = null, dryRun = false, rehearsal = false, retries = 2, layout = new Layout(), verbose = true, stopOnFail = false, strict = false, save = true } = {}) {
    this.page = page;
    /** Save the map when a live run that changed it ends (false: the caller saves, or does not want to). */
    this.save = save !== false;
    this.editor = editor;
    this.mode = mode || (editor ? "direct" : defaultMode());
    if (this.mode === "direct" && !editor && page && !dryRun) throw new Error("The direct driver needs an editor connection (DirectEditor.forPage(page))");
    this.dryRun = dryRun || (this.mode === "direct" ? !editor : !page);
    this.rehearsal = !!rehearsal;
    this.direct = editor ? new DirectRun(editor, { page, outputDir: CONFIG.outputDir }) : null;
    if (this.direct) this.direct.rehearsal = this.rehearsal;
    this.retries = retries;
    this.layout = layout;
    this.verbose = verbose;
    this.stopOnFail = stopOnFail;
    this.strict = strict;
    this.results = [];
    this.warnings = [];
    this.printReads = false; // set by the command line: with no progress lines, still print what a read command found
    // What the commands that ran said about property types (src/proptypes.mjs); one state with the driver's.
    this.propState = this.direct ? this.direct.propState : newPropTypeState();
    this.failedPositions = new Set(); // "x,y" of devices whose placement failed
    this.failedNames = new Set(); // names (lower) of devices whose placement failed
    this.viewport = null;
    this.aborted = false;
    this.anchor = null; // UI mode: first device placed in this run — re-checked before configuring
    this.anchorChecked = false;
  }

  posKey(a) {
    return `${a.world ? "w" : ""}${a.x},${a.y}`;
  }

  /**
   * Where an action points: its explicit `at` (grid cell, pixels, map coordinates or the
   * name of a placed device), else the remembered position of the device it names.
   * An explicit `at` that means nothing is an error, never a silent fallback.
   */
  static locate(L, a) {
    const explicit = a.at !== undefined && a.at !== null && a.at !== "";
    if (explicit) {
      const pos = L.resolve(a.at);
      return pos ? { pos } : { bad: `position ${JSON.stringify(a.at)} is not r#c#, x,y, world x,y or the name of a placed device (options go BEFORE "at"; quote text that contains " at ")` };
    }
    const named = a.name ? L.lookup(a.name) : null;
    return { pos: named ? { x: named.x, y: named.y, ...(named.world ? { world: true } : {}) } : null };
  }

  /** Fill in x/y from `at` spec or the action's own name. Returns a copy. */
  resolve(action) {
    const a = { ...action };
    if (a.kind === "layout") return a;
    if (Number.isFinite(a.x) && Number.isFinite(a.y)) return a;
    const { pos, bad } = GkcRunner.locate(this.layout, a);
    if (pos) Object.assign(a, pos);
    if (bad) a.badPosition = bad;
    return a;
  }

  needsPosition(a) {
    if (!POSITIONAL.includes(a.kind)) return false;
    // The direct driver finds devices by name; only placing needs a spot.
    return this.mode === "ui" || a.kind === "place";
  }

  async ensureViewport() {
    if (!this.viewport) this.viewport = this.page ? await getViewport(this.page) : { width: 1500, height: 900 };
    return this.viewport;
  }

  /** The map's size in terrain tiles: what the connected (or stand-in) editor says, else Gimkit's default map. */
  async mapTiles() {
    if (this.editor) {
      try {
        const world = (await this.editor.status()).world;
        if (world && world.width > 0 && world.height > 0) return { width: world.width, height: world.height };
      } catch {
        /* no editor to ask: the default */
      }
    }
    return { ...DEFAULT_MAP_TILES };
  }

  /** Apply a layout action to a Layout instance (used by both run and validate). */
  async applyLayout(L, a, viewport) {
    if (a.originX != null) L.originX = a.originX;
    if (a.originY != null) L.originY = a.originY;
    if (a.gapX != null) L.gapX = a.gapX;
    if (a.gapY != null) L.gapY = a.gapY;
    if (a.fitRows && a.fitCols) L.fitToViewport(viewport, a.fitRows, a.fitCols);
  }

  /**
   * Whole-script static check. Simulates position resolution with a scratch Layout so
   * nothing in the map is touched. Returns { errors, warnings }; each entry is
   * "[line N] message" when the action came from a script.
   *
   * `single`: the actions are one command given outside a script (an API verb, `gkc do`,
   * the REPL). Devices this session already placed are known, and remarks that only make
   * sense for a whole script (nothing receives this channel, never configured…) are left out.
   */
  async validate(actions, { single = false } = {}) {
    const errors = [];
    let warnings = [];
    const direct = this.mode === "direct";
    const cat = loadCatalog();
    const vp = await this.ensureViewport();
    const L = new Layout({ originX: this.layout.originX, originY: this.layout.originY, gapX: this.layout.gapX, gapY: this.layout.gapY });
    for (const [k, v] of this.layout.named) L.remember(this.layout.spelling(k), v, v.type);
    const placed = new Map(); // name(lower) → { type, name, line }
    // "x,y" → the device on that spot: { names: [lower], type, label, counted, at, key, spot, words?, prop? }.
    // key: what the check files the device's settings, block codes and wires under — its first
    // name, or a mark of its own while it has none. words / prop: what a Text shows, the property
    // a Property holds: a run also finds a device by those, but they are not names.
    const placedAt = new Map();
    const standsAt = (at, spot, fields) => {
      const entry = { ...fields, at, spot, key: fields.names[0] || `\u0001${at}` };
      placedAt.set(at, entry);
      return entry;
    };
    if (single) {
      for (const [lower, p] of this.layout.named) {
        const spec = p.type ? findDevice(p.type) : null;
        const name = this.layout.spelling(lower);
        if (spec) placed.set(lower, { type: spec.name, name, known: true });
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        const there = placedAt.get(this.posKey(p));
        if (there) there.names.push(lower);
        else standsAt(this.posKey(p), { x: p.x, y: p.y, ...(p.world ? { world: true } : {}) }, { names: [lower], type: spec ? spec.name : null, label: name });
      }
    }
    const removed = new Map(); // name(lower) → the line that removed it
    const spots = []; // every placed position, for the too-close check
    const propsPlaced = new Set();
    const propsUsedInBlocks = new Map(); // prop → where
    const propsNamedInSettings = new Map(); // prop → where: settings that name a property
    const configured = new Set(); // name(lower) of devices that got a configuring command
    const wired = new Map(); // "from\u0000to" (lower) → { ends, where } — Gimkit keeps one wire per ordered pair
    const assumed = new Set(); // names used without being placed here: warn once each
    const emptySpots = new Set(); // click driver: spots a command sets up although the script placed nothing there
    const painted = new Map(); // "layer_x_y" → is it a wall: the terrain tiles this script has painted so far
    const blocksOn = new Map(); // device|event → how many blocks its block code holds after the commands so far
    const varsOn = new Map(); // device|event → variables its block code has set so far
    let walls = 0; // wall tiles painted by this script
    const typeCounts = new Map(); // device type name → how many this script places
    const gridsOn = new Map(); // device name(lower) → Set of block events
    let memory = 0;
    // Where a message comes from: a script line, or a JSON spec's path ("devices[2].blocks").
    const tag = (a) => (a.line ? `[line ${a.line}] ` : a.source ? `[${a.source}] ` : "");
    /** What to say when a command uses a name the script removed and has not placed again — or null. */
    const goneSince = (name) => {
      const lower = String(name ?? "").toLowerCase();
      if (!removed.has(lower) || placed.has(lower) || alsoMeant(name)) return null;
      const line = removed.get(lower);
      return `"${name}" was removed ${line ? `on line ${line}` : "earlier"} — place it again before this command`;
    };
    /** Count one more device of a type: its memory, and Gimkit's limit for the type. */
    const countDevice = (spec, a, label) => {
      const n = (typeCounts.get(spec.name) || 0) + 1;
      typeCounts.set(spec.name, n);
      memory += n === 1 ? deviceMemory(spec).first : deviceMemory(spec).next;
      if (n === deviceMax(spec) + 1) errors.push(`${tag(a)}${label}: this is ${spec.name} number ${n}; Gimkit allows ${deviceMax(spec)} per map`);
    };
    let tiles = null; // the map's size, asked for once when a terrain command needs it
    const spotOf = (a) => ({ x: a.x, y: a.y, ...(a.world ? { world: true } : {}) });
    const entries = () => [...placedAt.values()];
    /** The device on a known spot that has this name (the one whose own name it is comes first). */
    const entryNamed = (lower) => entries().find((e) => e.names[0] === lower) || entries().find((e) => e.names.includes(lower)) || null;
    /** What the check files a named device's settings, block codes and wires under. */
    const keyOf = (name) => {
      const lower = String(name ?? "").toLowerCase();
      const e = entryNamed(lower);
      return e ? e.key : lower;
    };
    // Names of the devices the map itself holds (a connected or stand-in editor): a device of that
    // NAME is what a run finds first, before anything that merely shows or holds the words.
    const namesOnMap = new Set();
    if (direct && this.editor) {
      for (const d of await this.editor.devices().catch(() => [])) if (d && d.name) namesOnMap.add(String(d.name).toLowerCase());
    }
    const calledBy = new Map(); // words (lower) → the device a command of this script reached by them (a run remembers that)
    /**
     * The device a command means when NO device has that name — found the way a run finds it
     * (find() in src/direct/actions.mjs): the Property that holds that property name, else the
     * Text that shows those words, exactly as written. `want` ("Property" / "Text") narrows it.
     * Returns that device's entry, { many: [entries], type } when several fit, or null.
     * These words are not names: a later device may be called the same, and it is then the one meant.
     */
    function alsoMeant(name, want = null) {
      if (!direct || name === undefined || name === null || name === "") return null;
      const text = String(name);
      if (namesOnMap.has(text.toLowerCase()) && !removed.has(text.toLowerCase())) return null;
      const before = calledBy.get(text.toLowerCase());
      if (before && placedAt.get(before.at) === before && (!want || before.type === want)) return before;
      for (const [type, field] of [["Property", "prop"], ["Text", "words"]]) {
        if (want && want !== type) continue;
        const list = entries().filter((e) => e.type === type && e[field] === text);
        if (list.length) return list.length === 1 ? list[0] : { many: list, type };
      }
      return null;
    }

    // A name, the words of a Text or a channel must be text: say so instead of tripping over it below.
    const notText = new Set();
    for (const a of actions) {
      if (!a || typeof a !== "object") continue;
      for (const [key, what] of [["name", "the device's name"], ["text", "the words to show"], ["from", "the name of the device the wire starts at"], ["to", "the name of the device the wire ends at"], ["channel", "the channel"]]) {
        const value = a[key];
        if (value === undefined || value === null || typeof value === "string") continue;
        const shown = typeof value === "number" || typeof value === "boolean" ? String(value) : null;
        errors.push(`${tag(a)}${a.kind}: ${what} is written as text${shown !== null ? ` — write "${shown}" (in quotes), not ${shown}` : `, in quotes — got something that is not text`}`);
        notText.add(a);
      }
    }
    if (notText.size) actions = actions.filter((a) => !notText.has(a));
    // The map itself, when an editor (or the stand-in) is connected: its style decides which devices exist.
    const mapStyle = this.editor ? await this.editor.status().then((s) => s.mapStyle, () => undefined) : undefined;
    /** Why a position is outside the map, or null. Screen and grid positions can be judged only with an editor's view. */
    const outsideMap = async (a) => {
      if (!direct || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return null;
      const p = a.world ? { x: a.x, y: a.y } : this.direct ? await this.direct.worldOf(a).catch(() => null) : null;
      if (!p) return null;
      if (!tiles) tiles = await this.mapTiles();
      const w = tiles.width * TILE_SIZE;
      const h = tiles.height * TILE_SIZE;
      if (p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h) return null;
      const written = a.world ? `world ${a.x},${a.y}` : typeof a.at === "string" && a.at ? a.at : `(${a.x},${a.y})`;
      if (a.world) return `${written} is outside the map — map positions go from 0 to ${w} across and 0 to ${h} down`;
      // Which edge was crossed decides which way to go.
      const edges = [p.x < 0 ? "left" : p.x > w ? "right" : "", p.y < 0 ? "top" : p.y > h ? "bottom" : ""].filter(Boolean);
      const back = [p.x < 0 ? "right" : p.x > w ? "left" : "", p.y < 0 ? "down" : p.y > h ? "up" : ""].filter(Boolean);
      return `${written} is outside the map — with the map view as it is now, that spot lies beyond the map's ${edges.join(" and ")} edge. Scroll the map view ${back.join(" and ")}, or use a position further ${back.join(" and ")}`;
    };

    // Pass 0: property declarations (types) and channel graph, so later checks see the whole script.
    const propTypes = new Map(); // exact name → "Number" | "Text" | "True/False"
    // One command at a time: the properties this session has set up, and those on the map, are known.
    if (single) {
      for (const [k, t] of resolvePropTypes(this.propState)) propTypes.set(k, t);
      if (this.direct) for (const [k, t] of await this.direct.knownPropTypes().catch(() => new Map())) if (!propTypes.has(k)) propTypes.set(k, t);
    }
    // The types block code is built with (src/proptypes.mjs): what this script says — in command
    // order, whatever way it says it — over what the map's own properties are. One command at a
    // time, the commands that ran before count as the script so far.
    const onMap = this.direct ? await this.direct.mapProperties().catch(() => null) : null;
    // A removal by position names no device: when the spot holds one of the MAP's Property devices,
    // say which property goes (what this script itself put on a spot the rule knows by the "at" written).
    // Positions are worked out here (the rule itself only sees them as written), so that the same
    // spot written two ways — r0c0 and 100,120 — is one spot.
    const forTypes = [];
    const spotsL = new Layout({ originX: this.layout.originX, originY: this.layout.originY, gapX: this.layout.gapX, gapY: this.layout.gapY });
    const touched = new Set(); // properties of the map that the script has removed or placed again so far
    const mapProp = (name) => (onMap ? [...onMap.devices].find(([k]) => k.toLowerCase() === String(name).toLowerCase())?.[1] : undefined);
    for (const a of actions) {
      if (a && a.kind === "layout") await this.applyLayout(spotsL, a, vp);
      let told = a;
      const spotMatters = a && ((a.kind === "place" && a.deviceType === "Property") || (a.kind === "property" && a.at != null && a.at !== "") || (a.kind === "remove" && !a.name));
      if (spotMatters && !(Number.isFinite(a.x) && Number.isFinite(a.y))) {
        const pos = GkcRunner.locate(spotsL, a).pos;
        if (pos) told = { ...a, ...pos };
      }
      if (this.direct && a && a.kind === "remove" && !a.name) {
        try {
          const pos = Number.isFinite(told.x) && Number.isFinite(told.y) ? await this.direct.worldOf(told) : null;
          const [there] = pos ? await this.direct.devicesAt(pos, "property") : [];
          // (The map as it was BEFORE this script: a property the script has already removed or
          // placed again is no longer what stands there.)
          const prop = there && there.options ? there.options.propertyName : null;
          if (prop && !touched.has(prop)) told = { kind: "remove", name: prop };
        } catch {
          /* no editor view to ask: the rule goes by the spot alone */
        }
      }
      if (a && a.kind === "remove" && a.name && mapProp(a.name)) touched.add(mapProp(a.name));
      if (a && a.kind === "place" && a.deviceType === "Property") touched.add(answersBy(a) || a.name || "");
      if (told && told.kind === "remove" && told.name && told !== a) touched.add(told.name);
      forTypes.push(told);
    }
    const typeState = declaredPropTypes(forTypes, { devices: onMap ? onMap.devices : null, names: onMap ? onMap.names : null, types: onMap ? onMap.types : null, from: single ? copyPropTypeState(this.propState) : null });
    const buildTypes = resolvePropTypes(typeState, onMap ? onMap.types : null);
    const propNamesLower = new Map(); // lower → exact
    // Block code may put a channel's name together while the game runs (broadcast "room-" + {n}):
    // the fixed parts of the name are known, the rest can be anything.
    const computedChannels = []; // RegExp
    const joined = (e) => (Array.isArray(e) && e[0] === "join" ? [...joined(e[1]), ...joined(e[2])] : [e]);
    const channelPattern = (expr) => new RegExp(`^${joined(expr).map((p) => (Array.isArray(p) && (p[0] === "text" || p[0] === "num") ? String(p[1]).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : ".*")).join("")}$`);
    const transmitted = new Map(); // channel → [where]
    const received = new Map(); // channel → [where]
    const add = (map, ch, where) => {
      if (ch === undefined || ch === null || ch === "" || typeof ch === "boolean") return;
      const key = String(ch);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(where);
    };
    const typeOfName = new Map(); // name(lower) → device type name, from every place in the script
    for (const a of actions) {
      if (a.kind === "place" && a.name) typeOfName.set(a.name.toLowerCase(), a.deviceType);
    }
    for (const a of actions) {
      const n = a.kind === "text" ? a.name || a.text : a.name;
      if (KIND_DEVICE[a.kind] && n && !typeOfName.has(n.toLowerCase())) typeOfName.set(n.toLowerCase(), KIND_DEVICE[a.kind]);
    }
    // Where each name is first placed, to tell "placed further down" from "not in this script".
    const firstPlaced = new Map(); // name(lower) → line (0 when the action has no line)
    for (const a of actions) {
      if (a.kind === "place" && a.name && !firstPlaced.has(a.name.toLowerCase())) firstPlaced.set(a.name.toLowerCase(), a.line || 0);
    }
    for (const a of actions) {
      const n = a.kind === "text" ? a.name || a.text : a.name;
      if (direct && KIND_DEVICE[a.kind] && n && a.at != null && a.at !== "" && !firstPlaced.has(n.toLowerCase())) firstPlaced.set(n.toLowerCase(), a.line || 0);
    }
    /** What to say when a command names a device that the script only places further down — or null. */
    /** Does a device placed above answer to these words: a Text that shows them, a Property that holds that name? */
    const answersAbove = (name) => !!alsoMeant(name);
    const comesLater = (name) => {
      const lower = String(name ?? "").toLowerCase();
      if (single || placed.has(lower) || !firstPlaced.has(lower) || answersAbove(name)) return null;
      const line = firstPlaced.get(lower);
      return `"${name}" is only placed further down${line ? ` (line ${line})` : ""} — move this command below the line that places it`;
    };
    /** A name used before the script placed it: an order mistake (error), or a device assumed to be on the map (warning). */
    const notPlacedYet = (a, label, name, hint = "") => {
      const later = comesLater(name);
      if (later) errors.push(`${tag(a)}${label}: ${later}`);
      else warnings.push(`${tag(a)}${label}: "${name}" was not placed by this script — assuming it already exists in the map${hint}`);
    };
    /** Channels an action's options send on / listen to (labels and keys resolved through the catalog). */
    const channelsFromOptions = (a, typeName, where) => {
      const spec = typeName ? findDevice(typeName) : null;
      if (!spec) return;
      for (const [label, value] of optionPairs(a)) {
        let option;
        try {
          option = requireOption(spec, label);
        } catch {
          continue; // reported in the main pass
        }
        const dir = channelDirection(option);
        // A channel is text: 001 is the channel "001", as the driver stores it.
        const written = a.raw && typeof a.raw[label] === "string" ? a.raw[label] : value;
        if (dir) add(dir === "in" ? received : transmitted, written, where);
      }
    };
    for (const a of actions) {
      if (a.kind === "property" && a.name) {
        propTypes.set(a.name, a.propertyType || "Number");
        propNamesLower.set(a.name.toLowerCase(), a.name);
      }
      if (a.kind === "place" && a.deviceType === "Property") {
        const held = answersBy(a) || a.name || "";
        if (held && !propNamesLower.has(held.toLowerCase())) propNamesLower.set(held.toLowerCase(), held);
      }
      if (a.kind === "button" && a.channel) add(transmitted, a.channel, `${tag(a)}button "${a.name}"`);
      if (a.kind === "trigger" && a.channel) add(received, a.channel, `${tag(a)}trigger "${a.name}"`);
      if (a.kind === "place") channelsFromOptions(a, a.deviceType, `${tag(a)}${a.deviceType}${a.name ? ` "${a.name}"` : ""}`);
      if (["button", "trigger", "text"].includes(a.kind)) channelsFromOptions(a, KIND_DEVICE[a.kind], `${tag(a)}${a.kind} "${a.name}"`);
      if (a.kind === "option") channelsFromOptions(a, typeOfName.get(String(a.name || "").toLowerCase()), `${tag(a)}option "${a.name}"`);
      if (a.kind === "blocks") {
        if (a.event && a.event.kind === "channel") add(received, a.event.channel, `${tag(a)}blocks "${a.name}"`);
        try {
          const lint = lintProgram(parseProgram(a.ast || a.program, { lint: false }), { appended: a.clear === false });
          for (const ch of lint.channelsBroadcast) add(transmitted, ch, `${tag(a)}blocks "${a.name}"`);
          for (const expr of lint.computedBroadcasts || []) computedChannels.push(channelPattern(expr));
        } catch {
          /* reported below */
        }
      }
    }
    /** Check option labels and values against the device's real options. */
    const known = new Map(); // device name → option values this script has given it so far
    const checkOptions = (a, typeName, label, entry = null) => {
      const spec = typeName ? findDevice(typeName) : null;
      if (!spec) return;
      const fileUnder = entry ? entry.key : a.name ? keyOf(a.name) : "";
      // Resolve each label the way the driver does: with the device's other values, so that of
      // several options sharing a label (a Property's three "Default Value"s) the visible one is meant.
      const values = { ...defaultOptions(spec), ...(known.get(fileUnder) || {}) };
      const pairs = optionPairs(a);
      const setBy = new Map(); // option key → the name this command used for it
      // Same order as the driver: a label several options share is resolved after the others of the set.
      for (const i of optionOrder(spec, pairs.map(([name]) => name))) {
        const [name, value] = pairs[i];
        try {
          const option = requireOption(spec, name, values);
          // Two names in one command that mean one option ("Trigger Delay" and "triggerDelay"): which should win?
          if (setBy.has(option.key) && setBy.get(option.key) !== name) throw new Error(`"${setBy.get(option.key)}" and "${name}" both set the ${spec.name} option "${option.label}" — keep one`);
          setBy.set(option.key, name);
          // A text or colour option takes the words as the script wrote them (001122 is a colour, not 1122).
          const written = LITERAL_OPTION_TYPES.has(option.type) && a.raw && typeof a.raw[name] === "string" ? a.raw[name] : value;
          const stored = coerceOptionValue(spec, option, written);
          if (stored !== undefined) values[option.key] = stored;
          // A setting that names a property (a leaderboard's Score Property, a Counter's Property To
          // Update): the property has to exist under exactly that name, as in block code.
          if (option.kind === "property" && !(spec.name === "Property" && option.key === "propertyName") && typeof stored === "string" && stored) {
            const exact = propNamesLower.get(stored.toLowerCase());
            if (exact && exact !== stored) errors.push(`${tag(a)}${label}: "${option.label}" names the property "${stored}", which does not match "${exact}" — Gimkit property names are case-sensitive`);
            else if (!propsNamedInSettings.has(stored)) propsNamedInSettings.set(stored, `${tag(a)}${label}: "${option.label}"`);
          }
        } catch (err) {
          // The click driver matches sidebar labels loosely, so there this is only a warning.
          (direct ? errors : warnings).push(`${tag(a)}${label}: ${err.message}`);
        }
      }
      if (fileUnder) known.set(fileUnder, values);
      // What the device shows / holds from now on (a run finds it by that, too).
      const device = entry || (a.name ? entryNamed(String(a.name).toLowerCase()) : null);
      if (device && spec.name === "Text" && setBy.has("text") && typeof values.text === "string") device.words = values.text;
      if (spec.name === "Property" && setBy.has("propertyName") && typeof values.propertyName === "string" && values.propertyName) {
        if (device) device.prop = values.propertyName;
        // (A property made by renaming exists: block code and settings may name it.)
        propsPlaced.add(values.propertyName.toLowerCase());
        if (!propNamesLower.has(values.propertyName.toLowerCase())) propNamesLower.set(values.propertyName.toLowerCase(), values.propertyName);
      }
    };

    for (const raw of actions) {
      if (raw.kind === "layout") {
        await this.applyLayout(L, raw, vp);
        continue;
      }
      if (!KNOWN_KINDS.has(raw.kind)) {
        errors.push(`${tag(raw)}${unknownCommand(raw.kind)}`);
        continue;
      }
      const a = { ...raw };
      if (!(Number.isFinite(a.x) && Number.isFinite(a.y))) {
        const { pos, bad } = GkcRunner.locate(L, a);
        if (pos) Object.assign(a, pos);
        if (bad) {
          errors.push(`${tag(a)}${a.kind}${a.name ? ` "${a.name}"` : ""}: ${bad}`);
          continue;
        }
      }
      const label = safeLabel(a);
      if (a.warning) warnings.push(`${tag(a)}${label}: ${a.warning}`);
      if (!direct) {
        // What only the direct driver can do — wires, removing, terrain, the map's own options,
        // map coordinates — is said in the click driver's own words, before any talk of positions.
        const problem = uiSupport(a);
        if (problem && /needs the direct driver/.test(problem)) {
          errors.push(`${tag(a)}${label}: ${problem}`);
          // A colour that cannot be clicked is the one thing wrong with the line: its device still
          // counts as placed and set up, so the lines after it get no false remark of their own.
          if (!a.world && !/colour option/.test(problem)) continue;
        }
      }
      if (this.needsPosition(a)) {
        if (!(Number.isFinite(a.x) && Number.isFinite(a.y))) {
          errors.push(`${tag(a)}${a.kind}${a.name ? ` "${a.name}"` : ""}: no position — add "at r#c#" / "at x,y", or place a device with that name first`);
          continue;
        }
        if (!direct && !a.world && !Layout.inSafeZone(a, vp)) {
          const z = Layout.safeZone(vp);
          errors.push(`${tag(a)}${label}: (${a.x},${a.y}) is outside the clickable map area x ${z.left}-${z.right}, y ${z.top}-${z.bottom} for a ${vp.width}x${vp.height} viewport — use "layout fit ROWSxCOLS" or smaller gaps`);
        }
      }
      const saysWhere = a.at != null && a.at !== "" && Number.isFinite(a.x) && Number.isFinite(a.y);
      // No device of that name: the Property that holds it, the Text that shows it (as a run finds them).
      let via = null;
      if (direct && a.name && ["property", "option", "blocks", "remove", "read"].includes(a.kind)) {
        const real = placed.get(a.name.toLowerCase());
        const want = a.kind === "property" ? "Property" : null;
        if (!real || (want && real.type && real.type !== want)) {
          const found = alsoMeant(a.name, want);
          via = found && found.many ? (saysWhere ? found.many.find((e) => e.at === this.posKey(a)) || null : null) : found;
          if (found && found.many && !via) {
            errors.push(`${tag(a)}${label}: ${found.many.length} devices ${found.type === "Text" ? "show the text" : "hold the property"} "${a.name}" — give each a different name, or add "at <position>" to say which one`);
            continue;
          }
          if (via) calledBy.set(a.name.toLowerCase(), via);
        }
      }
      const fileUnder = via ? via.key : a.name ? keyOf(a.name) : "";
      if (!direct && !single && ["property", "button", "trigger", "text", "option", "blocks"].includes(a.kind) && Number.isFinite(a.x) && Number.isFinite(a.y) && !placedAt.has(this.posKey(a)) && !emptySpots.has(this.posKey(a))) {
        emptySpots.add(this.posKey(a));
        const type = (KIND_DEVICE[a.kind] || "device").toLowerCase();
        warnings.push(`${tag(a)}${label}: this script places nothing at (${a.x},${a.y}) — assuming a device is already there (the click driver only sets up a device that is already there). If the spot is empty, add a line before this one: place ${type === "device" ? "<device type>" : type} at ${typeof a.at === "string" && a.at ? a.at : `${a.x},${a.y}`} (or run without --ui: the direct driver places it by itself)`);
      }
      // A command for a device that is already placed does not move it (only `place` does): the
      // device is found by its name. The same words at another position are another Text, so a
      // text command is left out here.
      if (direct && saysWhere && a.name && POSITIONAL.includes(a.kind) && !["place", "text"].includes(a.kind)) {
        const known = via ? via.spot : L.lookup(a.name);
        if (known && this.posKey(known) !== this.posKey(a)) {
          const given = typeof a.at === "string" ? `"at ${a.at}"` : "the position given here";
          warnings.push(`${tag(a)}${label}: "${a.name}" is already placed at ${known.world ? "world " : ""}(${known.x},${known.y}), so ${given} is ignored — a device is found by its name, and only "place" moves it`);
        }
      }
      if (a.kind === "place") {
        const key = this.posKey(a);
        const taken = placedAt.get(key);
        // (One command at a time: the device this session placed under that name is found again, not doubled.)
        const itself = !!taken && !!a.name && taken.names.includes(a.name.toLowerCase());
        if (taken && !itself) errors.push(`${tag(a)}${label}: another device ("${taken.label}") is already placed at (${a.x},${a.y})`);
        else if (!taken) {
          // The click driver tells devices apart by where they are; the direct driver only needs it for unnamed ones.
          const minX = direct ? 16 : 60;
          const minY = direct ? 16 : 44;
          const near = spots.find((p) => !!p.world === !!a.world && Math.abs(p.x - a.x) < (a.world ? 48 : minX) && Math.abs(p.y - a.y) < (a.world ? 48 : minY));
          if (near && (!direct || !a.name || !near.name)) warnings.push(`${tag(a)}${label}: only ${Math.abs(near.x - a.x)},${Math.abs(near.y - a.y)} px from "${near.label}" — devices this close cannot be told apart by position; spread them out${direct ? " or name both" : ""}`);
        }
        spots.push({ x: a.x, y: a.y, world: a.world, name: a.name, label: a.name || a.deviceType });
        if (!itself) standsAt(key, spotOf(a), { names: a.name ? [a.name.toLowerCase()] : [], type: a.deviceType, label: a.name || a.deviceType, counted: true });
        const there = placedAt.get(key);
        // A new Property holds the property of its own name until a setting says another.
        if (!itself && a.deviceType === "Property" && a.name) there.prop = a.name;
        const spec = findDevice(a.deviceType);
        if (!spec) {
          const near = suggestDevices(a.deviceType);
          const hint = `${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""}${a.unknownType ? ' If the last word is the device name, quote it: place damage boost "DB"' : ""}`;
          if (direct) errors.push(`${tag(a)}${label}: "${a.deviceType}" is not a Gimkit Creative device${hint} ("gkc devices" lists all ${cat.devices.length})`);
          else warnings.push(`${tag(a)}${label}: "${a.deviceType}" is not a known Gimkit Creative device${hint}; the Devices search box will be tried as-is`);
        } else {
          countDevice(spec, a, label);
          if (a.name && a.name.length > 64) errors.push(`${tag(a)}${label}: the name is ${a.name.length} characters; Gimkit allows 64`);
          // Device types Gimkit keeps for its own staff, or that only a running game creates.
          const blocked = deviceBlocked(spec, mapStyle ? { mapStyle } : undefined);
          if (blocked) errors.push(`${tag(a)}${label}: ${blocked}`);
          const outside = await outsideMap(a);
          if (outside) errors.push(`${tag(a)}${label}: ${outside}`);
          if (direct && spec.id === "prop" && !optionPairs(a).some(([k]) => /^prop( ?(name|id))?$/i.test(String(k)))) {
            errors.push(`${tag(a)}${label}: a Prop needs to know which prop — add { Prop = <prop name> } ("gkc props <words>" searches them)`);
          }
          // (A Text also answers to the words it shows, a Property to the property it holds — the
          // check notes both on the device, so that a later command may call it by them, as a run does.)
          checkOptions(a, spec.name, label, there);
          if (optionPairs(a).length) configured.add(there.key);
        }
        if (a.name) {
          const lower = a.name.toLowerCase();
          if (placed.has(lower) && !placed.get(lower).known) {
            const first = placed.get(lower);
            const holder = `${first.type ? `the ${first.type}` : "the device"} "${first.name}"${first.line ? ` on line ${first.line}` : ""}`;
            const why = first.type === "Property" && a.deviceType !== "Property" ? " (a property's name is a device name too, and names ignore capitals — call this one something else)" : first.name !== a.name ? " (names ignore capitals)" : "";
            errors.push(`${tag(a)}duplicate device name "${a.name}" — ${holder} already has it${why}; later commands by name would hit the wrong device`);
          }
          placed.set(lower, { type: a.deviceType, name: a.name, line: a.line });
          L.remember(a.name, spotOf(a), a.deviceType);
        }
        if (a.deviceType === "Property" && there.prop) propsPlaced.add(there.prop.toLowerCase());
        else if (a.deviceType === "Property" && a.name) propsPlaced.add(a.name.toLowerCase());
      }
      // What the script removes is gone for the rest of it: its spot and its name are free again,
      // and so is the memory of the device, its block codes and its wires.
      if (a.kind === "remove") {
        // A name takes ONE device, as a run does: the one whose own name it is, else the one that
        // holds / shows those words. A name another device on a known spot still has stays placed.
        const lowerName = a.name ? a.name.toLowerCase() : null;
        const key = Number.isFinite(a.x) && Number.isFinite(a.y) ? this.posKey(a) : null;
        const target = a.name ? via || (placed.has(lowerName) ? entryNamed(lowerName) : null) : placedAt.get(key) || null;
        const goneNames = new Set(); // names nothing answers to any more
        const goneKeys = new Set(); // what the removed device's settings, block codes and wires were filed under
        if (target) {
          placedAt.delete(target.at);
          for (const n of target.names) if (!entries().some((other) => other.names.includes(n))) goneNames.add(n);
          goneKeys.add(target.key);
          const spec = target.counted && target.type ? findDevice(target.type) : null;
          const n = spec ? typeCounts.get(spec.name) || 0 : 0;
          if (n > 0) {
            memory -= n > 1 ? deviceMemory(spec).next : deviceMemory(spec).first;
            typeCounts.set(spec.name, n - 1);
          }
          for (let i = spots.length - 1; i >= 0; i -= 1) if (this.posKey(spots[i]) === target.at) spots.splice(i, 1);
        }
        // The name the command used is gone for the rest of the script (also when the device was
        // not placed by it) — unless another device still has that name.
        if (lowerName && !(target && !via && !goneNames.has(lowerName))) {
          goneNames.add(lowerName);
          if (!target) goneKeys.add(lowerName);
        }
        for (const k of goneKeys) {
          if (gridsOn.has(k)) memory -= gridsOn.get(k).size * (cat.costs.codeGrid || 0);
          gridsOn.delete(k);
          for (const pair of [...wired.keys()]) {
            if (!pair.split("\u0000").includes(k)) continue;
            memory -= cat.costs.wire || 0;
            wired.delete(pair);
          }
          known.delete(k);
          configured.delete(k);
          for (const codeKey of [...blocksOn.keys()]) if (codeKey.startsWith(`${k}|`)) blocksOn.delete(codeKey);
          for (const codeKey of [...varsOn.keys()]) if (codeKey.startsWith(`${k}|`)) varsOn.delete(codeKey);
        }
        for (const n of goneNames) {
          placed.delete(n);
          assumed.delete(n);
          calledBy.delete(n);
          L.forget(n);
          removed.set(n, a.line || 0);
        }
      }
      // Direct driver: a configuring command that says where (`property score = 0 at r0c1`)
      // places the device when nothing is there yet.
      const implicitName = a.kind === "text" ? a.name || a.text : a.name;
      if (direct && KIND_DEVICE[a.kind] && implicitName && saysWhere && !via) {
        const spec = findDevice(KIND_DEVICE[a.kind]);
        const lowerName = implicitName.toLowerCase();
        const key = this.posKey(a);
        const taken = placedAt.get(key) || null;
        const itself = !!taken && taken.names.includes(lowerName);
        const isText = a.kind === "text";
        const known = L.lookup(implicitName);
        const elsewhere = !!known && this.posKey(known) !== key;
        const noteName = (type) => {
          if (placed.has(lowerName)) return;
          placed.set(lowerName, { type, name: implicitName, line: a.line });
          if (type === "Property") propsPlaced.add(lowerName);
        };
        if (elsewhere && !isText) {
          // Already placed somewhere else (warned about above): it is configured where it stands.
          if (!placed.has(lowerName)) countDevice(spec, a, label);
          noteName((known.type && findDevice(known.type) ? findDevice(known.type).name : null) || spec.name);
        } else if (taken && !itself) {
          if (!taken.names.length && taken.type === spec.name) {
            // An unnamed device of this type stands there: the command names it.
            taken.names.push(lowerName);
            taken.label = implicitName;
            noteName(spec.name);
            L.remember(implicitName, spotOf(a), spec.name);
          } else if (isText && taken.type === "Text") {
            // A text command for the spot of a Text gives that Text new words — that is what a run
            // does. One command at a time it is the point; in a script it is worth a remark (the
            // simulator makes the same one), because a second sign may have been meant.
            if (!single && taken.words !== a.text) warnings.push(`${tag(a)}${label}: Text${taken.names.length ? ` "${taken.label}"` : ""} is already at (${a.x},${a.y}), so that Text now shows these words — a second Text needs a position of its own`);
            taken.words = a.text;
            // The Text that stands there has its words now: it is set up, under every name it answers to.
            configured.add(taken.key);
            for (const n of taken.names) configured.add(n);
            if (!taken.names.includes(lowerName)) taken.names.push(lowerName);
            noteName("Text");
          } else {
            const who = taken.names.length ? `"${taken.label}"` : `a ${taken.type || "device"}`;
            errors.push(`${tag(a)}${label}: ${who} is already at (${a.x},${a.y}) — "${implicitName}" needs a position of its own (two devices on one spot cannot be told apart)`);
            noteName(spec.name);
          }
        } else if (!taken && (!placed.has(lowerName) || isText)) {
          // Nothing stands there yet: the command places the device. The same words at another
          // position are another Text; the name keeps meaning the first one.
          countDevice(spec, a, label);
          const outside = await outsideMap(a);
          if (outside) errors.push(`${tag(a)}${label}: ${outside}`);
          if (implicitName.length > 64 && !isText) errors.push(`${tag(a)}${label}: the name is ${implicitName.length} characters; Gimkit allows 64`);
          standsAt(key, spotOf(a), { names: [lowerName], type: spec.name, label: implicitName, counted: true, ...(isText ? { words: a.text } : {}), ...(a.kind === "property" ? { prop: a.name } : {}) });
          spots.push({ x: a.x, y: a.y, world: a.world, name: implicitName, label: implicitName });
          if (!placed.has(lowerName)) L.remember(implicitName, spotOf(a), spec.name);
          noteName(spec.name);
        }
      }
      if (a.kind === "text" && a.text) {
        const textName = (a.name || a.text).toLowerCase();
        // (A Text placed above that shows these words is the one meant: nothing to remark.)
        let shown = null; // the Text this command means, when it is on a known spot
        if (direct && a.at == null) {
          if (placed.has(textName)) shown = entryNamed(textName);
          else if (placed.has(a.text.toLowerCase())) shown = entryNamed(a.text.toLowerCase());
          else {
            const found = (a.name && alsoMeant(a.name, "Text")) || alsoMeant(a.text, "Text");
            if (found && found.many) errors.push(`${tag(a)}${label}: ${found.many.length} devices show the text "${a.name || a.text}" — give each a different name, or add "at <position>" to say which one`);
            else shown = found;
            if (shown) calledBy.set(textName, shown);
            else if (!found && !assumed.has(textName)) {
              assumed.add(textName);
              const gone = goneSince(a.name || a.text);
              if (gone) errors.push(`${tag(a)}${label}: ${gone}`);
              else notPlacedYet(a, label, a.name || a.text, ' (add "at <position>" to place it)');
            }
          }
        }
        if (shown && shown.type === "Text") {
          shown.words = a.text;
          configured.add(shown.key);
        }
        if (Number.isFinite(a.x) && !placed.has(a.text.toLowerCase()) && !L.lookup(a.text)) L.remember(a.text, spotOf(a), "Text");
        // The Text on that spot answers to its words as well as to its name.
        const spot = saysWhere ? placedAt.get(this.posKey(a)) : null;
        if (spot && spot.names.includes(textName) && !spot.names.includes(a.text.toLowerCase())) spot.names.push(a.text.toLowerCase());
        configured.add(a.text.toLowerCase());
        if (a.name) configured.add(a.name.toLowerCase());
      }
      if (["property", "button", "trigger", "blocks", "option"].includes(a.kind) && a.name) {
        const want = KIND_DEVICE[a.kind] || null;
        const got = via ? via.type : placed.get(a.name.toLowerCase())?.type;
        if (got && want && got !== want) {
          const hint = a.kind === "property" ? ` — a property's name is a device name too (names ignore capitals): give the ${got} another name, for example "${a.name} ${got === "Text" ? "Sign" : got}"` : "";
          errors.push(`${tag(a)}${label}: "${a.name}" was placed as a ${got}, not a ${want}${hint}`);
        }
        // With the direct driver a position only says where a property, button, trigger or text
        // goes when it is new; `option` and `blocks` find their device by its name, wherever it is.
        const byName = a.at == null || (direct && !KIND_DEVICE[a.kind]);
        const gone = !got && byName ? goneSince(a.name) : null;
        if (gone && !assumed.has(a.name.toLowerCase())) {
          assumed.add(a.name.toLowerCase());
          errors.push(`${tag(a)}${label}: ${gone}`);
        }
        if (a.kind === "property" && !got && !gone && !propsPlaced.has(a.name.toLowerCase()) && a.at == null) {
          const later = comesLater(a.name);
          if (later) errors.push(`${tag(a)}${label}: ${later}`);
          else warnings.push(`${tag(a)}${label}: "${a.name}" was not placed by this script — assuming it already exists${direct ? ' in the map (add "at <position>" to place it)' : " at that spot"}`);
        }
        // The direct driver finds devices by name, so a misspelt name would only fail on the live run.
        const isMap = /^map( options| settings)?$/i.test(a.name);
        if (direct && a.kind !== "property" && !got && byName && !isMap && !assumed.has(a.name.toLowerCase())) {
          assumed.add(a.name.toLowerCase());
          notPlacedYet(a, label, a.name, KIND_DEVICE[a.kind] ? ' (add "at <position>" to place it)' : "");
        }
        if (a.kind === "property") {
          propsPlaced.add(a.name.toLowerCase());
          // A property line makes its device hold the property of that name.
          const device = via || entryNamed(a.name.toLowerCase());
          if (device && device.type === "Property") device.prop = a.name;
        }
        configured.add(fileUnder);
      }
      if (["button", "trigger", "text"].includes(a.kind)) checkOptions(a, KIND_DEVICE[a.kind], label);
      if (direct && ["button", "trigger", "text"].includes(a.kind)) {
        const spec = findDevice(KIND_DEVICE[a.kind]);
        const option = spec.options.find((o) => o.key === { text: "text", button: "channel", trigger: "triggerWhenReceivingOnChannel" }[a.kind]);
        const value = a.kind === "text" ? a.text : a.channel;
        if (option && typeof value === "string" && value !== "") {
          try {
            coerceOptionValue(spec, option, value);
          } catch (err) {
            errors.push(`${tag(a)}${label}: ${err.message}`);
          }
        }
      }
      if (a.kind === "trigger" && a.name && a.channel) {
        known.set(fileUnder, { ...(known.get(fileUnder) || defaultOptions(findDevice("trigger"))), triggerWhenReceivingOnChannel: a.channel });
      }
      // A Property's default goes through the same rules as any option (a Number is kept in whole steps).
      if (a.kind === "property" && direct && a.default !== undefined && a.default !== null) {
        const key = { Number: "defaultValueNumber", Text: "defaultValueText", Boolean: "defaultValueBoolean" }[a.propertyType || "Number"];
        const spec = findDevice("property");
        const option = spec && key && spec.options.find((o) => o.key === key);
        if (option) {
          try {
            coerceOptionValue(spec, option, a.default);
          } catch (err) {
            errors.push(`${tag(a)}${label}: ${err.message}`);
          }
        }
      }
      if (a.kind === "option") {
        const got = via ? via.type : placed.get(String(a.name || "").toLowerCase())?.type;
        // The click driver types a text box's words as written: it has to know which device this is.
        if (got && !raw.deviceType) raw.deviceType = got;
        if (got) checkOptions(a, got, label, via);
        else if (direct && /^map( options| settings)?$/i.test(String(a.name || ""))) checkOptions(a, "mapOptions", label);
      }
      if (a.kind === "property" && a.name) {
        const clash = [...propTypes.keys()].find((n) => n !== a.name && n.toLowerCase() === a.name.toLowerCase());
        if (clash) errors.push(`${tag(a)}${label}: property "${a.name}" and "${clash}" differ only by case — Gimkit names are case-sensitive, pick one spelling`);
      }
      if (a.kind === "terrain") {
        // A command that does not say which terrain, or where: say so, with the form to write.
        const incomplete = terrainIncomplete(a);
        if (incomplete) {
          errors.push(`${tag(a)}${label}: ${incomplete}`);
          continue;
        }
        const coords = [a.x1, a.y1, a.x2 ?? a.x1, a.y2 ?? a.y1];
        const cells = (Math.abs(coords[2] - coords[0]) + 1) * (Math.abs(coords[3] - coords[1]) + 1);
        if (!tiles) tiles = await this.mapTiles();
        const problemsBefore = errors.length;
        const tileCost = (wall) => (wall ? cat.costs.collidingTile : cat.costs.nonCollidingTile) || 0;
        if (coords.some((v) => !Number.isInteger(v))) errors.push(`${tag(a)}${label}: terrain positions are whole tile numbers (a tile is 64 pixels of the map), not ${coords.find((v) => !Number.isInteger(v))}`);
        else if (coords.some((v) => v < 0)) errors.push(`${tag(a)}${label}: tile numbers start at 0`);
        else if (Math.max(coords[0], coords[2]) > tiles.width - 1 || Math.max(coords[1], coords[3]) > tiles.height - 1) {
          errors.push(`${tag(a)}${label}: that is outside the map — its tiles go from 0 to ${tiles.width - 1} across and 0 to ${tiles.height - 1} down`);
        } else if (cells > 4000) errors.push(`${tag(a)}${label}: that is ${cells} tiles in one command — the limit is 4000; paint it in smaller boxes`);
        if (a.layer !== undefined && !(Number.isInteger(a.layer) && a.layer >= 1 && a.layer <= 5)) errors.push(`${tag(a)}${label}: layer ${a.layer} does not exist — terrain layers are 1 (bottom) to 5 (top)`);
        const boxFine = errors.length === problemsBefore && Number.isFinite(cells) && cells <= 4000;
        if (!a.clear) {
          const terrain = findTerrain(a.terrain);
          if (!terrain) {
            const near = suggestTerrains(a.terrain);
            errors.push(`${tag(a)}${label}: "${a.terrain}" is not a Gimkit terrain${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} ("gkc catalog terrains" lists all ${cat.terrains.length})`);
          } else if (boxFine) {
            // A cell holds one tile per layer: painting it again replaces the tile.
            const layer = a.layer ?? TERRAIN_LAYERS.default;
            const wallsBefore = walls;
            for (let x = Math.min(coords[0], coords[2]); x <= Math.max(coords[0], coords[2]); x += 1) {
              for (let y = Math.min(coords[1], coords[3]); y <= Math.max(coords[1], coords[3]); y += 1) {
                const key = `${layer}_${x}_${y}`;
                const had = painted.get(key);
                if (had !== undefined) {
                  memory -= tileCost(had);
                  if (had) walls -= 1;
                }
                memory += tileCost(!!a.wall);
                if (a.wall) walls += 1;
                painted.set(key, !!a.wall);
              }
            }
            const max = cat.limits.collidingTiles;
            if (a.wall && max && walls > max && wallsBefore <= max) errors.push(`${tag(a)}${label}: this brings the script to ${walls} wall tiles; Gimkit allows ${max} per map`);
          }
        } else if (boxFine) {
          // Clearing gives back what this script painted there (one layer, or all five).
          const layers = a.layer !== undefined ? [a.layer] : [1, 2, 3, 4, 5];
          for (let x = Math.min(coords[0], coords[2]); x <= Math.max(coords[0], coords[2]); x += 1) {
            for (let y = Math.min(coords[1], coords[3]); y <= Math.max(coords[1], coords[3]); y += 1) {
              for (const layer of layers) {
                const key = `${layer}_${x}_${y}`;
                const had = painted.get(key);
                if (had === undefined) continue;
                memory -= tileCost(had);
                if (had) walls -= 1;
                painted.delete(key);
              }
            }
          }
        }
      }
      if (a.kind === "wire" || a.kind === "unwire") {
        const endOf = (name) => {
          const real = placed.get(String(name).toLowerCase());
          if (real) return { type: real.type, key: keyOf(name) };
          const found = alsoMeant(name);
          return found && !found.many ? { type: found.type, key: found.key } : null;
        };
        const from = endOf(a.from);
        const to = endOf(a.to);
        for (const [end, info] of [[a.from, from], [a.to, to]]) {
          const gone = info ? null : goneSince(end);
          if (gone) errors.push(`${tag(a)}${label}: ${gone}`);
          else if (!info) notPlacedYet(a, label, end);
          else configured.add(info.key);
        }
        const fs_ = from && findDevice(from.type);
        const ts_ = to && findDevice(to.type);
        const pair = `${from ? from.key : String(a.from).toLowerCase()}\u0000${to ? to.key : String(a.to).toLowerCase()}`;
        if (a.kind === "unwire") {
          // Connections named on an unwire must be ones the two devices have — and the ones the
          // wire between them uses, or the run removes nothing and says so.
          let kept = false;
          if (fs_ && ts_ && (a.fromConnection || a.toConnection)) {
            try {
              const ends = resolveWireEnds(fs_, ts_, a.fromConnection, a.toConnection);
              const there = wired.get(pair);
              if (there && ((a.fromConnection && there.out !== ends.out.name) || (a.toConnection && there.inn !== ends.inn.name))) {
                kept = true;
                const asked = [a.fromConnection ? `"${ends.out.name}"` : "any output", a.toConnection ? `"${ends.inn.name}"` : "any input"].join(" → ");
                errors.push(`${tag(a)}${label}: the wire from "${a.from}" to "${a.to}" connects "${there.out}" → "${there.inn}", not ${asked} — name those connections, or write unwire "${a.from}" -> "${a.to}" to remove the wire whatever it connects`);
              }
            } catch (err) {
              errors.push(`${tag(a)}${label}: ${err.message.replace(/^wire: /, "")}`);
            }
          }
          if (!kept) {
            if (wired.has(pair)) memory -= cat.costs.wire || 0;
            wired.delete(pair);
          }
        }
        if (a.kind === "wire" && fs_ && ts_) {
          try {
            const ends = resolveWireEnds(fs_, ts_, a.fromConnection, a.toConnection);
            if (ends.assumed.length) warnings.push(`${tag(a)}${label}: uses ${ends.assumed.join(" and ")} — name the connection to choose another`);
            // Gimkit keeps one wire from a device to another; a second one replaces the first.
            const earlier = wired.get(pair);
            const now = `${ends.out.name} → ${ends.inn.name}`;
            if (earlier && earlier.ends !== now) {
              errors.push(`${tag(a)}${label}: Gimkit keeps only one wire from "${a.from}" to "${a.to}" — this one would replace ${earlier.where}(${earlier.ends}). To reach a second input, go through a Wire Repeater (wire "${a.from}" -> "Repeater", then wire "Repeater" -> "${a.to}" "<input>") or use a channel`);
            } else if (!earlier) memory += cat.costs.wire || 0;
            wired.set(pair, { ends: now, out: ends.out.name, inn: ends.inn.name, where: a.line ? `the wire on line ${a.line} ` : "the earlier wire " });
          } catch (err) {
            errors.push(`${tag(a)}${label}: ${err.message.replace(/^wire: /, "")}`);
          }
        }
      }
      if (a.kind === "blocks") {
        // Clicks open a block code from the list in the device's panel. On a device this script did not
        // place, the driver does not know what kind of device it is, so it cannot work out which
        // event "no event" means: it would take the first block code in the list.
        if (!direct && !a.event && !placed.has(String(a.name || "").toLowerCase())) {
          warnings.push(`${tag(a)}${label}: this script did not place "${a.name}", so the click driver cannot tell which of its block codes is meant — name the event: blocks "${a.name}" when "<event>" { … }  or  blocks "${a.name}" on <channel> { … }`);
        }
        let prog;
        try {
          prog = retypeProgram(parseProgram(a.ast || a.program, { lint: false }), buildTypes);
        } catch (err) {
          errors.push(`${tag(a)}blocks "${a.name}": ${err.message}`);
          continue;
        }
        const devType = via ? via.type : placed.get((a.name || "").toLowerCase())?.type;
        const spec = devType ? findDevice(devType) : null;
        raw.ast = prog; // typed AST (text-property `+` → join) is what the executor builds
        raw.propTypes = buildTypes;
        if (spec) raw.deviceType = spec.name;
        // Appended code shares the variables of the code before it: when that code is in this script,
        // what it sets counts as set; otherwise an unset read is only a warning.
        let eventOf = a.event ? JSON.stringify(a.event) : "";
        if (spec) {
          if (a.event && a.event.kind === "channel" && !spec.channelBlocks && spec.options.some((o) => o.key === "triggerWhenReceivingOnChannel") && spec.events.some((e) => e.type === "WHEN_TRIGGERED")) eventOf = "WHEN_TRIGGERED:";
          else {
            try {
              const ev = resolveBlockEvent(spec.id, a.event || null);
              eventOf = `${ev.triggerType}:${ev.triggerValue}`;
            } catch {
              /* reported below */
            }
          }
        }
        const codeKey = `${fileUnder}|${eventOf}`;
        const appended = a.clear === false;
        const lint = lintProgram(prog, { propTypes: buildTypes, device: spec ? spec.id : null, appended, known: appended ? varsOn.get(codeKey) : null });
        varsOn.set(codeKey, lint.varsSet);
        // Appending adds to what the script already put in that block code: the total has to fit.
        const before = appended ? blocksOn.get(codeKey) || 0 : 0;
        const total = before + (lint.blockEstimate || 0);
        if (appended && before && before <= BLOCK_CAP && lint.blockEstimate <= BLOCK_CAP && total > BLOCK_CAP) {
          errors.push(`${tag(a)}blocks "${a.name}": appending makes ${total} blocks (${before} from the code above plus ${lint.blockEstimate}); Gimkit allows ${BLOCK_CAP} per block code — split it across triggers`);
        }
        blocksOn.set(codeKey, total);
        // The statement's own line when the linter knows it (1 = the first line of the blocks command).
        const at = (lines, i) => (a.line && lines && Number.isInteger(lines[i]) ? `[line ${a.line + lines[i] - 1}] ` : tag(a));
        lint.errors.forEach((e, i) => errors.push(`${at(lint.errorLines, i)}blocks "${a.name}": ${e}`));
        lint.warnings.forEach((w, i) => warnings.push(`${at(lint.warningLines, i)}blocks "${a.name}": ${w}`));
        for (const p of new Set([...lint.propsRead, ...lint.propsWritten])) {
          if (!propsUsedInBlocks.has(p)) propsUsedInBlocks.set(p, `${tag(a)}blocks "${a.name}"`);
          const exact = propNamesLower.get(p.toLowerCase());
          if (exact && exact !== p) errors.push(`${tag(a)}blocks "${a.name}": property {${p}} does not match "${exact}" — Gimkit property names are case-sensitive`);
        }
        if (a.clear === false) warnings.push(`${tag(a)}blocks "${a.name}" uses append — re-running the script will duplicate these blocks`);

        if (spec) {
          const hasCode = spec.events.length > 0 || spec.channelBlocks;
          if (!hasCode) {
            errors.push(`${tag(a)}blocks "${a.name}": a ${spec.name} has no block code in Gimkit Creative — put the code on a Trigger that receives the channel instead`);
          } else {
            const receives = spec.options.some((o) => o.key === "triggerWhenReceivingOnChannel") && spec.events.some((e) => e.type === "WHEN_TRIGGERED");
            let eventKey = null;
            if (a.event && a.event.kind === "channel" && !spec.channelBlocks && receives) {
              // A Trigger's block code runs "when triggered"; `on <channel>` means "the channel that triggers it".
              // The channel it receives may come from a trigger command, from an option, or from
              // an earlier blocks … on <channel> (which makes the device receive that channel).
              const lowerName = fileUnder;
              const values = known.get(lowerName) || null;
              const trig = actions.find((x) => x.kind === "trigger" && x.channel && String(x.name || "").toLowerCase() === String(a.name || "").toLowerCase() && x.channel !== a.event.channel);
              const current = (values && values.triggerWhenReceivingOnChannel) || (trig ? trig.channel : "");
              if (current && current !== a.event.channel) {
                errors.push(`${tag(a)}blocks "${a.name}" runs on channel "${a.event.channel}" but the ${spec.name} receives "${current}" — a ${spec.name} has one block code (it runs when the ${spec.name} is triggered); use the same channel, or another ${spec.name} for "${a.event.channel}"`);
              } else if (!current) {
                known.set(lowerName, { ...(values || defaultOptions(spec)), triggerWhenReceivingOnChannel: a.event.channel });
              }
              eventKey = "WHEN_TRIGGERED:";
            } else {
              try {
                const ev = resolveBlockEvent(spec.id, a.event || null);
                eventKey = `${ev.triggerType}:${ev.triggerValue}`;
              } catch (err) {
                if (lint.setsText && !a.event) errors.push(`${tag(a)}blocks "${a.name}" sets text but has no event — add "on <channel>" so the ${spec.name} runs it when the channel fires`);
                else errors.push(`${tag(a)}blocks "${a.name}": ${err.message}`);
              }
            }
            if (eventKey) {
              const key = fileUnder;
              if (!gridsOn.has(key)) gridsOn.set(key, new Map());
              // The same event written again by this script: the new code replaces the old (append adds to it).
              const earlier = gridsOn.get(key).get(eventKey);
              if (earlier !== undefined && a.clear !== false && !single) {
                warnings.push(`${tag(a)}blocks "${a.name}" writes this device's block code for the same event again — it replaces the block code ${earlier ? `of line ${earlier}` : "written above"}, it does not add to it (one event has one block code; put the rest in the same blocks { … }, or on a second Trigger)`);
              }
              if (earlier === undefined) memory += cat.costs.codeGrid || 0;
              gridsOn.get(key).set(eventKey, a.line || 0);
              const max = cat.limits.codeGridsPerDevice || 6;
              if (gridsOn.get(key).size === max + 1) errors.push(`${tag(a)}blocks "${a.name}": this is block code number ${max + 1} on one device; Gimkit allows ${max}`);
            }
          }
        } else if (lint.setsText && !a.event) {
          warnings.push(`${tag(a)}blocks "${a.name}" sets text but has no event — add "on <channel>" so the Text device runs it when the channel fires`);
        }
      }
    }
    for (const [p, where] of propsUsedInBlocks) {
      if (!propsPlaced.has(p.toLowerCase())) warnings.push(`${where} uses property {${p}} but no "property ${p} = ..." exists in this script — Gimkit needs a Property device with exactly that name`);
    }
    for (const [p, where] of propsNamedInSettings) {
      if (!propsPlaced.has(p.toLowerCase()) && !propsUsedInBlocks.has(p)) warnings.push(`${where} names the property "${p}" but no "property ${p} = ..." exists in this script — Gimkit needs a Property device with exactly that name`);
    }

    // Channel graph: every transmitted channel should be received, and vice versa; catch case-only typos.
    const lowerKeys = (map) => new Map([...map.keys()].map((k) => [k.toLowerCase(), k]));
    const recvLower = lowerKeys(received);
    const sendLower = lowerKeys(transmitted);
    for (const [ch, wheres] of transmitted) {
      if (received.has(ch)) continue;
      const other = recvLower.get(ch.toLowerCase());
      if (other) warnings.push(`${wheres[0]} transmits "${ch}" but the receiver spells it "${other}" — Gimkit channels are case-sensitive`);
      else warnings.push(`${wheres[0]} transmits "${ch}" but nothing in this script receives it`);
    }
    for (const [ch, wheres] of received) {
      if (transmitted.has(ch)) continue;
      const other = sendLower.get(ch.toLowerCase());
      if (other) warnings.push(`${wheres[0]} receives "${ch}" but the transmitter spells it "${other}" — Gimkit channels are case-sensitive`);
      // (Block code of this script sends a channel whose name it puts together, and this name fits it.)
      else if (computedChannels.some((re) => re.test(ch))) continue;
      else warnings.push(`${wheres[0]} receives "${ch}" but nothing in this script transmits it (ok if a Lifecycle/other device fires it)`);
    }

    // Limits: property count, map memory, never-configured devices.
    const propertyCount = new Set([...propsPlaced, ...[...propTypes.keys()].map((n) => n.toLowerCase())]).size;
    const addsProperty = actions.some((a) => a.kind === "property" || (a.kind === "place" && a.deviceType === "Property"));
    if (propertyCount > PROPERTY_LIMIT * 0.8 && (!single || addsProperty)) warnings.push(`${propertyCount} Property devices — Gimkit allows ${PROPERTY_LIMIT} per map; pack several values into one property or reuse variables`);
    if (cat.maxMemory && memory > cat.maxMemory) errors.push(`This script needs about ${memory.toLocaleString("en-US")} map memory; a map has ${cat.maxMemory.toLocaleString("en-US")}${gridsOn.size ? ` (each block code costs ${cat.costs.codeGrid})` : painted.size ? ` (a floor tile costs ${cat.costs.nonCollidingTile}, a wall tile ${cat.costs.collidingTile})` : ""}`);
    else if (cat.maxMemory && memory > cat.maxMemory * 0.8) warnings.push(`This script uses about ${memory.toLocaleString("en-US")} of the map's ${cat.maxMemory.toLocaleString("en-US")} memory`);
    for (const [lower, info] of placed) {
      if (configured.has(lower) || configured.has(keyOf(lower))) continue;
      if (["Property", "Button", "Trigger", "Text"].includes(info.type)) {
        const how = { Property: `property ${info.name} = 0`, Button: `button "${info.name}" transmits <channel>`, Trigger: `trigger "${info.name}" receives <channel>`, Text: `text "${info.name}"` }[info.type];
        warnings.push(`${info.line ? `[line ${info.line}] ` : ""}${info.type} "${info.name}" is placed but never configured — add: ${how}`);
      }
    }
    if (single) warnings = warnings.filter((w) => !/was not placed by this script|nothing in this script|is placed but never configured|no "property .* exists in this script/.test(w));
    // (The types ride along unlisted, for callers that count blocks themselves; each blocks action carries them too.)
    return Object.defineProperty({ errors, warnings, memory }, "propTypes", { value: buildTypes, enumerable: false });
  }

  /**
   * Run one command given outside a script (an API verb, `gkc do`, a REPL line) with the
   * same checks a script line gets: a problem is a failed result, nothing is touched.
   */
  async runChecked(action) {
    if (!action) return null;
    if (action.kind === "layout" || this.aborted) return this.runOne(action);
    // A command for a device whose placement failed is skipped by runOne, which says why.
    if (action.kind !== "place" && this.namesOf(action).some((n) => this.failedNames.has(n))) return this.runOne(action);
    const v = await this.validate([action], { single: true });
    if (v.errors.length) return this.fail(action, v.errors.join("; "));
    for (const w of v.warnings) {
      this.warnings.push(w);
      if (this.verbose) log(`  ! ${w}`);
    }
    return this.runOne(action);
  }

  async runOne(rawAction) {
    if (this.aborted) {
      const r = { ok: false, skipped: true, action: rawAction, detail: "skipped: run aborted after earlier failure" };
      this.results.push(r);
      return r;
    }
    if (rawAction.kind === "layout") {
      const L = this.layout;
      await this.applyLayout(L, rawAction, await this.ensureViewport());
      const r = { ok: true, action: rawAction, detail: `origin (${L.originX},${L.originY}) gap ${L.gapX}x${L.gapY}` };
      this.results.push(r);
      if (this.verbose) log(`layout → ${r.detail}`);
      return r;
    }

    const direct = this.mode === "direct";
    if (!KNOWN_KINDS.has(rawAction.kind)) return this.fail(rawAction, unknownCommand(rawAction.kind));
    const a = this.resolve(rawAction);
    if (a.badPosition) return this.fail(a, `${a.kind}${a.name ? ` "${a.name}"` : ""}: ${a.badPosition}`);
    const hasPos = Number.isFinite(a.x) && Number.isFinite(a.y);
    const placeFailed = a.kind !== "place" && ((hasPos && this.failedPositions.has(this.posKey(a))) || this.namesOf(a).some((n) => this.failedNames.has(n)));
    if (placeFailed) {
      const r = { ok: false, skipped: true, action: a, detail: `skipped ${safeLabel(a)} — the device was never placed` };
      this.results.push(r);
      if (this.verbose) log(`- ${r.detail}`);
      return r;
    }
    if (!direct) {
      // What only the direct driver can do (wires, removing, terrain, the map's own options, map
      // coordinates) is refused in the click driver's own words — not as "no position".
      const problem = uiSupport(a);
      if (problem && /needs the direct driver/.test(problem)) return this.fail(a, `${safeLabel(a)}: ${problem}`);
    }
    if (this.needsPosition(a) && !hasPos) {
      return this.fail(a, `no position for ${safeLabel(a)} — add "at r#c#", "at x,y", or place it first`);
    }
    if (!direct && this.needsPosition(a) && !this.dryRun && !Layout.inSafeZone(a, await this.ensureViewport())) {
      return this.fail(a, `${safeLabel(a)} is outside the clickable map area — see validate()`);
    }
    // UI mode re-anchor check: before the first configure-phase action, confirm the first
    // device we placed is still where we placed it. If the map was panned/zoomed in
    // between, every later click would land on the wrong device.
    if (!direct && !this.dryRun && this.needsPosition(a) && a.kind !== "place" && this.anchor && !this.anchorChecked) {
      this.anchorChecked = true;
      const there = await deviceExistsAt(this.page, this.anchor.x, this.anchor.y).catch(() => false);
      if (!there) {
        this.aborted = true;
        return this.fail(a, `anchor check failed: no device at (${this.anchor.x},${this.anchor.y}) where "${this.anchor.name}" was placed — the map was panned or zoomed; reset the view and re-run (remaining actions skipped)`);
      }
      if (this.verbose) log(`  anchor ok: "${this.anchor.name}" still at (${this.anchor.x},${this.anchor.y})`);
    }
    for (const w of [...(a.warnings || []), ...(a.warning ? [a.warning] : [])]) {
      this.warnings.push(`${a.line ? `[line ${a.line}] ` : ""}${w}`);
      if (this.verbose) log(`  ! ${w}`);
    }

    // Remember named devices so later commands can reference them by name — once the command
    // has worked: a place that failed must not take a name away from the device that has it.
    const remember = () => {
      if (!hasPos || !POSITIONAL.includes(a.kind)) return;
      const pos = { x: a.x, y: a.y, ...(a.world ? { world: true } : {}) };
      // Only placing gives a name its position; a text's content counts as a name while nothing else has it.
      if (a.name && (a.kind === "place" || !this.layout.lookup(a.name))) this.layout.remember(a.name, pos, a.deviceType || a.kind);
      if (a.kind === "text" && a.text && !this.layout.lookup(a.text)) this.layout.remember(a.text, pos, "Text");
    };

    if (this.dryRun) {
      const steps = describeAction(a, { mode: this.mode });
      if (this.verbose) {
        log(`[dry-run] ${safeLabel(a)}`);
        for (const s of steps) log(`    → ${s}`);
      }
      remember();
      if (a.kind === "remove") this.forgetRemoved(a, null);
      const r = { ok: true, dryRun: true, action: a, steps };
      this.results.push(r);
      return r;
    }

    // The names the driver knows each device by, before a remove takes them away.
    const idsBefore = direct && a.kind === "remove" ? new Map(this.direct.ids) : null;

    const attempts = direct ? 1 + this.retries : RETRIED.includes(a.kind) ? 1 + this.retries : a.kind === "place" ? Math.min(2, 1 + this.retries) : 1;
    const t0 = Date.now();
    let last = null;
    let used = 0;
    for (let i = 1; i <= attempts; i += 1) {
      used = i;
      if (this.verbose) log(`${i > 1 ? `(retry ${i - 1}) ` : ""}${safeLabel(a)}`);
      last = direct ? await executeDirect(this.direct, a) : await executeAction(this.page, a);
      if (last.ok) break;
      if (this.verbose) log(`  ✗ ${last.detail || "failed"}`);
      // The direct driver's failures are exact (unknown option, no such device, refused
      // save): only a missing confirmation from the server is worth another try.
      if (direct && !last.retry) break;
      // Clicks: never repeat an append (it would add the blocks again), a placement whose
      // click already landed, or a failure that cannot change (wrong label, no block code, too many blocks).
      if (!direct && ((a.kind === "blocks" && a.clear === false) || NO_RETRY.test(String(last.detail || "")))) break;
      if (i < attempts) await new Promise((res) => setTimeout(res, direct ? 300 : 600));
    }
    // Clicks: "nothing opened at that spot" is nearly always a device that was never placed.
    if (!direct && last && !last.ok && /^no-panel$/.test(String(last.detail || "")) && Number.isFinite(a.x)) {
      const type = KIND_DEVICE[a.kind] || "device";
      last = { ...last, detail: `no-panel: nothing could be opened at (${a.x},${a.y}). The click driver only sets up a device that is already there — place it first (place ${type.toLowerCase()} at <position>), or run without --ui and the direct driver places it for you` };
    }
    const { warnings: resultWarnings, retry: _retry, ...rest } = last || {};
    for (const w of resultWarnings || []) {
      this.warnings.push(`${a.line ? `[line ${a.line}] ` : ""}${w}`);
      if (this.verbose) log(`  ! ${w}`);
    }
    const r = { ok: !!last?.ok, action: a, ...rest, ms: Date.now() - t0, attempts: used };
    this.results.push(r);
    // What this command said about a property's type counts for the commands after it (the direct
    // driver does that for its own state, which is this one).
    if (r.ok && !direct) stepPropTypes(this.propState, a);
    if (r.ok && this.verbose) log(`  ✓ ${a.kind} ok${r.detail ? ` (${r.detail})` : ""} [${r.ms < 1000 ? `${r.ms}ms` : `${(r.ms / 1000).toFixed(1)}s`}${used > 1 ? `, ${used} attempts` : ""}]`);
    // What a read found is the point of the command: show it.
    if (r.ok && Array.isArray(r.lines)) {
      if (this.printReads) console.log(r.lines.join("\n"));
      else if (this.verbose) for (const line of r.lines) log(`    ${line}`);
    }
    // The click driver finds a device by where it is, so there the spot is kept even when configuring it failed.
    if (r.ok || (!direct && a.kind !== "place")) remember();
    if (r.ok && a.kind === "remove") this.forgetRemoved(a, idsBefore ? [...idsBefore].filter(([, id]) => id === r.id).map(([name]) => name) : null);
    if (r.ok && a.kind === "place") {
      if (hasPos) this.failedPositions.delete(this.posKey(a));
      if (a.name) this.failedNames.delete(String(a.name).toLowerCase());
      if (!this.anchor) this.anchor = { x: a.x, y: a.y, name: a.name || a.deviceType };
    }
    if (!r.ok) {
      // A place that failed makes the commands for that device pointless — unless a device with
      // that name is there already (often the very reason the place failed): they still mean it.
      if (a.kind === "place" && !(a.name && (this.layout.lookup(a.name) || (await this.onMap(a.name))))) {
        const key = hasPos ? this.posKey(a) : null;
        if (key && ![...this.layout.named.values()].some((p) => this.posKey(p) === key)) this.failedPositions.add(key);
        if (a.name) this.failedNames.add(String(a.name).toLowerCase());
      }
      if (this.stopOnFail) this.aborted = true;
    }
    return r;
  }

  /** The device names a command uses, in lower case. */
  namesOf(a) {
    return [a.name, a.from, a.to].filter(Boolean).map((n) => String(n).toLowerCase());
  }

  /** Is a device with this name on the map right now? (Only the direct driver can look.) */
  async onMap(name) {
    if (!this.direct || !name) return false;
    try {
      const want = String(name).trim().toLowerCase();
      return (await this.editor.devices()).some((d) => String(d.name || "").trim().toLowerCase() === want);
    } catch {
      return false;
    }
  }

  /**
   * A device was removed: forget its names, so that a later command which still uses one
   * fails by name instead of landing on whatever stands on the old spot by then.
   * `names` are the names the driver knew the removed device by (null when it cannot say).
   */
  forgetRemoved(a, names) {
    const gone = new Set(names || []);
    if (a.name) gone.add(String(a.name).toLowerCase());
    // Removed by position only: the names remembered for exactly that spot.
    if (!a.name && !names && Number.isFinite(a.x) && Number.isFinite(a.y)) {
      for (const [name, p] of this.layout.named) if (this.posKey(p) === this.posKey(a)) gone.add(name);
    }
    for (const name of gone) this.layout.forget(name);
  }

  fail(a, detail) {
    const r = { ok: false, action: a, detail };
    this.results.push(r);
    log(`✗ ${detail}`);
    if (this.stopOnFail) this.aborted = true;
    return r;
  }

  /**
   * Validate, then run. Validation errors abort before anything changes unless
   * `force` is set; warnings are recorded in the report (errors when strict).
   */
  async run(actions, opts) {
    const { validate = true, force = false, save = true } = opts || {};
    if (validate) {
      const v = await this.validate(actions);
      const blocking = this.strict ? [...v.errors, ...v.warnings] : v.errors;
      for (const w of v.warnings) this.warnings.push(w);
      if (this.verbose) {
        for (const e of v.errors) log(`✗ validate: ${e}`);
        for (const w of v.warnings) log(`! validate: ${w}`);
      }
      if (blocking.length && !force) {
        for (const e of blocking) this.results.push({ ok: false, action: { kind: "validate" }, detail: e });
        log(`Validation failed with ${blocking.length} problem(s) — nothing was executed. Fix them or run with force.`);
        return this.report();
      }
      // The run goes ahead. (Each blocks action now carries the types the check found for it:
      // the map's own properties and everything the script says, wherever in the script.)
    }
    const live = !this.dryRun;
    const sentBefore = this.editor ? this.editor.sent : 0; // messages sent so far: a run that sends nothing needs no save
    // One camera for the whole run: panning the map mid-run must not shift later devices.
    if (live && this.direct) await this.direct.freezeCamera();
    try {
      for (const a of actions) {
        const r = await this.runOne(a);
        // The click driver needs a beat between actions that touched the page.
        if (live && this.mode === "ui" && this.page && !this.aborted && Number.isFinite(r?.ms)) await this.page.waitForTimeout(350);
      }
    } catch (err) {
      // The browser or tab went away mid-run: record it, keep what was done.
      this.results.push({ ok: false, action: { kind: "run" }, detail: `run stopped: ${err.message}` });
      this.aborted = true;
    } finally {
      if (this.direct) this.direct.unfreezeCamera();
    }
    // Gimkit keeps a change only once the map is saved (docs/PROTOCOL.md section 9): save what
    // this run did now, instead of counting on the session being closed properly later.
    // (this.editor.unsaved: an earlier run on this editor built something and could not save it.)
    this.saved = null; // true: saved now; false: it should have been and was not; null: there was nothing to save
    const changed = this.editor && this.editor.sent > sentBefore && this.results.some((r) => r.ok && CHANGES_MAP.has(r.action?.kind));
    if (live && this.save && save !== false && this.direct && !this.rehearsal && (changed || this.editor.unsaved)) {
      // Only a map that is being edited is saved: not while a game runs on it (as leaving the
      // editor does it), and not without a connection.
      const s = await this.editor.status().catch(() => null);
      const why = s && typeof s.phase === "string" && s.phase !== "preGame" ? `a game is running on it ("${s.phase}")` : s && (s.connection === "lost" || s.connection === "reconnecting" || s.offline === true) ? "the editor has no connection to Gimkit" : null;
      this.saved = why ? false : await this.editor.save().then(() => true, () => false);
      // (Nothing confirms a save: when the connection is gone right after it, count it as not saved.)
      let after = null;
      if (this.saved) {
        const s2 = await this.editor.status().catch(() => null);
        if (s2 && (s2.connection === "lost" || s2.connection === "reconnecting" || s2.offline === true)) {
          this.saved = false;
          after = "the connection to Gimkit was lost as the save was sent";
        }
      }
      this.editor.unsaved = !this.saved;
      if (!this.saved) {
        const w = `The map was built but NOT saved${why || after ? ` — ${why || after}` : " — the save could not be sent"}. Save it before leaving the editor: run "gkc save", or press Build again in the build menu`;
        this.warnings.push(w);
        if (this.verbose) log(`  ! ${w}`);
      }
    }
    return this.report();
  }

  /** Run a `.gkc` script string. */
  async runScript(src, opts) {
    return this.run(parseScript(src), opts);
  }

  report() {
    const okCount = this.results.filter((r) => r.ok).length;
    const failed = this.results.filter((r) => !r.ok && !r.skipped);
    const skipped = this.results.filter((r) => r.skipped);
    const timed = this.results.filter((r) => Number.isFinite(r.ms));
    const byKind = {};
    for (const r of timed) {
      const k = r.action?.kind || "?";
      byKind[k] = byKind[k] || { count: 0, ms: 0, retried: 0 };
      byKind[k].count += 1;
      byKind[k].ms += r.ms;
      if (r.attempts > 1) byKind[k].retried += 1;
    }
    const what = this.dryRun ? "Dry-run" : this.rehearsal ? "Rehearsal" : "Run";
    const report = {
      at: new Date().toISOString(),
      mode: this.mode,
      dryRun: this.dryRun,
      ...(this.rehearsal ? { rehearsal: true } : {}),
      total: this.results.length,
      ok: okCount,
      skipped: skipped.length,
      failed: failed.map((r) => ({ action: safeLabel(r.action), detail: r.detail || null })),
      warnings: [...new Set(this.warnings)],
      ...(this.saved === true || this.saved === false ? { saved: this.saved } : {}),
      devices: [...this.layout.named.entries()].map(([name, p]) => ({ name: this.layout.spelling(name), ...p, ...(this.direct && this.direct.ids.has(name) ? { id: this.direct.ids.get(name) } : {}) })),
      results: this.results.map((r) => ({ ok: r.ok, skipped: !!r.skipped, action: safeLabel(r.action), detail: r.detail ?? null, ...(Array.isArray(r.lines) ? { shows: r.lines } : {}), ...(Number.isFinite(r.ms) ? { ms: r.ms, attempts: r.attempts } : {}) })),
      ...(timed.length
        ? {
            timing: {
              totalMs: timed.reduce((s, r) => s + r.ms, 0),
              retried: timed.filter((r) => r.attempts > 1).length,
              byKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { count: v.count, avgMs: Math.round(v.ms / v.count), retried: v.retried }])),
              slowest: [...timed].sort((a, b) => b.ms - a.ms).slice(0, 5).map((r) => ({ action: safeLabel(r.action), ms: r.ms, attempts: r.attempts })),
            },
          }
        : {}),
    };
    try {
      // Only a real run replaces run-report.json; plans and rehearsals get their own file.
      fs.mkdirSync(CONFIG.outputDir, { recursive: true });
      fs.writeFileSync(path.join(CONFIG.outputDir, this.dryRun || this.rehearsal ? "plan-report.json" : "run-report.json"), JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
    }
    const ms = report.timing ? report.timing.totalMs : 0;
    const took = report.timing ? ` in ${ms < 10000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 1000).toFixed(0)}s`}${report.timing.retried ? `, ${report.timing.retried} retried` : ""}` : "";
    log(
      `=== ${what} summary: ${okCount}/${this.results.length} ok${failed.length ? `, ${failed.length} failed` : ""}${skipped.length ? `, ${skipped.length} skipped` : ""}${report.warnings.length ? `, ${report.warnings.length} warning(s)` : ""}${took} ===`,
    );
    for (const f of report.failed) log(`  ✗ ${f.action && f.action !== "validate" && f.action !== "run" ? `${f.action}: ` : ""}${f.detail || "failed"}`);
    return report;
  }
}
