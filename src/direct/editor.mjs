/**
 * Direct driver: edits a Gimkit Creative map by sending the same messages the editor
 * UI sends to its map room, then confirming each change in the editor's own world state.
 *
 * No clicking, no panels, no waiting on animations: placing a device is one message and
 * one confirmation (tens of milliseconds instead of seconds), and what gets saved is
 * exactly what was asked for — every option by its real key, block code as the exact
 * JSON the block editor would save.
 *
 * The protocol (docs/PROTOCOL.md), as observed from the live editor:
 *   PLACE_DEVICE { id, deviceTypeId, options: JSON string, x, y, depth?, layerId?, name?, hooks? }
 *       a new id places a device; an existing id replaces its options / position / name
 *   REMOVE_DEVICE { id }
 *   CREATE_CODE_GRID { deviceId, triggerType, triggerValue }   (server assigns the grid id)
 *   JOIN_CODE_GRID / SET_CODE_GRID_JSON { deviceId, gridId, json } / LEAVE_CODE_GRID
 *       the server only accepts SET from the client that joined (the grid's owner)
 *   DELETE_CODE_GRID { deviceId, gridId }
 *   PLACE_WIRE { startDevice, endDevice, startConnection, endConnection } / REMOVE_WIRE { id }
 *   START_GAME { ownerAsSpectator, modeType } / END_GAME / RESTORE_MAP_EARLIER
 *
 * A "bridge" supplies the page side: PageBridge for a real editor, FakeBridge
 * (src/direct/fake.mjs) for tests and offline rehearsal.
 */
import { requireDevice, findDevice, defaultOptions, requireOption, findOptions, coerceOptionValue, optionHidden, deviceMemory, deviceMax, findEvent, defaultEvent, findWire, findTerrain, loadCatalog, deviceBlocked, setAccountRoleLevel } from "../catalog.mjs";
import { PageBridge } from "./page-api.mjs";

const ID_ALPHABET = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

/** A device id in the editor's own format (nanoid, 21 characters). */
export function newDeviceId(random = Math.random) {
  let id = "";
  for (let i = 0; i < 21; i += 1) id += ID_ALPHABET[Math.floor(random() * 64) & 63];
  return id;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Measured live: when a PLACE_DEVICE carries an option key the device type does not have, the
 * server drops the whole message — nothing is stored and nothing is said. So say it here.
 */
function checkOptionKeys(device, options) {
  const known = new Set(device.options.map((o) => o.key));
  const unknown = Object.keys(options || {}).filter((k) => !known.has(k));
  if (!unknown.length) {
    // Measured live: Gimkit moves a number outside an option's limits to the nearest limit
    // without a word, so the value asked for would never be confirmed. (A catalog default
    // below its own minimum — a Ball Capture Zone's 200 — is Gimkit's own and is let through.)
    for (const o of device.options) {
      const v = (options || {})[o.key];
      if (o.type !== "numberInput" || typeof v !== "number" || !Number.isFinite(v) || v === o.default) continue;
      if (o.min !== undefined && v < o.min) throw new DirectError(`${device.name} option "${o.label}": ${v} is below the minimum ${o.min}`);
      if (o.max !== undefined && v > o.max) throw new DirectError(`${device.name} option "${o.label}": ${v} is above the maximum ${o.max}`);
    }
    return;
  }
  const near = unknown.map((k) => {
    const hit = device.options.find((o) => o.label.toLowerCase() === k.toLowerCase() || o.key.toLowerCase() === k.toLowerCase());
    return hit ? `"${k}" (the stored key is "${hit.key}")` : `"${k}"`;
  });
  throw new DirectError(`${device.name} has no option key ${near.join(", ")} — Gimkit refuses a device with an option it does not know. Use resolveOptions() to turn labels into keys ("gkc device ${device.name.toLowerCase()}" lists them)`);
}

/** After "Restore map": how long without world updates counts as settled, and the longest to wait for them. */
const RESTORE_QUIET_MS = 400;
const RESTORE_WAIT_MS = 6000;

/** A terrain tile is 64 world pixels square; tile (x, y) covers pixels x*64 … x*64+63. */
export const TILE_SIZE = 64;
export const TERRAIN_LAYERS = { min: 1, max: 5, default: 3 };
const TERRAIN_FILL_LIMIT = 4000;
function checkLayer(layer) {
  if (!Number.isInteger(layer) || layer < TERRAIN_LAYERS.min || layer > TERRAIN_LAYERS.max) throw new DirectError(`Terrain layer ${layer} does not exist — layers are ${TERRAIN_LAYERS.min} (bottom) to ${TERRAIN_LAYERS.max} (top)`);
}

/**
 * Option types whose value is taken exactly as the script wrote it: a text option wants the
 * words (Yes stays "Yes", 007 stays "007"), and a colour written as six digits (001122) must
 * not be read as the number 1122.
 */
export const LITERAL_OPTION_TYPES = new Set(["textInput", "color"]);

/**
 * The order to resolve a set of option names in: 0 … n-1, with the names that several options
 * share moved to the end. A Property has three options labelled "Default Value" (one per
 * Property Type) and the one that is meant is the one the editor shows — which depends on a
 * "Property Type" given in the same set, wherever it was written.
 */
export function optionOrder(device, names) {
  const shared = names.map((name) => {
    const hits = findOptions(device, name);
    return hits.length > 1 && !hits[0].ambiguous;
  });
  const order = names.map((_, i) => i);
  return [...order.filter((i) => !shared[i]), ...order.filter((i) => shared[i])];
}

/** Order-independent comparison of two JSON-ish values (undefined keys are ignored, as JSON drops them). */
export function sameJson(a, b) {
  // The server stores numbers it rounded to a step as plain floating point (0.6 comes back as
  // 0.6000000000000001), so numbers match when they agree to about twelve digits.
  if (typeof a === "number" && typeof b === "number") return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameJson(a[k], b[k]));
}

