#!/usr/bin/env node
/**
 * Check the device catalog (src/data/catalog.json) against the live Gimkit server.
 *
 * For every device type it: places one in the open map, compares what the server stored
 * with the catalog's default options and memory cost, changes every option to another
 * allowed value and reads it back, creates a block code for each of its events (and one
 * channel block code where the catalog says the device has them), wires each of its
 * connections to a helper Trigger, and removes it again. The map ends as it started.
 *
 * Use a scratch map. Needs the SDK's Chrome signed in to Gimkit.
 *
 *   node scripts/verify-catalog-live.mjs --map "My scratch map"
 *   node scripts/verify-catalog-live.mjs --only trigger,counter     (just these types)
 *   node scripts/verify-catalog-live.mjs --no-options --no-wires --no-events
 *
 * Writes catalog-verify.json to the output directory (GKC_OUTPUT_DIR, default build-output).
 */
import fs from "fs";
import path from "path";
import { CONFIG, log } from "../src/editor/config.mjs";
import { GkcSession } from "../src/session.mjs";
import { DirectEditor, sameJson } from "../src/direct/editor.mjs";
import { allDevices, defaultOptions, deviceMemory } from "../src/catalog.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const only = value("--only") ? new Set(value("--only").split(",").map((s) => s.trim().toLowerCase())) : null;
if (value("--map")) process.env.GKC_MAP = value("--map");

/** Another allowed value for an option, different from its default (undefined: nothing safe to try). */
function otherValue(o) {
  const dflt = o.default;
  switch (o.type) {
    case "select": {
      const values = (o.choices || []).map((c) => (Array.isArray(c) ? c[0] : c));
      return values.find((v) => !sameJson(v, dflt));
    }
    case "numberInput": {
      const step = o.step || 1;
      const decimals = (String(step).split(".")[1] || "").length;
      const base = typeof dflt === "number" ? dflt : o.min !== undefined ? o.min : 0;
      let v = base + step;
      if (o.max !== undefined && v > o.max) v = base - step;
      if (o.min !== undefined && v < o.min) return undefined;
      return Number(v.toFixed(decimals));
    }
    case "textInput": {
      const s = "gkc-check";
      const v = o.maxLength ? s.slice(0, o.maxLength) : s;
      return v === dflt ? undefined : v;
    }
    case "color":
      return String(dflt).toLowerCase() === "#123456" ? "#654321" : "#123456";
    default:
      return undefined; // item, skin, terrain and asset pickers: their values are ids, not checked here
  }
}

const session = new GkcSession({ mode: "direct" });
await session.open();
await session.waitForEditor();
const ed = new DirectEditor(session.editor.bridge, { timeoutMs: 4000, pollMs: 60 });
const quick = new DirectEditor(session.editor.bridge, { timeoutMs: 1200, pollMs: 60 });

const start = await ed.status();
const existing = await ed.devices();
// A spot clear of everything already on the map.
const spot = existing.length
  ? { x: Math.round(Math.min(...existing.map((d) => d.x))), y: Math.round(Math.max(...existing.map((d) => d.y)) + 600) }
  : { x: Math.round((start.world.width * 64) / 2), y: Math.round((start.world.height * 64) / 2) };

const helper = await ed.placeDevice("trigger", { x: spot.x + 400, y: spot.y, options: { triggeredByPlayerCollision: false } });
const baseline = await ed.status();
const baseWires = (await ed.wires()).length;

const report = { at: new Date().toISOString(), mapStyle: start.mapStyle, devices: [] };
const devices = allDevices().filter((d) => !only || only.has(d.id.toLowerCase()) || only.has(d.name.toLowerCase()));

