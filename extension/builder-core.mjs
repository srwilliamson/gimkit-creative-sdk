/**
 * What the build menu does, without the menu: read a script (or a JSON map), check it, build
 * it. The same parser, check and direct driver as `gkc check` / `gkc run`; only the bridge to
 * the editor differs (see page-bridge.mjs). Works in Node too, against the stand-in editor.
 */
import { GkcRunner } from "../src/runner.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { parseScript } from "../src/commands.mjs";
import { specToActions, validateSpec, parseSpecText } from "../src/spec.mjs";
import { log } from "../src/editor/config.mjs";

/** Commands that drive a browser window from outside: the terminal's `gkc run` has one, the menu does not. */
const NEEDS_A_TERMINAL = new Set(["click", "press", "screenshot"]);
/** What to say about each such command of a script: the menu cannot do it, so nothing is built. */
export function notInTheMenu(actions) {
  return actions
    .filter((a) => a && NEEDS_A_TERMINAL.has(a.kind))
    .map((a) => `${a.line ? `[line ${a.line}] ` : a.source ? `[${a.source}] ` : ""}${a.kind} works only from a terminal (gkc run), not in the build menu — take this line out`);
}

/** The commands of a `.gkc` script, or of a JSON map when the text is a JSON object. */
export function readActions(text) {
  const src = String(text ?? "");
  if (!src.trim()) throw new Error("There is nothing to build yet — paste a script first");
  if (/^\s*\{/.test(src)) {
    const spec = parseSpecText(src);
    const errors = validateSpec(spec, { mode: "direct" });
    if (errors.length) throw new Error(`This JSON map is not valid:\n - ${errors.join("\n - ")}`);
    return specToActions(spec);
  }
  return parseScript(src);
}

/**
 * @param {object} opts
 * @param {{ call(method: string, ...args: any[]): Promise<any> }} opts.bridge  how to reach the editor
 * @param {number} [opts.timeoutMs]  how long to wait for Gimkit to confirm a step
 * @param {number} [opts.pollMs]     how often to look
 */
export function createBuilder({ bridge, timeoutMs = 6000, pollMs = 30 } = {}) {
  if (!bridge || typeof bridge.call !== "function") throw new TypeError("createBuilder needs a bridge to the editor");
  const editor = () => new DirectEditor(bridge, { timeoutMs, pollMs });
  /** A runner that knows the size of the window it is in (for "layout fit"), as `gkc run` does. */
  const runner = async (opts = {}) => {
    const run = new GkcRunner({ page: null, editor: editor(), mode: "direct", verbose: true, ...opts });
    const cam = await bridge.call("camera").catch(() => null);
    if (cam && cam.screenWidth > 200 && cam.screenHeight > 200) run.viewport = { width: cam.screenWidth, height: cam.screenHeight };
    return run;
  };
  let unsaved = false; // an earlier build changed the map and could not save it: the next one saves, whatever it sends
  let busy = false;
  const alone = async (work) => {
    if (busy) throw new Error("A build is still running — wait for it to finish");
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  };

  return {
    get busy() {
      return busy;
    },

    /** What the page says about the editor: { ready, reason, phase, counts, memory, permissions, … }. Never throws. */
    async status() {
      try {
        return await bridge.call("status");
      } catch (err) {
        return { ready: false, reason: String((err && err.message) || err) };
      }
    },

    /** Check without building: { actions, errors, warnings, memory }. A script that cannot be read is an error, not a throw. */
    async check(text) {
      return alone(async () => {
        let actions;
        try {
          actions = readActions(text);
        } catch (err) {
          return { actions: 0, errors: [err.message], warnings: [], memory: null, unreadable: true };
        }
        const v = await (await runner()).validate(actions);
        return { actions: actions.length, errors: [...notInTheMenu(actions), ...v.errors], warnings: v.warnings, memory: v.memory ?? null };
      });
    },

    /**
     * Check, then build. Returns the run's report ({ total, ok, failed, warnings, results, … });
     * when the check finds errors nothing is sent and the report lists them as failed.
     */
    async build(text, { stopOnFail = false, save = true, force = false } = {}) {
      return alone(async () => {
        const actions = readActions(text);
        // What the menu cannot do is said before anything is sent — a half-built map helps nobody.
        const cannot = notInTheMenu(actions);
        if (cannot.length) {
          for (const e of cannot) log(`✗ validate: ${e}`);
          log(`Validation failed with ${cannot.length} problem(s) — nothing was executed.`);
          return { total: cannot.length, ok: 0, skipped: 0, failed: cannot.map((detail) => ({ action: "validate", detail })), warnings: [], results: [] };
        }
        const run = await runner({ stopOnFail, save });
        await run.editor.requireEditable();
        run.editor.unsaved = unsaved;
        const report = await run.run(actions, { force, save });
        // (Only a run that got as far as its save decides this: a build that failed its check
        // has saved nothing and changes nothing about what is still owed.)
        if (report.saved === true) unsaved = false;
        else if (report.saved === false) unsaved = true;
        return report;
      });
    },
  };
}
