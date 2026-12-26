/**
 * The click ("ui") driver: src/actions.mjs, src/probe.mjs and src/editor/*.
 *
 * The driver itself clicks a real page and cannot run offline. What is tested here:
 *   - its pure rules (what counts as "the same" name / channel / option value, which
 *     search result and which block-code card to pick, how settings are read);
 *   - the JSON block loader, run against a small fake of Blockly;
 *   - its decisions (skip when already set, never pass when the re-check could not be
 *     done), run against scripted fake pages. A fake page answers the driver's page
 *     scripts with canned values, so these tests prove what the driver DOES with what it
 *     sees — not that it sees the real editor correctly.
 *
 * Ported from the old single-file suite: device type names, the place recipe, and
 * optionValueMatches. Changed on purpose since then: an empty box no longer equals the
 * number 0, and typed text / names / channels are compared with capitals.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { group, test, assert } from "./harness.mjs";
import { envNumber, CONFIG } from "../src/editor/config.mjs";
import { rotateLogIfLarge } from "../src/editor/configure-log.mjs";
import { GKC, parseMapId } from "../src/editor/gkc-knowledge.mjs";
import { chooseDeviceResult, isDeviceResult, waitUntil, dismissDevicePanel, searchDevice, placeOneDevice } from "../src/editor/editor-actions.mjs";
import { headingsFit } from "../src/editor/device-editor.mjs";
import { findDevice as findCatalogDevice } from "../src/catalog.mjs";
import { cdpEndpoint } from "../src/editor/browser-launch.mjs";
import { loginTimeoutMs } from "../src/editor/gkc-login.mjs";
import { optionValueMatches, optionShows, optionFailure, setDeviceOption } from "../src/editor/device-options.mjs";
import {
  sameName,
  propertyAlreadySet,
  propertyVerdict,
  selectIndexUnderHeading,
  channelFailure,
  textFailure,
  clickAllOptionsTab,
  showAllOptionsTab,
  allOptionsTabIsSelected,
  locateSteady,
  readsLikeEmpty,
  openDeviceAt,
  wrongDevicePanel,
  readPropertyPanel,
  openDeviceForConfigure,
  otherPropertiesAnswer,
  configurePropertyDevice,
  configureTextLabel,
  configureTriggerChannel,
  configureButtonChannel,
} from "../src/editor/device-editor.mjs";
import {
  channelCardPattern,
  blockCodeHeaderVerdict,
  testFlags,
  ensureBlockWorkspace,
  openBlocksTab,
  waitForBlocksList,
  LOAD_WORKSPACE_SOURCE,
  buildProgramInWorkspace,
  countWorkspaceBlocks,
  hasBlocklyWorkspace,
} from "../src/editor/block-code.mjs";
import {
  DIRECT_ONLY,
  UI_KINDS,
  DEVICE_TYPES,
  uiSupport,
  uiBlockEvent,
  executeAction,
  deviceExistsAt,
  optionList,
  optionProblem,
  describeAction,
  normalizeDeviceType,
} from "../src/actions.mjs";
import { BLOCKLY_SHIM } from "../src/editor/blockly-shim.mjs";
import { probeTarget, probeEditor } from "../src/probe.mjs";
import { parseProgram, compileBlocks } from "../src/blocks.mjs";
import { parseScript, Layout } from "../src/index.mjs";
import { GkcRunner } from "../src/runner.mjs";

// ------------------------------------------------------------------ helpers

/**
 * Run a page script the way Playwright does: from its source text, as ordinary (not
 * strict) script, with the given browser globals. (Calling the function object directly
 * would run it as strict module code, where `eval("function f(){}")` does not define f.)
 */
async function runAsPageScript(fn, arg, globals = {}) {
  const saved = {};
  for (const name of Object.keys(globals)) {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: globals[name], configurable: true, writable: true });
  }
  try {
    return await new Function(`return (${String(fn)});`)()(arg);
  } finally {
    for (const name of Object.keys(globals)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else delete globalThis[name];
    }
  }
}

/** While `fn` runs, time only passes when the fake page is told to wait. */
async function withFakeClock(fn) {
  const real = Date.now;
  const clock = { now: real.call(Date) };
  Date.now = () => clock.now;
  try {
    return await fn(clock);
  } finally {
    Date.now = real;
  }
}