/**
 * Which connections a wire uses. A side the script does not name takes the device's
 * first connection of that direction — the editor lists the main one first ("Button
 * pressed", "Trigger") — and `assumed` says so, so callers can mention it.
 */
/**
 * A Wire Repeater is "a node to connect wires to/from": measured live (2026-12-25), a wire
 * that starts or ends at one carries NO connection id on that side, and a pulse passes
 * straight through it (Button → Repeater → Repeater → Text ran the Text's block code).
 */
export const isWireRepeater = (device) => !!device && device.id === "wireRepeater";
/** The repeater's side of a wire: no id to send, and a word for messages. */
const REPEATER_END = Object.freeze({ id: undefined, name: "Wire Repeater", repeater: true });

export function resolveWireEnds(fromDevice, toDevice, fromConnection = null, toConnection = null) {
  const list = (d, dir) => (d.wires[dir].length ? d.wires[dir].map((c) => `"${c.name}" (${c.id})`).join(", ") : "none");
  const given = (q) => q !== null && q !== undefined && q !== "";
  const pick = (device, dir, query) => {
    if (isWireRepeater(device)) {
      if (given(query)) {
        throw new DirectError(`wire: a Wire Repeater has no named ${dir === "out" ? "outputs" : "inputs"} — leave "${query}" out (a wire simply starts or ends at the repeater)`);
      }
      return REPEATER_END;
    }
    const all = device.wires[dir];
    if (query === null || query === undefined || query === "") return all[0] || null;
    return findWire(device, dir, query);
  };
  const out = pick(fromDevice, "out", fromConnection);
  const inn = pick(toDevice, "in", toConnection);
  if (!out) {
    throw new DirectError(
      fromDevice.wires.out.length
        ? `wire: ${fromDevice.name} has no output "${fromConnection}" — its outputs: ${list(fromDevice, "out")}`
        : `wire: a ${fromDevice.name} cannot start a wire (it has no outputs)`,
    );
  }
  if (!inn) {
    throw new DirectError(
      toDevice.wires.in.length
        ? `wire: ${toDevice.name} has no input "${toConnection}" — its inputs: ${list(toDevice, "in")}`
        : `wire: a ${toDevice.name} cannot receive a wire (it has no inputs)`,
    );
  }
  const assumed = [];
  if (!fromConnection && fromDevice.wires.out.length > 1) assumed.push(`${fromDevice.name} output "${out.name}"`);
  if (!toConnection && toDevice.wires.in.length > 1) assumed.push(`${toDevice.name} input "${inn.name}"`);
  return { out, inn, assumed };
}

/** What to say when Gimkit has closed the editing server behind an open map page. */
export const LOST_CONNECTION = "The map page lost its connection to Gimkit (an editing server closes after a few hours) — reload the page; the next gkc run does that for you";

export class DirectError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = "DirectError";
    Object.assign(this, detail);
  }
}

/**
 * Which block code a script means: { triggerType, triggerValue, label }.
 *   event null                         → the device's only own event
 *   { kind: "channel", channel }       → "when receiving on channel" (devices that allow it)
 *   { kind: "triggered" }              → WHEN_TRIGGERED
 *   { kind: "wire" }                   → on wire pulse
 *   { kind: "custom", label }          → an event by its name
 */
export function resolveBlockEvent(deviceType, event) {
  const device = requireDevice(deviceType);
  if (!device.events.length && !device.channelBlocks) throw new DirectError(`${device.name} devices have no block code`);
  if (event && event.kind === "channel") {
    if (!device.channelBlocks) {
      throw new DirectError(`${device.name} block code cannot run "on a channel" — its events are: ${device.events.map((e) => `"${e.name}"`).join(", ")}`);
    }
    const channel = String(event.channel || "").trim();
    if (!channel) throw new DirectError("A channel block code needs a channel name");
    return { triggerType: "channel_radio", triggerValue: channel, label: `on channel "${channel}"` };
  }
  let ev = null;
  if (!event) ev = defaultEvent(device);
  else if (event.kind === "triggered") ev = findEvent(device, "WHEN_TRIGGERED");
  else if (event.kind === "wire") ev = findEvent(device, "wire");
  else ev = findEvent(device, event.label || event.type || "");
  if (!ev) {
    const choices = [...device.events.map((e) => `when "${e.name.replace(/\.\.\.$/, "")}"`), ...(device.channelBlocks ? ["on <channel>"] : [])];
    throw new DirectError(
      event
        ? `${device.name} has no block event ${JSON.stringify(event.label || event.kind)} — it has: ${choices.join(", ")}`
        : `${device.name} block code needs an event — one of: ${choices.join(", ")}`,
    );
  }
  return { triggerType: ev.type, triggerValue: "", label: ev.name.replace(/\.\.\.$/, "") };
}

