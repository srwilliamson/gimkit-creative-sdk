/**
 * Entry of the browser build (scripts/build-extension.mjs → gkc-builder.js): the SDK and its
 * build menu as ONE plain script, to be loaded by a browser extension as a content script in
 * the page's MAIN world on gimkit.com. It adds a "Build" button to the Gimkit Creative editor.
 *
 * It only acts when the button is used: paste a script, Check, Build.
 */
import "./catalog-first.mjs"; // must stay the first import
import example from "../examples/demo.gkc";
import { setQuiet } from "../src/editor/config.mjs";
import { PAGE_API_VERSION } from "./generated/page-api-code.mjs";
import { onLogLine } from "./shims/fs.mjs";
import { InPageBridge } from "./page-bridge.mjs";
import { createBuilder } from "./builder-core.mjs";
import { mountBuilderMenu } from "./builder-ui.mjs";

const VERSION = "0.1.0";

function start() {
  if (globalThis.__gkcBuilder) return; // loaded twice (the extension was reloaded): keep the first
  setQuiet(true); // the menu shows the progress; the page's console stays clean
  // A test hands in its own bridge (the stand-in editor); otherwise this page is the editor.
  const test = globalThis.__GKC_TEST_BRIDGE__ || null;
  const builder = createBuilder({ bridge: test || new InPageBridge(globalThis), ...(test ? { timeoutMs: 1500, pollMs: 1 } : {}) });
  const api = { version: VERSION, pageApi: PAGE_API_VERSION, check: (text) => builder.check(text), build: (text, opts) => builder.build(text, opts), status: () => builder.status(), menu: null };
  globalThis.__gkcBuilder = api;
  const mount = () => {
    // The lines above the first command of the example are how to run it from a terminal: not for the menu.
    const script = String(example).replace(/^(#.*\r?\n)+\r?\n?/, "");
    api.menu = mountBuilderMenu({ builder, onLogLine, example: script, version: VERSION, always: !!test });
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
}

try {
  start();
} catch (err) {
  console.error("[gkc builder] could not start:", err);
}