for (const dev of devices) {
  const rec = { id: dev.id, name: dev.name };
  report.devices.push(rec);
  if (dev.id === "mapOptions") {
    rec.skipped = "the map's own settings — not placed or changed by this check";
    continue;
  }
  if (dev.styles && !dev.styles.includes(start.mapStyle)) {
    rec.skipped = `only exists in ${dev.styles.join(" / ")} maps`;
    continue;
  }
  const sameType = (await ed.devices()).filter((d) => d.type === dev.id).length;
  const before = await ed.status();
  let placed;
  try {
    placed = await ed.placeDevice(dev.id, { x: spot.x, y: spot.y });
  } catch (err) {
    rec.placeError = err.message;
    log(`✗ ${dev.name}: ${err.message}`);
    continue;
  }
  rec.placed = true;
  const afterPlace = await ed.status();
  const expectedCost = sameType ? deviceMemory(dev).next : deviceMemory(dev).first;
  rec.memory = { measured: afterPlace.memory.used - before.memory.used, catalog: expectedCost };

  // 1. what the server stored for a default device
  const defaults = defaultOptions(dev);
  for (const k of Object.keys(defaults)) if (defaults[k] === undefined) delete defaults[k];
  const stored = placed.options || {};
  const known = new Set(dev.options.map((o) => o.key));
  rec.defaults = {
    unknownKeys: Object.keys(stored).filter((k) => !known.has(k)),
    missingKeys: Object.keys(defaults).filter((k) => !(k in stored)),
    different: Object.keys(defaults).filter((k) => k in stored && !sameJson(stored[k], defaults[k])).map((k) => ({ key: k, catalog: defaults[k], stored: stored[k] })),
  };

  // 2. every option set to another allowed value
  if (!flag("--no-options")) {
    const wanted = {};
    const untested = [];
    for (const o of dev.options) {
      const v = otherValue(o);
      if (v === undefined) untested.push(o.key);
      else wanted[o.key] = v;
    }
    rec.options = { tried: Object.keys(wanted).length, untested, notStored: [] };
    if (Object.keys(wanted).length) {
      try {
        await ed.updateDevice(placed.id, { options: wanted });
      } catch {
        const now = (await ed.device(placed.id)).options || {};
        const off = Object.keys(wanted).filter((k) => !sameJson(now[k], wanted[k]));
        if (off.length > Object.keys(wanted).length / 2) {
          // The server took none of it: find the options it refuses, one at a time.
          for (const k of Object.keys(wanted)) {
            try {
              await quick.updateDevice(placed.id, { options: { [k]: wanted[k] } });
            } catch {
              const cur = ((await ed.device(placed.id)).options || {})[k];
              if (!sameJson(cur, wanted[k])) rec.options.notStored.push({ key: k, sent: wanted[k], stored: cur });
            }
          }
        } else {
          for (const k of off) rec.options.notStored.push({ key: k, sent: wanted[k], stored: now[k] });
        }
      }
    }
  }

  // 3. a block code for each event, and one on a channel
  if (!flag("--no-events")) {
    rec.events = [];
    const tries = dev.events.map((e) => ({ label: e.name, ev: { triggerType: e.type, triggerValue: "" } }));
    if (dev.channelBlocks) tries.push({ label: "on a channel", ev: { triggerType: "channel_radio", triggerValue: "gkc-check" } });
    for (const t of tries.slice(0, 6)) {
      try {
        await ed.ensureCodeGrid(placed.id, t.ev, `${dev.name} block code`);
        rec.events.push({ event: t.label, ok: true });
      } catch (err) {
        rec.events.push({ event: t.label, ok: false, error: err.message });
      }
    }
    if (tries.length > 6) rec.eventsNotTried = tries.slice(6).map((t) => t.label);
  }

  // 4. every wire connection, to and from the helper trigger
  if (!flag("--no-wires")) {
    rec.wires = [];
    for (const c of dev.wires.out) {
      try {
        await ed.placeWire({ from: placed.id, to: helper.id, fromConnection: c.id, toConnection: "trigger" });
        rec.wires.push({ dir: "out", connection: c.name, ok: true });
      } catch (err) {
        rec.wires.push({ dir: "out", connection: c.name, ok: false, error: err.message });
      }
    }
    for (const c of dev.wires.in) {
      try {
        await ed.placeWire({ from: helper.id, to: placed.id, fromConnection: "triggered", toConnection: c.id });
        rec.wires.push({ dir: "in", connection: c.name, ok: true });
      } catch (err) {
        rec.wires.push({ dir: "in", connection: c.name, ok: false, error: err.message });
      }
    }
  }

  // 5. remove it; the map must be back where it was
  try {
    await ed.removeDevice(placed.id);
    const end = await ed.status();
    const wiresLeft = (await ed.wires()).length - baseWires;
    rec.removed = true;
    if (end.memory.used !== baseline.memory.used) rec.memoryAfterRemove = end.memory.used - baseline.memory.used;
    if (wiresLeft) rec.wiresLeftBehind = wiresLeft;
  } catch (err) {
    rec.removeError = err.message;
  }

  const problems = [
    rec.memory.measured !== rec.memory.catalog ? `memory ${rec.memory.measured} (catalog ${rec.memory.catalog})` : "",
    rec.defaults.unknownKeys.length ? `${rec.defaults.unknownKeys.length} option(s) the catalog lacks` : "",
    rec.defaults.missingKeys.length ? `${rec.defaults.missingKeys.length} default(s) the server leaves out` : "",
    rec.defaults.different.length ? `${rec.defaults.different.length} default(s) differ` : "",
    rec.options && rec.options.notStored.length ? `${rec.options.notStored.length} option value(s) not stored` : "",
    rec.events && rec.events.some((e) => !e.ok) ? "block code refused" : "",
    rec.wires && rec.wires.some((w) => !w.ok) ? "wire refused" : "",
    rec.removeError ? "could not remove" : "",
  ].filter(Boolean);
  rec.problems = problems;
  log(`${problems.length ? "!" : "✓"} ${dev.name}: ${rec.options ? `${rec.options.tried} options, ` : ""}${rec.events ? `${rec.events.length} block codes, ` : ""}${rec.wires ? `${rec.wires.length} wires` : ""}${problems.length ? ` — ${problems.join("; ")}` : ""}`);
}