/** Run `fn` with the terminal silenced (the click driver prints one line for every Property it sets up). */
async function quietly(fn) {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

function unexpectedScript(fn) {
  return new Error(`fake page: a page script this test does not expect: ${String(fn).replace(/\s+/g, " ").slice(0, 100)}`);
}

// ------------------------------------------------------------------ looking instead of sleeping
group("ui: waiting until the page shows something (instead of a fixed sleep)");

/** A page that only counts the pauses it is asked for. With `clock`, a pause also lets that much time pass. */
function waitingPage(clock = null) {
  const waits = [];
  return {
    waits,
    async waitForTimeout(ms) {
      waits.push(ms);
      if (clock) clock.now += ms;
    },
  };
}
const sum = (list) => list.reduce((a, b) => a + b, 0);

test("it answers at once when the page is ready, and as soon as it becomes ready", async () => {
  const ready = waitingPage();
  assert.equal(await waitUntil(ready, async () => "open", { timeout: 570 }), "open", "the answer of the test is handed on");
  assert.deepEqual(ready.waits, [], "nothing to wait for");

  const soon = waitingPage();
  let looks = 0;
  assert.equal(await waitUntil(soon, async () => (looks += 1) >= 3, { timeout: 570, every: 50 }), true);
  assert.equal(looks, 3);
  assert.deepEqual(soon.waits, [50, 50], "two short pauses instead of the whole 570 ms");
});

test("when the answer stays no it waits the whole time — no less, no more — and looks once more at the end", async () => {
  const page = waitingPage();
  let looks = 0;
  const answer = await waitUntil(page, async () => ((looks += 1), false), { timeout: 570, every: 50 });
  assert.equal(answer, false);
  assert.equal(sum(page.waits), 570, "exactly the sleep it replaces");
  assert.ok(page.waits.every((ms) => ms > 0 && ms <= 50), String(page.waits));
  assert.equal(looks, page.waits.length + 1, "one look before each pause and a last one after the last");

  const none = waitingPage();
  let once = 0;
  assert.equal(await waitUntil(none, async () => ((once += 1), null), { timeout: 0 }), null);
  assert.deepEqual([once, none.waits.length], [1, 0], "no time allowed: one look, no pause");
});

test("on a slow page the last look starts when the old sleep would have ended, and nothing is added after it", async () => {
  await withFakeClock(async (clock) => {
    const page = waitingPage(clock);
    const t0 = clock.now;
    const lookStarts = [];
    // Every look takes 40 ms of the page's time.
    const slowNo = async () => {
      lookStarts.push(clock.now - t0);
      clock.now += 40;
      return false;
    };
    assert.equal(await waitUntil(page, slowNo, { timeout: 570, every: 50 }), false);
    assert.equal(lookStarts.at(-1), 570, "the old code slept 570 ms and then looked once: this last look is that look");
    assert.equal(clock.now - t0, 610, "570 ms and that one look — what the fixed sleep cost");
    assert.ok(lookStarts.slice(0, -1).every((t) => t < 570));

    // A page that becomes ready at 200 ms is used at the first look after that.
    const t1 = clock.now;
    const readyAt200 = async () => {
      clock.now += 40;
      return clock.now - t1 >= 200;
    };
    assert.equal(await waitUntil(waitingPage(clock), readyAt200, { timeout: 570, every: 50 }), true);
    assert.ok(clock.now - t1 < 320, `ready after 200 ms, used ${clock.now - t1} ms after the start`);
  });
});

// ------------------------------------------------------------------ settings
group("ui: settings from the environment");

test("envNumber keeps 0, and falls back only when unset, not a number or below the least", () => {
  assert.equal(envNumber("0", 900), 0);
  assert.equal(envNumber("250", 900), 250);
  assert.equal(envNumber(" 12.5 ", 900), 12.5);
  assert.equal(envNumber(undefined, 900), 900);
  assert.equal(envNumber(null, 900), 900);
  assert.equal(envNumber("", 900), 900);
  assert.equal(envNumber("   ", 900), 900);
  assert.equal(envNumber("fast", 900), 900);
  assert.equal(envNumber("Infinity", 900), 900);
  assert.equal(envNumber("-5", 900), 900);
  assert.equal(envNumber("0", 95, { min: 1 }), 95);
  assert.equal(envNumber("1", 95, { min: 1 }), 1);
});

test("CONFIG holds only settings something reads", () => {
  assert.deepEqual(Object.keys(CONFIG).sort(), ["creativeUrl", "minScreenGapX", "minScreenGapY", "outputDir", "placeDelayMs", "profileDir"]);
  for (const gone of ["searchTimeoutMs", "mapZoom", "mapScanStep"]) assert.ok(!(gone in CONFIG), gone);
  assert.ok(CONFIG.minScreenGapX >= 1 && CONFIG.minScreenGapY >= 1);
  assert.ok(Number.isFinite(CONFIG.placeDelayMs) && CONFIG.placeDelayMs >= 0);
});

test("the login wait has a least of 1 ms and a 15 minute default", () => {
  const before = process.env.GKC_LOGIN_TIMEOUT_MS;
  try {
    delete process.env.GKC_LOGIN_TIMEOUT_MS;
    assert.equal(loginTimeoutMs(), 15 * 60 * 1000);
    process.env.GKC_LOGIN_TIMEOUT_MS = "0";
    assert.equal(loginTimeoutMs(), 15 * 60 * 1000);
    process.env.GKC_LOGIN_TIMEOUT_MS = "2000";
    assert.equal(loginTimeoutMs(), 2000);
    process.env.GKC_LOGIN_TIMEOUT_MS = "soon";
    assert.equal(loginTimeoutMs(), 15 * 60 * 1000);
  } finally {
    if (before === undefined) delete process.env.GKC_LOGIN_TIMEOUT_MS;
    else process.env.GKC_LOGIN_TIMEOUT_MS = before;
  }
});

test("a Chrome debugging address: a port, a full address, or host:port", () => {
  assert.equal(cdpEndpoint("9222"), "http://127.0.0.1:9222");
  assert.equal(cdpEndpoint(9222), "http://127.0.0.1:9222");
  assert.equal(cdpEndpoint(" 9222 "), "http://127.0.0.1:9222");
  assert.equal(cdpEndpoint("http://localhost:9333"), "http://localhost:9333");
  assert.equal(cdpEndpoint("https://example.test:9"), "https://example.test:9");
  assert.equal(cdpEndpoint("ws://127.0.0.1:9222/devtools/browser/abc"), "ws://127.0.0.1:9222/devtools/browser/abc");
  assert.equal(cdpEndpoint("WSS://host/x"), "WSS://host/x");
  assert.equal(cdpEndpoint("localhost:9222"), "http://localhost:9222");
});

test("the editor knowledge table keeps only what is read: addresses and hotkeys", () => {
  assert.deepEqual(Object.keys(GKC).sort(), ["hotkeys", "urls"]);
  assert.equal(GKC.hotkeys.addMenu, "e");
  assert.equal(GKC.urls.host("abc123"), "https://www.gimkit.com/host?id=abc123");
  assert.equal(parseMapId("https://www.gimkit.com/host?id=64ab12"), "64ab12");
  assert.equal(parseMapId("https://www.gimkit.com/creative"), null);
  assert.equal(parseMapId("not a url"), null);
});

test("configure.log is moved aside once it is too large, and logging goes on", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gkc-ui-log-"));
  try {
    const file = path.join(dir, "configure.log");
    assert.equal(rotateLogIfLarge(file, 10), false, "no log yet");
    fs.writeFileSync(file, "short");
    assert.equal(rotateLogIfLarge(file, 10), false, "small log stays");
    assert.equal(fs.readFileSync(file, "utf8"), "short");
    fs.writeFileSync(file, "a much longer log than ten bytes");
    assert.equal(rotateLogIfLarge(file, 10), true);
    assert.ok(!fs.existsSync(file), "the big log is gone from its place");
    assert.equal(fs.readFileSync(path.join(dir, "configure.prev.log"), "utf8"), "a much longer log than ten bytes");
    // A second rotation replaces the kept copy instead of failing.
    fs.writeFileSync(file, "another log that is also too long");
    assert.equal(rotateLogIfLarge(file, 10), true);
    assert.equal(fs.readFileSync(path.join(dir, "configure.prev.log"), "utf8"), "another log that is also too long");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ device types and plans
group("ui: device types and the click recipe");

test("device type normalization", () => {
  assert.equal(normalizeDeviceType("trigger"), "Trigger");
  assert.equal(normalizeDeviceType("item granter"), "Item Granter");
  assert.equal(normalizeDeviceType("Zone"), "Zone");
  assert.equal(normalizeDeviceType("mystery thing"), "Mystery Thing");
  assert.equal(normalizeDeviceType("ko manager"), "Knockout Manager");
  assert.equal(normalizeDeviceType("end game widget"), "End of Game Widget");
  assert.equal(normalizeDeviceType(""), null);
  for (const t of ["Knockout Manager", "Item Spawner", "Flag", "Flag Capture Zone", "Team Switcher", "Waypoint"]) assert.equal(DEVICE_TYPES[t.toLowerCase()], t, t);
});

test("describeAction expands place into the primitive click recipe", () => {
  const steps = describeAction({ kind: "place", deviceType: "Trigger", x: 400, y: 300 });
  assert.ok(steps.some((s) => /Press E/.test(s)));
  assert.ok(steps.some((s) => /Devices/.test(s)));
  assert.ok(steps.some((s) => /\(400, 300\)/.test(s)));
});

test("the place recipe lists the options it will set, however they were written", () => {
  const withBody = describeAction({ kind: "place", deviceType: "Trigger", x: 1, y: 2, options: { "Trigger Delay": 2 } });
  assert.ok(withBody.some((s) => s.includes('Option "Trigger Delay" → 2')), withBody.join("\n"));
  const trigger = describeAction({ kind: "trigger", name: "T", channel: "go", x: 1, y: 2, options: [{ key: "delay", label: "delay", display: "Trigger Delay", value: 2 }] });
  assert.ok(trigger.some((s) => s.includes('Option "Trigger Delay" → 2')), trigger.join("\n"));
  assert.deepEqual(describeAction({ kind: "wire", from: "A", to: "B" }), ["(wire is only available with the direct driver)"]);
});

test("optionList reads both ways options are written", () => {
  assert.deepEqual(optionList(undefined), []);
  assert.deepEqual(optionList({ "Trigger Delay": 2, Scope: "team" }), [
    { label: "Trigger Delay", key: "Trigger Delay", value: 2 },
    { label: "Scope", key: "Scope", value: "team" },
  ]);
  assert.deepEqual(optionList([{ key: "delay", option: "triggerDelay", label: "delay", display: "Trigger Delay", kind: "number", value: 2 }]), [
    { label: "Trigger Delay", labelPattern: "delay", key: "delay", value: 2 },
  ]);
  // The parser hangs the raw text on the object as a hidden `raw`: it is not an option.
  const parsed = parseScript('place trigger "T" at r0c0 {\n  Trigger Delay = 2\n}')[0];
  assert.deepEqual(optionList(parsed.options).map((o) => [o.label, o.value]), [["Trigger Delay", 2]]);
});

// ------------------------------------------------------------------ which driver
group("ui: what the click driver can do, and what it sends to the direct driver");

test("wire, unwire and remove are direct-only, with a message that says what to run", async () => {
  for (const kind of ["wire", "unwire", "remove"]) {
    assert.ok(DIRECT_ONLY.has(kind), kind);
    const r = await executeAction(null, { kind, from: "A", to: "B", name: "A" });
    assert.equal(r.ok, false);
    assert.ok(r.detail.includes(`"${kind}" needs the direct driver — run without --ui`), r.detail);
  }
});

test("no command is both clickable and direct-only", () => {
  for (const kind of UI_KINDS) assert.ok(!DIRECT_ONLY.has(kind), kind);
  for (const kind of ["prepare", "place", "property", "button", "trigger", "text", "option", "blocks", "read", "click", "press", "wait", "screenshot", "note"]) {
    assert.ok(UI_KINDS.includes(kind), kind);
  }
});

test("every command the script language can produce is done by clicks or refused with the direct-driver hint", () => {
  const script = [
    "layout origin 100,120 gap 95,68",
    "prepare",
    'place trigger "T" at r0c0',
    'place lifecycle "Start" at r0c1 {\n  Event = Game Starts\n}',
    "place property score at r1c0",
    "property score = 3",
    'property title = "hi" type Text scope player at r1c1',
    'button "Go" transmits go message "Press" at r2c0',
    'trigger "T" receives go hidden delay 2',
    'text "Hello" size 32 at r3c0',
    'option "T" "Trigger Delay" = 2',
    'options "T" { Trigger Delay = 2; Max Triggers = 1 }',
    'option map "Game Clock" = "Count Up"',
    'blocks "T" { property score = 1 }',
    'blocks "Hello" on show { text = "x" }',
    'blocks "T" when triggered append { property score = 2 }',
    'wire "Go" -> "T"',
    'unwire "Go" -> "T"',
    'remove "T"',
    'read "score"',
    "wait 500",
    "click 100,200",
    "press e",
    "screenshot shot",
    "note hello",
  ].join("\n");
  const kinds = new Set();
  for (const a of parseScript(script)) {
    kinds.add(a.kind);
    if (a.kind === "layout") continue; // the runner applies the layout itself
    const isMapOption = a.kind === "option" && a.name === "map";
    const problem = uiSupport(isMapOption ? a : { ...a, x: 400, y: 300 });
    if (UI_KINDS.includes(a.kind) && !isMapOption) assert.equal(problem, null, `${a.kind}: ${problem}`);
    else assert.match(problem, /needs the direct driver — run without --ui/, a.kind);
  }
  for (const kind of ["place", "property", "button", "trigger", "text", "option", "blocks", "wire", "unwire", "remove", "read", "wait", "click", "press", "screenshot", "note", "prepare"]) {
    assert.ok(kinds.has(kind), `the script above should produce a "${kind}" action`);
  }
});

test("map options, map positions and a missing position are explained, not attempted", async () => {
  const map = uiSupport({ kind: "option", name: "map", label: "Game Clock", value: "Count Up" });
  assert.match(map, /map options needs the direct driver — run without --ui/);
  assert.equal(uiSupport({ kind: "option", name: "map", label: "x", value: 1, x: 400, y: 300 }), null, "a device that happens to be called map, with a position");

  const world = uiSupport({ kind: "place", deviceType: "Trigger", x: 16000, y: 16000, world: true });
  assert.match(world, /"at world X,Y" needs the direct driver/);
  assert.match(world, /at r#c# or at x,y/);

  const lost = uiSupport({ kind: "trigger", name: "T", channel: "go" });
  assert.match(lost, /trigger "T" has no screen position/);
  assert.match(lost, /add "at r#c#" or "at x,y"/);
  assert.doesNotMatch(lost, /needs the direct driver/, "a position fixes it: this is not a direct-only command");

  const r = await executeAction(null, { kind: "option", name: "Map Options", label: "Game Clock", value: "Count Up" });
  assert.equal(r.ok, false);
  assert.match(r.detail, /needs the direct driver/);

  const unknown = await executeAction(null, { kind: "teleport" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.detail, /"teleport" is not a command the click driver knows — it can do: prepare, place/);

  assert.deepEqual(await executeAction(null, { kind: "note", text: "x" }), { ok: true });
  assert.equal(uiSupport({ kind: "wait", ms: 5 }), null);
  assert.equal(uiSupport({ kind: "click", x: 1, y: 2 }), null);
});

test('a Trigger\'s `blocks … on <channel>` opens its "When triggered" code, with a warning', () => {
  const onGo = { kind: "blocks", name: "T", deviceType: "Trigger", event: { kind: "channel", channel: "go" } };
  const r = uiBlockEvent(onGo);
  assert.deepEqual(r.event, { kind: "triggered" });
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /make sure "T" receives channel "go"/);
  // A Text runs block code per channel; an unknown device is taken as written.
  assert.deepEqual(uiBlockEvent({ ...onGo, deviceType: "Text" }), { event: onGo.event, warnings: [] });
  assert.deepEqual(uiBlockEvent({ ...onGo, deviceType: undefined }), { event: onGo.event, warnings: [] });
  assert.deepEqual(uiBlockEvent({ kind: "blocks", name: "T", deviceType: "Trigger" }), { event: null, warnings: [] });
  assert.deepEqual(uiBlockEvent({ kind: "blocks", deviceType: "Trigger", event: { kind: "triggered" } }), { event: { kind: "triggered" }, warnings: [] });
  const plan = describeAction({ ...onGo, x: 1, y: 2, program: "property score = 1" });
  assert.ok(plan.some((s) => s.includes('"When triggered"')), plan.join("\n"));
});

test("an option that is not in the panel says so, with the labels that are", () => {
  const text = optionProblem({ reason: "label-not-found", labels: ["Trigger Delay", "Visible In-Game"] }, "Dealy");
  assert.match(text, /^label-not-found: /, "the runner looks for this code to know a retry is pointless");
  assert.match(text, /no option called "Dealy"/);
  assert.match(text, /labels seen: Trigger Delay \| Visible In-Game/);
  assert.match(text, /run without --ui/);
  assert.equal(optionProblem({ reason: "open-failed:no-panel" }, "X"), "open-failed:no-panel");
});

// ------------------------------------------------------------------ picking a search result
group("ui: which add-device search result is clicked");

test("the result named exactly like the device wins over one that only starts with it", () => {
  const flag = { text: "flag", left: 900, area: 4000 };
  const zone = { text: "flag capture zone", left: 1100, area: 9000 };
  assert.equal(chooseDeviceResult([flag, zone], "Flag"), 0, "Flag Capture Zone is further right and larger, and still loses");
  assert.equal(chooseDeviceResult([zone, flag], "flag"), 1);
  assert.equal(chooseDeviceResult([zone, flag], "  FLAG "), 1);
  assert.equal(chooseDeviceResult([zone, flag], "flag capture zone"), 0);
});

test("a result card is found whatever the length of its description (seen live: Item Granter could not be picked)", () => {
  // In Gimkit's panel a result is a heading with the name and a line that describes the device.
  assert.equal(isDeviceResult("Item Granter", "item granter"), true, "the heading itself");
  assert.equal(isDeviceResult("Item Granter Grant/remove items from a player's inventory", "item granter"), true, "the card: name + description, 56 letters");
  assert.equal(isDeviceResult("Button Run actions when interacted with", "Button"), true);
  assert.equal(isDeviceResult("  Item   Granter ", "Item Granter"), true, "spaces and capitals do not matter");
  assert.equal(isDeviceResult("Grant a player health & shield", "item granter"), false);
  assert.equal(isDeviceResult("", "item granter"), false);
  assert.equal(isDeviceResult("Item Granter " + "x".repeat(200), "item granter"), false, "a whole panel that happens to start with the name is not a result");
});

test("among equals: right-most, then largest; a prefix is used only when nothing is exact", () => {
  const a = { text: "ball", left: 800, area: 100 };
  const b = { text: "ball", left: 900, area: 50 };
  const c = { text: "ball", left: 900, area: 80 };
  assert.equal(chooseDeviceResult([a, b, c], "ball"), 2);
  assert.equal(chooseDeviceResult([c, b, a], "ball"), 0);
  assert.equal(chooseDeviceResult([b, { ...b }], "ball"), 0, "a full tie keeps the first");
  assert.equal(chooseDeviceResult([{ text: "ball capture zone", left: 1, area: 1 }], "ball"), 0, "prefix only: still clicked (and logged by the caller)");
  assert.equal(chooseDeviceResult([], "ball"), -1);
});

test("the picker works when rebuilt from its source, as it is inside the page", () => {
  const inPage = new Function(`return (${chooseDeviceResult.toString()});`)();
  assert.equal(inPage([{ text: "flag capture zone", left: 5, area: 5 }, { text: "flag", left: 1, area: 1 }], "Flag"), 1);
});

// ------------------------------------------------------------------ the Devices search between placements
group("ui: placing the same kind of device again does not wait for a search that is already on screen");

/**
 * A fake Devices panel that is open, with its search box. The search script runs for real
 * against the box. `results(query)`: the device names the list shows for a search text;
 * `slow`: the list answers a pick only at the second look.
 */
function devicesPanelPage({ results = (q) => [q], slow = false } = {}) {
  const s = { box: "", waits: [], mapClicks: [], picked: [], inputEvents: 0, looks: 0 };
  const input = {
    placeholder: "Search for devices",
    getBoundingClientRect: () => ({ width: 260, height: 32 }),
    focus() {},
    dispatchEvent(e) {
      if (e.type === "input") s.inputEvents += 1;
    },
    get value() {
      return s.box;
    },
    set value(v) {
      s.box = v;
    },
  };
  const globals = {
    document: { querySelectorAll: (sel) => (sel === "input" ? [input] : []) },
    HTMLInputElement: { prototype: {} },
    InputEvent: class {
      constructor(type) {
        this.type = type;
      }
    },
  };
  return {
    state: s,
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    mouse: { click: async (x, y) => void s.mapClicks.push([x, y]) },
    keyboard: { press: async () => {} },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "q" in arg) return runAsPageScript(fn, arg, globals);
      if (arg && typeof arg === "object" && "chooseSource" in arg) {
        s.looks += 1;
        if (slow && s.looks === 1) return null;
        const name = results(s.box).find((r) => r.toLowerCase() === arg.name);
        if (!name) return null;
        s.picked.push(name);
        return { clicked: true, text: arg.name, exact: true };
      }
      if (arg && typeof arg === "object" && "matcherSource" in arg) return false;
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: false, deviceDetailOpen: false };
      if (src.includes("devicesOpen")) return { addOpen: true, devicesOpen: true, deviceDetailOpen: false };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      throw unexpectedScript(fn);
    },
  };
}

test("the search box says whether it was changed (typed) or already held the text (shown)", async () => {
  const page = devicesPanelPage();
  assert.equal(await searchDevice(page, "Trigger"), "typed");
  assert.deepEqual(page.state.waits, [650], "a new search gets its 650 ms");
  assert.equal(await searchDevice(page, "Trigger"), "shown");
  assert.deepEqual(page.state.waits, [650], "the same search again: nothing to wait for");
  assert.equal(await searchDevice(page, "trigger"), "typed", "another text, even if only in capitals, is a new search");
  assert.equal(page.state.inputEvents, 3, "the box is written every time, as before");
  const none = { evaluate: async () => false, locator: () => ({ first() { return this; }, count: async () => 0 }) };
  assert.equal(await searchDevice(none, "Trigger"), false);
});

test("three placements: the second of the same kind skips the 650 ms, another kind waits again", async () => {
  const page = devicesPanelPage();
  const place = async (type, x) => {
    page.state.waits.length = 0;
    assert.equal(await placeOneDevice(page, type, x, 300), true);
    return [...page.state.waits];
  };
  // After the search: 400 ms for the picked tile, 120 ms after the click on the map, the placing pause.
  const rest = [400, 120, CONFIG.placeDelayMs];
  assert.deepEqual(await place("Trigger", 400), [650, ...rest]);
  assert.deepEqual(await place("Trigger", 500), rest, "the list already shows the result of this search");
  assert.deepEqual(await place("Button", 600), [650, ...rest]);
  assert.deepEqual(page.state.picked, ["Trigger", "Trigger", "Button"]);
  assert.deepEqual(page.state.mapClicks, [[400, 300], [500, 300], [600, 300]]);
});

test("if the list on screen does not have the device after all, it gets the usual 650 ms and one more look", async () => {
  const page = devicesPanelPage({ slow: true });
  page.state.box = "Trigger"; // left there by the placement before
  assert.equal(await placeOneDevice(page, "Trigger", 400, 300), true);
  assert.deepEqual(page.state.waits, [650, 400, 120, CONFIG.placeDelayMs]);

  // A device the list never shows: nothing is picked, and the map is not clicked.
  const missing = devicesPanelPage({ results: () => [] });
  missing.state.box = "Trigger";
  assert.equal(await placeOneDevice(missing, "Trigger", 400, 300), false);
  assert.deepEqual(missing.state.mapClicks, [], "a place that cannot pick its device type does not click the map");
  assert.deepEqual(missing.state.waits, [650]);
});

// ------------------------------------------------------------------ comparing values
group("ui: what counts as the wanted value");

test("optionValueMatches: yes/no words, numbers, words without capitals (ported)", () => {
  assert.ok(optionValueMatches(false, "No") && optionValueMatches(true, "Yes") && optionValueMatches(2, "2") && optionValueMatches("Go", "go"));
  assert.ok(!optionValueMatches(false, "Yes") && !optionValueMatches(3, "2"));
  assert.ok(optionValueMatches(true, "true") && optionValueMatches(false, "0") && optionValueMatches(true, "Enabled") && optionValueMatches(false, "Hidden"));
  assert.ok(optionValueMatches(2, " 2.0 ") && optionValueMatches(-80, "-80"));
});

test("an empty box is not the number 0 (and not a yes or a no)", () => {
  assert.equal(optionValueMatches(0, ""), false);
  assert.equal(optionValueMatches(0, null), false);
  assert.equal(optionValueMatches(0, "0"), true);
  assert.equal(optionValueMatches(false, ""), false);
  assert.equal(optionValueMatches(true, ""), false);
  assert.equal(optionValueMatches("", ""), true, "clearing a text box is a real wish");
});

test("optionShows: choices ignore capitals, typed text does not", () => {
  assert.equal(optionShows("Count Up", "count up", "select"), true);
  assert.equal(optionShows("red", "Red", "radio"), true);
  assert.equal(optionShows("Go", "go", "input"), false, "Go and go are two channels");
  assert.equal(optionShows("Go", "go", "autocomplete"), false);
  assert.equal(optionShows("Go", "go", "textarea"), false);
  assert.equal(optionShows("Go", " Go ", "autocomplete"), true);
  assert.equal(optionShows("Go", "go"), false, "an unknown control is treated as typed text");
  assert.equal(optionShows("", "", "input"), true);
  assert.equal(optionShows("", "x", "input"), false);
});

test("optionShows: numbers compare as numbers everywhere, and never match an empty box", () => {
  for (const kind of ["input", "autocomplete", "select", "textarea"]) {
    assert.equal(optionShows(2, "2", kind), true, kind);
    assert.equal(optionShows(2, "2.0", kind), true, kind);
    assert.equal(optionShows(2, "3", kind), false, kind);
    assert.equal(optionShows(0, "", kind), false, kind);
  }
});

test("optionShows: a switch reads true/false and takes yes/no, on/off, 1/0", () => {
  for (const kind of ["switch", "checkbox"]) {
    assert.equal(optionShows(true, "true", kind), true);
    assert.equal(optionShows(true, "false", kind), false);
    assert.equal(optionShows(false, "false", kind), true);
    assert.equal(optionShows("Yes", "true", kind), true, "the switch was turned on for Yes, so reading true is a match");
    assert.equal(optionShows("off", "false", kind), true);
    assert.equal(optionShows("on", "false", kind), false);
    assert.equal(optionShows(1, "true", kind), true);
    assert.equal(optionShows(0, "true", kind), false);
  }
  assert.equal(optionShows("Yes", "true", "select"), false, "a dropdown must show the word itself");
  assert.equal(optionShows(true, "Yes", "select"), true);
});

test("sameName: the whole name, capitals included", () => {
  assert.equal(sameName("score", "score"), true);
  assert.equal(sameName("score", " score "), true);
  assert.equal(sameName("Score", "score"), false);
  assert.equal(sameName("score", "score2"), false);
  assert.equal(sameName("t-show", "show"), false);
  assert.equal(sameName("score", ""), false);
  assert.equal(sameName("score", null), false);
  assert.equal(sameName("", ""), true);
});

// ------------------------------------------------------------------ property rules
group("ui: was the Property saved as asked");

const wantScore = { name: "score", type: "Number", value: 3, scope: "global" };
const shownScore = { ok: true, name: "score", type: "Number", value: "3", scope: "global" };

test("a reopened panel that shows everything as asked passes", () => {
  const v = propertyVerdict(wantScore, shownScore);
  assert.equal(v.ok, true);
  assert.equal(v.reopened, true);
  assert.equal(v.detail, "name=true val=true type=true scope=true");
  assert.equal(propertyVerdict({ ...wantScore, value: -80 }, { ...shownScore, value: "-80.0" }).ok, true);
  assert.equal(propertyVerdict({ name: "flag", type: "True/False", value: false, scope: "player" }, { ok: true, name: "flag", type: "True/False", value: "False", scope: "Player" }).ok, true);
  assert.equal(propertyVerdict({ name: "title", type: "Text", value: "hi", scope: "global" }, { ok: true, name: "title", type: "Text", value: "hi", scope: "global" }).ok, true);
});

test("a reopen that failed is a failure, whatever was typed before", () => {
  for (const read of [null, undefined, { ok: false }]) {
    const v = propertyVerdict(wantScore, read);
    assert.equal(v.ok, false);
    assert.equal(v.reopened, false);
    assert.match(v.detail, /^verify-reopen-failed: /);
    assert.match(v.detail, /could not be opened again/);
  }
});

test("the name must match with capitals; each wrong part is named in words", () => {
  const caps = propertyVerdict(wantScore, { ...shownScore, name: "Score" });
  assert.equal(caps.ok, false);
  assert.equal(caps.nameOk, false);
  assert.match(caps.detail, /^name=false val=true type=true scope=true — after reopening, the name is "Score" \(wanted "score"\)$/);

  const lost = propertyVerdict(wantScore, { ...shownScore, name: "" });
  assert.match(lost.detail, /the name is "" \(wanted "score"\)/);

  const many = propertyVerdict(wantScore, { ok: true, name: "score", type: "Text", value: "", scope: "player" });
  assert.equal(many.ok, false);
  assert.match(many.detail, /the type is "Text" \(wanted Number\)/);
  assert.match(many.detail, /the default is "" \(wanted 3\)/);
  assert.match(many.detail, /the scope is "player" \(wanted global\)/);

  assert.equal(propertyVerdict({ ...wantScore, type: "Text", value: "Hi" }, { ...shownScore, type: "Text", value: "hi" }).ok, false, "a Text default is compared exactly");
});

test("a Number or Text property that already shows everything is left alone", () => {
  assert.equal(propertyAlreadySet(wantScore, shownScore), true);
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, value: "3.0" }), true);
  assert.equal(propertyAlreadySet({ name: "title", type: "Text", value: "", scope: "team" }, { ok: true, name: "title", type: "text", value: "", scope: "Team" }), true);
});

test("anything different — or a True/False property — is written", () => {
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, name: "Score" }), false, "capitals in the name");
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, name: "" }), false);
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, value: "4" }), false);
  assert.equal(propertyAlreadySet({ ...wantScore, value: 0 }, { ...shownScore, value: "" }), false, "an empty default is not 0");
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, type: "Text" }), false);
  assert.equal(propertyAlreadySet(wantScore, { ...shownScore, scope: "player" }), false);
  assert.equal(propertyAlreadySet(wantScore, { ok: false }), false);
  assert.equal(propertyAlreadySet(wantScore, null), false);
  const flag = { name: "flag", type: "True/False", value: false, scope: "global" };
  assert.equal(propertyAlreadySet(flag, { ok: true, name: "flag", type: "True/False", value: "false", scope: "global" }), false, "its default is in a dropdown this read does not cover");
});

test("why a channel or a text counts as not saved", () => {
  assert.match(channelFailure("go", null), /^channel-not-persisted: .*could not be found again/);
  assert.match(channelFailure("go", "Go"), /^channel-not-persisted: after reopening, the channel is "Go" \(wanted "go" — capitals count\)$/);
  assert.match(channelFailure("go", ""), /the channel is ""/);
  assert.match(textFailure("Hi", null), /^text-not-persisted: .*could not be opened again/);
  assert.match(textFailure("Hi", "hi"), /^text-not-persisted: after reopening, the Text shows "hi" \(wanted "Hi"\)$/);
  assert.match(optionFailure(0, null), /^option-not-persisted: .*could not be opened again/);
  assert.match(optionFailure("Go", "go"), /^option-not-persisted: after reopening it shows "go" \(wanted "Go"\)$/);
});

// ------------------------------------------------------------------ finding a dropdown by its heading
group("ui: finding a Property dropdown by its heading");

/** The smallest DOM the heading search needs: elements with a tag, a class, text and children. */
function el(tag, { cls = "", text = "" } = {}, children = []) {
  const node = { tag, cls, parentElement: null, children, ownText: text };
  for (const c of children) c.parentElement = node;
  const all = (n) => n.children.flatMap((c) => [c, ...all(c)]);
  const matches = (n, sel) => (sel.startsWith(".") ? n.cls.split(" ").includes(sel.slice(1)) : n.tag === sel);
  node.querySelectorAll = (sel) => all(node).filter((n) => matches(n, sel));
  node.querySelector = (sel) => node.querySelectorAll(sel)[0] || null;
  Object.defineProperty(node, "textContent", { get: () => node.ownText + node.children.map((c) => c.textContent).join("") });
  return node;
}
const row = (heading, control) => el("div", { cls: "card" }, [el("h5", { text: heading }), el("div", {}, [control])]);
const dropdown = () => el("div", { cls: "ant-select" });

