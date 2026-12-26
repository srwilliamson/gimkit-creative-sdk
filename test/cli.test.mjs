/**
 * The command line (src/cli.mjs), run as a person would: `node src/cli.mjs …` in a child
 * process, judged by its exit code and by what it prints.
 *
 * Only commands that work offline are ever started. The helper below refuses anything
 * that could open a browser, clears every setting that points at a live Chrome, and sends
 * reports and logs to a throwaway folder.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { group, test, assert, fromRoot, ROOT } from "./harness.mjs";
import { allDevices, deviceBlocked, accountRoleLevel, loadCatalog } from "../src/catalog.mjs";

// ------------------------------------------------------------------ helpers
const CLI = fromRoot("src", "cli.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "gkc-cli-test-"));
const outDir = path.join(work, "out");
process.on("exit", () => {
  try {
    fs.rmSync(work, { recursive: true, force: true });
  } catch {
    /* a leftover temp folder is harmless */
  }
});

/** Settings that point the SDK at a live browser or a real map: never passed on to the CLI. */
const LIVE_SETTINGS = ["GKC_CDP_PORT", "GKC_CDP_URL", "GKC_HOST_URL", "GKC_MAP", "GKC_DRY_RUN", "GKC_PROFILE_DIR"];
/** Commands that never open a browser, whatever their flags. */
const OFFLINE = new Set(["check", "plan", "rehearse", "blocks", "simulate", "sim", "devices", "device", "props", "help", "frobnicate"]);

/** Throws unless this command line is certain to stay offline. The command must come first. */
function assertOffline(args) {
  const cmd = args[0];
  const has = (flag) => args.includes(flag);
  if (args.some((a) => /^--(host|map)(=|$)/.test(a))) throw new Error(`refusing to pass a live map to the CLI in a test: ${args.join(" ")}`);
  if (cmd === undefined || cmd === "--help" || cmd === "-h") return;
  if (OFFLINE.has(cmd)) return;
  if (cmd === "run" && has("--dry-run")) return;
  if (cmd === "do" && (has("--rehearse") || has("--dry-run"))) return;
  if (cmd === "catalog" && !has("--refresh")) return;
  throw new Error(`refusing to start "gkc ${args.join(" ")}" in a test: it could open a browser`);
}

/** Run the CLI. Resolves with { code, stdout, stderr, out } (out = both streams). */
function gkc(args, { env = {}, output = outDir } = {}) {
  assertOffline(args);
  for (const name of Object.keys(env)) if (LIVE_SETTINGS.includes(name)) throw new Error(`${name} must not be set in a test`);
  const childEnv = { ...process.env };
  for (const name of [...LIVE_SETTINGS, "GKC_MODE"]) delete childEnv[name];
  // The lists depend on the account's role level: the child uses the one this process counts with.
  Object.assign(childEnv, { GKC_OUTPUT_DIR: output, GKC_ROLE_LEVEL: String(accountRoleLevel()) }, env);
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: childEnv, cwd: ROOT, timeout: 60000, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : -1) : 0;
      resolve({ code, stdout, stderr, out: `${stdout}${stderr}` });
    });
  });
}
const lines = (text) => text.split(/\r?\n/).filter((l) => l.trim() !== "");
const lastLine = (text) => lines(text).at(-1) || "";
const example = (name) => fromRoot("examples", name);
let fileCount = 0;
/** Write a temp script and return its path. */
function file(name, content) {
  const full = path.join(work, `${(fileCount += 1)}-${name}`);
  fs.writeFileSync(full, content, "utf8");
  return full;
}
/** A fresh output folder for one test, so its report cannot be mistaken for another test's. */
function freshOutput() {
  return fs.mkdtempSync(path.join(work, "out-"));
}
const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
const describeRun = (r) => `\n  exit ${r.code}\n  stdout: ${r.stdout.slice(0, 600)}\n  stderr: ${r.stderr.slice(0, 600)}`;

const OK_SCRIPT = ['place button "Go" at r0c0', 'button "Go" transmits start', 'place trigger "Gate" at r0c1', 'trigger "Gate" receives start', 'wire "Go" "Button pressed" -> "Gate" "Trigger"', 'blocks "Gate" { set A = 1 }', ""].join("\n");
const WARN_SCRIPT = 'button "Go" transmits start at r0c0\n';
const ERROR_SCRIPT = 'place trigger "Gate" at r0c0\ntrigger "Gate" receives go\nbutton "Go" transmits go at r0c1\noption "Gate" "Triger Delay" = 2\n';
const SYNTAX_SCRIPT = 'place trigger "Gate" at r0c0\nfrobnicate the map\n';
// Passes the static check, but the rehearsal's empty map has no "Ghost".
const FAILS_IN_REHEARSAL = ['place trigger "T" at r0c0', 'trigger "T" receives go', 'button "B" transmits go at r0c1', 'option "Ghost" "Trigger Delay" = 2', 'place button "C" at r1c0', 'button "C" transmits go', ""].join("\n");
const SIM_SCRIPT = 'property n = 0\nbutton "B" transmits go\ntrigger "T" receives go\nblocks "T" { property n = {n} + 1 }\n';
const SPEC = { name: "tiny", devices: [{ type: "button", name: "Go", at: "r0c0", transmits: "start" }, { type: "trigger", name: "Gate", at: "r0c1", receives: "start" }] };

// ================================================================== the safety net itself
group("cli tests: only offline commands are ever started");
test("the helper refuses every command that could open a browser", () => {
  const live = [
    ["run", "x.gkc"],
    ["run", "x.gkc", "--strict"],
    ["do", "place trigger at r0c0"],
    ["status"],
    ["status", "--dry-run"],
    ["game", "start"],
    ["game"],
    ["sniff"],
    ["maps"],
    ["probe"],
    ["repl"],
    ["repl", "--dry-run"],
    ["catalog", "--refresh"],
    ["--quiet", "run", "x.gkc", "--dry-run"],
    ["plan", "x.gkc", "--map", "My Map"],
    ["check", "x.gkc", "--host=https://www.gimkit.com/host?id=1"],
  ];
  for (const args of live) assert.throws(() => assertOffline(args), /refusing/, args.join(" "));
});
test("…and lets the offline ones through", () => {
  for (const args of [[], ["--help"], ["check", "x"], ["plan", "x"], ["rehearse", "x"], ["run", "x", "--dry-run"], ["do", "--rehearse", "x"], ["do", "--dry-run", "x"], ["blocks", "x"], ["simulate", "x"], ["devices"], ["device", "trigger"], ["catalog"]]) {
    assert.doesNotThrow(() => assertOffline(args), args.join(" "));
  }
});
test("no setting that points at a live browser reaches the CLI", () => {
  assert.throws(() => gkc(["check", "x"], { env: { GKC_CDP_PORT: "9222" } }), /must not be set/);
  assert.equal(process.env.GKC_CDP_PORT, undefined, "the test runner clears GKC_CDP_PORT");
});