await ed.removeDevice(helper.id).catch((err) => log(`Could not remove the helper trigger: ${err.message}`));
const end = await ed.status();
report.mapRestored = end.counts.devices === start.counts.devices && end.counts.wires === start.counts.wires && end.memory.used === start.memory.used;
report.totals = {
  deviceTypes: report.devices.length,
  placed: report.devices.filter((d) => d.placed).length,
  skipped: report.devices.filter((d) => d.skipped).length,
  placeErrors: report.devices.filter((d) => d.placeError).length,
  withProblems: report.devices.filter((d) => d.problems && d.problems.length).length,
  optionsTried: report.devices.reduce((n, d) => n + (d.options ? d.options.tried : 0), 0),
  optionsNotStored: report.devices.reduce((n, d) => n + (d.options ? d.options.notStored.length : 0), 0),
  blockCodes: report.devices.reduce((n, d) => n + (d.events ? d.events.length : 0), 0),
  blockCodesRefused: report.devices.reduce((n, d) => n + (d.events ? d.events.filter((e) => !e.ok).length : 0), 0),
  wires: report.devices.reduce((n, d) => n + (d.wires ? d.wires.length : 0), 0),
  wiresRefused: report.devices.reduce((n, d) => n + (d.wires ? d.wires.filter((w) => !w.ok).length : 0), 0),
};
fs.mkdirSync(CONFIG.outputDir, { recursive: true });
const file = path.join(CONFIG.outputDir, "catalog-verify.json");
fs.writeFileSync(file, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.totals, null, 2));
console.log(`Map restored to how it was: ${report.mapRestored ? "yes" : "NO — check the map"}`);
console.log(`Report: ${file}`);
await session.close({ keepBrowser: true, save: false }).catch(() => {});
process.exit(0);