test("the dropdown under a heading is found wherever it sits", () => {
  const panel = el("div", {}, [
    row("Property Name", dropdown()),
    row("Property Type", dropdown()),
    row("Default Value", dropdown()),
    row("Property Scope", dropdown()),
    row("Broadcast value change", dropdown()),
  ]);
  assert.equal(selectIndexUnderHeading(panel, "^default value$"), 2);
  assert.equal(selectIndexUnderHeading(panel, "^property scope$"), 3);
  assert.equal(selectIndexUnderHeading(panel, "^PROPERTY NAME$"), 0, "capitals in the heading do not matter");
  assert.equal(selectIndexUnderHeading(panel, "^no such heading$"), -1);
});

test("extra dropdowns in front do not shift the answer (counting them did)", () => {
  const panel = el("div", {}, [
    row("Property Name", dropdown()),
    row("Something New", dropdown()),
    row("Property Type", dropdown()),
    row("Default Value", el("input")),
    row("Property Scope", dropdown()),
  ]);
  assert.equal(selectIndexUnderHeading(panel, "^property scope$"), 3);
  assert.equal(selectIndexUnderHeading(panel, "^default value$"), -1, "a Number default is a plain box, not a dropdown");
  const inPage = new Function(`return (${selectIndexUnderHeading.toString()});`)();
  assert.equal(inPage(panel, "^property scope$"), 3, "it also works rebuilt from its source, as Playwright sends it");
});

// ------------------------------------------------------------------ All Options / Blocks tab
group("ui: tabs that a panel may not have");

function tabPage({ reactClickHits = false, tabs = 0, clickThrows = false, blocksAt = null } = {}) {
  const calls = { waits: [], tabClicks: 0, counts: 0, mouse: [] };
  const tab = {
    first: () => tab,
    async count() {
      calls.counts += 1;
      return tabs;
    },
    async click(options) {
      calls.tabClicks += 1;
      calls.tabClickOptions = options;
      if (clickThrows) throw new Error("Timeout 2000ms exceeded");
    },
  };
  return {
    calls,
    async evaluate(fn, arg) {
      if (arg && typeof arg === "object" && "matcherSource" in arg) return reactClickHits;
      if (String(fn).includes("blocks$")) return blocksAt;
      throw unexpectedScript(fn);
    },
    getByRole: () => tab,
    async waitForTimeout(ms) {
      calls.waits.push(ms);
    },
    mouse: { click: async (x, y) => void calls.mouse.push([x, y]) },
  };
}

test("no All Options tab (a Property panel): no click is attempted and nothing is waited for", async () => {
  const page = tabPage({ tabs: 0 });
  assert.equal(await clickAllOptionsTab(page), false);
  assert.equal(page.calls.counts, 1, "it asked how many such tabs exist");
  assert.equal(page.calls.tabClicks, 0, "it did not ask Playwright to click a tab that is not there (that waited 2 s)");
  assert.deepEqual(page.calls.waits, []);
});

test("an All Options tab is clicked, then the panel gets its 400 ms to settle", async () => {
  const byReact = tabPage({ reactClickHits: true });
  assert.equal(await clickAllOptionsTab(byReact), true);
  assert.equal(byReact.calls.counts, 0);
  assert.deepEqual(byReact.calls.waits, [400]);

  const byRole = tabPage({ tabs: 1 });
  assert.equal(await clickAllOptionsTab(byRole), true);
  assert.equal(byRole.calls.tabClicks, 1);
  assert.deepEqual(byRole.calls.waits, [400]);

  const stuck = tabPage({ tabs: 1, clickThrows: true });
  assert.equal(await clickAllOptionsTab(stuck), false, "a click that failed is not reported as a click");
});

/** Elements as the "is All Options selected" page script sees them: text, size, aria-selected, class. */
function tabRow(tabs) {
  const nodes = tabs.map((t) => ({
    textContent: t.text,
    className: t.cls ?? "",
    getAttribute: (name) => (name === "aria-selected" ? t.aria ?? null : null),
    getBoundingClientRect: () => ({ width: t.hidden ? 0 : 90, height: t.hidden ? 0 : 32 }),
  }));
  return { document: { querySelectorAll: () => nodes } };
}
const tabSelected = (tabs) => runAsPageScript(allOptionsTabIsSelected, undefined, tabRow(tabs));

test("the All Options tab counts as selected only when the page marks it so itself", async () => {
  // An ant tab row: the tab's wrapper carries -active, the tab itself aria-selected.
  assert.equal(await tabSelected([{ text: "Featured", cls: "ant-tabs-tab" }, { text: "All Options", cls: "ant-tabs-tab ant-tabs-tab-active" }]), true);
  assert.equal(await tabSelected([{ text: "Featured", aria: "false" }, { text: " All   Options ", aria: "true" }]), true);
  for (const cls of ["selected", "tab is-selected", "ant-segmented-item-selected", "ant-radio-button-wrapper-checked", "tab_active"]) {
    assert.equal(await tabSelected([{ text: "All Options", cls }]), true, cls);
  }
  // Another tab is the selected one, or nothing says which is.
  assert.equal(await tabSelected([{ text: "Featured", cls: "ant-tabs-tab ant-tabs-tab-active", aria: "true" }, { text: "All Options", cls: "ant-tabs-tab", aria: "false" }]), false);
  assert.equal(await tabSelected([{ text: "All Options", cls: "sc-bdVaJa kXyzQ" }]), false, "a tab row that marks its tabs some other way: not known, so no");
  for (const cls of ["ant-tabs-tab-inactive", "unselected", "deactivated", "radioactive-theme"]) {
    assert.equal(await tabSelected([{ text: "All Options", cls }]), false, cls);
  }
  assert.equal(await tabSelected([{ text: "All Options", cls: "ant-tabs-tab-active", hidden: true }]), false, "a hidden copy does not count");
  assert.equal(await tabSelected([{ text: "FeaturedConfigurationAvailabilityAll Options", cls: "ant-tabs-nav active" }]), false, "the whole row is not the tab");
  assert.equal(await tabSelected([]), false, "a Property panel has no such tab");
});

test("All Options is not clicked again while the page says it is selected; otherwise it is, as before", async () => {
  const selected = tabPage({ reactClickHits: true });
  selected.evaluate = async (fn, arg) => (String(fn).includes("aria-selected") ? true : assert.fail(`no click expected, got ${arg && Object.keys(arg)}`));
  assert.equal(await showAllOptionsTab(selected), true);
  assert.deepEqual(selected.calls.waits, [], "no click, so no 400 ms for one to settle");

  // Not selected, a page that cannot tell, a page whose answer fails: the tab is clicked and given its 400 ms.
  for (const answer of [false, undefined, new Error("the page is busy")]) {
    const page = tabPage({ reactClickHits: true });
    const click = page.evaluate;
    let clicks = 0;
    page.evaluate = async (fn, arg) => {
      if (!String(fn).includes("aria-selected")) return (clicks += 1), click(fn, arg);
      if (answer instanceof Error) throw answer;
      return answer;
    };
    assert.equal(await showAllOptionsTab(page), true, String(answer));
    assert.deepEqual([clicks, page.calls.waits], [1, [400]], String(answer));
  }
});

test("no Blocks tab: answered at once; a Blocks card is clicked with the mouse", async () => {
  const none = tabPage({ tabs: 0 });
  assert.equal(await openBlocksTab(none), false);
  assert.equal(none.calls.tabClicks, 0);
  assert.deepEqual(none.calls.waits, []);

  const card = tabPage({ blocksAt: { x: 1210, y: 80, area: 900 } });
  assert.equal(await openBlocksTab(card), true);
  assert.deepEqual(card.calls.mouse, [[1210, 80]]);
  assert.deepEqual(card.calls.waits, [800]);

  const roleTab = tabPage({ tabs: 1 });
  assert.equal(await openBlocksTab(roleTab), true);
  assert.equal(roleTab.calls.tabClicks, 1);
});

// ------------------------------------------------------------------ block-code cards
group("ui: which block code is opened for a channel");

// What the live Blocks tab of a Text device showed (2026-12), plus a Trigger's only card.
const LIVE_CARDS = ["Edit an existing block", "When receiving on channel t-show", "ellipsis", "t-show", "Create a new block", "+500 memory", "When receiving on channel...", "On wire pulse...", "When triggered..."];
const matching = (channel) => LIVE_CARDS.filter((t) => channelCardPattern(channel).test(t));

test("a channel matches its own card and nothing else", () => {
  assert.deepEqual(matching("t-show"), ["When receiving on channel t-show", "t-show"]);
  for (const other of ["show", "t-sho", "T-SHOW", "T-Show", "on", "channel", "e", "red", "trig", "memory", "receiving", "...", "t-show2", ""]) {
    assert.deepEqual(matching(other), [], `"${other}" must not open another channel's card`);
  }
});

test("the card pattern is exact about capitals and odd characters, relaxed about spacing", () => {
  const re = channelCardPattern("  Go   Now ");
  assert.equal(re.flags, "", "no ignore-case flag");
  assert.ok(re.test("Go Now") && re.test("When receiving on channel Go Now"));
  assert.ok(!re.test("go now") && !re.test("When receiving on channel go now") && !re.test("Go Now!"));
  const odd = channelCardPattern("a.b*(c)");
  assert.ok(odd.test("a.b*(c)") && odd.test("When receiving on channel a.b*(c)"));
  assert.ok(!odd.test("aXb(c)") && !odd.test("a.bb(c)"));
});

test("a pattern keeps its own flags inside the page (they used to be forced to ignore-case)", () => {
  assert.equal(testFlags(channelCardPattern("go")), "");
  assert.equal(testFlags(/^when\s/i), "i");
  assert.equal(testFlags(/x/gi), "i", "g would make every second test fail");
  assert.equal(testFlags("create"), "i", "plain strings stay case-insensitive");
});

test("the open editor's header says which channel it is for", () => {
  // Live: the texts beside the editor after opening the t-show block code.
  const open = ["Block", "When receiving on channel t-show", "t-show", "Channel Browser", "Property Browser", "30/75 pieces placed"];
  assert.deepEqual(blockCodeHeaderVerdict(open, "t-show"), { verdict: "match", shows: "t-show" });
  assert.deepEqual(blockCodeHeaderVerdict(open, "show"), { verdict: "other", shows: "t-show" });
  assert.deepEqual(blockCodeHeaderVerdict(open, "T-Show"), { verdict: "other", shows: "t-show" });
  assert.deepEqual(blockCodeHeaderVerdict(open, "channel"), { verdict: "other", shows: "t-show" }, '"Channel Browser" is not a header');
  assert.deepEqual(blockCodeHeaderVerdict(["Block", "Channel Browser", "0/75 pieces placed"], "go"), { verdict: "unknown", shows: null });
  assert.deepEqual(blockCodeHeaderVerdict(["When receiving on channel...", "When triggered..."], "go"), { verdict: "unknown", shows: null }, "the create card is not a header");
  assert.deepEqual(blockCodeHeaderVerdict([], "go"), { verdict: "unknown", shows: null });
  assert.deepEqual(blockCodeHeaderVerdict(null, "go"), { verdict: "unknown", shows: null });
  assert.deepEqual(blockCodeHeaderVerdict(["When receiving on channel a", "When receiving on channel  go "], " go"), { verdict: "match", shows: "go" });
});

/**
 * A fake Blocks tab: `existing` lists the device's block codes ({ channel } or { label }),
 * `create` the "Create a new block" cards. Clicking a card opens the editor for it; a new
 * channel block code opens once the channel has been typed and committed. `opens(card)`
 * can lie about which block code a click opens (to play a click that landed wrong).
 */
function blocksTabPage({ existing = [], create = ["When receiving on channel...", "On wire pulse..."], editor = null, opens = (card) => card, committedAs = (typed) => typed } = {}) {
  const s = { editor, clicked: [], typed: "", creating: null, keys: [], clock: null };
  const targets = new Map();
  let nextX = 1000;
  const titleOf = (card) => (card.channel !== undefined ? `When receiving on channel ${card.channel}` : card.label);
  const target = (effect) => {
    nextX += 1;
    targets.set(`${nextX},500`, effect);
    return { x: nextX, y: 500 };
  };
  const sidebar = () => {
    if (s.editor) return ["Block", ...(s.editor.silent ? [] : [titleOf(s.editor), ...(s.editor.channel !== undefined ? [s.editor.channel] : [])]), "Channel Browser", "Property Browser", "0/75 pieces placed"];
    return ["Edit an existing block", ...existing.flatMap((c) => [titleOf(c), "ellipsis", ...(c.channel !== undefined ? [c.channel] : [])]), "Create a new block", "+500 memory", ...create];
  };
  const cardEntries = (section) => {
    if (section === "existing") {
      return existing.flatMap((card) => [
        { t: titleOf(card), area: 3000, effect: () => (s.editor = opens(card)) },
        { t: "ellipsis", area: 200, effect: () => {} },
        ...(card.channel !== undefined ? [{ t: card.channel, area: 500, effect: () => (s.editor = opens(card)) }] : []),
      ]);
    }
    return create.map((label) => ({
      t: label,
      area: 3000,
      effect: () => {
        if (/channel/i.test(label)) s.creating = label;
        else s.editor = { label: label.replace(/\.+$/, "") };
      },
    }));
  };
  const blockly = { Blocks: {}, getMainWorkspace: () => (s.editor ? { getAllBlocks: () => [] } : null) };
  const page = {
    state: s,
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "shim" in arg) return runAsPageScript(fn, arg, { window: { Blockly: blockly }, document: { querySelector: () => null, querySelectorAll: () => [] } });
      if (arg && typeof arg === "object" && "section" in arg) {
        if (s.editor) return null; // the card list is not shown while the editor is open
        const re = new RegExp(arg.src, arg.flags);
        const hits = cardEntries(arg.section).filter((e) => re.test(e.t));
        if (!hits.length) return null;
        const best = hits.reduce((a, b) => (b.area < a.area ? b : a));
        s.clicked.push(`${arg.section}:${best.t}`);
        return { ...target(best.effect), area: best.area, t: best.t };
      }
      if (arg && typeof arg === "object" && "left" in arg && "src" in arg) {
        const re = new RegExp(arg.src, arg.flags);
        const t = sidebar().find((x) => re.test(x));
        if (!t) return null;
        s.clicked.push(`sidebar:${t}`);
        return { ...target(() => {}), area: 1, t };
      }
      if (src.includes("out.length >= 80")) return sidebar();
      if (src.includes("isField")) return s.creating ? { x: 1300, y: 400, above: target(() => (s.editor = { channel: committedAs(s.typed) })) } : null;
      if (src.includes(".ant-dropdown")) return [];
      throw unexpectedScript(fn);
    },
    mouse: {
      async click(x, y) {
        const effect = targets.get(`${x},${y}`);
        if (effect) effect();
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key === "Escape") s.editor = null;
        if (key === "Delete") s.typed = "";
      },
      async type(text) {
        s.typed += text;
      },
    },
    async waitForTimeout(ms) {
      if (s.clock) s.clock.now += ms;
    },
  };
  return page;
}
const onChannel = (channel) => ({ kind: "channel", channel });
const openFor = (page, event) => withFakeClock((clock) => ((page.state.clock = clock), ensureBlockWorkspace(page, { event })));

