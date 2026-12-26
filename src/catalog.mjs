/**
 * The device catalog: Gimkit Creative's own editor schema, captured from the live
 * editor (see src/data/catalog.json, rebuilt by `gkc catalog --refresh`).
 *
 * It answers, offline: which devices exist, what each option is called, what type it
 * is, its default, its choices and limits, when it is hidden, which block events and
 * device blocks a device has, which wire connections, and what it costs in memory.
 * The parser, validator, block compiler and direct driver all read it, so a typo in a
 * device or option name fails before anything touches the map.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATALOG_FILE = path.join(HERE, "data", "catalog.json");

let CATALOG = null;
let INDEX = null;

export function loadCatalog() {
  if (!CATALOG) setCatalog(JSON.parse(fs.readFileSync(CATALOG_FILE, "utf8")));
  return CATALOG;
}

/** Replace the in-memory catalog (after a live refresh, or in tests). */
export function setCatalog(cat) {
  CATALOG = cat;
  INDEX = null;
  return CATALOG;
}

/** Lower-case, letters and digits only: "Game Overlay" / "gameOverlay" / "game-overlay" → "gameoverlay". */
export const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/** Extra names people use for devices (normalized → device id). Real names and ids always work. */
const DEVICE_ALIASES = {
  overlay: "guiDevice",
  hud: "guiDevice",
  gui: "guiDevice",
  label: "textBillboard",
  textbillboard: "textBillboard",
  sign: "textBillboard",
  spawn: "characterSpawnPad",
  spawnpoint: "characterSpawnPad",
  shape: "scalableShape",
  calltoaction: "popupListItem",
  popupcta: "popupListItem",
  coordinates: "playerPositionDetector",
  playerposition: "playerPositionDetector",
  proximity: "characterProximity",
  camera: "cameraSize",
  laser: "laserBeam",
  lasermanager: "laserBeamManager",
  sticker: "placedSticker",
  item: "droppedItem",
  mapsettings: "mapOptions",
  map: "mapOptions",
  question: "gimkitLiveQuestion",
  questions: "gimkitLiveQuestion",
  crystal: "jumpGranter",
  inventorymanager: "inventoryItemManager",
  itemmanager: "inventoryItemManager",
  accesspoint: "editingAccessPoint",
  teamsettings: "teamSettings",
  script: "scriptRunner",
  random: "rng",
  randomnumbergenerator: "rng",
  granter: "itemGranter",
  vending: "vendingMachine",
  wire: "wireRepeater",
  lifecyle: "lifecycle",
  endofgame: "endOfGameWidget",
  endgamewidget: "endOfGameWidget",
  widget: "endOfGameWidget",
  ko: "knockoutManager",
  komanager: "knockoutManager",
  knockout: "knockoutManager",
  health: "healthGranter",
  xpgranter: "xp",
  appearance: "playerAppearanceModifier",
  appearancemodifier: "playerAppearanceModifier",
  capturezone: "captureFlagZone",
  recipe: "craftingRecipe",
  timer: "countdown",
  cosmeticmodifier: "cosmosModifier",
  score: "scorebar",
  overlaydevice: "guiDevice",
  spawnpad: "characterSpawnPad",
};

/** Spoken forms of the aliases above ("ko manager", "capture zone"), for the command parser's word matching. */
const ALIAS_PHRASES = ["ko manager", "end of game", "end game widget", "appearance modifier", "capture zone", "inventory manager", "item manager", "spawn point", "call to action", "map settings", "team settings", "laser manager", "player position", "access point", "cosmetic modifier"];