export class DirectEditor {
  /**
   * @param {{ call: (method: string, ...args: any[]) => Promise<any> }} bridge
   * @param {object} [opts]
   * @param {number} [opts.timeoutMs]  how long to wait for the server to confirm a change
   * @param {number} [opts.pollMs]     how often to look
   * @param {(msg: string) => void} [opts.log]
   */
  constructor(bridge, { timeoutMs = 6000, pollMs = 30, log = null, random = Math.random } = {}) {
    this.bridge = bridge;
    this.timeoutMs = timeoutMs;
    this.pollMs = pollMs;
    this.log = log || (() => {});
    this.random = random;
    this.sent = 0;
  }

  static forPage(page, opts) {
    return new DirectEditor(new PageBridge(page), opts);
  }

  // ---------------------------------------------------------------- reading
  status() {
    return this.bridge.call("status");
  }
  camera() {
    return this.bridge.call("camera");
  }
  devices() {
    return this.bridge.call("devices");
  }
  device(id) {
    return this.bridge.call("device", id);
  }
  grids(deviceId) {
    return this.bridge.call("grids", deviceId);
  }
  wires() {
    return this.bridge.call("wires");
  }
  /**
   * Wires the editor page shows that the server no longer has. The page has a flaw: a wire
   * the server removed can come back into the page's own list when a device is placed
   * later. wires() leaves them out; this lists them.
   */
  async ghostWires() {
    return (await this.bridge.call("wires", { ghosts: true })).filter((w) => w.ghost);
  }
  /** Have the editor page fetch the whole map from the server again. Drops ghost wires. */
  async resync() {
    const ok = await this.bridge.call("resync");
    if (!ok) throw new DirectError("The editor did not answer a request for the map's current state within 10 s");
    return true;
  }
  states(deviceId) {
    return this.bridge.call("states", deviceId);
  }
  mapOptions() {
    return this.bridge.call("mapOptions");
  }
  catalogRaw() {
    return this.bridge.call("catalogRaw");
  }

  async send(type, payload) {
    this.sent += 1;
    return this.bridge.call("send", type, payload);
  }

  /** Server notices received since the last call (e.g. why a change was refused). */
  async notices() {
    try {
      return (await this.bridge.call("notices")) || [];
    } catch {
      return [];
    }
  }

  /** Poll `check` until it returns something truthy. Throws a DirectError naming `what` on timeout. */
  async waitFor(check, what, timeoutMs = this.timeoutMs) {
    const t0 = Date.now();
    for (;;) {
      const r = await check();
      if (r) return r;
      if (Date.now() - t0 >= timeoutMs) {
        const now = await this.status().catch(() => null);
        if (now && now.connection === "lost") throw new DirectError(`${what}: ${LOST_CONNECTION}`);
        const notices = await this.notices();
        const said = notices
          .map((n) => {
            const m = n.message || {};
            return [m.title, m.description, m.message, typeof m === "string" ? m : null].filter(Boolean).join(": ");
          })
          .filter(Boolean);
        throw new DirectError(`${what}: the editor did not confirm it within ${timeoutMs} ms${said.length ? ` — Gimkit said: ${said.join(" | ")}` : ""}`, { notices, timedOut: true });
      }
      await sleep(this.pollMs);
    }
  }

  /** Wait until the editor is connected and its world is loaded. */
  async ready(timeoutMs = 30000) {
    return this.waitFor(
      async () => {
        let s;
        try {
          s = await this.status();
        } catch {
          return null;
        }
        return s && s.ready ? s : null;
      },
      "waiting for the Gimkit Creative editor (open a map in the browser)",
      timeoutMs,
    );
  }

  /** Throws unless the map can be edited right now. */
  async requireEditable() {
    const s = await this.status();
    if (!s.ready) throw new DirectError(`The editor is not ready (${s.reason || "still loading"})`);
    if (s.phase && s.phase !== "preGame") throw new DirectError(`The map is in "${s.phase}" mode — end the game (and restore the map) before editing`);
    if (s.connection === "lost") throw new DirectError(LOST_CONNECTION);
    if (s.offline) throw new DirectError(s.connection === "reconnecting" ? "The editor is reconnecting to Gimkit — try again in a moment" : "The editor is offline");
    if (Number.isFinite(s.roleLevel)) setAccountRoleLevel(s.roleLevel);
    return s;
  }

  // ---------------------------------------------------------------- options
  /**
   * Resolve script-level option names/values to stored keys/values.
   *   resolveOptions("Trigger", { "Trigger Delay": 2, "Visible In-Game": "No" }, currentOptions)
   * `literal` optionally maps the same names to the text exactly as the script wrote it.
   * Returns { values: { key: value }, warnings: [] }. Throws on unknown options or bad values.
   */
  resolveOptions(deviceType, changes, current = {}, literal = null) {
    const device = requireDevice(deviceType);
    const entries = Object.entries(changes || {});
    const found = {}; // key → value, as they are resolved
    const resolved = new Array(entries.length);
    // Names that several options share are resolved last, against everything else in this set.
    for (const i of optionOrder(device, entries.map(([name]) => name))) {
      const [name, raw] = entries[i];
      const option = requireOption(device, name, { ...current, ...found });
      // A script value like Yes, 007 or 001122 was read as true / 7 / 1122; a text or colour option wants it as written.
      const asWritten = LITERAL_OPTION_TYPES.has(option.type) && literal && typeof literal[name] === "string" ? literal[name] : raw;
      found[option.key] = coerceOptionValue(device, option, asWritten);
      resolved[i] = option.key;
    }
    // Hand them back in the order they were written.
    const values = {};
    for (const key of resolved) values[key] = found[key];
    const warnings = [];
    // (With the values the device starts with: a new device has those, whatever `current` lists.)
    const merged = { ...defaultOptions(device), ...current, ...values };
    for (const key of Object.keys(values)) {
      const option = device.options.find((o) => o.key === key);
      if (option && optionHidden(option, merged)) warnings.push(`${device.name} option "${option.label}" is hidden with the device's other settings, so it has no effect`);
    }
    return { values, warnings };
  }