test("the existing block code of exactly this channel is opened", async () => {
  const page = blocksTabPage({ existing: [{ channel: "t-show" }, { channel: "show" }, { channel: "show-all" }] });
  const r = await openFor(page, onChannel("show"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.method, /^existing-card:/);
  assert.deepEqual(page.state.editor, { channel: "show" }, "not t-show, which only contains the name");
  assert.deepEqual(page.state.clicked, ["existing:show"]);
});

test("a channel that only looks like an existing one gets its own new block code", async () => {
  for (const [have, want] of [["t-show", "show"], ["Go", "go"], ["go", "Go"], ["score-up", "score"]]) {
    const page = blocksTabPage({ existing: [{ channel: have }] });
    const r = await openFor(page, onChannel(want));
    assert.equal(r.ok, true, `${have} / ${want}: ${JSON.stringify(r)}`);
    assert.match(r.method, /^created-card:When receiving on channel\.\.\.$/);
    assert.deepEqual(page.state.editor, { channel: want });
    assert.ok(!page.state.clicked.some((c) => c.startsWith("existing:")), `the "${have}" card was not touched: ${page.state.clicked}`);
  }
});

test("a click that opened another channel's block code is closed and refused", async () => {
  const page = blocksTabPage({ existing: [{ channel: "go" }], opens: () => ({ channel: "stop" }) });
  const r = await openFor(page, onChannel("go"));
  assert.equal(r.ok, false);
  assert.equal(r.reason, "wrong-block-code");
  assert.equal(r.shows, "stop");
  assert.ok(page.state.keys.includes("Escape"), "the wrong editor was closed");
  assert.equal(page.state.editor, null);
});

test("a new block code whose channel Gimkit changed while typing is refused too", async () => {
  // Typing "t-c" while "t-click" exists: Enter/Tab would commit the suggestion.
  const page = blocksTabPage({ committedAs: () => "t-click" });
  const r = await openFor(page, onChannel("t-c"));
  assert.equal(r.ok, false);
  assert.equal(r.reason, "wrong-block-code");
  assert.equal(r.shows, "t-click");
});

test("an editor that is already open is used only when it is for this channel", async () => {
  const right = blocksTabPage({ editor: { channel: "go" } });
  const ok = await openFor(right, onChannel("go"));
  assert.deepEqual([ok.ok, ok.method], [true, "already-open"]);
  assert.deepEqual(right.state.clicked, [], "nothing is clicked by channel name");

  // A channel called "channel": the old code clicked the "Channel Browser" button here.
  const wrong = blocksTabPage({ editor: { channel: "other" } });
  const no = await openFor(wrong, onChannel("channel"));
  assert.deepEqual([no.ok, no.reason, no.shows], [false, "wrong-block-code", "other"]);
  assert.deepEqual(wrong.state.clicked, []);
  assert.deepEqual(wrong.state.keys, ["Escape"]);
});

test("an open editor with no readable header is accepted (nothing says it is wrong)", async () => {
  const page = blocksTabPage({ editor: { channel: "go", silent: true } });
  const t0 = Date.now();
  const r = await openFor(page, onChannel("go"));
  assert.deepEqual([r.ok, r.method], [true, "already-open"]);
  assert.ok(Date.now() - t0 < 900, "the 1 s of looking again passes on the fake clock, not for real");
});

test('"when triggered" opens the Trigger\'s own block code, or creates it', async () => {
  const has = blocksTabPage({ existing: [{ label: "When triggered..." }], create: ["When triggered..."] });
  const a = await openFor(has, { kind: "triggered" });
  assert.equal(a.ok, true);
  assert.deepEqual(has.state.clicked, ["existing:When triggered..."]);

  const fresh = blocksTabPage({ existing: [], create: ["When triggered..."] });
  const b = await openFor(fresh, { kind: "triggered" });
  assert.equal(b.ok, true);
  assert.match(b.method, /^created-card:When triggered\.\.\.$/);

  // A channel named like part of that card ("trig") never opens it.
  const trig = blocksTabPage({ existing: [{ label: "When triggered..." }], create: ["When triggered..."] });
  const c = await openFor(trig, onChannel("trig"));
  assert.equal(c.ok, false);
  assert.ok(!trig.state.clicked.some((x) => x.includes("When triggered")), String(trig.state.clicked));
});

// ------------------------------------------------------------------ the JSON block loader
group("ui: loading compiled block JSON into a workspace (fake Blockly)");

/**
 * A small fake of a Blockly workspace. `defs` says what each block type is:
 *   { kind: "statement" | "value" | "hat", fields: [...], inputs: [...], extra(block, state), spawns }
 * `extra` makes the type accept extra state; `spawns` makes creating it also create a
 * stray block of another type (as a shadow block would).
 */
function fakeWorkspace(defs) {
  let nextId = 1;
  class Connection {
    constructor(block) {
      this.block = block;
      this.target = null;
    }
    connect(other) {
      if (this.block.refusesChildren) return;
      this.disconnect();
      other.disconnect();
      this.target = other;
      other.target = this;
    }
    disconnect() {
      if (!this.target) return;
      this.target.target = null;
      this.target = null;
    }
    targetBlock() {
      return this.target ? this.target.block : null;
    }
  }
  class Block {
    constructor(ws, type, def) {
      this.workspace = ws;
      this.type = type;
      this.id = `b${nextId++}`;
      this.disposed = false;
      this.moved = null;
      this.extra = null;
      this.refusesChildren = !!def.refusesChildren;
      this.fields = new Map((def.fields || []).map((name) => [name, { value: undefined, setValue(v) { this.value = v; }, getValue() { return this.value; } }]));
      this.inputs = new Map();
      for (const name of def.inputs || []) this.addInput(name);
      const kind = def.kind || "statement";
      this.outputConnection = kind === "value" ? new Connection(this) : null;
      this.previousConnection = kind === "statement" ? new Connection(this) : null;
      this.nextConnection = kind === "statement" || kind === "hat" ? new Connection(this) : null;
      if (def.extra) {
        this.loadExtraState = (state) => {
          this.extra = state;
          def.extra(this, state);
        };
      }
    }
    addInput(name) {
      this.inputs.set(name, { name, connection: new Connection(this) });
    }
    getField(name) {
      return this.fields.get(name) || null;
    }
    getInput(name) {
      return this.inputs.get(name) || null;
    }
    getNextBlock() {
      return this.nextConnection ? this.nextConnection.targetBlock() : null;
    }
    getParent() {
      for (const c of [this.outputConnection, this.previousConnection]) if (c && c.target) return c.target.block;
      return null;
    }
    initSvg() {}
    render() {}
    moveBy(x, y) {
      this.moved = [x, y];
    }
    /** Like Blockly's dispose(false): the block goes with everything plugged into and under it. */
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      for (const c of [this.outputConnection, this.previousConnection]) if (c) c.disconnect();
      for (const input of this.inputs.values()) if (input.connection.targetBlock()) input.connection.targetBlock().dispose(false);
      if (this.getNextBlock()) this.getNextBlock().dispose(false);
      this.workspace.blocks.delete(this);
    }
  }
  const ws = {
    blocks: new Set(),
    vars: new Map(),
    newBlock(type) {
      const def = defs[type];
      if (!def) throw new Error(`unknown block type ${type}`);
      const b = new Block(ws, type, def);
      ws.blocks.add(b);
      if (def.spawns) ws.newBlock(def.spawns);
      return b;
    },
    getTopBlocks: () => [...ws.blocks].filter((b) => !b.getParent()),
    getAllBlocks: () => [...ws.blocks],
    getVariable: (name) => ws.vars.get(name) || null,
    createVariable(name, type, id) {
      const model = { name, getId: () => id };
      ws.vars.set(name, model);
      return model;
    },
  };
  return ws;
}

const loadWorkspace = new Function(`return (${LOAD_WORKSPACE_SOURCE});`)();
const load = (ws, blocks, { clear = true, cap = 75, variables = [] } = {}) => loadWorkspace(null, ws, { workspace: { blocks: { blocks }, variables }, clear, cap });

/** What the fake workspace holds under `block`, in the shape of the JSON it was built from. */
function dump(block) {
  if (!block) return null;
  const out = { type: block.type };
  const fields = [...block.fields].filter(([, f]) => f.value !== undefined).map(([name, f]) => [name, f.value]);
  if (fields.length) out.fields = Object.fromEntries(fields);
  const inputs = [...block.inputs].filter(([, i]) => i.connection.targetBlock()).map(([name, i]) => [name, dump(i.connection.targetBlock())]);
  if (inputs.length) out.inputs = Object.fromEntries(inputs);
  if (block.getNextBlock()) out.next = dump(block.getNextBlock());
  return out;
}
/** The same shape, straight from the JSON (a variable field {id} becomes that id). */
function expected(state) {
  const out = { type: state.type };
  const fields = Object.entries(state.fields || {}).map(([name, v]) => [name, v && typeof v === "object" && v.id ? v.id : v]);
  if (fields.length) out.fields = Object.fromEntries(fields);
  const inputs = Object.entries(state.inputs || {}).filter(([, i]) => i.block).map(([name, i]) => [name, expected(i.block)]);
  if (inputs.length) out.inputs = Object.fromEntries(inputs);
  if (state.next && state.next.block) out.next = expected(state.next.block);
  return out;
}

const DEFS = {
  on_channel: { kind: "hat" },
  set_prop: { inputs: ["NAME", "VALUE"] },
  say: { inputs: ["TEXT"] },
  if_else: { inputs: ["IF0", "DO0"], extra: (block, state) => state.hasElse && block.addInput("ELSE") },
  plain: {},
  var_set: { fields: ["VAR"], inputs: ["VALUE"] },
  var_get: { kind: "value", fields: ["VAR"] },
  num: { kind: "value", fields: ["NUM"] },
  text: { kind: "value", fields: ["TEXT"] },
  with_shadow: { spawns: "num" },
  slippery: { inputs: ["VALUE"], refusesChildren: true },
};
const num = (n) => ({ type: "num", fields: { NUM: n } });
const text = (t) => ({ type: "text", fields: { TEXT: t } });
const setProp = (name, value, next) => ({ type: "set_prop", inputs: { NAME: { block: text(name) }, VALUE: { block: value } }, ...(next ? { next: { block: next } } : {}) });
const say = (t, next) => ({ type: "say", inputs: { TEXT: { block: text(t) } }, ...(next ? { next: { block: next } } : {}) });

test("a program is built block for block: fields, plugged-in values, the chain, extra state", () => {
  const ws = fakeWorkspace(DEFS);
  const program = {
    ...setProp("score", num(1)),
    x: 40,
    y: 60,
    next: {
      block: {
        type: "if_else",
        extraState: { hasElse: true },
        inputs: { IF0: { block: num(1) }, DO0: { block: say("yes", say("again")) }, ELSE: { block: say("no") } },
      },
    },
  };
  const r = load(ws, [program]);
  // set_prop + its 2 values, if_else + its condition, 2 says + 2 texts, 1 say + 1 text = 11.
  assert.deepEqual(r, { ok: true, built: 11, expected: 11, blockCount: 11, appended: false });
  const tops = ws.getTopBlocks();
  assert.equal(tops.length, 1);
  assert.deepEqual(dump(tops[0]), expected(program));
  assert.deepEqual(tops[0].moved, [40, 60], "a new top block is put where the JSON says");
  assert.deepEqual(tops[0].getNextBlock().extra, { hasElse: true });
});

test("clear replaces what was there; append continues under the existing chain", () => {
  const ws = fakeWorkspace(DEFS);
  assert.equal(load(ws, [{ type: "on_channel", next: { block: say("old") } }]).ok, true);
  assert.equal(ws.getAllBlocks().length, 3);

  const replaced = load(ws, [say("new")], { clear: true });
  assert.deepEqual([replaced.ok, replaced.blockCount, replaced.appended], [true, 2, false]);
  assert.deepEqual(ws.getTopBlocks().map(dump), [expected(say("new"))]);

  const appended = load(ws, [setProp("score", num(2), say("after"))], { clear: false });
  assert.deepEqual(appended, { ok: true, built: 5, expected: 5, blockCount: 7, appended: true });
  const tops = ws.getTopBlocks();
  assert.equal(tops.length, 1, "still one chain");
  assert.deepEqual(dump(tops[0]), expected(say("new", setProp("score", num(2), say("after")))));
});

test("append on an empty workspace simply starts a chain", () => {
  const ws = fakeWorkspace(DEFS);
  const r = load(ws, [say("first")], { clear: false });
  assert.deepEqual(r, { ok: true, built: 2, expected: 2, blockCount: 2, appended: false });
  assert.deepEqual(ws.getTopBlocks()[0].moved, [20, 20]);
});

test("too many blocks for the cap: nothing is touched", () => {
  const ws = fakeWorkspace(DEFS);
  load(ws, [say("a", say("b"))]);
  const before = ws.getTopBlocks().map(dump);
  const over = load(ws, [say("c")], { clear: false, cap: 5 });
  assert.deepEqual(over, { ok: false, built: 0, expected: 2, blockCount: 4, appended: false, reason: "over-block-cap:6" });
  assert.deepEqual(ws.getTopBlocks().map(dump), before);
  // Replacing counts only the new program.
  assert.equal(load(ws, [say("c")], { clear: true, cap: 5 }).ok, true);
  assert.equal(load(ws, [say("c", say("d", say("e")))], { clear: true, cap: 5 }).reason, "over-block-cap:6");
});

test("a block the editor does not know, or a field / input it does not have: nothing is left behind", () => {
  for (const [bad, reason] of [
    [{ type: "zap" }, /unknown block type zap/],
    [{ type: "num", fields: { NOPE: 1 } }, /^num has no field NOPE$/],
    [{ type: "say", inputs: { VALUE: { block: num(1) } } }, /^say has no input VALUE$/],
    [{ type: "plain", extraState: { a: 1 } }, /^plain cannot take extra state$/],
    [{ type: "plain", extraState: "<mutation/>" }, /^plain cannot take a mutation$/],
    [{ type: "slippery", inputs: { VALUE: { block: num(1) } } }, /^num did not stay in slippery\.VALUE$/],
    [{ type: "on_channel", next: { block: { type: "num" } } }, /^num cannot follow on_channel$/],
    [{ type: "num", next: { block: say("x") } }, /^say cannot follow num$/],
  ]) {
    const ws = fakeWorkspace(DEFS);
    load(ws, [say("keep")]);
    // Appended after two good statements, so there is something half-built to take back.
    const r = load(ws, [say("one", say("two", bad))], { clear: false });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.reason, reason);
    assert.equal(r.blockCount, 2, `only the earlier program is left (${r.reason})`);
    assert.deepEqual(ws.getTopBlocks().map(dump), [expected(say("keep"))]);
  }
});

test("variables are created once, reused when they exist, and fields point at the workspace's id", () => {
  const ws = fakeWorkspace(DEFS);
  ws.createVariable("total", "", "id-already-there");
  const program = { type: "var_set", fields: { VAR: { id: "gkcVar_n" } }, inputs: { VALUE: { block: { type: "var_get", fields: { VAR: { id: "gkcVar_total" } } } } } };
  const r = load(ws, [program], { variables: [{ name: "n", id: "gkcVar_n" }, { name: "total", id: "gkcVar_total" }] });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual([...ws.vars.keys()], ["total", "n"]);
  const top = ws.getTopBlocks()[0];
  assert.equal(top.getField("VAR").getValue(), "gkcVar_n");
  assert.equal(top.getInput("VALUE").connection.targetBlock().getField("VAR").getValue(), "id-already-there", "the existing variable keeps its own id");
});

test("no open workspace, an empty program, and a block count that does not add up", () => {
  assert.deepEqual(loadWorkspace(null, null, { workspace: { blocks: { blocks: [say("x")] } }, clear: true, cap: 75 }), { ok: false, built: 0, expected: 0, blockCount: 0, appended: false, reason: "no-workspace" });

  const ws = fakeWorkspace(DEFS);
  load(ws, [say("old")]);
  assert.deepEqual(load(ws, []), { ok: true, built: 0, expected: 0, blockCount: 0, appended: false }, "an empty program with clear empties the workspace");

  const shadow = load(fakeWorkspace(DEFS), [{ type: "with_shadow" }]);
  assert.equal(shadow.ok, false);
  assert.equal(shadow.reason, "block-count-mismatch:2/1");
});

/** Block shapes worked out from the JSON itself, so a real compiled program can be loaded. */
function defsFromWorkspace(workspace) {
  const defs = {};
  const see = (state, isStatement) => {
    const def = (defs[state.type] ||= { kind: "value", fields: [], inputs: [], extra: () => {} });
    if (isStatement || state.next) def.kind = "statement";
    for (const name of Object.keys(state.fields || {})) if (!def.fields.includes(name)) def.fields.push(name);
    for (const [name, input] of Object.entries(state.inputs || {})) {
      if (!def.inputs.includes(name)) def.inputs.push(name);
      if (input.block) see(input.block, false);
    }
    if (state.next && state.next.block) see(state.next.block, true);
  };
  for (const top of workspace.blocks.blocks) see(top, true);
  return defs;
}
const PROGRAM = `set n = {score} + 1
property score = n
if n > 3 {
  broadcast "win"
} else {
  text = "go " + n
}`;
const compileProgram = () => compileBlocks(parseProgram(PROGRAM, { lint: false }), { device: "Text", propTypes: new Map([["score", "Number"]]) });
/** A page whose Blockly is the fake: page scripts run as they would in a browser. */
const blocklyPage = (ws) => ({
  evaluate: (fn, arg) => runAsPageScript(fn, arg, { window: { Blockly: { Blocks: {}, getMainWorkspace: () => ws } }, document: { querySelector: () => null, querySelectorAll: () => [] } }),
});

test("a really compiled program loads through the page: every block, in the compiled shape", async () => {
  const compiled = compileProgram();
  assert.deepEqual(compiled.errors, []);
  const ws = fakeWorkspace(defsFromWorkspace(compiled.workspace));
  const page = blocklyPage(ws);
  assert.equal(await hasBlocklyWorkspace(page), true);
  assert.equal(await countWorkspaceBlocks(page), 0);

  const r = await buildProgramInWorkspace(page, compiled, { clear: true });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.built, compiled.pieces, "the loader built exactly the pieces the compiler counted");
  assert.equal(r.expected, compiled.pieces);
  assert.equal(await countWorkspaceBlocks(page), compiled.pieces);
  assert.deepEqual(ws.getTopBlocks().map(dump), compiled.workspace.blocks.blocks.map(expected));

  // Loading it again with clear leaves one copy; with append, two — in one chain.
  assert.equal((await buildProgramInWorkspace(page, compiled, { clear: true })).blockCount, compiled.pieces);
  const again = await buildProgramInWorkspace(page, compiled, { clear: false });
  assert.deepEqual([again.ok, again.appended, again.blockCount], [true, true, compiled.pieces * 2]);
  assert.equal(ws.getTopBlocks().length, 1);
});

test("the 75-piece cap and a program with errors stop before anything is built", async () => {
  const compiled = compileProgram();
  const ws = fakeWorkspace(defsFromWorkspace(compiled.workspace));
  const page = blocklyPage(ws);
  const over = await buildProgramInWorkspace(page, compiled, { cap: compiled.pieces - 1 });
  assert.deepEqual([over.ok, over.reason, over.built], [false, `over-block-cap:${compiled.pieces}`, 0]);
  assert.equal(ws.getAllBlocks().length, 0);

  const untouchable = { evaluate: () => assert.fail("a program with errors must not reach the page") };
  const bad = await buildProgramInWorkspace(untouchable, { errors: ["Program needs a block Gimkit does not have"], pieces: 4 });
  assert.deepEqual(bad, { ok: false, reason: "Program needs a block Gimkit does not have", errors: ["Program needs a block Gimkit does not have"], built: 0, expected: 4 });
});

test("with no block editor open the page answers: no workspace", async () => {
  const page = blocklyPage(null);
  assert.equal(await hasBlocklyWorkspace(page), false);
  assert.equal(await countWorkspaceBlocks(page), 0);
  const r = await buildProgramInWorkspace(page, compileProgram());
  assert.deepEqual([r.ok, r.reason], [false, "no-workspace"]);
});

// ------------------------------------------------------------------ finding Gimkit's Blockly
group("ui: finding the open block editor's workspace (live Gimkit has no window.Blockly API)");

/**
 * What the live page offers: no usable window.Blockly, and an ".injectionDiv" whose React
 * state holds the workspace. Counts how often React's state is read and how many blocks the
 * helper tries to make. `registered`: block types newBlock accepts.
 */
function liveBlocklyPage({ registered = ["math_modulo", "logic_negate", "controls_if"] } = {}) {
  const calls = { stateReads: 0, newBlock: 0 };
  const editor = () => {
    const div = { getBoundingClientRect: () => ({ width: 900, height: 600 }), parentElement: null, contains: (node) => node === div.svg };
    div.svg = { name: "blocklySvg" };
    const ws = {
      getAllBlocks: () => [],
      newBlock(type) {
        calls.newBlock += 1;
        if (!registered.includes(type)) throw new Error(`unknown block type ${type}`);
        return { dispose() {} };
      },
      getParentSvg: () => div.svg,
      options: { languageTree: { contents: [{ kind: "category", name: "Logic", contents: [{ kind: "block", type: "controls_if" }] }, { kind: "category", name: "Variables", custom: "VARIABLE" }] } },
    };
    const hook = { next: null };
    Object.defineProperty(hook, "memoizedState", {
      enumerable: true,
      get() {
        calls.stateReads += 1;
        return { current: ws };
      },
    });
    div.__reactFiber$test = { memoizedState: hook, memoizedProps: {}, return: null };
    return { div, ws };
  };
  const page = { calls, editors: [editor()], editor };
  const document = { querySelectorAll: (sel) => (sel === ".injectionDiv" ? page.editors.map((e) => e.div) : []) };
  page.blockly = () => new Function("window", "document", `${BLOCKLY_SHIM}\nreturn gkcBlockly();`)({ Blockly: { Msg: {} } }, document);
  return page;
}

test("the workspace is found through React's state, and no block is made in it to find things out", () => {
  const page = liveBlocklyPage();
  const B = page.blockly();
  assert.equal(B.shim, true);
  assert.equal(B.getMainWorkspace(), page.editors[0].ws);
  assert.deepEqual(Object.keys(B.Blocks).sort(), ["controls_if", "math_change", "variables_get", "variables_set"]);
  assert.deepEqual(B.toolbox.map((c) => [c.name, c.types]), [["Logic", ["controls_if"]], ["Variables", []]]);
  assert.equal(page.calls.newBlock, 0, "it used to try 7 block types on every call; 2 of them really made a block in the user's block code");
  assert.ok(!("hiddenTypes" in B), "the list those tries filled was read by nothing");
});

