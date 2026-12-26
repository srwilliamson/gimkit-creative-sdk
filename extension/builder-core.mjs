/**
 * What the build menu does, without the menu: read a script (or a JSON map), check it, build
 * it. The same parser, check and direct driver as `gkc check` / `gkc run`; only the bridge to
 * the editor differs (see page-bridge.mjs). Works in Node too, against the stand-in editor.
 */
import { GkcRunner } from "../src/runner.mjs";
import { DirectEditor } from "../src/direct/editor.mjs";
import { parseScript } from "../src/commands.mjs";
import { specToActions, validateSpec, parseSpecText } from "../src/spec.mjs";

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
  const runner = (opts = {}) => new GkcRunner({ page: null, editor: editor(), mode: "direct", verbose: true, ...opts });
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
        const v = await runner().validate(actions);
        return { actions: actions.length, errors: v.errors, warnings: v.warnings, memory: v.memory ?? null };
      });
    },

    /**
     * Check, then build. Returns the run's report ({ total, ok, failed, warnings, results, … });
     * when the check finds errors nothing is sent and the report lists them as failed.
     */
    async build(text, { stopOnFail = false, save = true, force = false } = {}) {
      return alone(async () => {
        const actions = readActions(text);
        const ed = editor();
        await ed.requireEditable();
        const run = new GkcRunner({ page: null, editor: ed, mode: "direct", verbose: true, stopOnFail, save });
        return run.run(actions, { force, save });
      });
    },
  };
}