function index() {
  if (INDEX) return INDEX;
  const cat = loadCatalog();
  const byId = new Map();
  const byNorm = new Map();
  for (const d of cat.devices) {
    byId.set(d.id, d);
    byNorm.set(norm(d.id), d);
  }
  // Display names win over ids when both normalize the same ("Speed Modifier" has id "speed").
  for (const d of cat.devices) if (!byNorm.has(norm(d.name)) || norm(d.name) !== norm(byNorm.get(norm(d.name)).id)) byNorm.set(norm(d.name), d);
  for (const [alias, id] of Object.entries(DEVICE_ALIASES)) if (!byNorm.has(alias) && byId.has(id)) byNorm.set(alias, byId.get(id));
  const blockByLabel = new Map();
  const blocksByLabel = new Map(); // label → every block type that carries it ("Set Text" is a Text block and a Game Overlay block)
  // Two blocks can share a label ("length of" is a text block and a list block): the one that
  // can run in Gimkit wins. Variable blocks are never found by label — they need a variable.
  const neverByLabel = new Set(["variables_get", "variables_set", "math_change"]);
  const canRun = (t) => !!(cat.blocks[t].toolbox || cat.blocks[t].device);
  for (const [type, spec] of Object.entries(cat.blocks)) {
    if (neverByLabel.has(type)) continue;
    const label = norm(String(spec.label || "").replace(/\?/g, ""));
    if (!label) continue;
    const had = blockByLabel.get(label);
    if (!had || (!canRun(had) && canRun(type))) blockByLabel.set(label, type);
    blocksByLabel.set(label, [...(blocksByLabel.get(label) || []), type]);
  }
  const itemByNorm = new Map();
  for (const it of cat.items || []) {
    itemByNorm.set(norm(it.id), it);
    if (!itemByNorm.has(norm(it.name))) itemByNorm.set(norm(it.name), it);
  }
  const terrainByNorm = new Map();
  for (const t of cat.terrains || []) {
    terrainByNorm.set(norm(t.id), t);
    if (!terrainByNorm.has(norm(t.name))) terrainByNorm.set(norm(t.name), t);
  }
  const skinByNorm = new Map();
  for (const s of cat.skins || []) {
    skinByNorm.set(norm(s.id), s);
    skinByNorm.set(norm(String(s.id).replace(/^character_/, "")), s);
    if (!skinByNorm.has(norm(s.name))) skinByNorm.set(norm(s.name), s);
  }
  // Props: by id ("space/crashed_ship"), by the last part of the id, and by name. Several props
  // share a name ("Heavy Hammer"); the name then points at the first, the id tells them apart.
  const propByNorm = new Map();
  for (const p of cat.props || []) propByNorm.set(norm(p.id), p);
  // A name several props share points at one this account may place, when there is one.
  const byUse = [...(cat.props || [])].sort((a, b) => (a.role || 0) - (b.role || 0));
  for (const p of byUse) {
    for (const k of [norm(p.name), norm(String(p.id).split("/").pop())]) if (k && !propByNorm.has(k)) propByNorm.set(k, p);
  }
  INDEX = { byId, byNorm, blockByLabel, blocksByLabel, itemByNorm, terrainByNorm, skinByNorm, propByNorm };
  return INDEX;
}

// ---------------------------------------------------------------- similarity
function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    const cur = [i];
    for (let j = 1; j <= n; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Rank `candidates` (strings) by closeness to `query`; returns up to `limit` plausible ones. */
export function closest(query, candidates, limit = 4) {
  const q = norm(query);
  if (!q) return [];
  const scored = [];
  const byWord = [];
  for (const c of candidates) {
    const n = norm(c);
    if (!n) continue;
    let score;
    if (n === q) score = 0;
    else if (n.startsWith(q) || q.startsWith(n)) score = 1;
    else if (n.includes(q) || q.includes(n)) score = 2;
    else {
      const d = editDistance(q, n);
      if (d <= Math.max(2, Math.floor(Math.max(q.length, n.length) / 3))) score = 2 + d;
      else {
        // One misspelled word of a longer name: "lazer" → "Laser Beam".
        const words = String(c).split(/[^A-Za-z0-9]+/).map(norm).filter((w) => w.length >= 4);
        const best = Math.min(Infinity, ...words.map((w) => editDistance(q, w)));
        if (q.length >= 4 && best <= (q.length >= 7 ? 2 : 1)) byWord.push([best, c]);
        continue;
      }
    }
    scored.push([score, c]);
  }
  // Word matches are a fallback: only when no whole name came close.
  if (!scored.length) scored.push(...byWord);
  scored.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length);
  return [...new Set(scored.map((s) => s[1]))].slice(0, limit);
}

// ---------------------------------------------------------------- devices
export function allDevices() {
  return loadCatalog().devices;
}

/** Find a device type by id, display name or alias (case/spacing-insensitive). Returns null if unknown. */
export function findDevice(nameOrId) {
  if (nameOrId && typeof nameOrId === "object" && nameOrId.id && nameOrId.options) return nameOrId;
  const ix = index();
  const raw = String(nameOrId ?? "").trim();
  if (!raw) return null;
  if (ix.byId.has(raw)) return ix.byId.get(raw);
  const n = norm(raw);
  if (ix.byNorm.has(n)) return ix.byNorm.get(n);
  // "Triggers" → "Trigger", "Properties" → "Property", "Text Device" → "Text"
  for (const alt of [n.replace(/s$/, ""), n.replace(/ies$/, "y"), n.replace(/devices?$/, ""), n.replace(/devices?$/, "").replace(/ies$/, "y").replace(/s$/, "")]) {
    if (alt && ix.byNorm.has(alt)) return ix.byNorm.get(alt);
  }
  return null;
}