  // ---------------------------------------------------------------- devices
  /**
   * Place a new device. `options` are stored keys → values (use resolveOptions for labels).
   * Returns the device as the editor now holds it.
   */
  async placeDevice(deviceType, { x, y, name = "", options = {}, id = null } = {}) {
    const device = requireDevice(deviceType);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new DirectError(`${device.name}: needs a position`);
    const status = await this.requireEditable();
    const existing = await this.devices();
    // The same id again: an earlier try of this placement reached the server after all (it treats
    // PLACE_DEVICE with a known id as an update, so the id is reused on a retry). That device is this one.
    const landed = id ? existing.find((d) => d.id === id) : null;
    if (landed) {
      if (landed.type !== device.id) throw new DirectError(`${device.name}: the id ${id} already belongs to a ${(findDevice(landed.type) || { name: landed.type }).name} on the map`);
      return landed;
    }
    const sameType = existing.filter((d) => d.type === device.id).length;
    const max = deviceMax(device);
    if (sameType >= max) throw new DirectError(`${device.name}: the map already has ${sameType}, and Gimkit allows ${max}`);
    const cost = sameType ? deviceMemory(device).next : deviceMemory(device).first;
    if (status.memory && status.memory.max != null && status.memory.used + cost > status.memory.max) {
      throw new DirectError(`${device.name}: not enough map memory (${status.memory.used} used + ${cost} needed > ${status.memory.max})`);
    }
    const blocked = deviceBlocked(device, { mapStyle: status.mapStyle });
    if (blocked) throw new DirectError(blocked);
    if (device.id === "prop" && !options.propId) throw new DirectError('A Prop needs to know which prop: place prop "Name" at <position> { Prop = <prop name> } ("gkc props <words>" searches them)');
    if (status.world && (x < 0 || y < 0 || x > status.world.width * 64 || y > status.world.height * 64)) {
      throw new DirectError(`${device.name}: position (${x}, ${y}) is outside the map`);
    }
    checkOptionKeys(device, options);
    const deviceId = id || newDeviceId(this.random);
    const full = { ...defaultOptions(device), ...options };
    for (const k of Object.keys(full)) if (full[k] === undefined) delete full[k];
    await this.notices(); // drop stale notices so a timeout reports only what this change caused
    await this.send("PLACE_DEVICE", { id: deviceId, deviceTypeId: device.id, options: JSON.stringify(full), x: Math.round(x), y: Math.round(y), ...(name ? { name: String(name) } : {}) });
    const placed = await this.waitFor(() => this.device(deviceId), `placing ${device.name}${name ? ` "${name}"` : ""}`);
    this.log(`placed ${device.name}${name ? ` "${name}"` : ""} at (${Math.round(x)}, ${Math.round(y)}) → ${deviceId}`);
    return placed;
  }

  /**
   * Change an existing device: any of options (stored keys; undefined removes a key),
   * x / y, name. Everything else is re-sent unchanged, as the editor does.
   */
  async updateDevice(id, { options = null, x = undefined, y = undefined, name = undefined } = {}) {
    const cur = await this.device(id);
    if (!cur) throw new DirectError(`No device with id ${id} on the map`);
    const spec = findDevice(cur.type);
    if (spec && options) checkOptionKeys(spec, options);
    const nextOptions = { ...cur.options, ...(options || {}) };
    for (const k of Object.keys(nextOptions)) if (nextOptions[k] === undefined) delete nextOptions[k];
    const next = {
      x: Math.round(x ?? cur.x),
      y: Math.round(y ?? cur.y),
      name: name === undefined ? cur.name || "" : String(name),
    };
    if (sameJson(nextOptions, cur.options) && next.x === Math.round(cur.x) && next.y === Math.round(cur.y) && next.name === (cur.name || "")) return { device: cur, changed: false };
    await this.requireEditable();
    await this.notices();
    const payload = { id, deviceTypeId: cur.type, options: JSON.stringify(nextOptions), x: next.x, y: next.y, depth: cur.depth, layerId: cur.layerId, name: next.name || undefined, hooks: cur.hooks };
    for (const k of Object.keys(payload)) if (payload[k] === undefined || payload[k] === null) delete payload[k];
    await this.send("PLACE_DEVICE", payload);
    const device = await this.waitFor(async () => {
      const d = await this.device(id);
      return d && sameJson(d.options, nextOptions) && Math.round(d.x) === next.x && Math.round(d.y) === next.y && (d.name || "") === next.name ? d : null;
    }, `updating ${(findDevice(cur.type) || { name: cur.type }).name}${cur.name ? ` "${cur.name}"` : ""}`);
    return { device, changed: true };
  }

