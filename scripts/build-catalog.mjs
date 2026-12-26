#!/usr/bin/env node
/**
 * Rebuild src/data/catalog.json from raw dumps of the live editor's schema.
 *
 *   node scripts/build-catalog.mjs <dump-dir> [YYYY-MM-DD]
 *
 * <dump-dir> holds dump-worldOptions_deviceOptions.json, dump-worldOptions_codeGrids.json,
 * dump-worldOptions_itemOptions.json, dump-worldOptions_terrainOptions.json,
 * dump-memorySystem.json, and optionally dump-skins-props.json and block-registry.json
 * (the live Blockly registry, for the standard blocks). `gkc catalog --refresh` does the
 * same thing straight from an open editor.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildCatalog, buildStandardBlock, stringifyCatalog } from "../src/catalog-build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, "..", "src", "data", "catalog.json");
const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/build-catalog.mjs <dump-dir> [YYYY-MM-DD]");
  process.exit(2);
}
const read = (name, fallback = undefined) => {
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${f}`);
  }
  return JSON.parse(fs.readFileSync(f, "utf8"));
};

const previous = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : null;
const extra = read("dump-skins-props.json", {});
const memory = read("dump-memorySystem.json", {});
const raw = {
  deviceOptions: read("dump-worldOptions_deviceOptions.json"),
  codeGrids: read("dump-worldOptions_codeGrids.json"),
  itemOptions: read("dump-worldOptions_itemOptions.json", []),
  terrainOptions: read("dump-worldOptions_terrainOptions.json", []),
  skinOptions: extra.skins || [],
  propsOptions: extra.props || [],
  memory: { limits: memory.limits, costs: memory.costs, maxUsedMemory: memory.maxUsedMemory },
};

let standardBlocks = null;
const registry = read("block-registry.json", null);
if (registry && registry.blocks) {
  const custom = new Set(JSON.parse(raw.codeGrids.customBlocks || "[]").map((b) => b.type));
  standardBlocks = {};
  for (const [type, reg] of Object.entries(registry.blocks)) if (!custom.has(type)) standardBlocks[type] = buildStandardBlock(reg);
}

const catalog = buildCatalog(raw, previous, { capturedAt: process.argv[3] || (previous && previous.capturedAt) || null, standardBlocks });
fs.writeFileSync(outFile, stringifyCatalog(catalog));
const optionCount = catalog.devices.reduce((n, d) => n + d.options.length, 0);
console.log(`wrote ${outFile}: ${catalog.devices.length} devices, ${optionCount} options, ${Object.keys(catalog.blocks).length} blocks, ${catalog.items.length} items, ${catalog.terrains.length} terrains, ${catalog.skins.length} skins`);
