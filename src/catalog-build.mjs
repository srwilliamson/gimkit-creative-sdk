/**
 * Turns Gimkit's own editor schema (what the live editor holds in its `worldOptions`
 * store) into the SDK's catalog: every device, every option with its type, default,
 * choices and limits, the block events and device blocks, wire connections and memory
 * costs — plus the block definitions the offline block compiler needs.
 *
 *   buildCatalog(raw, previousCatalog) → catalog object (see src/data/catalog.json)
 *
 * `raw` is what `DirectEditor.catalogRaw()` returns from a live editor:
 *   { deviceOptions, codeGrids: { blockCategories, customBlocks }, itemOptions,
 *     terrainOptions, skinOptions, propsOptions, memory: { limits, costs, maxUsedMemory } }
 *
 * Standard Blockly blocks (math, logic, text, variables) are not part of that schema —
 * they ship with the editor's Blockly build — so they are carried over from the previous
 * catalog (or passed in as `standardBlocks`).
 */

const asArray = (v) => (v == null ? null : Array.isArray(v) ? v : [v]);

function parseMaybeJson(v, fallback) {
  if (typeof v !== "string") return v ?? fallback;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
}

/** One option of a device, flattened. */
function buildOption(o) {
  const opt = o.option || {};
  const p = opt.props || {};
  const out = { key: o.key, label: opt.label || o.key, type: opt.type };
  if (opt.defaultValue !== undefined) out.default = opt.defaultValue;
  if (opt.description) out.description = opt.description;
  // A choice is [value, label] or, when Gimkit limits who may pick it, [value, label, { role, styles }].
  if (Array.isArray(p.options)) {
    out.choices = p.options.map((c) => {
      const limits = {};
      if (c.minimumRoleLevel) limits.role = c.minimumRoleLevel;
      if (c.supportedMapStyles) limits.styles = c.supportedMapStyles;
      const pair = [c.value, c.name ?? String(c.value)];
      return Object.keys(limits).length ? [...pair, limits] : pair;
    });
  }
  for (const k of ["min", "max", "step", "maxLength", "maxItems"]) if (p[k] !== undefined && p[k] !== null) out[k] = p[k];
  if (p.allowEmpty) out.allowEmpty = true;
  if (p.category) out.kind = p.category; // "channel" | "property"
  if (p.textArea) out.multiline = true;
  if (p.codeEditor) out.code = true;
  if (p.allowedItemsCategories) out.itemTypes = p.allowedItemsCategories;
  if (p.blockedItems) out.blockedItems = p.blockedItems;
  if (opt.hideIf) out.hideIf = opt.hideIf;
  if (opt.hidden) out.hidden = true;
  if (o.categories && o.categories.length) out.groups = o.categories;
  if (o.minimumRoleLevel) out.role = o.minimumRoleLevel;
  if (o.supportedMapStyles) out.styles = o.supportedMapStyles;
  return out;
}

function buildDevice(d) {
  const schema = d.optionSchema || {};
  const grid = d.codeGridSchema || {};
  const out = { id: d.id, name: d.name || d.id };
  if (d.description) out.description = d.description;
  out.options = (schema.options || []).map(buildOption);
  const groups = schema.categories && schema.categories.categories;
  if (groups && groups.length) out.groups = groups.map((g) => [g.id, g.name]);
  out.events = (grid.triggers || []).map((t) => ({ type: t.type, name: t.name }));
  out.channelBlocks = !!grid.allowChannelGrids;
  out.blocks = [...(grid.customBlocks || [])];
  const wires = d.wireConfig || {};
  out.wires = {
    in: ((wires.in && wires.in.connections) || []).map((c) => ({ id: c.id, name: c.name })),
    out: ((wires.out && wires.out.connections) || []).map((c) => ({ id: c.id, name: c.name })),
  };
  if (d.maxOnMap != null) out.max = d.maxOnMap;
  if (d.initialMemoryCost != null || d.subsequentMemoryCost != null) out.memory = [d.initialMemoryCost ?? null, d.subsequentMemoryCost ?? null];
  if (d.supportedMapStyles) out.styles = d.supportedMapStyles;
  if (d.seasonTicketRequired) out.seasonTicket = true;
  if (d.minimumRoleLevel) out.role = d.minimumRoleLevel;
  if (d.maximumRoleLevel != null) out.maxRole = d.maximumRoleLevel;
  if (d.defaultState && Object.keys(d.defaultState).length) out.state = d.defaultState;
  return out;
}

/** A Gimkit custom block definition (Blockly JSON definition) → the catalog's block spec. */
function buildCustomBlock(def) {
  const inputs = [];
  const fields = [];
  for (const a of def.args0 || []) {
    if (a.type === "input_value") inputs.push({ name: a.name, check: asArray(a.check), kind: "value" });
    else if (a.type === "input_statement") inputs.push({ name: a.name, check: asArray(a.check), kind: "statement" });
    else if (a.type && a.type.startsWith("field_")) {
      const f = { name: a.name, kind: a.type.slice(6) };
      const dflt = a.colour ?? a.text ?? a.value ?? a.checked;
      if (dflt !== undefined) f.default = dflt;
      if (Array.isArray(a.options)) f.options = a.options.map((x) => x[1]);
      fields.push(f);
    }
  }
  const label = String(def.message0 || def.type)
    .replace(/%\d+/g, "?")
    .replace(/\s+/g, " ")
    .trim();
  const spec = { label, inputs, fields, custom: true };
  if ("output" in def) spec.out = def.output == null ? "any" : asArray(def.output);
  spec.statement = "previousStatement" in def || "nextStatement" in def;
  return spec;
}