test("the walk through React's state happens once per opened editor, not on every call", () => {
  const page = liveBlocklyPage();
  page.blockly();
  const first = page.calls.stateReads;
  assert.ok(first > 0, "the first call has to search");
  for (let i = 0; i < 4; i += 1) assert.equal(page.blockly().getMainWorkspace(), page.editors[0].ws);
  assert.equal(page.calls.stateReads, first, "workspace poll, count, build, count: no new search");

  // Another block code is opened: Blockly makes a new element for it, and that one is searched.
  page.editors = [page.editor()];
  assert.equal(page.blockly().getMainWorkspace(), page.editors[0].ws);
  assert.ok(page.calls.stateReads > first, "a new editor element is not answered from memory");
});

test("a remembered workspace is used only while it is still that element's; no editor, no workspace", () => {
  const page = liveBlocklyPage();
  const { div, ws } = page.editors[0];
  page.blockly();
  const first = page.calls.stateReads;
  div.svg = { name: "another svg" }; // the workspace's own drawing is no longer inside this element
  ws.getParentSvg = () => ({ name: "gone" });
  page.blockly();
  assert.ok(page.calls.stateReads > first, "searched again instead of trusting the old answer");

  div.__gkcWorkspace = { not: "a workspace" };
  assert.equal(page.blockly().getMainWorkspace(), ws, "something else under that name is ignored");

  page.editors = [];
  assert.equal(page.blockly().getMainWorkspace(), null);
  assert.deepEqual(page.blockly().Blocks, {});
});

// ------------------------------------------------------------------ the blocks command, start to end
group("ui: the blocks command waits for the list of block codes, not for a fixed time");

/** A page whose Blocks list looks like each of `snapshots` in turn (the last one from then on); null = no list shown. */
function blocksListPage(snapshots) {
  const waits = [];
  let i = 0;
  return {
    waits,
    looks: () => i,
    async evaluate() {
      const now = snapshots[Math.min(i, snapshots.length - 1)];
      i += 1;
      return now;
    },
    async waitForTimeout(ms) {
      waits.push(ms);
    },
  };
}
const LIST = "Create a new block@1100,200,300,24|When triggered...@1100,240,300,60";

test("the list is used once it is there and looks the same twice in a row", async () => {
  const steady = blocksListPage([LIST]);
  assert.equal(await waitForBlocksList(steady, 500), true);
  assert.deepEqual(steady.waits, [100], "one short pause between two looks, where 500 ms stood");

  const drawing = blocksListPage([null, "Create a new block@1100,260,300,24", LIST, LIST]);
  assert.equal(await waitForBlocksList(drawing, 500), true);
  assert.deepEqual(drawing.waits, [100, 100, 100], "not shown yet, then still moving: neither is taken");
});

test("a list that never shows, or never holds still, gets the whole 500 ms — as the fixed pause gave it", async () => {
  const none = blocksListPage([null]);
  assert.equal(await waitForBlocksList(none, 500), false);
  assert.equal(sum(none.waits), 500);

  let n = 0;
  const restless = { waits: [], evaluate: async () => `Create a new block@1100,${(n += 1)},300,24`, waitForTimeout: async (ms) => void restless.waits.push(ms) };
  assert.equal(await waitForBlocksList(restless, 500), false);
  assert.equal(sum(restless.waits), 500);

  const broken = { waits: [], evaluate: async () => Promise.reject(new Error("page is navigating")), waitForTimeout: async (ms) => void broken.waits.push(ms) };
  assert.equal(await waitForBlocksList(broken, 500), false, "a look that fails is a no, not an error");
});

/**
 * A fake Trigger at (400,300) with a Blocks tab. A click on the device opens its panel, the
 * "Blocks" card shows the list of block codes, a card in it opens the editor (a fake Blockly
 * workspace), and each Escape closes one of them. `existing`: the Trigger has a block code already.
 */
function triggerWithBlocksPage({ defs, existing = false } = {}) {
  const BLOCKS_TAB = { x: 1210, y: 80 };
  const CARD = { x: 1250, y: 400 };
  const ws = fakeWorkspace(defs);
  const s = { panel: false, list: false, editor: false, waits: [], keys: [], cards: [] };
  const blockly = { Blocks: {}, getMainWorkspace: () => (s.editor ? ws : null) };
  const texts = () => (existing ? ["Edit an existing block", "When triggered...", "ellipsis", "Create a new block", "+500 memory"] : ["Create a new block", "+500 memory", "When triggered..."]);
  return {
    state: s,
    ws,
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    getByRole: () => ({ first() { return this; }, count: async () => 0 }),
    mouse: {
      async click(x, y) {
        if (!s.panel && x === 400 && Math.abs(y - 300) <= 8) s.panel = true;
        else if (s.panel && x === BLOCKS_TAB.x && y === BLOCKS_TAB.y) s.list = true;
        else if (s.list && !s.editor && x === CARD.x && y === CARD.y) s.editor = true;
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key !== "Escape") return;
        if (s.editor) s.editor = false;
        else s.panel = s.list = false;
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "shim" in arg) return runAsPageScript(fn, arg, { window: { Blockly: blockly }, document: { querySelector: () => null, querySelectorAll: () => [] } });
      if (arg && typeof arg === "object" && "matcherSource" in arg) return s.panel; // the "All Options" tab
      if (arg && typeof arg === "object" && "section" in arg) {
        if (!s.list || s.editor || (arg.section === "existing" && !existing)) return null;
        if (!new RegExp(arg.src, arg.flags).test("When triggered...")) return null;
        s.cards.push(arg.section);
        return { ...CARD, area: 3000, t: "When triggered..." };
      }
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: s.editor, deviceDetailOpen: s.panel };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      if (src.includes("edit wire")) return s.panel;
      if (src.includes('querySelectorAll("h5")')) return s.panel ? PANELS.Trigger : [];
      if (src.includes("blocks$")) return s.panel ? { ...BLOCKS_TAB, area: 900 } : null;
      if (src.includes("edit an existing block|create a new block")) return s.list && !s.editor ? texts().join("|") : null;
      if (src.includes("out.length >= 80")) return s.list ? texts() : [];
      throw unexpectedScript(fn);
    },
  };
}
const TRIGGER_CODE = 'broadcast "win"';
const compileTriggerCode = () => compileBlocks(parseProgram(TRIGGER_CODE, { lint: false }), { device: "Trigger", propTypes: null });

test("blocks on a Trigger: opened, its block code created, the program built into it, everything closed again", async () => {
  const compiled = compileTriggerCode();
  assert.deepEqual(compiled.errors, []);
  const page = triggerWithBlocksPage({ defs: defsFromWorkspace(compiled.workspace) });
  const r = await executeAction(page, { kind: "blocks", name: "T", deviceType: "Trigger", program: TRIGGER_CODE, x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual([r.built, r.expected, r.blocksBefore, r.blocksAfter, r.workspace], [compiled.pieces, compiled.pieces, 0, compiled.pieces, "created-card:When triggered..."]);
  assert.deepEqual(page.ws.getTopBlocks().map(dump), compiled.workspace.blocks.blocks.map(expected));
  assert.deepEqual(page.state.keys, ["Escape", "Escape"], "the editor, then the panel");
  assert.deepEqual([page.state.editor, page.state.panel], [false, false]);

  // Between the pause after the Blocks click (800) and the one after the card click (600):
  // one short pause between two looks at the list, where a fixed 500 ms stood.
  const waits = page.state.waits;
  assert.deepEqual(waits.slice(waits.indexOf(800) + 1, waits.indexOf(600)), [100]);
  // The pauses around what Gimkit has to keep are all still there.
  assert.deepEqual(waits.slice(waits.indexOf(600)), [600, 400, 500, 250], "after the card click, after the build, after closing the editor, after closing the panel");
});

test("blocks on a Trigger that has a block code: that one is opened and replaced, none is created", async () => {
  const compiled = compileTriggerCode();
  const page = triggerWithBlocksPage({ defs: defsFromWorkspace(compiled.workspace), existing: true });
  const first = await executeAction(page, { kind: "blocks", name: "T", deviceType: "Trigger", program: TRIGGER_CODE, x: 400, y: 300 });
  assert.deepEqual([first.ok, first.workspace], [true, "existing-card:When triggered..."]);
  const again = await executeAction(page, { kind: "blocks", name: "T", deviceType: "Trigger", program: TRIGGER_CODE, x: 400, y: 300 });
  assert.deepEqual([again.ok, again.blocksBefore, again.blocksAfter], [true, compiled.pieces, compiled.pieces], "rebuilt, not doubled");
  assert.deepEqual(page.state.cards, ["existing", "existing"]);
});

// ------------------------------------------------------------------ scripted device panel
group("ui: set, skip and re-check on a scripted device panel");

/**
 * A fake editor page with ONE device at `at`, whose panel has one box (an option, the
 * Text's content or the channel, depending on what the driver asks for).
 *   saved     what Gimkit has stored (a freshly opened panel shows this)
 *   kind      the control: "input" (Tab commits), "autocomplete" (a click on its label commits), "switch"
 *   persist   (shown, savedBefore) → what Gimkit stores when the panel closes
 *   openPlan  per attempt to open the device: true = it opens, false = it does not (then all open)
 *   labels    when set, the option label is "not found" and these are the labels seen
 *   marksTab  false: the page does not say which tab is selected (the driver then cannot know)
 *   slowOpen  the panel is only seen at the look after this many looks
 *   tabAfter  the "All Options" tab is only there after this many tries (-1: the panel has none)
 *   headings  the headings the open panel shows (for the "is this the kind of device that is meant" check)
 */
function devicePanelPage({ at = { x: 400, y: 300 }, saved = "", kind = "input", label = "Trigger Delay", persist = (shown) => shown, openPlan = [], labels = null, marksTab = true, slowOpen = 0, tabAfter = 0, headings = null } = {}) {
  const FIELD = { x: 1200, y: 300 };
  const HEADER = { x: 1150, y: 280 };
  const s = { open: false, saved, shown: saved, editing: false, opens: 0, attempts: 0, allow: true, typed: [], keys: [], looks: 0, tabClicks: 0, tabTries: 0, onAllOptions: false, waits: [], mapClicks: [], panelLooks: 0 };
  const plan = [...openPlan];
  const close = () => {
    if (!s.open) return;
    s.saved = persist(s.shown, s.saved);
    s.open = false;
    s.editing = false;
  };
  const field = () => ({ ok: true, x: FIELD.x, y: FIELD.y, hx: HEADER.x, hy: HEADER.y });
  return {
    state: s,
    url: () => "https://www.gimkit.com/host?id=fake",
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    getByRole: () => ({ first() { return this; }, count: async () => 0, click: async () => assert.fail("no role tab here") }),
    mouse: {
      async click(x, y) {
        if (!s.open) s.mapClicks.push([x, y]);
        if (s.open && x === FIELD.x && y === FIELD.y) {
          if (kind === "switch") s.shown = s.shown === "true" ? "false" : "true";
          else s.editing = true;
        } else if (s.open && x === HEADER.x && y === HEADER.y) s.editing = false;
        else if (!s.open && s.allow && x === at.x && Math.abs(y - at.y) <= 8) {
          s.open = true;
          s.opens += 1;
          s.shown = s.saved;
          s.onAllOptions = false; // a panel opens on its first tab
          s.panelLooks = 0;
          s.tabTries = 0;
        }
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key === "Escape") close();
        else if (key === "Delete" && s.editing) s.shown = "";
        else if (key === "Tab") s.editing = false;
      },
      async type(text) {
        s.typed.push(text);
        if (s.editing) s.shown += text;
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "matcherSource" in arg) {
        // A click on the "All Options" tab.
        if (!s.open) return false;
        s.tabTries += 1;
        if (tabAfter < 0 || s.tabTries <= tabAfter) return false; // no such tab (yet)
        s.tabClicks += 1;
        s.onAllOptions = true;
        return true;
      }
      if (src.includes("aria-selected")) return marksTab && s.open && s.onAllOptions; // "is the All Options tab marked as selected?"
      if (arg && typeof arg === "object" && "pattern" in arg) {
        if (!s.open) return { ok: false, reason: "no-sidebar" };
        return labels ? { ok: false, reason: "label-not-found", labels } : { ...field(), kind, current: s.shown, label };
      }
      if (arg && typeof arg === "object" && "wantKind" in arg) return s.open ? { ...field(), isSelect: true, header: "When receiving on channel" } : { ok: false, reason: "no-sidebar" };
      if (typeof arg === "number") return s.open; // "is a device panel with a box open"
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) {
        // "What is open that an Escape would close": asked before every Escape.
        s.looks += 1;
        return { modal: false, deviceDetailOpen: s.open };
      }
      if (src.includes("pieces placed")) return false;
      if (src.includes("deviceDetailOpen")) return { addOpen: false, devicesOpen: false, deviceDetailOpen: s.open };
      if (src.includes("window.innerWidth")) {
        // Asked once per attempt to open a device.
        s.attempts += 1;
        s.allow = plan.length ? plan.shift() : true;
        return { width: 1500, height: 900 };
      }
      if (src.includes("edit wire")) return s.open && (s.panelLooks += 1) > slowOpen; // "is any device panel open"
      if (src.includes('document.querySelectorAll("h5")')) return s.open && headings ? headings : [];
      if (src.includes("data-gkc-text-field")) return s.open ? { ...field(), tag: "TEXTAREA", value: s.shown } : { ok: false, reason: "no-panel" };
      if (src.includes("data-gkc-option-field='1'") || src.includes("data-gkc-channel-field='1'")) return s.open ? s.shown : "";
      throw unexpectedScript(fn);
    },
  };
}
const device = (type, name = "T") => ({ type, name, configureAt: { x: 400, y: 300 }, placeAt: { x: 400, y: 300 } });
const keepsOld = (shown, before) => before;

test("option: a value that is already there is accepted from the first open — nothing typed, no reopen", async () => {
  const page = devicePanelPage({ saved: "2" });
  const r = await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 });
  assert.deepEqual(r, { ok: true, read: "2", label: "Trigger Delay", kind: "input", unchanged: true });
  assert.equal(page.state.opens, 1);
  assert.deepEqual(page.state.typed, []);
});

test("option: a new value is typed, then read back from a reopened device", async () => {
  const page = devicePanelPage({ saved: "0" });
  const r = await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 });
  assert.deepEqual(r, { ok: true, read: "2", label: "Trigger Delay", kind: "input" });
  assert.equal(page.state.opens, 2, "once to write, once to check");
  assert.deepEqual(page.state.typed, ["2"]);
  assert.equal(page.state.saved, "2");
});

test("option: when Gimkit keeps the old value the action fails after two tries and says what it shows", async () => {
  const page = devicePanelPage({ saved: "0", persist: keepsOld });
  const r = await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'option-not-persisted: after reopening it shows "0" (wanted 2)');
  assert.equal(page.state.opens, 4);
});

test("option: a re-check that could not reopen the device is never a pass (it was, for 0 and for empty text)", async () => {
  // The write open works, the checking reopen does not, and neither does the second try.
  const zero = devicePanelPage({ saved: "5", openPlan: [true, false, false] });
  const a = await setDeviceOption(zero, device("trigger"), { label: "Trigger Delay", value: 0 });
  assert.equal(a.ok, false, "an unread value used to count as 0");
  assert.equal(a.reason, "open-failed:no-panel");

  const empty = devicePanelPage({ saved: "hello", openPlan: [true, false, false] });
  const b = await setDeviceOption(empty, device("button"), { label: "Button Message", value: "" });
  assert.equal(b.ok, false, 'an unread value used to count as ""');

  // Both tries write, both re-checks fail: the reason says the check could not be done.
  const blind = devicePanelPage({ saved: "5", persist: keepsOld, openPlan: [true, false, true, false] });
  const c = await setDeviceOption(blind, device("trigger"), { label: "Trigger Delay", value: 0 });
  assert.equal(c.ok, false);
  assert.match(c.reason, /^option-not-persisted: the device could not be opened again/);
});