  /** Set options by label or key with script values ("Yes", 5, "#ff0000"); validates against the catalog. */
  async setOptions(id, changes) {
    const cur = await this.device(id);
    if (!cur) throw new DirectError(`No device with id ${id} on the map`);
    const { values, warnings } = this.resolveOptions(cur.type, changes, cur.options);
    const r = await this.updateDevice(id, { options: values });
    return { ...r, values, warnings };
  }

  async removeDevice(id) {
    if (!(await this.device(id))) return { removed: false };
    await this.requireEditable();
    // The server removes the device's block codes and wires with it.
    const attached = (await this.wires()).filter((w) => w.startDevice === id || w.endDevice === id);
    await this.send("REMOVE_DEVICE", { id });
    await this.waitFor(async () => !(await this.device(id)), `removing device ${id}`);
    return { removed: true, wiresRemoved: attached.length };
  }

  /** The Map Options singleton (created on first use, like the editor's Map Options panel does). */
  async mapOptionsDevice({ id = null } = {}) {
    const found = (await this.devices()).find((d) => d.type === "mapOptions");
    if (found) return found;
    await this.requireEditable();
    id = id || newDeviceId(this.random);
    await this.send("PLACE_DEVICE", { id, deviceTypeId: "mapOptions", x: 0, y: 0, name: "", options: JSON.stringify({}) });
    return this.waitFor(() => this.device(id), "creating the Map Options device");
  }

  // ---------------------------------------------------------------- block code
  /** See resolveBlockEvent. */
  resolveEvent(deviceType, event) {
    return resolveBlockEvent(deviceType, event);
  }

  /** Find the device's block code for an event, creating it if needed. */
  async ensureCodeGrid(deviceId, { triggerType, triggerValue = "" }, what = "block code") {
    const find = async () => (await this.grids(deviceId)).find((g) => g.triggerType === triggerType && (g.triggerValue || "") === (triggerValue || ""));
    const existing = await find();
    if (existing) return { grid: existing, created: false };
    const status = await this.requireEditable();
    const cat = loadCatalog();
    const all = await this.grids(deviceId);
    const maxGrids = cat.limits.codeGridsPerDevice || 6;
    if (all.length >= maxGrids) throw new DirectError(`${what}: the device already has ${all.length} block codes, and Gimkit allows ${maxGrids}`);
    const cost = cat.costs.codeGrid || 0;
    if (status.memory && status.memory.max != null && status.memory.used + cost > status.memory.max) {
      throw new DirectError(`${what}: not enough map memory for another block code (${status.memory.used} used + ${cost} needed > ${status.memory.max})`);
    }
    await this.notices();
    await this.send("CREATE_CODE_GRID", { deviceId, triggerType, triggerValue: triggerValue || "" });
    const grid = await this.waitFor(find, `creating ${what}`);
    return { grid, created: true };
  }

  /**
   * Save block code JSON into a grid: JOIN (become its owner) → SET → LEAVE, confirming
   * the server stored exactly this JSON. A save the server refuses (a block plugged into
   * an input of the wrong type, or the grid is open in someone else's editor) throws.
   */
  async setCodeGrid(deviceId, gridId, json, what = "block code") {
    const read = async () => (await this.grids(deviceId)).find((g) => g.gridId === gridId);
    const before = await read();
    if (!before) throw new DirectError(`${what}: block code ${gridId} does not exist`);
    if (before.json === json) return { changed: false, grid: before };
    const status = await this.requireEditable();
    if (before.owner && before.owner !== status.authId) throw new DirectError(`${what}: it is open in another editor right now (close the block editor there first)`);
    await this.notices();
    await this.send("JOIN_CODE_GRID", { deviceId, gridId });
    try {
      // The server only takes SET from the grid's owner; wait until it says that is us.
      await this.waitFor(
        async () => {
          const g = await read();
          return g && g.owner === status.authId;
        },
        `${what}: opening it for editing`,
        Math.min(this.timeoutMs, 3000),
      ).catch((e) => {
        if (!e.timedOut) throw e;
      });
      await this.send("SET_CODE_GRID_JSON", { json, deviceId, gridId });
      const grid = await this.waitFor(async () => {
        const g = await read();
        return g && g.json === json ? g : null;
      }, `${what}: saving (Gimkit refuses block code it cannot load, e.g. a value plugged into the wrong kind of input)`);
      return { changed: true, grid };
    } finally {
      await this.send("LEAVE_CODE_GRID", { deviceId, gridId }).catch(() => {});
      // Give the server a moment to release it, so the next edit (ours or a person's) is not refused.
      await this.waitFor(async () => !((await read()) || {}).owner, "closing block code", 1500).catch(() => {});
    }
  }

  async deleteCodeGrid(deviceId, gridId) {
    const find = async () => (await this.grids(deviceId)).find((g) => g.gridId === gridId);
    if (!(await find())) return { removed: false };
    await this.requireEditable();
    await this.send("DELETE_CODE_GRID", { deviceId, gridId });
    await this.waitFor(async () => !(await find()), "deleting block code");
    return { removed: true };
  }