export function suggestDevices(query, limit = 4) {
  const cat = loadCatalog();
  return closest(query, [...cat.devices.map((d) => d.name), ...cat.devices.map((d) => d.id)], limit * 2)
    .map((s) => findDevice(s))
    .filter(Boolean)
    .filter((d, i, a) => a.indexOf(d) === i)
    .slice(0, limit)
    .map((d) => d.name);
}

/**
 * Every way a device type can be written in a script, lower-case with single spaces
 * ("item granter", "itemgranter", "ko manager") → its display name.
 */
export function deviceTypeWords() {
  const ix = index();
  if (ix.words) return ix.words;
  const cat = loadCatalog();
  const words = Object.create(null);
  const put = (k, name) => {
    const key = String(k).trim().toLowerCase().replace(/\s+/g, " ");
    if (key && !(key in words)) words[key] = name;
  };
  for (const dev of cat.devices) put(dev.name, dev.name);
  for (const dev of cat.devices) put(dev.id, dev.name);
  for (const dev of cat.devices) put(norm(dev.name), dev.name);
  for (const [alias, id] of Object.entries(DEVICE_ALIASES)) if (ix.byId.has(id)) put(alias, ix.byId.get(id).name);
  for (const phrase of ALIAS_PHRASES) {
    const dev = findDevice(phrase);
    if (dev) put(phrase, dev.name);
  }
  ix.words = words;
  return words;
}

/** Like findDevice, but throws a helpful error naming near-misses. */
export function requireDevice(nameOrId) {
  const d = findDevice(nameOrId);
  if (d) return d;
  const near = suggestDevices(nameOrId);
  throw new Error(`Unknown device type "${nameOrId}"${near.length ? ` — did you mean ${near.map((s) => `"${s}"`).join(", ")}?` : ""} (run "gkc devices" for the full list)`);
}

/** Memory a device of this type costs: the first one on the map, and each one after. */
export function deviceMemory(device) {
  const cat = loadCatalog();
  const [first, next] = device.memory || [];
  return { first: first ?? cat.costs.deviceInitialDefault ?? 0, next: next ?? cat.costs.deviceSubsequentDefault ?? 0 };
}

export function deviceMax(device) {
  return device.max ?? loadCatalog().limits.deviceMaxOnMapDefault ?? Infinity;
}

// ---------------------------------------------------------------- who may use what
/**
 * Gimkit gives every account a role level. People who make maps have 50. Some device
 * types, options and choices are marked "role 90" — Gimkit's own staff. Measured live with
 * a level-50 account (all 100 device types, 575 option values): the server ignores every
 * one of them without a word, and accepts everything else. So they are refused here, with
 * a reason. The direct driver sets the level from the open editor; GKC_ROLE_LEVEL sets it
 * for offline checks.
 */
const DEFAULT_ROLE_LEVEL = 50;
let roleLevel = null;
export function accountRoleLevel() {
  if (roleLevel !== null) return roleLevel;
  const env = Number(process.env.GKC_ROLE_LEVEL);
  return process.env.GKC_ROLE_LEVEL !== undefined && process.env.GKC_ROLE_LEVEL !== "" && Number.isFinite(env) ? env : DEFAULT_ROLE_LEVEL;
}
/** Set the account's role level (null: back to GKC_ROLE_LEVEL / the default 50). */
export function setAccountRoleLevel(level) {
  roleLevel = level === null || level === undefined || !Number.isFinite(Number(level)) ? null : Number(level);
}
const staffOnly = (thing) => !!(thing && thing.role && thing.role > accountRoleLevel());

/** Device types that exist in maps but are never placed with the editor's "add device". */
const NOT_PLACEABLE = {
  droppedItem: "is an item lying on the ground during a game — use an Item Spawner or Item Granter instead",
  placedSticker: "is a sticker a player put down during a game — it cannot be placed from the editor",
};

/**
 * Why a device of this type cannot be placed (null when it can). Pass the map's style
 * ("topDown" / "platformer") when it is known.
 */
