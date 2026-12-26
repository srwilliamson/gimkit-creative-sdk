/**
 * The SDK's bridge to the editor page — from INSIDE the page.
 *
 * From Node the direct driver reaches the editor through Playwright (PageBridge in
 * src/direct/page-api.mjs): it installs a small helper, `window.__gkc`, and calls it. A
 * script that already runs in the page (a browser extension's content script in the MAIN
 * world) calls the same helper directly. The helper's code is the same; it is written out as
 * real code at build time (extension/generated/page-api-code.mjs), because a page may
 * forbid turning text into code (eval).
 *
 * The menu keeps its helper under a name of its own (window.__gkcMenu): a Node driver working
 * in the same tab has its own under window.__gkc, perhaps of another version, and each side
 * replacing the other's would throw away what that helper had noted (removed wires, notices).
 */
import { installPageApi, PAGE_API_VERSION } from "./generated/page-api-code.mjs";

/** What crosses between Node and a page is copied; do the same here, so both drivers see the same values. */
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export class InPageBridge {
  constructor(win = globalThis) {
    this.win = win;
  }

  api() {
    let g = this.win.__gkcMenu;
    if (!g || g.v !== PAGE_API_VERSION) {
      installPageApi();
      g = this.win.__gkcMenu;
    }
    if (!g) throw new Error("could not install the SDK helper in the editor page");
    return g;
  }

  async call(method, ...args) {
    const g = this.api();
    if (typeof g[method] !== "function") throw new Error(`the SDK helper has no "${method}"`);
    return copy(await g[method](...args.map(copy)));
  }
}