  // ---------------------------------------------------------------- wires
  /**
   * Connect two devices with a wire. Connections are named as in the editor's wire menu
   * ("Button pressed" → "Trigger"), or by id; a device with a single connection needs none.
   */
  async placeWire({ from, to, fromConnection = null, toConnection = null }) {
    const a = await this.device(from);
    const b = await this.device(to);
    if (!a || !b) throw new DirectError("wire: both devices must exist");
    const da = requireDevice(a.type);
    const db = requireDevice(b.type);
    const { out, inn } = resolveWireEnds(da, db, fromConnection, toConnection);
    // Measured live: Gimkit keeps ONE wire from a device to another (the wire's id is
    // "<start id>-<end id>"). Sending a second one with other connections replaces the first.
    // (A Wire Repeater's side has no connection id: undefined, or null as some pages report it.)
    const same = (w) => w.startDevice === from && w.endDevice === to && (w.startConnection ?? undefined) === out.id && (w.endConnection ?? undefined) === inn.id;
    const before = (await this.wires()).find((w) => w.startDevice === from && w.endDevice === to);
    if (before && same(before)) return { wire: before, created: false, replaced: null };
    const status = await this.requireEditable();
    // A new wire costs memory; one that replaces the wire between the same two devices costs nothing more.
    const cost = before ? 0 : loadCatalog().costs.wire || 0;
    if (status.memory && status.memory.max != null && status.memory.used + cost > status.memory.max) {
      throw new DirectError(`wire: not enough map memory for a wire from the ${da.name} to the ${db.name} (${status.memory.used} used + ${cost} needed > ${status.memory.max})`);
    }
    await this.notices();
    await this.send("PLACE_WIRE", { startDevice: from, endDevice: to, startConnection: out.id, endConnection: inn.id });
    const wire = await this.waitFor(async () => (await this.wires()).find(same), `wiring ${da.name} → ${db.name}`);
    const name = (list, id) => (id === undefined || id === null ? "Wire Repeater" : (list.find((c) => c.id === id) || { name: id }).name);
    return {
      wire,
      created: !before,
      replaced: before ? { out: name(da.wires.out, before.startConnection), in: name(db.wires.in, before.endConnection) } : null,
    };
  }

  async removeWire(id) {
    const has = async () => (await this.wires()).some((w) => w.id === id);
    if (!(await has())) return { removed: false };
    await this.requireEditable();
    await this.send("REMOVE_WIRE", { id });
    await this.waitFor(async () => !(await has()), "removing wire");
    return { removed: true };
  }

  // ---------------------------------------------------------------- map & game
  /** Save the map now. Gimkit keeps a change only once the map is saved (docs/PROTOCOL.md section 9). */
  async save() {
    await this.send("SAVE", {});
    return { ok: true };
  }

  /**
   * Save, then tell the editing server this tab is leaving for good, so it stops at once.
   * A session that is merely abandoned (the tab navigates away or is closed) keeps running
   * and later overwrites newer saves with its own old state. Returns { left }.
   */
  async leave() {
    const s = await this.status().catch(() => null);
    if (s && s.ready && s.phase === "preGame") await this.save().catch(() => {});
    return this.bridge.call("leave");
  }

  /** Start a test game exactly like the editor's Start button. */
  async startGame({ timeoutMs = 20000 } = {}) {
    const s = await this.status();
    if (s.phase !== "preGame") throw new DirectError(`Cannot start: the map is in "${s.phase}" mode`);
    await this.send("START_GAME", { ownerAsSpectator: false, modeType: "liveGame" });
    await this.waitFor(async () => (await this.status()).phase === "game", "starting the game", timeoutMs);
    // The game runs once the countdown is over.
    await this.waitFor(async () => (await this.status()).gamePhase === "game", "waiting for the game countdown", timeoutMs);
    return this.status();
  }

  // ---------------------------------------------------------------- terrain
  // Measured live. The map is a grid of 64-pixel tiles (500 × 500 on a default map). Every
  // tile sits on a layer, 1 (bottom) to 5 (top); the editor starts on layer 3. A cell holds
  // one tile per layer, and placing onto an occupied cell does nothing, so replacing means
  // removing first. A floor tile costs 2 memory, a wall (a tile players cannot cross) 3.
  // The server stores fractional tile positions as given, so they are refused here.

  /** Terrain tiles: [{ x, y, layer, terrain, wall }] in tile coordinates; `box` = { x1, y1, x2, y2 } limits the area. */
  async terrain(box = null) {
    const rows = await this.bridge.call("terrain", box);
    return rows.map(([x, y, layer, terrain, wall]) => ({ x, y, layer, terrain, wall: !!wall }));
  }