export function deviceBlocked(device, { mapStyle = null } = {}) {
  if (NOT_PLACEABLE[device.id]) return `A ${device.name} ${NOT_PLACEABLE[device.id]}`;
  if (staffOnly(device)) return `Gimkit does not let this account place ${device.name} devices (they need role level ${device.role}, Gimkit's own staff; this account has ${accountRoleLevel()})`;
  if (mapStyle && device.styles && !device.styles.includes(mapStyle)) return `${device.name} only exists in ${device.styles.join(" / ")} maps (this map is ${mapStyle})`;
  return null;
}

/** Why this option cannot be changed by this account (null when it can). */
export function optionBlocked(device, option) {
  return staffOnly(option) ? `${device.name} option "${option.label}" can only be changed by Gimkit's own staff (role level ${option.role}; this account has ${accountRoleLevel()}) — Gimkit would ignore it` : null;
}

/** A select option's choices this account may pick: [value, label] pairs. */
export function allowedChoices(option) {
  return (option.choices || []).filter((c) => !staffOnly(c[2]));
}

// ---------------------------------------------------------------- props
/** Find a prop by id or name (case/spacing-insensitive). Returns null if unknown. */
export function findProp(nameOrId) {
  return index().propByNorm.get(norm(String(nameOrId ?? ""))) || null;
}

/** Props whose name, id or folder contains every word given (all props when no words). */
export function searchProps(words = []) {
  const want = (Array.isArray(words) ? words : [words]).map((w) => norm(w)).filter(Boolean);
  return (loadCatalog().props || []).filter((p) => want.every((w) => norm(`${p.name} ${p.id}`).includes(w)));
}

// ---------------------------------------------------------------- options
/** Default option values for a new device — exactly what the editor sends when you place one. */
/**
 * What a device that has just been placed has for this option. Gimkit's server moves a number
 * outside the option's limits to the nearest limit (measured: a Ball Capture Zone's table
 * default of 200 for Width is stored as 250, its minimum). `option.default` stays what
 * Gimkit's table says.
 */
export function startValue(option) {
  const d = option.default;
  if (option.type !== "numberInput" || typeof d !== "number") return d;
  if (typeof option.min === "number" && d < option.min) return option.min;
  if (typeof option.max === "number" && d > option.max) return option.max;
  return d;
}

/** The options a newly placed device has (see startValue). */
export function defaultOptions(device) {
  const out = {};
  for (const o of device.options) if (o.default !== undefined) out[o.key] = startValue(o);
  return out;
}

const COMPARE = {
  EQUAL: (a, b) => a === b || (a == null && b == null),
  NOT_EQUAL: (a, b) => !(a === b || (a == null && b == null)),
  LESS_THAN: (a, b) => a < b,
  GREATER_THAN: (a, b) => a > b,
  LESS_THAN_OR_EQUAL: (a, b) => a <= b,
  GREATER_THAN_OR_EQUAL: (a, b) => a >= b,
};

/** Is this option hidden in the editor panel for a device with these option values? */
export function optionHidden(option, options = {}) {
  if (!option.hideIf) return false;
  return option.hideIf.some((group) => group.every((c) => (COMPARE[c.compare] || COMPARE.EQUAL)(options[c.key], c.value)));
}

/**
 * Options matching a label or key. Several options can share a label (a Property has
 * three "Default Value"s, one per type); pass the device's current option values and the
 * one the editor would show is listed first.
 */
export function findOptions(device, query, currentOptions = null) {
  let raw = String(query ?? "").trim();
  if (!raw) return [];
  // Gimkit's Prop device has bare keys for labels; "Prop" is what people call its propId.
  if (device.id === "prop" && /^prop( ?(name|id))?$/i.test(raw)) raw = "propId";
  const exactKey = device.options.filter((o) => o.key === raw);
  if (exactKey.length) return exactKey;
  const q = norm(raw);
  // A name with no letter or digit the tables use (名前, ???) is no option's name — and must not
  // count as the beginning of every one of them.
  if (!q) return [];
  let hits = device.options.filter((o) => norm(o.label) === q);
  if (!hits.length) hits = device.options.filter((o) => norm(o.key) === q);
  if (!hits.length) {
    const starts = device.options.filter((o) => norm(o.label).startsWith(q));
    const contains = device.options.filter((o) => norm(o.label).includes(q));
    hits = starts.length ? starts : contains;
    // A loose match is only trusted when every hit shares one label.
    if (new Set(hits.map((o) => norm(o.label))).size > 1) return hits.map((o) => ({ ...o, ambiguous: true }));
  }
  if (hits.length > 1 && currentOptions) {
    const visible = hits.filter((o) => !optionHidden(o, currentOptions));
    if (visible.length) hits = [...visible, ...hits.filter((o) => !visible.includes(o))];
  }
  return hits;
}