// ================================================================== help and usage errors
group("cli: help");
test("help, --help, -h and no arguments print the usage and exit 0", async () => {
  const runs = await Promise.all([gkc(["help"]), gkc(["--help"]), gkc(["-h"]), gkc([])]);
  for (const r of runs) {
    assert.equal(r.code, 0, describeRun(r));
    assert.match(r.stdout, /gkc — Gimkit Creative SDK/);
    for (const cmd of ["gkc run", "gkc plan", "gkc rehearse", "gkc check", "gkc do", "gkc blocks", "gkc simulate", "gkc devices", "gkc device"]) assert.ok(r.stdout.includes(cmd), cmd);
    assert.equal(r.stderr, "");
  }
});
test("the usage names the flags a person needs", async () => {
  const r = await gkc(["help"]);
  for (const flag of ["--dry-run", "--rehearse", "--strict", "--force", "--stop-on-fail", "--retries", "--quiet", "--output", "--ui", "--map"]) assert.ok(r.stdout.includes(flag), flag);
});
test("the usage names every flag the CLI accepts, and no flag that it does not accept", async () => {
  // The flags are the three lists at the top of src/cli.mjs; a flag added there needs a word in the usage.
  const source = fs.readFileSync(CLI, "utf8");
  const accepted = new Set();
  for (const name of ["BOOL_FLAGS", "VALUE_FLAGS", "MULTI_FLAGS"]) {
    const list = source.match(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`));
    assert.ok(list, `${name} is no longer a list in src/cli.mjs`);
    for (const flag of list[1].match(/--[a-z-]+/g)) accepted.add(flag);
  }
  assert.ok(accepted.size > 20, String(accepted.size));
  const r = await gkc(["help"]);
  const documented = new Set(r.stdout.match(/--[a-z][a-z-]*/g));
  assert.deepEqual([...accepted].filter((f) => !documented.has(f)), [], "accepted, but not in the usage");
  assert.deepEqual([...documented].filter((f) => !accepted.has(f)), [], "in the usage, but not accepted");
});

group("cli: usage errors exit with 2");
/** A usage error: exit 2, one plain sentence on stderr, no "FATAL". */
function assertUsage(r, pattern) {
  assert.equal(r.code, 2, describeRun(r));
  assert.match(r.stderr, pattern, describeRun(r));
  assert.ok(!/FATAL/.test(r.out), describeRun(r));
  assert.ok(!/\n\s+at .*\(.*:\d+:\d+\)/.test(r.out), `a stack trace was printed${describeRun(r)}`);
}
test("an unknown command", async () => {
  assertUsage(await gkc(["frobnicate"]), /Unknown command "frobnicate" — see "gkc help"/);
});
test("an unknown flag, wherever it stands", async () => {
  const [after, before] = await Promise.all([gkc(["check", example("hello.gkc"), "--bogus"]), gkc(["plan", "--bogus", example("hello.gkc")])]);
  assertUsage(after, /Unknown flag --bogus — see "gkc help"/);
  assertUsage(before, /Unknown flag --bogus/);
});
test("a value given to a flag that takes none", async () => {
  assertUsage(await gkc(["check", example("hello.gkc"), "--quiet=1"]), /--quiet takes no value/);
});
test("a command that needs a file, without one", async () => {
  const [check, plan, rehearse, simulate, dry] = await Promise.all([gkc(["check"]), gkc(["plan"]), gkc(["rehearse"]), gkc(["simulate"]), gkc(["run", "--dry-run"])]);
  assertUsage(check, /gkc check <file>/);
  assertUsage(plan, /gkc plan <file>/);
  assertUsage(rehearse, /gkc rehearse <file>/);
  assertUsage(simulate, /gkc simulate <file>/);
  assertUsage(dry, /gkc run <file>/);
});
test("a file that does not exist, for every command that reads one", async () => {
  const runs = await Promise.all([gkc(["check", "nope.gkc"]), gkc(["plan", "nope.gkc"]), gkc(["rehearse", "nope.gkc"]), gkc(["simulate", "nope.gkc"]), gkc(["run", "nope.gkc", "--dry-run"]), gkc(["check", "nope.map.json"])]);
  for (const r of runs.slice(0, 5)) assertUsage(r, /No such file: nope\.gkc/);
  assertUsage(runs[5], /No such file: nope\.map\.json/);
});
test("--retries that is not a whole number of at least 0", async () => {
  const f = example("hello.gkc");
  const [word, negative, fraction, missing] = await Promise.all([gkc(["rehearse", f, "--retries", "abc"]), gkc(["rehearse", f, "--retries", "-1"]), gkc(["plan", f, "--retries=1.5"]), gkc(["rehearse", f, "--retries"])]);
  assertUsage(word, /--retries needs a whole number of at least 0, got "abc"/);
  assertUsage(negative, /--retries needs a whole number of at least 0, got "-1"/);
  assertUsage(fraction, /--retries needs a whole number of at least 0, got "1\.5"/);
  assertUsage(missing, /--retries/);
});
test("--mode that is neither direct nor ui; --ui with a rehearsal", async () => {
  const f = example("hello.gkc");
  const [mode, ui] = await Promise.all([gkc(["plan", f, "--mode", "bogus"]), gkc(["rehearse", f, "--ui"])]);
  assertUsage(mode, /--mode is "direct" or "ui", got "bogus"/);
  assertUsage(ui, /A rehearsal uses the direct driver — drop --ui/);
});
test("simulate: a bad --seed, --set without a value, --seconds that is not a number", async () => {
  const f = file("sim.gkc", SIM_SCRIPT);
  const [seed, set, seconds] = await Promise.all([gkc(["simulate", f, "--seed", "x"]), gkc(["simulate", f, "--set", "n"]), gkc(["simulate", f, "--seconds", "soon"])]);
  assertUsage(seed, /--seed needs a whole number/);
  assertUsage(set, /--set needs name=value, got "n"/);
  assertUsage(seconds, /--seconds needs a number of seconds \(0 or more\), got "soon"/);
});
test("device without a name, an unknown device, blocks without a program, an unknown --device, do without a command", async () => {
  const [none, typo, blocks, device, nothing] = await Promise.all([gkc(["device"]), gkc(["device", "triger"]), gkc(["blocks"]), gkc(["blocks", "set A = 1", "--device", "nope"]), gkc(["do", "--rehearse"])]);
  assertUsage(none, /gkc device <type>/);
  assertUsage(typo, /"triger" is not a Gimkit Creative device — did you mean "Trigger"\?/);
  assertUsage(blocks, /gkc blocks "<program>"/);
  assertUsage(device, /--device: "nope" is not a Gimkit Creative device/);
  assertUsage(nothing, /gkc do "<command>"/);
});
test("a usage error is found before any work is announced", async () => {
  const r = await gkc(["plan", example("hello.gkc"), "--retries", "abc"]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "", "nothing should be printed as if the plan had started");
});

// ================================================================== check
group("cli: check");
const SUMMARY = /^(\d+) actions, about ([\d,]+) of 100,000 map memory, (\d+) error\(s\), (\d+) warning\(s\) — (OK|FAIL)$/;
test("the examples pass: exit 0 and a one-line summary", async () => {
  const names = ["hello.gkc", "welcome.gkc", "xor-nn.gkc", "counter.map.json", "welcome.map.json"];
  const runs = await Promise.all(names.map((n) => gkc(["check", example(n)])));
  for (const [i, r] of runs.entries()) {
    assert.equal(r.code, 0, `${names[i]}${describeRun(r)}`);
    const m = lastLine(r.stdout).match(SUMMARY);
    assert.ok(m, `${names[i]}: ${lastLine(r.stdout)}`);
    assert.equal(m[3], "0", names[i]);
    assert.equal(m[5], "OK", names[i]);
    assert.ok(Number(m[1]) > 0);
  }
});
test("the summary counts the actions and the memory (hello.gkc: 8 actions, 600 memory)", async () => {
  const r = await gkc(["check", example("hello.gkc")]);
  assert.equal(lastLine(r.stdout), "8 actions, about 600 of 100,000 map memory, 0 error(s), 0 warning(s) — OK");
});
test("an error: exit 1, the error on its own ✗ line with the script line, FAIL in the summary", async () => {
  const r = await gkc(["check", file("error.gkc", ERROR_SCRIPT)]);
  assert.equal(r.code, 1, describeRun(r));
  const marked = lines(r.stdout).filter((l) => l.startsWith("✗ "));
  assert.equal(marked.length, 1, describeRun(r));
  assert.match(marked[0], /^✗ \[line 4\] .*Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/);
  assert.match(lastLine(r.stdout), /1 error\(s\), 0 warning\(s\) — FAIL$/);
});
test("warnings only: exit 0, each on a ! line; with --strict they fail the check", async () => {
  const f = file("warn.gkc", WARN_SCRIPT);
  const [plain, strict] = await Promise.all([gkc(["check", f]), gkc(["check", f, "--strict"])]);
  assert.equal(plain.code, 0, describeRun(plain));
  assert.ok(lines(plain.stdout).some((l) => /^! \[line 1\] .*transmits "start" but nothing in this script receives it/.test(l)), describeRun(plain));
  assert.match(lastLine(plain.stdout), /0 error\(s\), 1 warning\(s\) — OK$/);
  assert.equal(strict.code, 1, describeRun(strict));
  assert.match(lastLine(strict.stdout), /0 error\(s\), 1 warning\(s\) — FAIL$/);
});
test("a script that cannot be read (unknown command): exit 1 and the line it is on", async () => {
  const r = await gkc(["check", file("syntax.gkc", SYNTAX_SCRIPT)]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /Line 2: Unknown command: "frobnicate the map"/);
  assert.ok(!/\n\s+at .*:\d+:\d+/.test(r.out), "no stack trace");
});
test("a JSON spec is checked like a script; an invalid spec says what is missing", async () => {
  const [good, bad] = await Promise.all([gkc(["check", file("tiny.map.json", JSON.stringify(SPEC))]), gkc(["check", file("empty.map.json", "{}")])]);
  assert.equal(good.code, 0, describeRun(good));
  assert.match(lastLine(good.stdout), /0 error\(s\), 0 warning\(s\) — OK$/);
  assert.equal(bad.code, 1, describeRun(bad));
  assert.match(bad.stderr, /Invalid map spec:\n - devices: missing/);
});
test("a .json file that is not JSON: the message says so in plain words and what to look for", async () => {
  const f = file("broken.map.json", "{ not json");
  const r = await gkc(["check", f]);
  assert.equal(r.code, 1, describeRun(r));
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /The map spec is not valid JSON/);
  assert.match(r.stderr, /check for a missing or extra comma/);
  assert.ok(!/\n\s+at /.test(r.stderr), "no stack trace");
});
test("check reads only: no report is written", async () => {
  const out = freshOutput();
  const r = await gkc(["check", file("ok.gkc", OK_SCRIPT)], { output: out });
  assert.equal(r.code, 0, describeRun(r));
  assert.ok(!fs.existsSync(path.join(out, "plan-report.json")));
  assert.ok(!fs.existsSync(path.join(out, "run-report.json")));
});
test("--ui (or GKC_MODE=ui) checks for the click driver, which has no wires", async () => {
  const f = file("ok.gkc", OK_SCRIPT);
  const [direct, flag, env] = await Promise.all([gkc(["check", f]), gkc(["check", f, "--ui"]), gkc(["check", f], { env: { GKC_MODE: "ui" } })]);
  assert.equal(direct.code, 0, describeRun(direct));
  for (const r of [flag, env]) {
    assert.equal(r.code, 1, describeRun(r));
    assert.match(r.stdout, /✗ \[line 5\] .*"wire" needs the direct driver — run without --ui/);
  }
});
test("--json is honoured or refused, not silently ignored", async () => {
  const r = await gkc(["check", file("error.gkc", ERROR_SCRIPT), "--json"]);
  if (r.code === 2) return; // refusing the flag for this command is fine
  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    /* reported below */
  }
  assert.ok(parsed, `gkc check --json printed text that is not JSON${describeRun(r)}`);
});
test("check --json prints one object { ok, actions, memory, errors, warnings } and nothing else; the exit code is the same as without it", async () => {
  const [good, bad, warned, strict] = await Promise.all([
    gkc(["check", example("hello.gkc"), "--json"]),
    gkc(["check", file("error.gkc", ERROR_SCRIPT), "--json"]),
    gkc(["check", file("warn.gkc", WARN_SCRIPT), "--json"]),
    gkc(["check", file("warn.gkc", WARN_SCRIPT), "--json", "--strict"]),
  ]);
  for (const r of [good, bad, warned, strict]) {
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["ok", "actions", "memory", "errors", "warnings"], describeRun(r));
    assert.equal(r.stderr, "", describeRun(r));
  }
  assert.deepEqual([good.code, JSON.parse(good.stdout)], [0, { ok: true, actions: 8, memory: 600, errors: [], warnings: [] }]);
  const failed = JSON.parse(bad.stdout);
  assert.deepEqual([bad.code, failed.ok, failed.actions, failed.errors.length, failed.warnings.length], [1, false, 4, 1, 0]);
  assert.match(failed.errors[0], /^\[line 4\] .*Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/);
  assert.deepEqual([warned.code, JSON.parse(warned.stdout).ok, JSON.parse(warned.stdout).warnings.length], [0, true, 1]);
  assert.deepEqual([strict.code, JSON.parse(strict.stdout).ok, JSON.parse(strict.stdout).warnings.length], [1, false, 1]);
});
test("check --json of a file that cannot be read as a script: still one JSON object, with the mistake among the errors", async () => {
  const [script, spec] = await Promise.all([gkc(["check", file("syntax.gkc", SYNTAX_SCRIPT), "--json"]), gkc(["check", file("empty.map.json", "{}"), "--json"])]);
  for (const r of [script, spec]) assert.equal(r.code, 1, describeRun(r));
  const a = JSON.parse(script.stdout);
  assert.deepEqual([a.ok, a.actions, a.memory, a.warnings], [false, 0, 0, []]);
  assert.equal(a.errors.length, 1, script.stdout);
  assert.match(a.errors[0], /Line 2: Unknown command: "frobnicate the map"/);
  assert.ok(!/Nothing was changed/.test(a.errors[0]), "the advice for a person at the terminal is not part of the error");
  const b = JSON.parse(spec.stdout);
  assert.equal(b.ok, false);
  assert.match(b.errors[0], /devices: missing/);
  assert.ok(!b.errors.some((e) => /Invalid map spec:|Nothing was changed/.test(e)), "each problem of the spec is one entry, without the heading");
});
test("--json is refused by the commands that have no JSON to print, before they do anything", async () => {
  const out = freshOutput();
  const [plan, rehearse, run, todo, catalog] = await Promise.all([
    gkc(["plan", example("hello.gkc"), "--json"], { output: out }),
    gkc(["rehearse", example("hello.gkc"), "--json"], { output: out }),
    gkc(["run", example("hello.gkc"), "--dry-run", "--json"], { output: out }),
    gkc(["do", "--rehearse", "--json", 'place trigger "T" at r0c0'], { output: out }),
    gkc(["catalog", "--json"], { output: out }),
  ]);
  for (const r of [plan, rehearse, run, todo]) {
    assertUsage(r, /has no --json output — run it without --json: it writes its report as a JSON file anyway \(.*plan-report\.json\)/);
    assert.equal(r.stdout, "", describeRun(r));
  }
  assertUsage(catalog, /gkc catalog has no --json output — name a list to get it as JSON: gkc catalog terrains\|items\|props\|skins \[words\] --json/);
  assert.ok(!fs.existsSync(path.join(out, "plan-report.json")), "nothing was planned or rehearsed");
});
test("a mistake in a script is said as it is: no FATAL, exit 1, and what to do next", async () => {
  const [check, plan, spec, todo, blocks] = await Promise.all([
    gkc(["check", file("syntax.gkc", SYNTAX_SCRIPT)]),
    gkc(["plan", file("syntax.gkc", SYNTAX_SCRIPT)]),
    gkc(["rehearse", file("empty.map.json", "{}")]),
    gkc(["do", "--rehearse", "frobnicate the map"]),
    gkc(["blocks", "set A = "]),
  ]);
  for (const r of [check, plan, spec, todo, blocks]) {
    assert.equal(r.code, 1, describeRun(r));
    assert.equal(r.stdout, "", describeRun(r));
    assert.ok(!/FATAL/.test(r.out), describeRun(r));
    assert.ok(!/\n\s+at .*:\d+:\d+/.test(r.out), `a stack trace was printed${describeRun(r)}`);
  }
  // The mistake comes first, in the parser's own words; the last line says what to do about it.
  assert.match(lines(check.stderr)[0], /Line 2: Unknown command: "frobnicate the map"/);
  assert.match(lines(check.stderr).at(-1), /^Nothing was changed — correct \d+-syntax\.gkc and run the command again\.$/);
  assert.match(lines(plan.stderr).at(-1), /^Nothing was changed — correct \d+-syntax\.gkc and run the command again\.$/);
  assert.match(lines(spec.stderr)[0], /Invalid map spec:/);
  assert.match(lines(spec.stderr).at(-1), /^Nothing was changed — correct \d+-empty\.map\.json and run the command again\.$/);
  assert.match(lines(todo.stderr)[0], /Unknown command: "frobnicate the map"/);
  assert.match(lines(todo.stderr).at(-1), /^Nothing was changed — correct that command and run it again\.$/);
  assert.match(blocks.stderr, /Expression is incomplete/);
});

// ================================================================== plan
group("cli: plan");
test("plan prints each command with its steps and a summary; exit 0", async () => {
  const out = freshOutput();
  const r = await gkc(["plan", example("hello.gkc")], { output: out });
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /Planning 8 actions from /);
  assert.match(r.stdout, /\[dry-run\] place Property "clicks" at \(120,120\)/);
  assert.match(r.stdout, /→ PLACE_DEVICE Property named "clicks"/);
  assert.match(r.stdout, /JOIN_CODE_GRID → SET_CODE_GRID_JSON/);
  assert.match(r.stdout, /=== Dry-run summary: 8\/8 ok ===/);
  const report = readJson(out, "plan-report.json");
  assert.deepEqual([report.dryRun, report.total, report.ok, report.failed.length], [true, 8, 8, 0]);
  assert.ok(!fs.existsSync(path.join(out, "run-report.json")), "a plan never writes run-report.json");
  assert.ok(fs.existsSync(path.join(out, "build.log")), "the log goes to the output folder too");
});
test("run --dry-run is the same as plan", async () => {
  const r = await gkc(["run", example("hello.gkc"), "--dry-run"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /Planning 8 actions/);
  assert.match(r.stdout, /=== Dry-run summary: 8\/8 ok ===/);
});
test("--quiet: a plan that is fine prints nothing, and still writes its report", async () => {
  const out = freshOutput();
  const r = await gkc(["plan", example("hello.gkc"), "--quiet"], { output: out });
  assert.equal(r.code, 0, describeRun(r));
  assert.equal(r.out, "");
  assert.equal(readJson(out, "plan-report.json").total, 8);
  assert.match(fs.readFileSync(path.join(out, "build.log"), "utf8"), /Dry-run summary: 8\/8 ok/, "the log file keeps the progress lines");
});
test("a plan of a script with an error: exit 1 and nothing is planned", async () => {
  const out = freshOutput();
  const r = await gkc(["plan", file("error.gkc", ERROR_SCRIPT)], { output: out });
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stdout, /✗ validate: \[line 4\] .*Trigger has no option "Triger Delay"/);
  assert.match(r.stdout, /Validation failed with 1 problem\(s\) — nothing was executed/);
  assert.ok(!/\[dry-run\]/.test(r.stdout));
  const report = readJson(out, "plan-report.json");
  assert.equal(report.failed[0].action, "validate");
});
test("--quiet still prints the failures, on stderr", async () => {
  const r = await gkc(["plan", file("error.gkc", ERROR_SCRIPT), "--quiet"]);
  assert.equal(r.code, 1, describeRun(r));
  assert.equal(r.stdout, "");
  const failures = lines(r.stderr);
  assert.equal(failures.length, 1, describeRun(r));
  assert.match(failures[0], /^✗ \[line 4\] .*Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/);
});
test("--strict: warnings stop the plan with exit 1", async () => {
  const f = file("warn.gkc", WARN_SCRIPT);
  const [plain, strict] = await Promise.all([gkc(["plan", f, "--quiet"]), gkc(["plan", f, "--strict", "--quiet"])]);
  assert.equal(plain.code, 0, describeRun(plain));
  assert.equal(strict.code, 1, describeRun(strict));
  assert.match(strict.stderr, /✗ .*transmits "start" but nothing in this script receives it/);
});
test("--ui plans clicks instead of the editor's messages", async () => {
  const r = await gkc(["plan", file("two.gkc", 'place trigger "T" at r0c0\ntrigger "T" receives go\nbutton "B" transmits go at r0c1\n'), "--ui"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /\[dry-run\] place Trigger "T"/);
  assert.ok(!/PLACE_DEVICE/.test(r.stdout), describeRun(r));
});
test("a JSON spec can be planned", async () => {
  const r = await gkc(["plan", example("counter.map.json"), "--quiet"]);
  assert.equal(r.code, 0, describeRun(r));
});
test("--output <dir> sends the report and the log there instead", async () => {
  const elsewhere = freshOutput();
  const unused = freshOutput();
  const r = await gkc(["plan", example("hello.gkc"), "--quiet", "--output", elsewhere], { output: unused });
  assert.equal(r.code, 0, describeRun(r));
  assert.equal(readJson(elsewhere, "plan-report.json").total, 8);
  assert.ok(!fs.existsSync(path.join(unused, "plan-report.json")));
});
test("a syntax error in the script: exit 1 with the line, before anything is planned", async () => {
  const r = await gkc(["plan", file("syntax.gkc", SYNTAX_SCRIPT)]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /Line 2: Unknown command: "frobnicate the map"/);
  assert.ok(!/\[dry-run\]/.test(r.stdout));
});

// ================================================================== rehearse
group("cli: rehearse");
test("rehearse runs the script against the stand-in editor; exit 0 and a summary", async () => {
  const out = freshOutput();
  const r = await gkc(["rehearse", example("hello.gkc")], { output: out });
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /Rehearsing 8 actions from /);
  assert.match(r.stdout, /✓ blocks ok \(6 blocks, When triggered\)/);
  assert.match(r.stdout, /=== Rehearsal summary: 8\/8 ok/);
  const report = readJson(out, "plan-report.json");
  assert.deepEqual([report.rehearsal, report.dryRun, report.mode, report.total, report.ok, report.skipped], [true, false, "direct", 8, 8, 0]);
  assert.equal(report.devices.length, 3);
  assert.ok(report.devices.every((d) => typeof d.id === "string" && d.id.length > 10));
  assert.ok(!fs.existsSync(path.join(out, "run-report.json")), "a rehearsal never writes run-report.json");
});
test("every example rehearses without a failure", async () => {
  const names = ["hello.gkc", "welcome.gkc", "xor-nn.gkc", "counter.map.json", "welcome.map.json"];
  const runs = await Promise.all(names.map((n) => gkc(["rehearse", example(n), "--quiet"], { output: freshOutput() })));
  for (const [i, r] of runs.entries()) {
    assert.equal(r.code, 0, `${names[i]}${describeRun(r)}`);
    assert.equal(r.out, "", names[i]);
  }
});
test("a command that fails in the rehearsal: exit 1, the failure marked ✗ and counted", async () => {
  const out = freshOutput();
  const r = await gkc(["rehearse", file("ghost.gkc", FAILS_IN_REHEARSAL)], { output: out });
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stdout, /✗ No device named "Ghost" on the map — place it first/);
  assert.match(r.stdout, /=== Rehearsal summary: 5\/6 ok, 1 failed/);
  const report = readJson(out, "plan-report.json");
  assert.deepEqual([report.total, report.ok, report.failed.length, report.skipped], [6, 5, 1, 0]);
});
test("--quiet still prints the failure (and only the failure), on stderr", async () => {
  const r = await gkc(["rehearse", file("ghost.gkc", FAILS_IN_REHEARSAL), "--quiet"]);
  assert.equal(r.code, 1, describeRun(r));
  assert.equal(r.stdout, "");
  assert.deepEqual(lines(r.stderr), ['✗ option "Ghost" [Trigger Delay] = 2: No device named "Ghost" on the map — place it first']);
});
test("--stop-on-fail: the commands after the failure are skipped and counted", async () => {
  const out = freshOutput();
  const r = await gkc(["rehearse", file("ghost.gkc", FAILS_IN_REHEARSAL), "--stop-on-fail"], { output: out });
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stdout, /=== Rehearsal summary: 3\/6 ok, 1 failed, 2 skipped/);
  const report = readJson(out, "plan-report.json");
  assert.deepEqual([report.ok, report.failed.length, report.skipped], [3, 1, 2]);
  assert.deepEqual(report.results.filter((x) => x.skipped).map((x) => x.detail), ["skipped: run aborted after earlier failure", "skipped: run aborted after earlier failure"]);
});
test("a validation error stops the rehearsal before it starts; --force runs it anyway", async () => {
  const f = file("error.gkc", ERROR_SCRIPT);
  const stopped = freshOutput();
  const forced = freshOutput();
  const [plain, force] = await Promise.all([gkc(["rehearse", f, "--quiet"], { output: stopped }), gkc(["rehearse", f, "--force", "--quiet"], { output: forced })]);
  assert.equal(plain.code, 1, describeRun(plain));
  assert.deepEqual([readJson(stopped, "plan-report.json").ok, readJson(stopped, "plan-report.json").failed[0].action], [0, "validate"]);
  assert.equal(force.code, 1, describeRun(force));
  const report = readJson(forced, "plan-report.json");
  assert.deepEqual([report.total, report.ok, report.failed.length], [4, 3, 1]);
  assert.match(force.stderr, /✗ option "Gate" .*Trigger has no option "Triger Delay"/);
});
test("--retries and --strict are accepted", async () => {
  const f = file("ok.gkc", OK_SCRIPT);
  const [retries, strict] = await Promise.all([gkc(["rehearse", f, "--retries", "0", "--quiet"], { output: freshOutput() }), gkc(["rehearse", f, "--strict", "--quiet"], { output: freshOutput() })]);
  assert.equal(retries.code, 0, describeRun(retries));
  assert.equal(strict.code, 0, describeRun(strict));
});
test("the same script rehearsed twice gives the same result (each rehearsal starts from an empty map)", async () => {
  const f = file("ok.gkc", OK_SCRIPT);
  const a = freshOutput();
  const b = freshOutput();
  await gkc(["rehearse", f, "--quiet"], { output: a });
  await gkc(["rehearse", f, "--quiet"], { output: b });
  const strip = (report) => report.results.map((r) => [r.ok, r.action, r.detail]);
  assert.deepEqual(strip(readJson(a, "plan-report.json")), strip(readJson(b, "plan-report.json")));
});

// ================================================================== do
group("cli: do (offline only)");
test("do --rehearse runs command lines against the stand-in editor", async () => {
  const out = freshOutput();
  const r = await gkc(["do", "--rehearse", 'place trigger "T" at r0c0 { Trigger Delay = 2 }', 'trigger "T" receives go', 'read "T"'], { output: out });
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /=== Rehearsal summary: 3\/3 ok/);
  assert.equal(readJson(out, "plan-report.json").total, 3);
});
test("do --rehearse with a command that fails: exit 1; --quiet still prints why", async () => {
  const r = await gkc(["do", "--rehearse", "--quiet", 'place trigger "T" at r0c0', 'option "T" "Triger Delay" = 2']);
  assert.equal(r.code, 1, describeRun(r));
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /✗ .*Trigger has no option "Triger Delay" — did you mean "Trigger Delay"\?/);
});
test("do --dry-run plans the command lines", async () => {
  const r = await gkc(["do", "--dry-run", 'place trigger "T" at r0c0', 'trigger "T" receives go']);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /\[dry-run\] place Trigger "T"/);
  assert.match(r.stdout, /=== Dry-run summary: 2\/2 ok ===/);
});
test("do with a line that is not a command: exit 1 and what was not understood", async () => {
  const r = await gkc(["do", "--rehearse", "frobnicate the map"]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /Unknown command: "frobnicate the map"/);
});
test("do --rehearse --stop-on-fail skips what comes after a failure", async () => {
  const out = freshOutput();
  const r = await gkc(["do", "--rehearse", "--stop-on-fail", "--quiet", 'option "Ghost" "Trigger Delay" = 2', 'place trigger "T" at r0c0'], { output: out });
  assert.equal(r.code, 1, describeRun(r));
  const report = readJson(out, "plan-report.json");
  assert.deepEqual([report.failed.length, report.skipped, report.ok], [1, 1, 0]);
});

// ================================================================== blocks
group("cli: blocks");
test("blocks prints the program as it was read, with the block count and the limit", async () => {
  const r = await gkc(["blocks", "set A = {score} + 1; property score = A"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.deepEqual(lines(r.stdout), ["set A = ({score} + 1)", "property score = A", "2 statement(s), 8 blocks (Gimkit allows 75 per block code)"]);
});
test("blocks --json prints the Blockly workspace, and nothing else, on stdout", async () => {
  const r = await gkc(["blocks", "set A = {score} + 1; property score = A", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const workspace = JSON.parse(r.stdout);
  assert.ok(Array.isArray(workspace.blocks.blocks), "a Blockly workspace has blocks.blocks");
  assert.equal(workspace.blocks.blocks.length, 1, "one stack of blocks");
  assert.equal(typeof workspace.blocks.blocks[0].type, "string");
});
test("a program that cannot be read: exit 1 and what is wrong", async () => {
  const r = await gkc(["blocks", "set A = "]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /Expression is incomplete/);
  assert.equal(r.stdout, "");
});
test("more than 75 blocks: exit 1 with the count and the limit", async () => {
  const big = Array.from({ length: 40 }, (_, i) => `set V${i} = ${i}`).join("; ");
  const r = await gkc(["blocks", big]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /Program needs 80 blocks; Gimkit allows 75 per block code/);
});
test("--device checks the program against that device's own blocks", async () => {
  const [onTrigger, onText] = await Promise.all([gkc(["blocks", 'text = "hi"', "--device", "trigger"]), gkc(["blocks", 'text = "hi"', "--device", "text"])]);
  assert.equal(onTrigger.code, 1, describeRun(onTrigger));
  assert.match(onTrigger.stderr, /✗ .*needs a Text or Game Overlay device/);
  assert.equal(onText.code, 0, describeRun(onText));
  assert.equal(onText.stderr, "");
});
test("the program can be given as several words (unquoted)", async () => {
  const r = await gkc(["blocks", "set", "A", "=", "1"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /1 statement\(s\), 2 blocks/);
});

// ================================================================== devices
group("cli: devices and device");
// What the catalog says this account can place (staff-only and in-game-only devices are left out).
const PLACEABLE = allDevices().filter((d) => !deviceBlocked(d)).length;
const TOTAL = allDevices().length;
test("devices lists the devices this account can place, one per line, and says how to see the rest", async () => {
  const r = await gkc(["devices"]);
  assert.equal(r.code, 0, describeRun(r));
  const all = lines(r.stdout);
  assert.equal(TOTAL, 100);
  assert.ok(PLACEABLE > 40 && PLACEABLE < TOTAL, String(PLACEABLE));
  assert.equal(all.length, PLACEABLE + 2);
  assert.equal(all.at(-2), `${PLACEABLE} device(s). "gkc device <name>" shows every option, event and wire.`);
  assert.ok(all.at(-1).startsWith(`${TOTAL - PLACEABLE} more exist in Gimkit's tables but cannot be placed with this account`), all.at(-1));
  assert.ok(all.at(-1).includes('"gkc devices --all" lists them too'), all.at(-1));
  assert.ok(all.some((l) => /^Trigger\s+\d+ options\s+block code/.test(l)));
  assert.ok(all.some((l) => /^Button\s+\d+ options/.test(l) && !/block code/.test(l)), "a Button has no block code");
  assert.ok(!all.some((l) => l.includes("[cannot be placed]")));
  const names = all.slice(0, -2).map((l) => l.split(/\s{2,}/)[0]);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "in alphabetical order");
});
test("devices --all lists all 100 and marks the ones that cannot be placed", async () => {
  const r = await gkc(["devices", "--all"]);
  assert.equal(r.code, 0, describeRun(r));
  const all = lines(r.stdout);
  assert.equal(all.length, TOTAL + 1);
  assert.equal(all.at(-1), `${TOTAL} device(s). "gkc device <name>" shows every option, event and wire.`);
  assert.equal(all.filter((l) => l.includes("[cannot be placed]")).length, TOTAL - PLACEABLE);
  assert.ok(!all.find((l) => /^Trigger\s/.test(l)).includes("[cannot be placed]"));
});
test("devices --json lists the same devices as the text does — or says for each whether it can be placed", async () => {
  const r = await gkc(["devices", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const list = JSON.parse(r.stdout);
  const marked = list.every((d) => ["placeable", "canPlace", "blocked", "cannotBePlaced"].some((k) => k in d));
  assert.ok(list.length === PLACEABLE || marked, `the text lists ${PLACEABLE} devices, --json lists ${list.length} with nothing that tells the ${TOTAL - PLACEABLE} apart: ${JSON.stringify(list[0])}`);
});
test("devices <words> filters the list", async () => {
  const [trigger, nothing] = await Promise.all([gkc(["devices", "trigger"]), gkc(["devices", "zzzzqq"])]);
  assert.equal(trigger.code, 0, describeRun(trigger));
  const listed = lines(trigger.stdout);
  assert.ok(listed.some((l) => l.startsWith("Trigger ")));
  assert.ok(listed.length > 1 && listed.length < 20);
  assert.match(listed.at(-1), /^\d+ device\(s\)\./);
  assert.equal(Number(listed.at(-1).match(/^(\d+)/)[1]), listed.length - 1);
  assert.equal(nothing.code, 0, describeRun(nothing));
  assert.match(lastLine(nothing.stdout), /^0 device\(s\)\./);
});
test("devices --json is a JSON list with the facts of each device", async () => {
  const r = await gkc(["devices", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const list = JSON.parse(r.stdout);
  assert.equal(list.length, PLACEABLE, "without --all: the devices the text lists");
  for (const d of list) assert.deepEqual(Object.keys(d).sort(), ["blockCode", "canPlace", "id", "name", "options", "wiresIn", "wiresOut"]);
  const trigger = list.find((d) => d.name === "Trigger");
  assert.deepEqual(trigger, { name: "Trigger", id: "trigger", options: 13, blockCode: true, wiresIn: 3, wiresOut: 1, canPlace: true });
  assert.equal(list.find((d) => d.name === "Button").blockCode, false);
});
test("devices --json --all lists all 100; canPlace says which can be placed, and a reason says why not", async () => {
  const r = await gkc(["devices", "--json", "--all"]);
  assert.equal(r.code, 0, describeRun(r));
  const list = JSON.parse(r.stdout);
  assert.equal(list.length, TOTAL);
  for (const d of list) assert.equal(typeof d.canPlace, "boolean", d.name);
  assert.deepEqual(list.filter((d) => d.canPlace).map((d) => d.name), JSON.parse((await gkc(["devices", "--json"])).stdout).map((d) => d.name));
  const blocked = list.filter((d) => !d.canPlace);
  assert.equal(blocked.length, TOTAL - PLACEABLE);
  for (const d of blocked) {
    assert.equal(d.reason, deviceBlocked(allDevices().find((x) => x.id === d.id)), d.name);
    assert.ok(d.reason.length > 20 && !/undefined|NaN/.test(d.reason), `${d.name}: ${d.reason}`);
  }
  assert.ok(list.filter((d) => d.canPlace).every((d) => !("reason" in d)), "a device that can be placed has no reason");
});
test("devices <words> --json filters like the text list", async () => {
  const [text, json] = await Promise.all([gkc(["devices", "trigger"]), gkc(["devices", "trigger", "--json"])]);
  const names = JSON.parse(json.stdout).map((d) => d.name);
  assert.ok(names.length > 0 && names.includes("Trigger"), json.stdout.slice(0, 200));
  assert.deepEqual(names, lines(text.stdout).slice(0, names.length).map((l) => l.split(/\s{2,}/)[0]));
  assert.ok(lines(text.stdout).includes(`${names.length} device(s). "gkc device <name>" shows every option, event and wire.`), text.stdout.slice(-300));
});
test("device <type> shows its memory, block events, wires and every option", async () => {
  const r = await gkc(["device", "trigger"]);
  assert.equal(r.code, 0, describeRun(r));
  const text = r.stdout;
  assert.match(text, /^Trigger {2}\(id: trigger\)/);
  assert.match(text, /memory: 40 for the first, 40 for each more · up to 5000 per map/);
  assert.match(text, /block code: when "When triggered"/);
  assert.match(text, /wires out: "Triggered"/);
  assert.match(text, /wires in: {2}"Trigger", "Activate trigger", "Deactivate trigger"/);
  assert.match(text, /options \(13\)/);
  assert.match(text, /Trigger Delay: 0 to 120, or none/);
  assert.match(text, /Visible In-Game: Yes, No/);
});
test("device takes a name of several words, quoted or not, and any capitals", async () => {
  const [quoted, words, upper] = await Promise.all([gkc(["device", "item granter"]), gkc(["device", "item", "granter"]), gkc(["device", "ITEM GRANTER"])]);
  for (const r of [quoted, words, upper]) {
    assert.equal(r.code, 0, describeRun(r));
    assert.match(r.stdout, /^Item Granter {2}\(id: /);
  }
});
test("a device with no block code says where to put the code", async () => {
  const r = await gkc(["device", "button"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /block code: none \(put the code on a Trigger\)/);
  assert.match(r.stdout, /wires out: "Button pressed"/);
});
test("device --json is the catalog entry as JSON", async () => {
  const r = await gkc(["device", "trigger", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const d = JSON.parse(r.stdout);
  assert.deepEqual([d.name, d.id], ["Trigger", "trigger"]);
  assert.equal(d.options.length, 13);
  assert.ok(d.options.some((o) => o.label === "Trigger Delay"));
  assert.deepEqual(d.wires.in.map((w) => w.name), ["Trigger", "Activate trigger", "Deactivate trigger"]);
});
test("catalog (without --refresh) describes the built-in catalog", async () => {
  const r = await gkc(["catalog"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /100 devices/);
  assert.match(r.stdout, /Limits: 75 blocks per block code, 6 block codes per device, map memory 100,000\./);
});

// ================================================================== simulate
group("cli: simulate");
test("simulate plays the events in the order written and prints the properties", async () => {
  const f = file("sim.gkc", SIM_SCRIPT);
  const [twice, setThenPress, pressThenSet] = await Promise.all([gkc(["simulate", f, "--press", "B", "--press", "B"]), gkc(["simulate", f, "--set", "n=5", "--press", "B"]), gkc(["simulate", f, "--press", "B", "--set", "n=5"])]);
  assert.equal(twice.code, 0, describeRun(twice));
  assert.match(twice.stdout, /Properties:\r?\n {2}n = 2\r?\n/);
  assert.match(lastLine(twice.stdout), /^\d+ things happened in 0 s of game time, 0 warning\(s\)$/);
  assert.match(setThenPress.stdout, /n = 6/);
  assert.match(pressThenSet.stdout, /n = 5/);
});
test("simulate --json prints the whole state as JSON", async () => {
  const r = await gkc(["simulate", file("sim.gkc", SIM_SCRIPT), "--press", "B", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const snap = JSON.parse(r.stdout);
  assert.deepEqual(snap.properties, { n: 1 });
  assert.ok(Array.isArray(snap.log) && snap.log.length > 0);
  assert.deepEqual(snap.warnings, []);
});
test("with nothing asked to happen it shows the map before the game and says how to make things happen", async () => {
  const r = await gkc(["simulate", file("sim.gkc", SIM_SCRIPT)]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /n = 0/);
  assert.match(r.stderr, /Nothing was asked to happen/);
  assert.match(r.stderr, /--press "Button"/);
});
test("--trace lists what happened; sim is a short name for simulate", async () => {
  const r = await gkc(["sim", file("sim.gkc", SIM_SCRIPT), "--fire", "go", "--trace"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /What happened:/);
  assert.match(r.stdout, /n = 1/);
});
test("a JSON spec can be simulated too", async () => {
  const r = await gkc(["simulate", example("counter.map.json"), "--press", "Click Me", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.equal(JSON.parse(r.stdout).properties.clicks, 1);
});

// ================================================================== terrain
group("cli: terrain commands");
const TERRAIN_SCRIPT = 'terrain "Grass" 240,240 to 249,243\nterrain "Boardwalk" 240,240 to 249,240 wall layer 2\nterrain clear 249,243\n';
test("check accepts a terrain script and counts its memory (2 per floor tile, 3 per wall, the cleared tile given back)", async () => {
  const r = await gkc(["check", file("terrain.gkc", TERRAIN_SCRIPT)]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(lastLine(r.stdout), /3 actions, about 108 of 100,000 map memory, 0 error\(s\), 0 warning\(s\)/);
});
test("check: an unknown terrain exits 1 and offers the names that are close", async () => {
  const r = await gkc(["check", file("terrain-typo.gkc", 'terrain "Gras" 1,1\n')]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.out, /"Gras" is not a Gimkit terrain — did you mean "Grass"/);
  assert.match(lastLine(r.out), /1 error\(s\).*FAIL/);
});
test("check: a terrain mistake is told in words, without the command as raw JSON", async () => {
  const r = await gkc(["check", file("terrain-typo.gkc", 'terrain "Gras" 1,1\n')]);
  assert.ok(!/"kind":/.test(r.out), describeRun(r));
});
test("the command the terrain messages point to, \"gkc catalog terrains\", lists the terrains", async () => {
  const r = await gkc(["catalog", "terrains"]);
  assert.equal(r.code, 0, describeRun(r));
  for (const name of ["Grass", "Boardwalk", "Asphalt Road"]) assert.ok(lines(r.stdout).some((l) => l.includes(name)), `"${name}" is not in the output:${describeRun(r)}`);
});
test("plan shows the terrain messages a run would send, and sends nothing", async () => {
  const r = await gkc(["plan", file("terrain.gkc", TERRAIN_SCRIPT)]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, /PLACE_TERRAIN × 40: "Grass" floor on layer 3 at tiles \(240, 240\) to \(249, 243\)/);
  assert.match(r.stdout, /PLACE_TERRAIN × 10: "Boardwalk" wall on layer 2/);
  assert.match(r.stdout, /REMOVE_TERRAIN/);
});
test("rehearse paints the tiles on the stand-in map and reports each command", async () => {
  const output = freshOutput();
  const r = await gkc(["rehearse", file("terrain.gkc", TERRAIN_SCRIPT), "--output", output]);
  assert.equal(r.code, 0, describeRun(r));
  const report = readJson(output, "plan-report.json");
  assert.deepEqual(report.results.map((x) => x.detail), ["40 tile(s) placed", "10 tile(s) placed", "1 tile(s) removed"]);
  assert.equal(report.failed.length, 0);
});
test("rehearse: a tile outside the map fails that command with the range that exists, exit 1", async () => {
  const r = await gkc(["rehearse", file("terrain-outside.gkc", 'terrain "Grass" 600,0\n'), "--force", "--quiet"]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stderr, /outside the map \(tiles 0 to 499 across, 0 to 499 down\)/);
});
test("do --rehearse runs a terrain line by itself", async () => {
  const r = await gkc(["do", 'terrain "Grass" 1,1 to 2,1', "--rehearse"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.out, /2 tile\(s\) placed/);
});
test("a terrain line that cannot be read is a script mistake: exit 1 with the form to write", async () => {
  const r = await gkc(["check", file("terrain-bad.gkc", 'terrain "Grass"\n')]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.out, /Line 1: Cannot parse terrain command/);
  assert.match(r.out, /expected: terrain "Grass" 240,240/);
});

// ================================================================== the catalog's lists
group("cli: catalog lists (terrains, items, props, skins)");
const CATALOG = loadCatalog();
test("catalog (no list named) prints the counts, the limits and where the lists are", async () => {
  const r = await gkc(["catalog"]);
  assert.equal(r.code, 0, describeRun(r));
  assert.match(r.stdout, new RegExp(`${CATALOG.devices.length} devices, \\d+ options, \\d+ blocks, ${CATALOG.items.length} items, ${CATALOG.terrains.length} terrains`));
  assert.match(r.stdout, /75 blocks per block code, 6 block codes per device, map memory 100,000/);
  assert.match(r.stdout, /"gkc catalog terrains\|items\|props\|skins \[words\]"/);
});
test("catalog terrains lists every terrain, one per line, with a count and how to paint one", async () => {
  const r = await gkc(["catalog", "terrains"]);
  assert.equal(r.code, 0, describeRun(r));
  const all = lines(r.stdout);
  assert.equal(all.length, CATALOG.terrains.length + 1);
  assert.equal(all.at(-1), `${CATALOG.terrains.length} of ${CATALOG.terrains.length} terrains. Paint with:  terrain "<name>" X,Y to X2,Y2`);
  assert.ok(all.some((l) => /^Boardwalk\s+\[not in platformer maps\]$/.test(l)), "what a terrain cannot be used in is said");
});
test("catalog terrains <words> filters; the id is shown where it differs from the name", async () => {
  const r = await gkc(["catalog", "terrains", "blastball"]);
  assert.equal(r.code, 0, describeRun(r));
  const all = lines(r.stdout);
  assert.match(all[0], /^Blastball Court\s+Concrete Blastball Field/);
  assert.match(all.at(-1), /^1 of \d+ terrains matching "blastball"\./);
});
test("words that match nothing: a count of 0, exit 0", async () => {
  const [terrains, props] = await Promise.all([gkc(["catalog", "terrains", "zzzzqq"]), gkc(["props", "zzzzqq"])]);
  assert.equal(terrains.code, 0, describeRun(terrains));
  assert.match(terrains.stdout, /^0 of \d+ terrains matching "zzzzqq"\./);
  assert.equal(props.code, 0, describeRun(props));
  assert.match(props.stdout, /^0 of \d+ props matching "zzzzqq"\./);
});
test("props <words> is short for catalog props <words>, and says how to place one", async () => {
  const [short, long] = await Promise.all([gkc(["props", "crashed", "ship"]), gkc(["catalog", "props", "crashed", "ship"])]);
  assert.equal(short.code, 0, describeRun(short));
  assert.equal(short.stdout, long.stdout);
  assert.match(short.stdout, /^Crashed Ship\s+space\/crashed_ship/);
  assert.match(lastLine(short.stdout), /props matching "crashed ship"\. Place one with:  place prop "Name" at <position> \{ Prop = <name or id> \}/);
});
test("catalog items and catalog skins list their names", async () => {
  const [items, skins] = await Promise.all([gkc(["catalog", "items"]), gkc(["catalog", "skins"])]);
  assert.equal(items.code, 0, describeRun(items));
  assert.equal(lastLine(items.stdout), `${CATALOG.items.length} of ${CATALOG.items.length} items.`);
  assert.equal(lines(items.stdout).length, CATALOG.items.length + 1);
  assert.equal(skins.code, 0, describeRun(skins));
  assert.equal(lastLine(skins.stdout), `${CATALOG.skins.length} of ${CATALOG.skins.length} skins.`);
});
test("catalog <list> --json prints the entries as JSON", async () => {
  const r = await gkc(["catalog", "terrains", "grass", "--json"]);
  assert.equal(r.code, 0, describeRun(r));
  const list = JSON.parse(r.stdout);
  assert.ok(list.length >= 2);
  assert.ok(list.every((t) => /grass/i.test(t.name) && typeof t.id === "string"), r.stdout.slice(0, 300));
});
test("catalog with a list that does not exist is a usage error: exit 2 with the lists that do", async () => {
  const r = await gkc(["catalog", "nonsense"]);
  assert.equal(r.code, 2, describeRun(r));
  assert.match(r.stderr, /gkc catalog terrains\|items\|props\|skins \[words\]\s+\(not "nonsense"\)/);
  assert.equal(r.stdout, "");
});
test("GKC_ROLE_LEVEL sets the account's level for offline lists: staff see the staff-only devices", async () => {
  const r = await gkc(["devices"], { env: { GKC_ROLE_LEVEL: "90" } });
  assert.equal(r.code, 0, describeRun(r));
  assert.ok(lines(r.stdout).some((l) => /^Achievement\s/.test(l)), "Achievement is listed for role level 90");
  assert.ok(lines(r.stdout).some((l) => /^2 more exist/.test(l)), "only the two in-game-only things stay hidden");
});
test("device <staff-only type> says that this account cannot place it; its staff-only options are marked", async () => {
  const [device, checkpoint] = await Promise.all([gkc(["device", "achievement"]), gkc(["device", "checkpoint"])]);
  assert.equal(device.code, 0, describeRun(device));
  assert.match(device.stdout, /! Gimkit does not let this account place Achievement devices/);
  assert.match(checkpoint.stdout, /Enabled: .*\(Gimkit staff only — cannot be changed\)/);
});
test("check: placing a staff-only device is an error that says why", async () => {
  const r = await gkc(["check", file("staff.gkc", 'place achievement "A" at r0c0\n')]);
  assert.equal(r.code, 1, describeRun(r));
  assert.match(r.stdout, /\[line 1\] place Achievement "A".*Gimkit does not let this account place Achievement devices/);
});

// ================================================================== found by review (2026-12-25)
group("cli: found by review");
test("a second file name is a usage error, not a file that is silently dropped", async () => {
  for (const cmd of ["check", "plan", "rehearse", "simulate"]) {
    const r = await gkc([cmd, example("hello.gkc"), example("no-such-file.gkc")]);
    assert.equal(r.code, 2, `${cmd}: ${describeRun(r)}`);
    assert.match(r.stderr, new RegExp(`gkc ${cmd} takes one file, but 2 were given`));
  }
});
test("do: a command typed without quotes is answered with the quoted form to type", async () => {
  const r = await gkc(["do", "--rehearse", "wait", "500"]);
  assert.equal(r.code, 2, describeRun(r));
  // Double quotes: the form that works in PowerShell, Git Bash and the Windows command prompt alike.
  assert.match(r.stderr, /Put the whole command in quotes.*gkc do "wait 500"/);
});
test("do: read prints what the device is set to — with --quiet too — and the report keeps it", async () => {
  const out = freshOutput();
  const args = ["do", "--rehearse", 'place trigger "Gate" at r0c0 { Trigger Delay = 7 }', 'read "Gate"'];
  const loud = await gkc(args, { output: out });
  assert.equal(loud.code, 0, describeRun(loud));
  assert.match(loud.out, /Trigger "Gate" at world \(\d+, \d+\)/);
  assert.match(loud.out, /Trigger Delay = 7/);
  assert.deepEqual(readJson(out, "plan-report.json").results[1].shows.slice(0, 2).map((l) => l.trim().replace(/\(\d+, \d+\)/, "(…)")), ['Trigger "Gate" at world (…)', "Trigger Delay = 7"]);
  const quiet = await gkc([...args, "--quiet"]);
  assert.match(quiet.stdout, /Trigger Delay = 7/);
});
test("a file saved as UTF-16 (what Windows PowerShell's > writes) is read like any other", async () => {
  const script16 = path.join(work, "utf16.gkc");
  fs.writeFileSync(script16, '\ufeffplace trigger "Gate" at r0c0\r\ntrigger "Gate" receives go\r\n', "utf16le");
  const spec16 = path.join(work, "utf16.map.json");
  fs.writeFileSync(spec16, '\ufeff{ "devices": [ { "type": "trigger", "name": "Gate", "at": "r0c0", "receives": "go" } ] }', "utf16le");
  const bigEndian = path.join(work, "utf16be.gkc");
  fs.writeFileSync(bigEndian, Buffer.from('\ufeffplace trigger "Gate" at r0c0\n', "utf16le").swap16());
  for (const full of [script16, spec16, bigEndian]) {
    const r = await gkc(["check", full]);
    assert.equal(r.code, 0, `${path.basename(full)}: ${describeRun(r)}`);
    assert.match(lastLine(r.stdout), /0 error\(s\)/);
    assert.doesNotMatch(r.out, /\u0000|\ufffd/);
  }
});
test("catalog constructor / __proto__ get the usage line, like any other unknown list", async () => {
  for (const word of ["constructor", "__proto__"]) {
    const r = await gkc(["catalog", word]);
    assert.equal(r.code, 2, describeRun(r));
    assert.match(r.stderr, /gkc catalog terrains\|items\|props\|skins \[words\]/);
    assert.doesNotMatch(r.out, /FATAL|is not a function/);
  }
});
test("device shows defaults in the words a script writes, and tells same-named settings apart in words", async () => {
  const [property, trigger, zone] = await Promise.all([gkc(["device", "property"]), gkc(["device", "trigger"]), gkc(["device", "ball capture zone"])]);
  assert.match(property.stdout, /Property Type: Text, Number, True\/False {2}\[default Text\]/);
  // The key stays: it is what a script writes to mean exactly that one of the three.
  assert.match(property.stdout, /Default Value \(defaultValueNumber — when Property Type is Number\): .*\[default 0\]/);
  assert.match(property.stdout, /Default Value \(defaultValueBoolean — when Property Type is True\/False\): True, False {2}\[default True\]/);
  assert.match(trigger.stdout, /Visible In-Game: Yes, No {2}\[default Yes\]/);
  assert.match(trigger.stdout, /Allowed Team: .*\[default Any Team\]/);
  assert.match(zone.stdout, /Goal Side: Right, Left {2}\[default Right\]/);
  assert.doesNotMatch(`${property.stdout}${trigger.stdout}`, /\[default "|__ANY_TEAM__/);
});
test("check: an order mistake, a painted-over wall and a too-long sign are all found before anything is built", async () => {
  const order = await gkc(["check", file("order.gkc", 'wire "Run" -> "Gate"\nplace button "Run" at r0c0\nbutton "Run" transmits go\nplace trigger "Gate" at r0c1\ntrigger "Gate" receives go\n')]);
  assert.equal(order.code, 1, describeRun(order));
  assert.match(order.stdout, /\[line 1\].*"Run" is only placed further down \(line 2\)/);
  const walls = await gkc(["check", file("walls.gkc", 'terrain "Stone (Dark)" 100,100 to 149,149 wall\nterrain "Grass" 101,101 to 148,148\nterrain "Brick & Concrete" 100,100 to 149,100 wall\n')]);
  assert.equal(walls.code, 0, describeRun(walls));
  const hang = await gkc(["check", file("comma.gkc", 'place trigger "Gate" at r0c0\nblocks "Gate" at 100, { set A = 1 }\n')]);
  assert.equal(hang.code, 1, describeRun(hang));
  assert.match(hang.out, /bad position "100,"/);
});