  /**
   * Paint terrain over a box of tiles (one tile when only x and y are given).
   *   fillTerrain("Grass", { x: 240, y: 240 })
   *   fillTerrain("Boardwalk", { x1: 240, y1: 240, x2: 249, y2: 244, layer: 2, wall: true })
   * Cells that already hold a tile on that layer are replaced unless replace is false.
   * Returns { placed, replaced, unchanged, memory }.
   */
  async fillTerrain(terrainName, { x, y, x1 = x, y1 = y, x2 = x1, y2 = y1, layer = TERRAIN_LAYERS.default, wall = false, replace = true } = {}) {
    if (typeof terrainName !== "string" || !terrainName.trim()) throw new DirectError('Terrain needs the name of a terrain, e.g. "Grass" ("gkc catalog terrains" lists them)');
    const spec = findTerrain(terrainName);
    if (!spec) throw new DirectError(`Unknown terrain "${terrainName}" ("gkc catalog terrains" lists them)`);
    const status = await this.requireEditable();
    if (spec.blockedStyles && status.mapStyle && spec.blockedStyles.includes(status.mapStyle)) throw new DirectError(`${spec.name} terrain does not exist in ${status.mapStyle} maps`);
    const box = this.tileBox({ x1, y1, x2, y2 }, status);
    checkLayer(layer);
    const cells = [];
    for (let ty = box.y1; ty <= box.y2; ty++) for (let tx = box.x1; tx <= box.x2; tx++) cells.push([tx, ty]);
    if (cells.length > TERRAIN_FILL_LIMIT) throw new DirectError(`That is ${cells.length} tiles in one go — the limit here is ${TERRAIN_FILL_LIMIT}; paint it in smaller boxes`);
    const key = (tx, ty) => `${tx},${ty}`;
    const before = new Map((await this.terrain(box)).filter((t) => t.layer === layer).map((t) => [key(t.x, t.y), t]));
    const same = (t) => t && t.terrain === spec.id && t.wall === !!wall;
    const todo = cells.filter(([tx, ty]) => !same(before.get(key(tx, ty))) && (replace || !before.has(key(tx, ty))));
    const swap = todo.filter(([tx, ty]) => before.has(key(tx, ty)));
    const costs = loadCatalog().costs || {};
    const each = (w) => (w ? costs.collidingTile : costs.nonCollidingTile) || 0;
    const memory = todo.length * each(wall) - swap.reduce((n, [tx, ty]) => n + each(before.get(key(tx, ty)).wall), 0);
    if (status.memory && status.memory.max != null && status.memory.used + memory > status.memory.max) {
      throw new DirectError(`Not enough map memory for ${todo.length} ${spec.name} tile(s) (${status.memory.used} used + ${memory} needed > ${status.memory.max})`);
    }
    const wallLimit = (loadCatalog().limits || {}).collidingTiles;
    if (wall && wallLimit && todo.length) {
      const walls = (await this.terrain()).filter((t) => t.wall).length;
      const lost = swap.filter(([tx, ty]) => before.get(key(tx, ty)).wall).length;
      if (walls - lost + todo.length > wallLimit) throw new DirectError(`Gimkit allows ${wallLimit} wall tiles per map: there are ${walls} and this would add ${todo.length - lost}`);
    }
    await this.notices();
    for (const [tx, ty] of swap) await this.send("REMOVE_TERRAIN", { depth: layer, x: tx, y: ty });
    if (swap.length) {
      await this.waitFor(async () => {
        const now = new Set((await this.terrain(box)).filter((t) => t.layer === layer).map((t) => key(t.x, t.y)));
        return swap.every(([tx, ty]) => !now.has(key(tx, ty)));
      }, `clearing ${swap.length} tile(s) before repainting`);
    }
    for (const [tx, ty] of todo) await this.send("PLACE_TERRAIN", { depth: layer, terrain: spec.id, x: tx, y: ty, collides: !!wall });
    if (todo.length) {
      await this.waitFor(async () => {
        const now = new Map((await this.terrain(box)).filter((t) => t.layer === layer).map((t) => [key(t.x, t.y), t]));
        return todo.every(([tx, ty]) => same(now.get(key(tx, ty))));
      }, `placing ${todo.length} ${spec.name} tile(s)`, Math.max(this.timeoutMs, todo.length * 20));
    }
    this.log(`terrain ${spec.name}${wall ? " (wall)" : ""} layer ${layer}: ${todo.length} placed (${swap.length} replaced), ${cells.length - todo.length} already there`);
    return { placed: todo.length, replaced: swap.length, unchanged: cells.length - todo.length, memory };
  }

  /** Remove terrain from a box of tiles: one layer, or every layer when `layer` is not given. Returns { removed }. */
  async clearTerrain({ x, y, x1 = x, y1 = y, x2 = x1, y2 = y1, layer = null } = {}) {
    const status = await this.requireEditable();
    const box = this.tileBox({ x1, y1, x2, y2 }, status);
    if (layer !== null) checkLayer(layer);
    const mine = (t) => layer === null || t.layer === layer;
    const there = (await this.terrain(box)).filter(mine);
    await this.notices();
    for (const t of there) await this.send("REMOVE_TERRAIN", { depth: t.layer, x: t.x, y: t.y });
    if (there.length) await this.waitFor(async () => (await this.terrain(box)).filter(mine).length === 0, `removing ${there.length} tile(s)`, Math.max(this.timeoutMs, there.length * 20));
    this.log(`terrain cleared: ${there.length} tile(s)`);
    return { removed: there.length };
  }