/** Resolve one option by label or key, or throw with suggestions. */
export function requireOption(device, query, currentOptions = null) {
  const hits = findOptions(device, query, currentOptions);
  if (hits.length && !hits[0].ambiguous) return hits[0];
  if (hits.length) {
    throw new Error(`"${query}" matches several ${device.name} options: ${[...new Set(hits.map((o) => `"${o.label}"`))].join(", ")} — use the full label`);
  }
  let near = closest(query, device.options.map((o) => o.label), 4);
  if (!near.length) {
    // No label is a near-spelling: offer the labels that share the most words with what was written.
    const wordsOf = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const words = new Set(wordsOf(query));
    near = device.options
      .map((o) => ({ label: o.label, shared: wordsOf(o.label).filter((w) => words.has(w)).length }))
      .filter((x) => x.shared >= Math.min(2, words.size) && x.shared > 0)
      .sort((x, y) => y.shared - x.shared)
      .slice(0, 3)
      .map((x) => x.label);
  }
  if (!near.length) near = closest(query, device.options.map((o) => o.key), 4);
  throw new Error(
    `${device.name} has no option "${query}"${near.length ? ` — did you mean ${[...new Set(near)].map((s) => `"${s}"`).join(", ")}?` : ""} ("gkc device ${device.name.toLowerCase()}" lists its options)`,
  );
}

const TRUE_WORDS = new Set(["yes", "true", "on", "enabled", "enable", "y"]);
const FALSE_WORDS = new Set(["no", "false", "off", "disabled", "disable", "n"]);
const EMPTY_WORDS = new Set(["", "none", "empty", "null", "unset", "default"]);
const COLOR_NAMES = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#00ff00",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ff8800",
  purple: "#9d34e6",
  pink: "#ff69b4",
  gray: "#808080",
  grey: "#808080",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  brown: "#8b4513",
};

export function describeChoices(option, max = 12) {
  const names = allowedChoices(option).map(([, n]) => String(n));
  // A choice that holds a comma itself ("Health, Then Shield"): another sign between the choices.
  const sep = names.some((n) => n.includes(",")) ? " · " : ", ";
  return names.length > max ? `${names.slice(0, max).join(sep)}${sep}… (${names.length} choices)` : names.join(sep);
}

function coerceSelect(option, value, where) {
  const picked = pickChoice(option, value, where);
  const chosen = (option.choices || []).find(([v]) => v === picked);
  if (chosen && staffOnly(chosen[2])) {
    throw new Error(`${where}: the choice "${chosen[1]}" is only open to Gimkit's own staff (role level ${chosen[2].role}; this account has ${accountRoleLevel()}) — Gimkit would ignore it (choices: ${describeChoices(option)})`);
  }
  return picked;
}

function pickChoice(option, value, where) {
  const choices = option.choices || [];
  const s = String(value).trim();
  const lower = s.toLowerCase();
  // The label a person sees comes first: Ball Capture Zone "Goal Side" stores "Left" for the
  // choice it shows as "Right".
  for (const [v, n] of choices) if (String(n).toLowerCase() === lower) return v;
  const exact = choices.find(([v]) => v === value);
  if (exact) return exact[0];
  for (const [v] of choices) if (String(v).toLowerCase() === lower) return v;
  const isTrue = TRUE_WORDS.has(lower) || value === true;
  const isFalse = FALSE_WORDS.has(lower) || value === false;
  if (isTrue || isFalse) {
    const words = isTrue ? TRUE_WORDS : FALSE_WORDS;
    const hit = choices.find(([v]) => v === isTrue) || choices.find(([v, n]) => words.has(String(n).toLowerCase()) || words.has(String(v).toLowerCase()));
    if (hit) return hit[0];
  }
  // A number means that number: the choice that stores it, or the one whose label is that number
  // with its unit (50 → "50%", 1.5 → "1.5x"). It is never matched loosely — 35 is not "350", and
  // 15 is not the choice that stores 1.5.
  const isNumber = (x) => typeof x === "number" || (typeof x === "string" && /^-?\d+(?:\.\d+)?$/.test(x.trim()));
  if (isNumber(typeof value === "number" ? value : s)) {
    const num = Number(s);
    const stored = choices.filter(([v]) => isNumber(v) && Number(v) === num);
    if (stored.length === 1) return stored[0][0];
    const labelled = choices.filter(([, n]) => {
      const m = String(n).trim().match(/^(-?\d+(?:\.\d+)?)(?![\d.])/);
      return m && Number(m[1]) === num;
    });
    if (labelled.length === 1) return labelled[0][0];
    throw new Error(`${where}: "${value}" is not one of its choices (choices: ${describeChoices(option, 60)})`);
  }
  const q = norm(s);
  const loose = choices.filter(([v, n]) => norm(n) === q || norm(v) === q);
  if (loose.length === 1) return loose[0][0];
  const prefix = choices.filter(([, n]) => q && norm(n).startsWith(q));
  if (prefix.length === 1) return prefix[0][0];
  const near = closest(s, choices.map(([, n]) => String(n)), 3);
  throw new Error(`${where}: "${value}" is not one of its choices${near.length ? ` — did you mean ${near.map((x) => `"${x}"`).join(", ")}?` : ""} (choices: ${describeChoices(option)})`);
}