test("option: typed text must come back with the same capitals", async () => {
  const lowered = devicePanelPage({ saved: "", kind: "autocomplete", label: "When triggered, transmit on", persist: (shown) => shown.toLowerCase() });
  const r = await setDeviceOption(lowered, device("trigger"), { label: "When triggered, transmit on", value: "Go" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'option-not-persisted: after reopening it shows "go" (wanted "Go")');

  // "go" is there and "Go" is wanted: that is a change, not "already set".
  const change = devicePanelPage({ saved: "go", kind: "autocomplete" });
  const ok = await setDeviceOption(change, device("trigger"), { label: "When triggered, transmit on", value: "Go" });
  assert.deepEqual([ok.ok, ok.read, ok.unchanged], [true, "Go", undefined]);
  assert.deepEqual(change.state.typed, ["Go"]);
});

test('option: a switch set with the word "Yes" passes its re-check', async () => {
  const page = devicePanelPage({ saved: "false", kind: "switch", label: "Active On Game Start" });
  const r = await setDeviceOption(page, device("trigger"), { label: "Active On Game Start", value: "Yes" });
  assert.deepEqual([r.ok, r.read], [true, "true"]);
  const already = devicePanelPage({ saved: "true", kind: "switch" });
  assert.equal((await setDeviceOption(already, device("trigger"), { label: "x", value: true })).unchanged, true);
});

test("option: a label the panel does not have is reported once, with the labels it has", async () => {
  const page = devicePanelPage({ labels: ["Trigger Delay", "Visible In-Game"] });
  const r = await executeAction(page, { kind: "option", name: "T", label: "Dealy", value: 2, x: 400, y: 300 });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^label-not-found: this device's panel shows no option called "Dealy" \(labels seen: Trigger Delay \| Visible In-Game\)/);
  assert.equal(page.state.opens, 1, "no second try for a label that is not there");
});

test("channel: typed, committed by a click on its label, and re-read from a reopened device", async () => {
  const page = devicePanelPage({ saved: "", kind: "autocomplete" });
  const r = await configureTriggerChannel(page, device("trigger"), "go");
  assert.deepEqual(r, { ok: true, channel: "go", read: "go" });
  assert.equal(page.state.opens, 2);
  assert.ok(!page.state.keys.includes("Tab") && !page.state.keys.includes("Enter"), "Tab / Enter would commit a suggested channel");
});

test("All Options is clicked once per open (it was twice) — and still twice when the page does not mark the selected tab", async () => {
  const channel = devicePanelPage({ saved: "", kind: "autocomplete" });
  assert.equal((await configureTriggerChannel(channel, device("trigger"), "go")).ok, true);
  assert.deepEqual([channel.state.opens, channel.state.tabClicks], [2, 2], "one open to write, one to check: one click each");

  const option = devicePanelPage({ saved: "0" });
  assert.equal((await setDeviceOption(option, device("trigger"), { label: "Trigger Delay", value: 2 })).ok, true);
  assert.deepEqual([option.state.opens, option.state.tabClicks], [2, 2]);

  const text = devicePanelPage({ saved: "Text here..." });
  assert.equal((await configureTextLabel(text, device("text", "Hello"), "Hello")).ok, true);
  assert.deepEqual([text.state.opens, text.state.tabClicks], [2, 2], "(the check of a Text never clicked it twice)");

  // A page that does not say which tab is selected: the second click stays, as the safety net it is.
  const unmarked = devicePanelPage({ saved: "", kind: "autocomplete", marksTab: false });
  assert.equal((await configureTriggerChannel(unmarked, device("trigger"), "go")).ok, true);
  assert.deepEqual([unmarked.state.opens, unmarked.state.tabClicks], [2, 4]);
});

test("a box is clicked once it stands at the same place on two looks in a row, not after a fixed pause", async () => {
  const looksOf = (list) => {
    let i = 0;
    return async () => list[Math.min((i += 1) - 1, list.length - 1)];
  };
  const at = (x, y, more = {}) => ({ ok: true, x, y, ...more });

  const still = waitingPage();
  assert.deepEqual(await locateSteady(still, looksOf([at(1200, 300)]), 300), at(1200, 300));
  assert.deepEqual(still.waits, [50], "two looks 50 ms apart, where 300 ms stood");

  const moving = waitingPage();
  assert.deepEqual(await locateSteady(moving, looksOf([{ ok: false, reason: "no-sidebar" }, at(1200, 280), at(1200, 296), at(1200, 300), at(1200, 300)]), 300), at(1200, 300));
  assert.deepEqual(moving.waits, [50, 50, 50, 50], "not there yet, then still moving: neither is clicked");

  // Never found, or never still: the whole time, and the last look is what the old code would have seen.
  const missing = waitingPage();
  assert.deepEqual(await locateSteady(missing, looksOf([{ ok: false, reason: "label-not-found", labels: ["A"] }]), 300), { ok: false, reason: "label-not-found", labels: ["A"] });
  assert.equal(sum(missing.waits), 300);
  let y = 0;
  const restless = waitingPage();
  const last = await locateSteady(restless, async () => at(1200, (y += 1)), 250);
  assert.equal(sum(restless.waits), 250);
  assert.equal(last.y, y, "the last look");

  // A look that would mean "nothing to do" on thin evidence does not end the wait early.
  const thin = waitingPage();
  await locateSteady(thin, looksOf([at(1200, 300, { current: "" })]), 300, (look) => !readsLikeEmpty(look.current));
  assert.equal(sum(thin.waits), 300);
});

test("an empty box and a switch that is off prove little; a word or a number proves more", () => {
  for (const thin of ["", "  ", null, undefined, "false", "False", false]) assert.equal(readsLikeEmpty(thin), true, JSON.stringify(thin));
  for (const solid of ["go", "0", 0, "No", "true", true, "Text here..."]) assert.equal(readsLikeEmpty(solid), false, JSON.stringify(solid));
});

test("option: after the tab no fixed pause is left — the control is looked at, and the re-check reads until it sees the value", async () => {
  const page = devicePanelPage({ saved: "0" });
  assert.equal((await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 })).ok, true);
  const open = [400]; // the panel is there at the first look (120 + 450 ms stood here); then the All Options tab
  assert.deepEqual(page.state.waits, [
    ...open,
    50, // the control, twice at the same place (300 ms stood here)
    150, 60, 120, 300, // typing "2" and leaving the box with Tab: untouched
    250, // closing the panel
    ...open,
    // (250 ms stood here) the first look at the reopened panel reads "2"
    250, // closing the panel
  ]);
});

test("the re-check believes an empty box or a switch that is off only after the whole old pause", async () => {
  // Clearing a text: the reopened box is empty — which an unfilled box would be too.
  const cleared = devicePanelPage({ saved: "hello" });
  assert.deepEqual(await setDeviceOption(cleared, device("button"), { label: "Button Message", value: "" }), { ok: true, read: "", label: "Trigger Delay", kind: "input" });
  const afterReopen = cleared.state.waits.slice(cleared.state.waits.lastIndexOf(400) + 1, -1);
  assert.equal(sum(afterReopen), 250, "the whole 250 ms, then the empty box is believed");

  // Already empty and wanted empty: "nothing to write" is concluded at the end of the old 300 ms, not before.
  const empty = devicePanelPage({ saved: "" });
  assert.equal((await setDeviceOption(empty, device("button"), { label: "Button Message", value: "" })).unchanged, true);
  assert.equal(sum(empty.state.waits.slice(empty.state.waits.indexOf(400) + 1, -1)), 300);

  const off = devicePanelPage({ saved: "true", kind: "switch" });
  assert.deepEqual([(await setDeviceOption(off, device("trigger"), { label: "Active On Game Start", value: false })).ok, off.state.saved], [true, "false"]);
  assert.equal(sum(off.state.waits.slice(off.state.waits.lastIndexOf(400) + 1, -1)), 250);
});

test("channel and text: the re-check ends at the first look that reads what was typed", async () => {
  const channel = devicePanelPage({ saved: "", kind: "autocomplete" });
  assert.equal((await configureTriggerChannel(channel, device("trigger"), "go")).ok, true);
  const open = [400]; // the panel is there at the first look; then the All Options tab
  assert.deepEqual(channel.state.waits, [
    ...open,
    50, // the channel box, twice at the same place (250 ms stood here)
    350, 50, 300, 500, // click into the box, clear it, type, commit by a click on its label: untouched
    250, // closing the panel
    ...open,
    // (200 ms and 150 ms stood here) the first look reads "go"
  ]);

  const text = devicePanelPage({ saved: "Text here..." });
  assert.equal((await configureTextLabel(text, device("text", "Hello"), "Hello")).ok, true);
  assert.deepEqual(text.state.waits, [
    ...open,
    50, // the text box, twice at the same place (300 ms stood here)
    150, 80, 150, 300, // typing and leaving the box with Tab: untouched
    250,
    ...open,
    // (200 ms stood here) the first look reads "Hello"
    250,
  ]);
});

test("channel: a channel Gimkit did not keep is still found, after the whole time the fixed pauses took", async () => {
  const page = devicePanelPage({ saved: "", kind: "autocomplete", persist: keepsOld });
  const r = await configureTriggerChannel(page, device("trigger"), "go");
  assert.equal(r.ok, false);
  assert.match(r.reason, /^channel-not-persisted: after reopening, the channel is ""/);
  // First re-check: from the second open's tab click to the third open's (the second try to write).
  const w = page.state.waits;
  const tabs = w.map((ms, i) => (ms === 400 ? i : -1)).filter((i) => i >= 0);
  assert.equal(sum(w.slice(tabs[1] + 1, tabs[2])), 350, "200 + 150 ms, as before");
});

test("channel: the same channel is left alone; one that differs only in capitals is retyped", async () => {
  const same = devicePanelPage({ saved: "go", kind: "autocomplete" });
  assert.deepEqual(await configureButtonChannel(same, device("button"), "go"), { ok: true, channel: "go", read: "go", unchanged: true });
  assert.equal(same.state.opens, 1);
  assert.deepEqual(same.state.typed, []);

  const caps = devicePanelPage({ saved: "Go", kind: "autocomplete" });
  const r = await configureTriggerChannel(caps, device("trigger"), "go");
  assert.deepEqual([r.ok, r.read, r.unchanged], [true, "go", undefined]);
  assert.deepEqual(caps.state.typed, ["go"]);
});

test("channel: a saved channel that differs in capitals is a failure (it used to pass)", async () => {
  const page = devicePanelPage({ saved: "", kind: "autocomplete", persist: () => "Go" });
  const r = await configureTriggerChannel(page, device("trigger"), "go");
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'channel-not-persisted: after reopening, the channel is "Go" (wanted "go" — capitals count)');
});

test("channel: when the device cannot be opened again, nothing confirms it — a failure", async () => {
  const page = devicePanelPage({ saved: "", kind: "autocomplete", openPlan: [true, false, false, false] });
  const r = await configureTriggerChannel(page, device("trigger"), "go");
  assert.equal(r.ok, false);
  assert.match(r.reason, /^channel-not-persisted: the device \(or its channel box\) could not be found again/);
});

test("text: the same text is left alone; new text is typed and re-read", async () => {
  const same = devicePanelPage({ saved: "Hello" });
  assert.deepEqual(await configureTextLabel(same, device("text", "Hello"), "Hello"), { ok: true, read: "Hello", unchanged: true });
  assert.equal(same.state.opens, 1);

  const fresh = devicePanelPage({ saved: "Text here..." });
  assert.deepEqual(await configureTextLabel(fresh, device("text", "Hello"), "Hello"), { ok: true, read: "Hello" });
  assert.equal(fresh.state.opens, 2);
  assert.deepEqual(fresh.state.typed, ["Hello"]);
});

test("text: a re-check that could not reopen the Text is never a pass (it was, for empty text)", async () => {
  const page = devicePanelPage({ saved: "Old", openPlan: [true, false, false] });
  const r = await configureTextLabel(page, device("text", "T"), "");
  assert.equal(r.ok, false);

  const dropped = devicePanelPage({ saved: "Old", persist: keepsOld });
  const d = await configureTextLabel(dropped, device("text", "T"), "New");
  assert.equal(d.ok, false);
  assert.equal(d.reason, 'text-not-persisted: after reopening, the Text shows "Old" (wanted "New")');

  const blind = devicePanelPage({ saved: "Old", persist: keepsOld, openPlan: [true, false, true, false] });
  assert.match((await configureTextLabel(blind, device("text", "T"), "New")).reason, /^text-not-persisted: the Text could not be opened again/);
});

test("place on a spot that already has a device still sets its options (a re-run used to skip them)", async () => {
  const page = devicePanelPage({ saved: "0" });
  const r = await executeAction(page, { kind: "place", deviceType: "Trigger", name: "T", x: 400, y: 300, options: { "Trigger Delay": 2 } });
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.detail, "already-present");
  assert.equal(page.state.saved, "2");
  assert.deepEqual(r.options.map((o) => [o.key, o.ok, o.read]), [["Trigger Delay", true, "2"]]);
  assert.match(r.warnings[0], /a device is already at \(400,300\)/);

  // The fake page throws on any script it does not know, so reaching here also shows that
  // nothing tried to place a second device on top of the first.
  const failing = devicePanelPage({ saved: "0", persist: keepsOld });
  const f = await executeAction(failing, { kind: "place", deviceType: "Trigger", name: "T", x: 400, y: 300, options: { "Trigger Delay": 2 } });
  assert.equal(f.ok, false);
  assert.match(f.detail, /^the device was already there, but option-Trigger Delay:option-not-persisted/);
});

// ------------------------------------------------------------------ several settings of one device
group("ui: several settings of one device: the panel of one re-check is the panel the next setting works in");

/**
 * A fake device at (400,300) with several boxes: a channel (committed by a click on its
 * label), a Text content box, and options that are plain boxes (committed with Tab) or
 * switches. `fields`: { label: { saved, kind } } — the label "channel" is the channel box,
 * "text" the Text's content. Gimkit stores what the panel shows when the panel closes;
 * `keeps(label, shown, before)` can make it keep something else.
 *
 * Every time the panel is open is a "session": which boxes were written in it and which were
 * read, in order ("w:label" / "r:label").
 */
function settingsPanelPage({ fields, keeps = (label, shown) => shown, missing = false } = {}) {
  const labels = Object.keys(fields);
  const place = (label) => ({ x: 1200, y: 300 + 50 * labels.indexOf(label), hx: 1150, hy: 290 + 50 * labels.indexOf(label) });
  const saved = Object.fromEntries(labels.map((l) => [l, fields[l].saved]));
  const s = { open: missing ? null : false, saved, shown: { ...saved }, editing: null, located: null, opens: 0, sessions: [], typed: [], keys: [], waits: [], tabClicks: 0, onAllOptions: false };
  const note = (what) => {
    const session = s.sessions[s.sessions.length - 1];
    if (session[session.length - 1] !== what) session.push(what);
  };
  const close = () => {
    if (!s.open) return;
    for (const l of labels) s.saved[l] = keeps(l, s.shown[l], s.saved[l]);
    s.open = false;
    s.editing = null;
  };
  const located = (label) => ({ ok: true, ...place(label), kind: fields[label].kind || "input", current: s.shown[label], label });
  return {
    state: s,
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    getByRole: () => ({ first() { return this; }, count: async () => 0 }),
    mouse: {
      async click(x, y) {
        if (s.open) {
          const box = labels.find((l) => place(l).x === x && place(l).y === y);
          const label = labels.find((l) => place(l).hx === x && place(l).hy === y);
          if (box && fields[box].kind === "switch") {
            s.shown[box] = s.shown[box] === "true" ? "false" : "true";
            note(`w:${box}`);
          } else if (box) s.editing = box;
          else if (label) s.editing = null;
        } else if (s.open === false && x === 400 && Math.abs(y - 300) <= 8) {
          s.open = true;
          s.opens += 1;
          s.shown = { ...s.saved };
          s.onAllOptions = false;
          s.sessions.push([]);
        }
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key === "Escape") close();
        else if (key === "Tab") s.editing = null;
        else if (key === "Delete" && s.editing) {
          s.shown[s.editing] = "";
          note(`w:${s.editing}`);
        }
      },
      async type(text) {
        s.typed.push(text);
        if (!s.editing) return;
        s.shown[s.editing] += text;
        note(`w:${s.editing}`);
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "matcherSource" in arg) {
        if (!s.open) return false;
        s.tabClicks += 1;
        s.onAllOptions = true;
        return true;
      }
      if (src.includes("aria-selected")) return !!s.open && s.onAllOptions;
      if (arg && typeof arg === "object" && "pattern" in arg) {
        if (!s.open) return { ok: false, reason: "no-sidebar" };
        const re = new RegExp(arg.pattern, "i");
        const label = labels.find((l) => l !== "channel" && l !== "text" && re.test(l));
        if (!label) return { ok: false, reason: "label-not-found", labels: labels.filter((l) => l !== "channel" && l !== "text") };
        s.located = label;
        note(`r:${label}`);
        return located(label);
      }
      if (arg && typeof arg === "object" && "wantKind" in arg) return s.open && "channel" in fields ? { ...located("channel"), isSelect: true, header: "Trigger when receiving on" } : { ok: false, reason: s.open ? "no-header" : "no-sidebar" };
      if (typeof arg === "number") return !!s.open && "text" in fields; // "the panel of a device with a text box"
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: false, deviceDetailOpen: !!s.open };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      if (src.includes("edit wire")) return !!s.open;
      if (src.includes('document.querySelectorAll("h5")')) return [];
      if (src.includes("data-gkc-text-field")) {
        if (!s.open) return { ok: false, reason: "no-panel" };
        note("r:text");
        return { ...located("text"), tag: "TEXTAREA", value: s.shown.text };
      }
      if (src.includes("data-gkc-channel-field='1'")) {
        if (!s.open) return "";
        note("r:channel");
        return s.shown.channel;
      }
      if (src.includes("data-gkc-option-field='1'")) return s.open && s.located ? s.shown[s.located] : "";
      throw unexpectedScript(fn);
    },
  };
}
const delay = (value) => ({ key: "delay", label: "delay", display: "Trigger Delay", value });
const triggerFields = (channel = "", delaySaved = "0") => ({ channel: { saved: channel, kind: "autocomplete" }, "Trigger Delay": { saved: delaySaved }, "Max Triggers": { saved: "0" } });

test("trigger with one option: three opens instead of four — and still one write per open, each read back from a fresh panel", async () => {
  const page = settingsPanelPage({ fields: triggerFields() });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", options: [delay(2)], x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(r.options.map((o) => [o.key, o.ok, o.read]), [["delay", true, "2"]]);
  assert.deepEqual(page.state.saved, { channel: "go", "Trigger Delay": "2", "Max Triggers": "0" });
  assert.equal(page.state.opens, 3);
  assert.deepEqual(page.state.sessions, [
    ["r:channel", "w:channel", "r:channel"], // typed, and read straight after typing
    ["r:channel", "r:Trigger Delay", "w:Trigger Delay"], // the re-check of the channel; then, in that same fresh panel, the option
    ["r:Trigger Delay"], // the re-check of the option
  ]);
  assert.equal(page.state.open, false, "closed at the end");
});

test("each further option costs one open more (it was two)", async () => {
  const page = settingsPanelPage({ fields: triggerFields() });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", options: [delay(2), { key: "max", label: "max triggers", display: "Max Triggers", value: 5 }], x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(page.state.saved, { channel: "go", "Trigger Delay": "2", "Max Triggers": "5" });
  assert.equal(page.state.opens, 4, "it was 6");
  assert.deepEqual(page.state.sessions.map((session) => session.filter((x) => x.startsWith("w:"))), [["w:channel"], ["w:Trigger Delay"], ["w:Max Triggers"], []], "never two writes in one open");

  // An options { … } command: the same handing on.
  const two = settingsPanelPage({ fields: triggerFields("go") });
  const o = await executeAction(two, { kind: "option", name: "T", changes: { "Trigger Delay": 2, "Max Triggers": 5 }, x: 400, y: 300 });
  assert.deepEqual([o.ok, o.read, two.state.opens], [true, "Trigger Delay = 2; Max Triggers = 5", 3]);
});

test("a re-run where everything is set already opens the device once and writes nothing", async () => {
  const page = settingsPanelPage({ fields: triggerFields("go", "2") });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", options: [delay(2)], x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual([page.state.opens, page.state.typed, page.state.open], [1, [], false], "it was three opens");
});

test("a channel that was not kept is not handed on: the panel is closed and the channel typed again, as before", async () => {
  let tries = 0;
  // Gimkit drops the channel the first time it is typed.
  const page = settingsPanelPage({ fields: triggerFields(), keeps: (label, shown, before) => (label === "channel" && shown === "go" && (tries += 1) === 1 ? before : shown) });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", options: [delay(2)], x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(page.state.saved, { channel: "go", "Trigger Delay": "2", "Max Triggers": "0" });
  assert.deepEqual(page.state.sessions.map((session) => session.filter((x) => x.startsWith("w:"))), [["w:channel"], [], ["w:channel"], ["w:Trigger Delay"], []]);
});