  /** Check a box of tile coordinates: whole numbers, inside the map; returns it with x1 ≤ x2 and y1 ≤ y2. */
  tileBox({ x1, y1, x2, y2 } = {}, status = {}) {
    if (x1 === undefined || x1 === null || y1 === undefined || y1 === null) {
      throw new DirectError(`Terrain needs a position: { x: 240, y: 240 } for one tile, or { x1: 240, y1: 240, x2: 249, y2: 243 } for a box of tiles (tile numbers; a tile is ${TILE_SIZE} pixels)`);
    }
    x2 = x2 ?? x1;
    y2 = y2 ?? y1;
    for (const v of [x1, y1, x2, y2]) if (!Number.isInteger(v)) throw new DirectError(`Terrain positions are whole tile numbers (a tile is ${TILE_SIZE} pixels) — got ${v}`);
    const box = { x1: Math.min(x1, x2), y1: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2) };
    const w = (status.world && status.world.width) || 500;
    const h = (status.world && status.world.height) || 500;
    if (box.x1 < 0 || box.y1 < 0 || box.x2 > w - 1 || box.y2 > h - 1) throw new DirectError(`Tile (${box.x1}, ${box.y1}) to (${box.x2}, ${box.y2}) is outside the map (tiles 0 to ${w - 1} across, 0 to ${h - 1} down)`);
    return box;
  }

  /**
   * The one device a name means: its device name, else a Property's name, else a Text's text
   * (case-insensitive). Throws when nothing or more than one thing answers to it.
   */
  async deviceNamed(name, { type = null } = {}) {
    const want = String(name ?? "").trim().toLowerCase();
    const all = (await this.devices()).filter((d) => !type || d.type === type);
    const groups = [
      all.filter((d) => (d.name || "").toLowerCase() === want),
      all.filter((d) => d.type === "property" && String(d.options.propertyName || "").toLowerCase() === want),
      all.filter((d) => d.type === "textBillboard" && String(d.options.text || "").toLowerCase() === want),
    ];
    const hits = groups.find((g) => g.length) || [];
    const kind = type ? (findDevice(type) || { name: type }).name : "device";
    if (!hits.length) throw new DirectError(`No ${kind} named "${name}" on the map`);
    if (hits.length > 1) throw new DirectError(`${hits.length} ${kind}s answer to "${name}" — give each a different name`);
    return hits[0];
  }

  // ---------------------------------------------------------------- inside a test game
  /** Where this account's character stands, in world pixels (null when it has none). */
  player() {
    return this.bridge.call("player");
  }

  /** What a device shows or holds while a game runs, e.g. { text, visible } for a Text device. */
  async deviceState(id) {
    const st = await this.states(id);
    const p = (st && st.properties) || {};
    const out = {};
    for (const [k, v] of Object.entries(p)) out[k.replace(/^GLOBAL_/, "")] = v;
    return out;
  }

  /**
   * Press a Button as the player would (measured live: the game sends MESSAGE_FOR_DEVICE
   * { key: "interacted" }, and the server only accepts it while the player stands within
   * the button's Radius). Nothing confirms a press; read a Text or property afterwards.
   */
  async pressButton(id) {
    const dev = await this.inGameDevice(id, "button", "press");
    const reach = Number(dev.options.radius) || 100;
    const me = await this.player();
    if (me) {
      const far = Math.round(Math.hypot(me.x - dev.x, me.y - dev.y));
      if (far > reach) {
        throw new DirectError(`The player stands at (${Math.round(me.x)}, ${Math.round(me.y)}), ${far} away from the button${dev.name ? ` "${dev.name}"` : ""} at (${Math.round(dev.x)}, ${Math.round(dev.y)}); a press only counts within its Radius (${reach}). Put the button, or a Spawn Pad, so the player starts next to it.`);
      }
    }
    await this.send("MESSAGE_FOR_DEVICE", { key: "interacted", deviceId: id });
    return { pressed: true, distance: me ? Math.round(Math.hypot(me.x - dev.x, me.y - dev.y)) : null };
  }

  // A Trigger cannot be "stepped on" from outside: the game sends MESSAGE_FOR_DEVICE
  // { key: "steppedOn" } itself when the player's body touches the trigger, and the server
  // ignores the message otherwise (measured at 60, 100, 140 and 260 pixels away; a trigger
  // right under the spawn point fired once by itself as the game began). To test a trigger,
  // fire its channel from a Button instead, or put it where the player appears.

  async inGameDevice(id, type, verb) {
    const s = await this.status();
    if (s.phase !== "game") throw new DirectError(`Cannot ${verb} anything: no game is running (the map is in "${s.phase}" mode) — start one first`);
    const dev = await this.device(id);
    if (!dev) throw new DirectError(`No device with id ${id} on the map`);
    if (dev.type !== type) throw new DirectError(`Cannot ${verb} a ${(findDevice(dev.type) || { name: dev.type }).name} — that needs a ${(findDevice(type) || { name: type }).name}`);
    return dev;
  }

  /** End the test game and return the map to editing (what "End Game" then "Restore Map" do). */
  async endGame({ timeoutMs = 20000 } = {}) {
    let s = await this.status();
    if (s.phase === "preGame") return s;
    if (s.gamePhase !== "results") {
      await this.send("END_GAME");
      await this.waitFor(async () => (await this.status()).gamePhase === "results", "ending the game", timeoutMs);
    }
    const before = s.worldChanges ?? 0;
    await this.send("RESTORE_MAP_EARLIER");
    await this.waitFor(async () => (await this.status()).phase === "preGame", "restoring the map", timeoutMs);
    // Measured live: the page says "preGame" about a second before the server sends the restored
    // map. A change sent in that gap is undone by the restore, so wait for it to arrive and settle.
    const t0 = Date.now();
    for (;;) {
      s = await this.status();
      if ((s.worldChanges ?? 0) > before && (s.worldQuietMs ?? Infinity) >= RESTORE_QUIET_MS) break;
      if (Date.now() - t0 >= RESTORE_WAIT_MS) break;
      await sleep(this.pollMs);
    }
    // Ask for the whole map once more: whatever was sent around the restore, the page now
    // shows exactly what the server has.
    await this.resync().catch(() => {});
    return this.status();
  }
}