function lookupThing(map, value, what, where, allowEmpty) {
  const s = String(value ?? "").trim();
  if (EMPTY_WORDS.has(s.toLowerCase())) {
    if (allowEmpty) return undefined;
    throw new Error(`${where}: needs ${what}`);
  }
  const hit = map.get(norm(s));
  if (hit) return hit.id;
  const near = closest(s, [...new Set([...map.values()].map((x) => x.name))], 4);
  throw new Error(`${where}: unknown ${what} "${value}"${near.length ? ` — did you mean ${near.map((x) => `"${x}"`).join(", ")}?` : ""}`);
}

/**
 * Turn a script value into the exact value the editor stores for this option, or throw
 * a message that says what is allowed. Returns `undefined` for "leave empty".
 */
export function coerceOptionValue(device, option, value) {
  const blocked = optionBlocked(device, option);
  if (blocked) throw new Error(blocked);
  const where = `${device.name} option "${option.label}"`;
  const ix = index();
  if (device.id === "prop" && option.key === "propId") {
    if (!(loadCatalog().props || []).length) return String(value ?? "");
    try {
      const id = lookupThing(ix.propByNorm, value, "prop", "Prop", false);
      const prop = ix.propByNorm.get(norm(id));
      // Measured live: "Crashed Ship" (role 90) was refused without a word; ordinary props were stored.
      if (staffOnly(prop)) throw new Error(`Prop: "${prop.name}" is one of the props Gimkit keeps for its own staff (role level ${prop.role}; this account has ${accountRoleLevel()})`);
      return id;
    } catch (err) {
      if (/keeps for its own staff/.test(err.message)) throw err;
      throw new Error(`${err.message} ("gkc props <words>" searches the ${loadCatalog().props.length} props)`);
    }
  }
  const isEmpty = value === undefined || value === null || (typeof value === "string" && EMPTY_WORDS.has(value.trim().toLowerCase()) && option.type !== "textInput");
  switch (option.type) {
    case "textInput": {
      const s = value === undefined || value === null ? "" : String(value);
      if (option.maxLength && s.length > option.maxLength) throw new Error(`${where}: ${s.length} characters, the limit is ${option.maxLength}`);
      return s;
    }
    case "numberInput": {
      if (isEmpty) {
        if (option.allowEmpty) return undefined;
        throw new Error(`${where}: needs a number`);
      }
      // Plain digits only: Number() would also read "0x10" as 16 and "1e2" as 100.
      const text = String(value).trim();
      const n = typeof value === "number" ? value : /^[-+]?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
      if (!Number.isFinite(n)) throw new Error(`${where}: "${value}" is not a number — write it in digits, like 12 or 0.5`);
      if (option.min !== undefined && n < option.min) throw new Error(`${where}: ${n} is below the minimum ${option.min}`);
      if (option.max !== undefined && n > option.max) throw new Error(`${where}: ${n} is above the maximum ${option.max}`);
      // Measured live: Gimkit rounds a number to the option's step (2.5 → 3 at step 1, 0.555 → 0.56
      // at step 0.01) without saying so; options with no step keep decimals.
      if (option.step) {
        const decimals = (String(option.step).split(".")[1] || "").length;
        const stored = Number((Math.round(n / option.step) * option.step).toFixed(decimals));
        if (stored !== n) throw new Error(`${where}: Gimkit keeps this in steps of ${option.step}, so ${n} would be stored as ${stored} — write ${stored}${option.step === 1 ? " (or scale the number and divide in block code)" : ""}`);
      }
      return n;
    }
    case "select":
      if (isEmpty && option.allowEmpty) return undefined;
      return coerceSelect(option, value, where);
    case "color": {
      if (typeof value === "number") throw new Error(`${where}: "${value}" is not a color — use #rrggbb (with the #) or a name (${Object.keys(COLOR_NAMES).slice(0, 8).join(", ")}, …)`);
      const s = String(value ?? "").trim();
      const named = COLOR_NAMES[s.toLowerCase()];
      if (named) return named;
      const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
      if (!m) throw new Error(`${where}: "${value}" is not a color — use #rrggbb or a name (${Object.keys(COLOR_NAMES).slice(0, 8).join(", ")}, …)`);
      const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
      return `#${hex.toLowerCase()}`;
    }
    case "itemId":
      return lookupThing(ix.itemByNorm, value, "item", where, true);
    case "terrainId":
      return lookupThing(ix.terrainByNorm, value, "terrain", where, true);
    case "skinId":
      return lookupThing(ix.skinByNorm, value, "skin", where, true);
    case "itemsList": {
      const list = (Array.isArray(value) ? value : String(value ?? "").split(",")).map((v) => String(v).trim()).filter(Boolean);
      if (list.length === 1 && /^(none|nothing|empty)$/i.test(list[0])) return []; // "none" empties the list
      const ids = list.map((v) => lookupThing(ix.itemByNorm, v, "item", `${where} (item names separated by commas, or none)`, false));
      if (option.maxItems && ids.length > option.maxItems) throw new Error(`${where}: ${ids.length} items, the limit is ${option.maxItems}`);
      return ids;
    }
    default:
      return value;
  }
}