test("an option that was not kept fails as before, with the panel closed; the option after it is not tried", async () => {
  const page = settingsPanelPage({ fields: triggerFields("go"), keeps: (label, shown, before) => (label === "Trigger Delay" ? before : shown) });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", options: [delay(2), { key: "max", label: "max triggers", display: "Max Triggers", value: 5 }], x: 400, y: 300 });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^option-delay:option-not-persisted: after reopening it shows "0" \(wanted 2\)/);
  assert.deepEqual([page.state.saved["Max Triggers"], page.state.open], ["0", false]);
  // One open for the channel (already there) and the first write; a re-check; a second write and its re-check.
  assert.equal(page.state.opens, 4);
});

test("text with an option, and place with an option on a device that is there: the checking open is the writing open", async () => {
  const sign = settingsPanelPage({ fields: { text: { saved: "Text here..." }, "Text Size": { saved: "24" } } });
  const r = await executeAction(sign, { kind: "text", text: "Hello", options: [{ key: "size", label: "text size", display: "Text Size", value: 32 }], x: 400, y: 300 });
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual([sign.state.saved, sign.state.opens], [{ text: "Hello", "Text Size": "32" }, 3]);

  const placed = settingsPanelPage({ fields: triggerFields() });
  const p = await executeAction(placed, { kind: "place", deviceType: "Trigger", name: "T", x: 400, y: 300, options: { "Trigger Delay": 2 } });
  assert.deepEqual([p.ok, p.detail, placed.state.saved["Trigger Delay"]], [true, "already-present", "2"]);
  assert.equal(placed.state.opens, 2, "the check that found the device, used for the write; and the re-check (it was three)");

  // Without options nothing is handed on: the check closes its panel, as it always did.
  const bare = settingsPanelPage({ fields: triggerFields() });
  assert.equal((await executeAction(bare, { kind: "place", deviceType: "Trigger", name: "T", x: 400, y: 300 })).detail, "already-present");
  assert.deepEqual([bare.state.opens, bare.state.open], [1, false]);
});

test("a panel that was handed on but is no longer there is simply opened again", async () => {
  const page = settingsPanelPage({ fields: triggerFields() });
  // The step before says it left the panel open — but nothing is open.
  const r = await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 }, { panelOpen: true });
  assert.deepEqual([r.ok, r.read, page.state.opens], [true, "2", 2]);
  const kept = await setDeviceOption(page, device("trigger"), { label: "Max Triggers", value: 5 }, { keepOpen: true });
  assert.deepEqual([kept.ok, kept.open, page.state.open], [true, true, true], "says so when it leaves the panel open");
  const same = await setDeviceOption(page, device("trigger"), { label: "Max Triggers", value: 5 }, { panelOpen: true });
  assert.deepEqual([same.unchanged, same.open, page.state.open, page.state.opens], [true, undefined, false, 4], "worked in the open panel, and closed it");
});

// ------------------------------------------------------------------ opening a device
group("ui: a click on a device is followed by looks at the page, not by a fixed 570 ms");

test("a panel that is there at once is used at once; one that takes a moment is waited for", async () => {
  const quick = devicePanelPage();
  assert.equal(await deviceExistsAt(quick, 400, 300), true);
  assert.deepEqual(quick.state.waits, [400, 250], "the All Options tab, and closing the panel again — no 120 + 450 ms before the first look");
  assert.deepEqual(quick.state.mapClicks, [[400, 300]]);

  const slow = devicePanelPage({ slowOpen: 3 });
  assert.equal(await openDeviceAt(slow, 400, 300, { anyDevice: true }), true);
  assert.deepEqual(slow.state.waits, [75, 75, 75, 400], "seen at the fourth look");
  assert.deepEqual(slow.state.mapClicks, [[400, 300]], "no second click while the first is still being answered");
});

test("a spot where nothing opens costs what it cost: three clicks, 570 ms each", async () => {
  const empty = devicePanelPage({ at: { x: 900, y: 600 } });
  assert.equal(await deviceExistsAt(empty, 400, 300), false);
  assert.deepEqual(empty.state.mapClicks, [[400, 300], [400, 308], [400, 292]]);
  assert.equal(sum(empty.state.waits), 3 * 570);

  // A panel that only opens for the click 8 px lower is still found, as before.
  const low = devicePanelPage({ at: { x: 400, y: 316 } });
  assert.equal(await deviceExistsAt(low, 400, 308), true);
});

test("a panel in which no All Options tab is found gets the whole 570 ms, and the tab a second try", async () => {
  // A Property opened as "any device" (the check after placing one): it has no such tab.
  const tabless = devicePanelPage({ tabAfter: -1 });
  assert.equal(await openDeviceAt(tabless, 400, 300, { anyDevice: true }), true);
  assert.deepEqual(tabless.state.waits, [570]);
  assert.equal(tabless.state.tabTries, 2);

  // A panel that was seen before its tab row was drawn: the tab is found at the second try.
  const drawing = devicePanelPage({ tabAfter: 1 });
  assert.equal(await openDeviceAt(drawing, 400, 300, { anyDevice: true }), true);
  assert.deepEqual(drawing.state.waits, [570, 400]);
  assert.deepEqual([drawing.state.tabClicks, drawing.state.onAllOptions], [1, true], "All Options is showing before anything is read from the panel");

  // Seen only when the old time was up anyway: nothing more to wait for.
  const late = devicePanelPage({ tabAfter: -1, slowOpen: 8 });
  assert.equal(await openDeviceAt(late, 400, 300, { anyDevice: true }), true);
  assert.equal(sum(late.state.waits), 570);
});

test("when only a Property is looked for, the fixed 120 ms + 450 ms stay (what is read next is its name)", async () => {
  const page = propertyPanelPage({ saved: { name: "score", type: "Number", value: "3", scope: "global" } });
  assert.equal(await openDeviceAt(page, 400, 300), true);
  assert.deepEqual(page.state.waits, [120, 450]);
});

test("a panel of another kind is still turned away — after the All Options tab was clicked", async () => {
  const page = devicePanelPage({ saved: "", kind: "autocomplete", headings: PANELS.Button });
  const r = await executeAction(page, { kind: "trigger", name: "T", channel: "go", x: 400, y: 300 });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^wrong-device: the panel that opens at \(400,300\) shows "Button Message"/);
  assert.deepEqual([page.state.typed, page.state.open, page.state.saved], [[], false, ""], "nothing was typed into the Button");
  assert.equal(page.state.tabClicks, 1, "its headings were read with the All Options tab showing");
  assert.equal(wrongDevicePanel(), null, "forgotten once the action is over");

  const right = devicePanelPage({ saved: "", kind: "autocomplete", headings: PANELS.Trigger });
  assert.equal((await executeAction(right, { kind: "trigger", name: "T", channel: "go", x: 400, y: 300 })).ok, true);
  assert.equal(right.state.saved, "go");
});

// ------------------------------------------------------------------ dropdowns
group("ui: a dropdown option is clicked when it is shown and holds still, not after a fixed time");

/**
 * A fake device at (400,300) whose one option is a dropdown ("Visible In-Game": Yes / No).
 * A click on the box opens the list; the list "moves" for its first `moving` looks; a click
 * on an option puts it into the box at once. The first Escape closes an open list, otherwise
 * the panel (which is when Gimkit stores what the box shows).
 */
function selectPanelPage({ saved = "Yes", options = ["Yes", "No"], moving = 0 } = {}) {
  const FIELD = { x: 1200, y: 300 };
  const s = { open: false, list: false, saved, shown: saved, waits: [], keys: [], typed: [], picks: [], listLooks: 0, mark: {} };
  const find = (re) => options.find((o) => re.test(o));
  const optionLocator = (re) => {
    const loc = {
      first: () => loc,
      filter: ({ hasText }) => optionLocator(hasText),
      isVisible: async () => s.list && !!re && !!find(re),
      async click() {
        s.picks.push(find(re));
        s.shown = find(re);
        s.list = false;
      },
    };
    return loc;
  };
  return {
    state: s,
    /** The pauses asked for between the first click that opened the list and the first `until` ("escape" or "type"). */
    pausesUntil: (until) => s.waits.slice(s.mark.field, s.mark[until]),
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    locator: () => optionLocator(null),
    getByRole: (role) => (role === "option" ? optionLocator(null) : { first() { return this; }, count: async () => 0 }),
    mouse: {
      async click(x, y) {
        if (s.open && x === FIELD.x && y === FIELD.y) {
          s.list = true;
          s.listLooks = 0;
          s.mark.field ??= s.waits.length;
        } else if (!s.open && x === 400 && Math.abs(y - 300) <= 8) {
          s.open = true;
          s.shown = s.saved;
        }
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key !== "Escape") return;
        s.mark.escape ??= s.waits.length;
        if (s.list) s.list = false;
        else if (s.open) {
          s.saved = s.shown;
          s.open = false;
        }
      },
      async type(text) {
        s.mark.type ??= s.waits.length;
        s.typed.push(text);
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "matcherSource" in arg) return s.open; // the "All Options" tab
      if (arg && typeof arg === "object" && "pattern" in arg) return s.open ? { ok: true, x: FIELD.x, y: FIELD.y, hx: 1150, hy: 280, kind: "select", current: s.shown, label: "Visible In-Game" } : { ok: false, reason: "no-sidebar" };
      if (typeof arg === "string" && src.includes("Math.round")) {
        // "Where does this option stand in the open list?"
        if (!s.list || !find(new RegExp(`^${arg}$`, "i"))) return null;
        s.listLooks += 1;
        return s.listLooks <= moving ? `1100,${300 + s.listLooks},200,32` : "1100,340,200,32";
      }
      if (typeof arg === "string") return null; // the old fallback: a click by coordinates
      if (src.includes("aria-selected")) return s.open; // openDeviceAt has clicked "All Options"
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: false, deviceDetailOpen: s.open };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      if (src.includes("edit wire")) return s.open;
      if (src.includes("ant-select-dropdown-hidden")) return s.list ? options : [];
      if (src.includes("data-gkc-option-field='1'")) return s.open ? s.shown : "";
      throw unexpectedScript(fn);
    },
  };
}

test("the option is clicked once its list holds still; the box is read instead of waiting after the click", async () => {
  const page = selectPanelPage({ saved: "Yes" });
  const r = await setDeviceOption(page, device("trigger"), { label: "Visible In-Game", value: false });
  assert.deepEqual([r.ok, r.read, r.kind], [true, "No", "select"]);
  assert.deepEqual(page.state.picks, ["No"]);
  assert.equal(page.state.saved, "No");
  // From opening the list to the Escape: 450 + 400 before the click, 400 + 300 after it — now one
  // 50 ms pause between two looks at the list, and none once the box reads "No".
  assert.deepEqual(page.pausesUntil("escape"), [50]);
});

test("a list that is still opening is not clicked into; one that never shows the word gets all the time it had", async () => {
  const opening = selectPanelPage({ saved: "Yes", moving: 3 });
  assert.equal((await setDeviceOption(opening, device("trigger"), { label: "Visible In-Game", value: false })).ok, true);
  assert.deepEqual(opening.pausesUntil("escape"), [50, 50, 50, 50], "looked at until two looks in a row agree");

  // "Maybe" is not in the list: the wait is the old 450 + 400 ms, then the value is typed as before.
  const missing = selectPanelPage({ saved: "Yes" });
  const r = await setDeviceOption(missing, device("trigger"), { label: "Visible In-Game", value: "Maybe" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'option-not-persisted: after reopening it shows "Yes" (wanted "Maybe")');
  assert.equal(sum(missing.pausesUntil("type")), 850, "the fixed 450 ms and 400 ms it replaces");
  assert.deepEqual(missing.state.typed.slice(0, 1), ["Maybe"]);
});

test("a word that is not in the list costs what it cost before; the next word is tried", async () => {
  // false is tried as No, False, Off, …: this list says "False".
  const page = selectPanelPage({ saved: "True", options: ["True", "False"] });
  const r = await setDeviceOption(page, device("trigger"), { label: "Active On Game Start", value: false });
  assert.deepEqual([r.ok, r.read], [true, "False"]);
  const pauses = page.pausesUntil("escape");
  assert.equal(sum(pauses.slice(0, -1)), 850, '"No" is not there: its whole time passes');
  assert.equal(pauses.at(-1), 50, '"False" is: two looks');
});

// ------------------------------------------------------------------ the property command, start to end
group("ui: the property command on a scripted Property panel");

/**
 * A fake Property at (400,300) with the panel the driver works on: a name box, a type
 * dropdown, a default (a box for Number and Text, a dropdown for True/False) and a scope
 * dropdown. It follows the rules measured live:
 *   - a name put into its box is only KEPT once a real key was pressed in the panel and the
 *     box that got it was left (Tab, or a click on a label);
 *   - a new type rebuilds the default (Number shows 0, Text an empty box, True/False "False");
 *   - what the panel shows is stored when the panel closes.
 */
function propertyPanelPage({ saved = { name: "", type: "Text", value: "", scope: "global" } } = {}) {
  const LABEL = { x: 1130, y: 120 };
  const OPTIONS = { type: ["Number", "Text", "True/False"], scope: ["global", "team", "player"], value: ["True", "False"] };
  const s = { open: false, saved: { ...saved }, shown: { ...saved }, list: null, focus: null, realKey: false, kept: false, opens: 0, waits: [], keys: [], typed: [], picks: [] };
  const isBool = () => s.shown.type === "True/False";
  // The dropdowns of the panel, top to bottom, each under its heading.
  const selects = () => [["Property Name", "name"], ["Property Type", "type"], ...(s.shown.type === "Number" ? [] : [["Default Value", "value"]]), ["Property Scope", "scope"]];
  const leaveBox = () => {
    if (s.focus && s.realKey) s.kept = true;
    s.focus = null;
  };
  const close = () => {
    if (!s.open) return;
    s.saved = { ...s.shown, name: s.kept ? s.shown.name : s.saved.name };
    s.open = false;
    s.list = null;
    s.focus = null;
  };
  const optionLocator = (re) => {
    const found = () => (s.list && re ? (OPTIONS[s.list] || []).find((o) => re.test(o)) : undefined);
    const loc = {
      first: () => loc,
      filter: ({ hasText }) => optionLocator(hasText),
      isVisible: async () => found() !== undefined,
      async click() {
        const option = found();
        s.picks.push(`${s.list}=${option}`);
        if (s.list === "type" && option !== s.shown.type) s.shown.value = option === "Number" ? "0" : option === "Text" ? "" : "False";
        s.shown[s.list] = option;
        s.list = null;
      },
    };
    return loc;
  };
  const box = (which) => ({
    async click() {
      leaveBox();
      s.focus = which;
    },
    async fill(text) {
      s.shown[which] = text; // put there without a key press
    },
  });
  const selectAt = (i) => ({
    locator: (sel) =>
      sel === ".ant-select-selector"
        ? { click: async () => void (s.list = selects()[i][1]) }
        : { textContent: async () => (i < selects().length && selects()[i][1] !== "name" ? s.shown[selects()[i][1]] : "") },
  });
  const panel = {
    locator(sel) {
      if (sel === ".ant-select") return { count: async () => selects().length, nth: selectAt };
      if (sel === "[data-gkc-name-input='1']") return box("name");
      if (sel === "[data-gkc-default-input='1']") return box("value");
      throw new Error(`fake Property panel: no ${sel}`);
    },
    // Playwright calls the function with (panel element, argument): here, "which dropdown is under this heading".
    evaluate: async (fn, headingSource) => selects().findIndex(([heading]) => new RegExp(headingSource, "i").test(heading)),
  };
  return {
    state: s,
    async waitForTimeout(ms) {
      s.waits.push(ms);
    },
    locator: (sel) => (sel === '[data-gkc-device-panel="1"]' ? panel : optionLocator(null)),
    getByRole: (role) => (role === "option" ? optionLocator(null) : { first() { return this; }, count: async () => 0 }),
    mouse: {
      async click(x, y) {
        if (s.open && x === LABEL.x && y === LABEL.y) leaveBox();
        else if (!s.open && x === 400 && Math.abs(y - 300) <= 8) {
          s.open = true;
          s.opens += 1;
          s.shown = { ...s.saved };
          s.realKey = s.kept = false;
        }
      },
    },
    keyboard: {
      async press(key) {
        s.keys.push(key);
        if (key === "Escape") return s.list ? void (s.list = null) : close();
        if (key === "Tab") return leaveBox();
        if (!s.focus) return;
        if (key === "Delete") s.shown[s.focus] = "";
        if (key === "Backspace") s.shown[s.focus] = s.shown[s.focus].slice(0, -1);
        if (key === "Delete" || key === "Backspace") s.realKey = true;
      },
      async type(text) {
        s.typed.push(text);
        if (!s.focus) return;
        s.shown[s.focus] += text;
        s.realKey = true;
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "matcherSource" in arg) return false; // a Property panel has no "All Options" tab
      if (typeof arg === "string" && src.includes("Math.round")) return s.list && (OPTIONS[s.list] || []).some((o) => new RegExp(`^${arg}$`, "i").test(o)) ? "1100,340,200,32" : null;
      if (typeof arg === "string") return null; // the old fallback: a click by coordinates
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: false, deviceDetailOpen: s.open };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      if (src.includes("data-gkc-device-panel]")) return s.open ? { found: true, x: 1100, y: 80, w: 360, h: 640 } : { found: false };
      if (src.includes("data-gkc-name-input")) {
        if (!s.open) return { ok: false };
        return { ok: true, hasName: true, hasDefault: !isBool(), name: s.shown.name, type: s.shown.type, value: isBool() ? "" : s.shown.value, scope: s.shown.scope };
      }
      if (src.includes("slice(0, 2500)")) return s.open; // "is a Property panel open"
      if (src.includes('querySelectorAll("h5")') && src.includes("0.45")) return s.open ? PANELS.Property : [];
      if (src.includes("^property name$")) return s.open ? LABEL : null; // where the "Property Name" label is
      if (src.includes("ant-select-dropdown-hidden")) return s.list ? OPTIONS[s.list] : [];
      throw unexpectedScript(fn);
    },
  };
}
const setProperty = (page, name, value, options) => quietly(() => configurePropertyDevice(page, propertyItem(name), value, options));

