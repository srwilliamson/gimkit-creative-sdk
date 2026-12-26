/**
 * Offline test suite: no browser, no network. Run: npm test
 *
 *   node test/run-tests.mjs                 every test/*.test.mjs
 *   node test/run-tests.mjs sim lang        only test/sim.test.mjs and test/lang.test.mjs
 *   node test/run-tests.mjs --grep wire     only tests whose name contains "wire"
 *
 * The SDK writes reports and logs to GKC_OUTPUT_DIR. The tests get a throwaway directory
 * for that, set here BEFORE any SDK module is loaded, so a test run can never touch the
 * reports of a real build. Settings that point at a live browser are cleared for the same
 * reason.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "gkc-test-"));
process.env.GKC_OUTPUT_DIR = outputDir;
for (const name of ["GKC_CDP_PORT", "GKC_CDP_URL", "GKC_HOST_URL", "GKC_MAP", "GKC_MODE", "GKC_DRY_RUN"]) delete process.env[name];

const wanted = [];
let grep = "";
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--grep") grep = String(args[(i += 1)] || "").toLowerCase();
  else if (!args[i].startsWith("--")) wanted.push(args[i]);
}

const all = fs.readdirSync(here).filter((f) => f.endsWith(".test.mjs")).sort();
const files = wanted.length ? all.filter((f) => wanted.some((w) => f === w || f === `${w}.test.mjs` || path.basename(f, ".test.mjs") === path.basename(w, ".test.mjs"))) : all;
if (wanted.length && files.length === 0) {
  console.error(`No test file matches ${wanted.join(", ")} (have: ${all.join(", ")})`);
  process.exit(2);
}

const { takeRegistered } = await import("./harness.mjs");
const { setQuiet } = await import("../src/editor/config.mjs");
setQuiet(true);

let passed = 0;
const failures = [];
for (const file of files) {
  console.log(`\n${file}`);
  try {
    await import(pathToFileURL(path.join(here, file)).href);
  } catch (err) {
    failures.push({ file, name: "(loading the file)", err });
    console.log(`  ✗ could not load: ${err.stack || err.message}`);
    takeRegistered();
    continue;
  }
  let group = null;
  for (const t of takeRegistered()) {
    if (grep && !`${t.group} ${t.name}`.toLowerCase().includes(grep)) continue;
    if (t.group !== group) {
      group = t.group;
      if (group) console.log(`  ${group}`);
    }
    try {
      await t.fn();
      passed += 1;
      console.log(`    ✓ ${t.name}`);
    } catch (err) {
      failures.push({ file, name: t.name, err });
      console.log(`    ✗ ${t.name}\n        ${String(err && err.message ? err.message : err).split("\n").join("\n        ")}`);
    }
  }
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("Failed:");
  for (const f of failures) console.log(`  ${f.file}: ${f.name}`);
}
try {
  fs.rmSync(outputDir, { recursive: true, force: true });
} catch {
  /* a leftover temp folder is harmless */
}
process.exit(failures.length ? 1 : 0);