/** Human description of what an option accepts (for `gkc device` and error messages). */
export function describeOption(option) {
  const bits = [];
  if (option.type === "select") bits.push(describeChoices(option, 8));
  else if (option.type === "numberInput") {
    const range = option.min !== undefined && option.max !== undefined ? `${option.min} to ${option.max}` : option.max !== undefined ? `a number up to ${option.max}` : option.min !== undefined ? `a number from ${option.min} up` : "number";
    bits.push(`${range}${option.allowEmpty ? ", or none" : ""}`);
  } else if (option.type === "textInput") bits.push(`${option.kind === "channel" ? "channel name" : option.kind === "property" ? "property name" : "text"}${option.maxLength ? ` (max ${option.maxLength})` : ""}`);
  else if (option.type === "color") bits.push("color (#rrggbb)");
  else if (option.type === "itemId") bits.push("item name");
  else if (option.type === "terrainId") bits.push("terrain name");
  else if (option.type === "skinId") bits.push("skin name");
  else if (option.type === "itemsList") bits.push("list of items");
  else if (option.type === "customAssetId") bits.push("the id of a shape drawn in Gimkit's own editor (a script cannot make one)");
  else bits.push(option.type);
  return bits.join(" ");
}

/** Show a stored option value the way the editor labels it ("Yes" rather than true). */
export function displayOptionValue(option, value) {
  if (value === undefined || value === null) return "(none)";
  if (option.type === "select") {
    const hit = (option.choices || []).find(([v]) => v === value);
    if (hit) return String(hit[1]);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Option keys that hold a channel name (for the channel graph) or a property name. */
/**
 * Which way a channel option points: "in" (the device does something when the channel
 * fires), "out" (the device fires the channel), or null for an option that is no channel.
 */
export function channelDirection(option) {
  if (!option || option.kind !== "channel") return null;
  const label = String(option.label || "");
  if (/receiv/i.test(label)) return "in";
  if (/transmit|broadcast|send/i.test(label)) return "out";
  const key = String(option.key || "");
  if (/^(activate|deactivate|close|startNewWave)Channel$/i.test(key)) return "in";
  if (/^(whenOpenedChannel|action\dChannel|callToActionChannel|secondaryCallToActionChannel|channelToTrigger|option\d+Channel|onWaveEndChannel)$/i.test(key)) return "out";
  return null;
}

export function optionsOfKind(device, kind) {
  return device.options.filter((o) => o.kind === kind);
}

// ---------------------------------------------------------------- block events & wires
/**
 * A device's block event ("When triggered...", "On wire pulse..."), by type or by name.
 * Returns { type, name } or null.
 */
export function findEvent(device, query) {
  const q = norm(String(query ?? "").replace(/\.\.\.$/, ""));
  if (!q) return null;
  const events = device.events || [];
  return (
    events.find((e) => e.type === query) ||
    events.find((e) => norm(e.type) === q) ||
    events.find((e) => norm(e.name) === q) ||
    events.find((e) => norm(e.name).replace(/^(when|on)/, "") === q.replace(/^(when|on)/, "")) ||
    (events.filter((e) => norm(e.name).includes(q)).length === 1 ? events.find((e) => norm(e.name).includes(q)) : null) ||
    null
  );
}

/** The event `blocks "X" { ... }` uses when the script names none: the device's only non-wire event. */
export function defaultEvent(device) {
  const events = device.events || [];
  const own = events.filter((e) => e.type !== "wire");
  if (own.length === 1) return own[0];
  if (!own.length && events.length === 1 && !device.channelBlocks) return events[0];
  return null;
}

/** A wire connection on a device. dir: "out" (source) or "in" (target). */
export function findWire(device, dir, query) {
  const list = (device.wires && device.wires[dir]) || [];
  if (query === undefined || query === null || query === "") return list.length === 1 ? list[0] : null;
  const q = norm(query);
  return list.find((c) => c.id === query) || list.find((c) => norm(c.id) === q) || list.find((c) => norm(c.name) === q) || (list.filter((c) => norm(c.name).includes(q)).length === 1 ? list.find((c) => norm(c.name).includes(q)) : null) || null;
}

// ---------------------------------------------------------------- blocks
export function blockSpec(type) {
  return loadCatalog().blocks[type] || null;
}

/** Find a block type by its type id or by the words on the block ("Send Notification"). */
/**
 * The block a device means by a block type that was picked before the device was known: when
 * `type` belongs to another device and this device has a block of its own with the same words
 * ("Other Player's Name" on a Tag Zone and on a Player Proximity), that one. Otherwise `type`.
 */
export function blockOfDevice(type, device) {
  const dev = device ? findDevice(device) : null;
  const spec = blockSpec(type);
  if (!dev || !spec || !spec.device || (dev.blocks || []).includes(type)) return type;
  const label = norm(String(spec.label || "").replace(/\?/g, ""));
  return (index().blocksByLabel.get(label) || []).find((t) => (dev.blocks || []).includes(t)) || type;
}

export function findBlockType(nameOrType, device = null) {
  const cat = loadCatalog();
  const raw = String(nameOrType ?? "").trim();
  if (cat.blocks[raw]) return raw;
  const ix = index();
  const q = norm(raw);
  if (!q) return null;
  if (ix.blockByLabel.has(q)) {
    // Several devices can each have a block with these words: the one of this device is meant.
    const dev = device ? findDevice(device) : null;
    const own = dev ? (ix.blocksByLabel.get(q) || []).find((t) => (dev.blocks || []).includes(t)) : null;
    return own || ix.blockByLabel.get(q);
  }
  const byType = Object.keys(cat.blocks).find((t) => norm(t) === q);
  if (byType) return byType;
  const usable = [...ix.blockByLabel.entries()].filter(([, t]) => cat.blocks[t].toolbox || cat.blocks[t].device);
  const starts = usable.filter(([label]) => label.startsWith(q));
  if (starts.length === 1) return starts[0][1];
  const contains = usable.filter(([label]) => label.includes(q));
  if (contains.length === 1) return contains[0][1];
  return null;
}

/**
 * Can this block run in a block code on this device? Gimkit only executes blocks that
 * are in the editor's toolbox: the shared categories, the Variables blocks, and the
 * device's own blocks. Anything else is registered in Blockly but the whole block code
 * silently never runs (verified live: modulo, not, loops, lists, ternary, text append).
 */
export function blockAllowed(type, device = null) {
  const spec = blockSpec(type);
  if (!spec) return false;
  if (spec.toolbox) return true;
  if (type === "variables_set" || type === "variables_get" || type === "math_change") return true;
  if (spec.device) return !device || device.blocks.includes(type);
  return false;
}

/** Devices whose block codes offer this device block. */
export function devicesWithBlock(type) {
  return loadCatalog().devices.filter((d) => d.blocks.includes(type));
}

export function findItem(value) {
  return index().itemByNorm.get(norm(value)) || null;
}
export function findTerrain(value) {
  return index().terrainByNorm.get(norm(value)) || null;
}
/** Terrain names close to what was written (for "did you mean"). */
export function suggestTerrains(query, limit = 4) {
  const names = (loadCatalog().terrains || []).map((t) => t.name);
  const near = closest(query, names, limit);
  if (near.length) return near;
  const q = norm(query);
  return q ? names.filter((n) => norm(n).includes(q)).slice(0, limit) : [];
}