test("a fresh Property becomes a named Number property, and is read back from a reopened panel", async () => {
  const page = propertyPanelPage();
  const r = await setProperty(page, "score", 3, { propertyType: "Number", scope: "global" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.state.saved, { name: "score", type: "Number", value: "3", scope: "global" });
  assert.equal(page.state.opens, 2, "once to write, once to check");
  assert.deepEqual(page.state.picks, ["type=Number"], "the scope was global already: its dropdown is not touched");
  assert.deepEqual(page.state.typed, ["3"]);
});

test("the pause for the rebuilt default box follows a type that was changed, not one that was only read", async () => {
  const fresh = propertyPanelPage();
  await setProperty(fresh, "score", 3, { propertyType: "Number", scope: "global" });
  assert.ok(fresh.state.waits.includes(500), "Text became Number: the panel gets its 500 ms to rebuild the default box");
  assert.ok(!fresh.state.waits.includes(650) && !fresh.state.waits.includes(600), "no fixed wait for the list to open or for the type to read back: both are looked at");

  // The same property again with another default: type and scope are right, only the default is typed.
  const again = propertyPanelPage({ saved: { name: "score", type: "Number", value: "3", scope: "global" } });
  const r = await setProperty(again, "score", 5, { propertyType: "Number", scope: "global" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(again.state.picks, []);
  assert.ok(!again.state.waits.includes(500), "nothing was rebuilt, so nothing is waited for (it was: 500 ms, and 300 ms after the scope)");
  assert.equal(again.state.saved.value, "5");

  const scoped = propertyPanelPage({ saved: { name: "score", type: "Number", value: "3", scope: "global" } });
  assert.equal((await setProperty(scoped, "score", 3, { propertyType: "Number", scope: "player" })).ok, true);
  assert.deepEqual(scoped.state.picks, ["scope=player"]);
  assert.equal(scoped.state.saved.scope, "player");
});

test("a default that is there already is still typed for real: without that key press the name is not kept", async () => {
  // A fresh Property made a Number shows 0, and 0 is what is wanted.
  const page = propertyPanelPage();
  const r = await setProperty(page, "lives", 0, { propertyType: "Number", scope: "global" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.state.typed, ["0"], "typed although the box already read 0");
  assert.equal(page.state.saved.name, "lives", "and so Gimkit kept the name");
});

test("a Property that already is exactly as asked is left alone: one open, nothing typed or picked", async () => {
  const page = propertyPanelPage({ saved: { name: "score", type: "Number", value: "3", scope: "global" } });
  const r = await setProperty(page, "score", 3, { propertyType: "Number", scope: "global" });
  assert.deepEqual([r.ok, r.unchanged], [true, true]);
  assert.deepEqual([page.state.opens, page.state.typed.length, page.state.picks.length], [1, 0, 0]);
});

test("a True/False property: its default is picked from its own dropdown, and the name is kept by retyping its last letter", async () => {
  const page = propertyPanelPage();
  const r = await setProperty(page, "open", true, { propertyType: "True/False", scope: "global" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.state.picks, ["type=True/False", "value=True"]);
  assert.deepEqual(page.state.saved, { name: "open", type: "True/False", value: "True", scope: "global" });
  assert.deepEqual(page.state.typed, ["n"], "the last letter of the name, typed for real");
});

test("a name Gimkit did not keep is a failure, found by the reopened panel", async () => {
  const page = propertyPanelPage();
  // Key presses that do not reach the panel: the name is put into its box, but no real key follows.
  const press = page.keyboard.press;
  page.keyboard.type = async (text) => void page.state.typed.push(text);
  page.keyboard.press = async (key) => (key === "Delete" || key === "Backspace" ? undefined : press(key));
  const r = await setProperty(page, "score", 0, { propertyType: "Number", scope: "global" });
  assert.equal(r.ok, false);
  assert.match(r.reason, /after reopening, the name is "" \(wanted "score"\)/);
});

// ------------------------------------------------------------------ fewer looks at the page
group("ui: closing a panel and finding the Property sidebar cost fewer looks at the page");

test("closing a panel asks the page once per round what is open (it was two page scripts)", async () => {
  const page = devicePanelPage({ saved: "2" });
  await dismissDevicePanel(page);
  assert.deepEqual([page.state.looks, page.state.keys.length], [1, 0], "nothing open: one look, no Escape");

  await page.mouse.click(400, 300);
  assert.equal(page.state.open, true);
  page.state.looks = 0;
  await dismissDevicePanel(page);
  assert.equal(page.state.open, false);
  assert.deepEqual(page.state.keys, ["Escape"]);
  assert.equal(page.state.looks, 2, "one look that finds the panel, one after the Escape that finds it gone");
});

test("opening a device closes what is open once, not twice in a row", async () => {
  const page = devicePanelPage({ saved: "2" });
  const r = await setDeviceOption(page, device("trigger"), { label: "Trigger Delay", value: 2 });
  assert.equal(r.unchanged, true);
  // One look before the click that opens the device, two around the Escape that closes it.
  assert.equal(page.state.looks, 3, "the open used to be preceded by the same closing check twice");
});

/** A page whose document holds the given elements; counts how often each element's text is read. */
function sidebarSearchPage(elements) {
  const reads = new Map();
  const located = [];
  const made = elements.map((e) => {
    const node = {
      name: e.name,
      attrs: {},
      getBoundingClientRect: () => ({ left: e.left, x: e.left, top: e.top ?? 0, y: e.top ?? 0, width: e.width, height: e.height }),
      setAttribute(k, v) {
        node.attrs[k] = v;
      },
      removeAttribute(k) {
        delete node.attrs[k];
      },
    };
    Object.defineProperty(node, "innerText", {
      get() {
        reads.set(e.name, (reads.get(e.name) || 0) + 1);
        return e.text;
      },
    });
    return node;
  });
  const document = {
    querySelectorAll: (sel) => (sel === "div, aside, section" ? made : made.filter((n) => "data-gkc-device-panel" in n.attrs)),
    querySelector: () => null, // the fields inside the sidebar are not part of this test
  };
  return {
    reads,
    located,
    nodes: made,
    evaluate: (fn, arg) => runAsPageScript(fn, arg, { document, innerWidth: 1500, innerHeight: 900 }),
    locator: (sel) => (located.push(sel), { sel }),
  };
}
const PROPERTY_TEXT = "Property Name\nscore\nProperty Type\nNumber\nDefault Value\n0\nProperty Scope\nglobal";

test("the Property sidebar is found by place and size first: the text of the rest of the page is not read", async () => {
  const page = sidebarSearchPage([
    { name: "whole page", left: 0, width: 1500, height: 900, text: `Map\n${PROPERTY_TEXT}` },
    { name: "map", left: 0, width: 780, height: 900, text: "Map" },
    { name: "right column", left: 1100, width: 400, height: 900, text: PROPERTY_TEXT },
    { name: "sidebar", left: 1120, width: 360, height: 640, text: PROPERTY_TEXT },
    { name: "one row", left: 1130, width: 340, height: 60, text: "Property Name\nscore" },
    { name: "too wide", left: 700, width: 800, height: 700, text: PROPERTY_TEXT },
    { name: "another panel", left: 1120, width: 360, height: 500, text: "Trigger Delay\nVisible In-Game" },
  ]);
  const r = await readPropertyPanel(page);
  assert.equal(r.ok, false, "the fake sidebar has no fields to read — only the search is under test");
  const tagged = page.nodes.filter((n) => n.attrs["data-gkc-device-panel"] === "1").map((n) => n.name);
  assert.deepEqual(tagged, ["sidebar"], "the smallest element that fits and names the three Property settings");
  assert.deepEqual(Object.fromEntries(page.reads), { "right column": 1, sidebar: 1, "another panel": 1 }, "text is read only where place and size fit, and once per search");
});

test("reading a Property panel searches for the sidebar once (it was twice), and not at all past a missing one", async () => {
  const counts = { search: 0, fields: 0 };
  const page = (found) => ({
    async evaluate(fn) {
      const src = String(fn);
      if (src.includes("data-gkc-device-panel]")) {
        counts.search += 1;
        return found ? { found: true, x: 1120, y: 80, w: 360, h: 640 } : { found: false };
      }
      if (src.includes("data-gkc-name-input")) {
        counts.fields += 1;
        return { ok: true, hasName: true, hasDefault: true, name: "score", type: "Number", value: "3", scope: "global" };
      }
      throw unexpectedScript(fn);
    },
    locator: () => ({}),
  });
  assert.deepEqual(await readPropertyPanel(page(true)), { ok: true, name: "score", type: "Number", value: "3", scope: "global", channel: "" });
  assert.deepEqual(counts, { search: 1, fields: 1 });
  assert.deepEqual(await readPropertyPanel(page(false)), { ok: false });
  assert.deepEqual(counts, { search: 2, fields: 1 }, "no sidebar: its fields are not read (the tags of an earlier panel could still be around)");
});

// ------------------------------------------------------------------ which Property is the one that is meant
group("ui: a Property without a name is the one that is meant only on the exact spot");

/**
 * A fake map of Property devices: [{ x, y, name }]. A click opens the first Property whose
 * spot is within 20 px each way, and its panel shows that Property's name ("" = not named yet).
 * It has no keyboard to type with: opening must not write anything.
 */
function propertyMapPage(devices) {
  const s = { open: null, opened: [], escapes: 0 };
  const hit = (x, y) => devices.find((d) => Math.abs(x - d.x) <= 20 && Math.abs(y - d.y) <= 20) || null;
  return {
    state: s,
    async waitForTimeout() {},
    getByRole: () => ({ first() { return this; }, count: async () => 0 }),
    locator: () => ({}),
    mouse: {
      async click(x, y) {
        if (s.open) return;
        s.open = hit(x, y);
        if (s.open) s.opened.push(s.open.name);
      },
    },
    keyboard: {
      async press(key) {
        if (key !== "Escape") throw new Error(`the fake Property map has no "${key}" key: nothing may be typed`);
        s.escapes += 1;
        s.open = null;
      },
    },
    async evaluate(fn, arg) {
      const src = String(fn);
      if (arg && typeof arg === "object" && "matcherSource" in arg) return false; // a Property panel has no "All Options" tab
      if (src.includes("pieces placed") && src.includes("deviceDetailOpen")) return { modal: false, deviceDetailOpen: !!s.open };
      if (src.includes("window.innerWidth")) return { width: 1500, height: 900 };
      if (src.includes("data-gkc-device-panel]")) return s.open ? { found: true, x: 1100, y: 80, w: 360, h: 640 } : { found: false };
      if (src.includes("data-gkc-name-input")) return s.open ? { ok: true, hasName: true, hasDefault: true, name: s.open.name, type: "Number", value: "0", scope: "global" } : { ok: false };
      if (src.includes("slice(0, 2500)")) return !!s.open; // "is a Property panel open"
      if (src.includes('querySelectorAll("h5")')) return s.open ? PANELS.Property : [];
      throw unexpectedScript(fn);
    },
  };
}
const propertyItem = (name) => ({ type: "property", name, configureAt: { x: 400, y: 300 }, placeAt: { x: 400, y: 300 } });

test("on the exact spot a Property with no name yet is the one just placed there (as before)", async () => {
  const fresh = propertyMapPage([{ x: 400, y: 300, name: "" }]);
  assert.deepEqual(await openDeviceForConfigure(fresh, propertyItem("score")), { ok: true, method: "coords", click: { x: 400, y: 300 } });

  const own = propertyMapPage([{ x: 400, y: 300, name: "Score" }]);
  assert.equal((await openDeviceForConfigure(own, propertyItem("score"))).method, "coords", "its own name, whatever the capitals");
});

test("next to the spot a Property with no name yet is a neighbour: it is not taken (it was, and got this name)", async () => {
  // The click on d2's spot opens d1; 36 px to the right stands a Property that has no name yet.
  const page = propertyMapPage([
    { x: 400, y: 300, name: "d1" },
    { x: 436, y: 300, name: "" },
  ]);
  const r = await openDeviceForConfigure(page, propertyItem("d2"));
  assert.equal(r.ok, false);
  assert.match(r.method, /^wrong-device: no Property called "d2" opens at \(400,300\)/);
  assert.match(r.method, /open "d1", and one that has no name yet\./);
  assert.ok(page.state.opened.includes(""), "the unnamed neighbour did answer a click — and was passed by");
  assert.equal(page.state.open, null, "nothing is left open");
});

test("the whole command fails in words, once, and writes nothing into the neighbour", async () => {
  const page = propertyMapPage([
    { x: 400, y: 300, name: "d1" },
    { x: 436, y: 300, name: "" },
  ]);
  const r = await quietly(() => executeAction(page, { kind: "property", name: "d2", default: 0, x: 400, y: 300 }));
  assert.equal(r.ok, false);
  assert.match(r.detail, /^wrong-device: no Property called "d2" opens at \(400,300\)/, "the runner does not repeat a wrong-device failure");
  assert.match(r.detail, /give them more room \(a larger layout gap\), or run without --ui/);
});

test("next to the spot the Property that shows the wanted name is still found", async () => {
  const page = propertyMapPage([
    { x: 400, y: 300, name: "d1" },
    { x: 436, y: 300, name: "D2" },
  ]);
  const r = await openDeviceForConfigure(page, propertyItem("d2"));
  assert.deepEqual([r.ok, r.method], [true, "spiral"]);
  assert.equal(page.state.open.name, "D2", "left open for the caller to set up");
});

test("nothing opens anywhere near: no-panel, as before; the sentence names what did answer", async () => {
  assert.deepEqual(await openDeviceForConfigure(propertyMapPage([]), propertyItem("score")), { ok: false, method: "no-panel" });
  // Only an unnamed Property beside an empty spot: it could be anyone's.
  const beside = propertyMapPage([{ x: 436, y: 300, name: "" }]);
  const r = await openDeviceForConfigure(beside, propertyItem("score"));
  assert.equal(r.ok, false);
  assert.match(r.method, /close by open one that has no name yet\. A Property without a name is only taken as "score" on the exact spot/);
  assert.match(otherPropertiesAnswer("b", { x: 1, y: 2 }, ["a", "c"]), /^wrong-device: no Property called "b" opens at \(1,2\) — the clicks there and close by open "a", "c"\./);
});

// ------------------------------------------------------------------ the pause between two actions
group("ui: the pause between two actions of a click run");

test("an action that touched the page is followed by the 350 ms beat; a note or a wait is not", async () => {
  const waits = [];
  const keys = [];
  const page = {
    async waitForTimeout(ms) {
      waits.push(ms);
    },
    keyboard: { press: async (key) => void keys.push(key) },
    evaluate: async (fn) => {
      throw unexpectedScript(fn);
    },
  };
  const runner = new GkcRunner({ page, mode: "ui", verbose: false });
  assert.equal(runner.dryRun, false, "a click run on a page");
  const report = await runner.run(
    [
      { kind: "note", text: "first" },
      { kind: "wait", ms: 7 },
      { kind: "press", key: "e" },
      { kind: "note", text: "last" },
    ],
    { validate: false },
  );
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
  assert.deepEqual(keys, ["e"]);
  // wait: its own 7 ms. press: its own 200 ms, then the beat. The two notes: nothing (each used to cost 350 ms).
  assert.deepEqual(waits, [7, 200, 350]);
});

// ------------------------------------------------------------------ probe
group("ui: gkc probe");

test("the probe says what to type when it has no usable position", () => {
  const L = new Layout({ originX: 100, originY: 120, gapX: 95, gapY: 68 });
  assert.deepEqual(probeTarget(L, { at: "r1c2" }), { pos: { x: 290, y: 188 }, note: null });
  assert.deepEqual(probeTarget(L, { at: "400,300" }), { pos: { x: 400, y: 300 }, note: null });

  const none = probeTarget(L, {});
  assert.equal(none.pos, null);
  assert.match(none.note, /no device position known — use a grid cell \(gkc probe --at r0c0\) or screen pixels \(gkc probe --at 400,300\)/);

  const typo = probeTarget(L, { at: "Trigr" });
  assert.equal(typo.pos, null);
  assert.match(typo.note, /^"Trigr" is not a position — /);

  const world = probeTarget(L, { at: "world 16000,16000" });
  assert.equal(world.pos, null);
  assert.match(world.note, /^"world 16000,16000" is a map position \(world X,Y\); the probe clicks the screen — /);
});

test("the probe uses a remembered device, and never silently swaps a mistyped --at for it", () => {
  const L = new Layout({ originX: 100, originY: 120, gapX: 95, gapY: 68 });
  L.remember("First", { x: 111, y: 222 }, "Trigger");
  assert.deepEqual(probeTarget(L, {}).pos, { x: 111, y: 222, name: "first" });
  assert.deepEqual(probeTarget(L, { at: "First" }).pos, { x: 111, y: 222 });
  assert.deepEqual(probeTarget(L, { name: "first" }).pos, { x: 111, y: 222 });
  assert.equal(probeTarget(L, { at: "Frist" }).pos, null);

  const W = new Layout();
  W.remember("Far", { x: 16000, y: 16000, world: true }, "Trigger");
  assert.match(probeTarget(W, {}).note, /^the first placed device is a map position/);
  assert.match(probeTarget(W, { name: "Far" }).note, /^"Far" is a map position/);
});

test("probeEditor needs a page; without a device it writes the note and clicks nothing", async () => {
  await assert.rejects(() => probeEditor(null, new Layout()), /needs a live editor session/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gkc-ui-probe-"));
  try {
    const out = path.join(dir, "probe.json");
    const page = {
      url: () => "https://www.gimkit.com/host?id=fake",
      evaluate: async () => "page text",
      mouse: { click: () => assert.fail("nothing to click without a device position") },
      keyboard: { press: () => assert.fail("nothing to press without a device position") },
    };
    const r = await probeEditor(page, new Layout(), { at: "world 5,5", out });
    assert.equal(r.file, out);
    assert.equal(r.device, null);
    assert.match(r.note, /map position/);
    const saved = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(saved.note, r.note);
    assert.equal(saved.pageText, "page text");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ is the opened panel the device that was meant?
group("ui: a panel of another kind of device is turned away");

// The headings each panel showed on the real editor (2026-12-25). A panel names its device's settings, not its kind.
const PANELS = {
  Trigger: ["When triggered, transmit on", "Trigger when receiving on", "Trigger Delay", "Visible In-Game"],
  Button: ["Button Message", "When button pressed, transmit on", "Visible In-Game", "Interaction Duration"],
  Property: ["Property Name", "Property Type", "Default Value", "Property Scope", "When property value changes, transmit on", "Broadcast value change on game start"],
  Text: ["Text", "Text Size", "Content Scope"],
  "Item Granter": ["Item To Grant", "Amount To Grant", "Grant item when receiving on"],
};
const settingsOf = (name) => new Set(findCatalogDevice(name).options.map((o) => o.label.replace(/\s+/g, " ").trim().toLowerCase()));

test("each device's panel fits its own kind and no other (the headings seen live)", () => {
  for (const want of Object.keys(PANELS)) {
    for (const [shown, headings] of Object.entries(PANELS)) {
      assert.equal(headingsFit(headings, settingsOf(want)), shown === want, `a ${shown} panel when a ${want} is meant`);
    }
  }
});

test("too little to go by counts as the right device; one unknown heading does not turn a panel away", () => {
  const trigger = settingsOf("Trigger");
  assert.equal(headingsFit([], trigger), true);
  assert.equal(headingsFit(["Something New"], trigger), true, "a single heading says nothing");
  assert.equal(headingsFit([...PANELS.Trigger, "A Setting Gimkit Added"], trigger), true);
  assert.equal(headingsFit(["  trigger   DELAY ", "Visible In-Game"], trigger), true, "capitals and spaces do not matter");
});