/** A standard block as dumped from the live Blockly registry → catalog block spec. */
export function buildStandardBlock(reg) {
  const spec = {
    label: reg.text,
    inputs: (reg.inputs || []).map((i) => ({ name: i.name, check: i.check || null, kind: i.kind })),
    fields: (reg.fields || []).map((f) => {
      const out = { name: f.name };
      if (Array.isArray(f.options)) out.options = f.options.map((x) => x[1]).filter((v) => !/^(RENAME|DELETE)_VARIABLE_ID$/.test(v));
      if (f.name === "VAR") {
        out.kind = "variable";
        delete out.options;
      } else if (f.value !== undefined && f.value !== null) out.default = f.value;
      return out;
    }),
    statement: !!(reg.previous || reg.next),
  };
  if (reg.output) spec.out = reg.output.check == null ? "any" : reg.output.check;
  return spec;
}

export function buildCatalog(raw, previous = null, { capturedAt = null, standardBlocks = null } = {}) {
  const codeGrids = raw.codeGrids || {};
  const categories = parseMaybeJson(codeGrids.blockCategories, []) || [];
  const customDefs = parseMaybeJson(codeGrids.customBlocks, []) || [];

  const blocks = {};
  const std = standardBlocks || (previous && previous.blocks) || {};
  for (const [type, spec] of Object.entries(std)) if (!spec.custom) blocks[type] = spec;
  for (const def of customDefs) blocks[def.type] = buildCustomBlock(def);

  const toolbox = categories.map((c) => ({ name: c.name, types: (c.blocks || []).map((b) => b.type), ...(c.custom ? { custom: c.custom } : {}) }));
  const inToolbox = new Map();
  for (const c of toolbox) for (const t of c.types) inToolbox.set(t, c.name);
  for (const [type, spec] of Object.entries(blocks)) {
    if (inToolbox.has(type)) spec.toolbox = inToolbox.get(type);
    else delete spec.toolbox;
  }

  const devices = (raw.deviceOptions || []).map(buildDevice);
  const deviceBlocks = new Set(devices.flatMap((d) => d.blocks));
  for (const [type, spec] of Object.entries(blocks)) {
    if (deviceBlocks.has(type)) spec.device = true;
    else delete spec.device;
  }

  const memory = raw.memory || {};
  return {
    version: 1,
    capturedAt: capturedAt || (previous && previous.capturedAt) || null,
    limits: memory.limits || (previous && previous.limits) || {},
    costs: memory.costs || (previous && previous.costs) || {},
    maxMemory: memory.maxUsedMemory ?? (previous && previous.maxMemory) ?? null,
    devices,
    toolbox,
    blocks,
    items: (raw.itemOptions || (previous && previous.items) || []).map((i) => ({ id: i.id, name: i.editorName || i.name || i.id, type: i.type })),
    terrains: (raw.terrainOptions || (previous && previous.terrains) || []).map((t) => ({ id: t.id, name: t.name || t.id, ...(t.blockedMapStyles ? { blockedStyles: t.blockedMapStyles } : {}) })),
    skins: (raw.skinOptions && raw.skinOptions.length ? raw.skinOptions : (previous && previous.skins) || []).map((s) => ({ id: s.id, name: s.name || s.id })),
    props: (raw.propsOptions && raw.propsOptions.length ? raw.propsOptions : (previous && previous.props) || []).map((s) => ({ id: s.id, name: s.name || s.id, ...(s.styles ? { styles: s.styles } : {}), ...(s.role ? { role: s.role } : {}) })),
  };
}

/** Compact but diff-friendly: one device / block / item per line. */
export function stringifyCatalog(cat) {
  const lines = ["{"];
  const scalar = ["version", "capturedAt", "limits", "costs", "maxMemory", "toolbox"];
  for (const k of scalar) lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(cat[k])},`);
  const list = (key, arr) => {
    lines.push(`  ${JSON.stringify(key)}: [`);
    arr.forEach((v, i) => lines.push(`    ${JSON.stringify(v)}${i < arr.length - 1 ? "," : ""}`));
    lines.push("  ],");
  };
  list("devices", cat.devices);
  lines.push('  "blocks": {');
  const types = Object.keys(cat.blocks).sort();
  types.forEach((t, i) => lines.push(`    ${JSON.stringify(t)}: ${JSON.stringify(cat.blocks[t])}${i < types.length - 1 ? "," : ""}`));
  lines.push("  },");
  list("items", cat.items);
  list("terrains", cat.terrains);
  list("skins", cat.skins);
  lines.push('  "props": [');
  cat.props.forEach((v, i) => lines.push(`    ${JSON.stringify(v)}${i < cat.props.length - 1 ? "," : ""}`));
  lines.push("  ]");
  lines.push("}");
  return lines.join("\n") + "\n";
}
