/**
 * In-page access to Gimkit's Blockly.
 *
 * Live Gimkit (checked 2026-12-07) bundles Blockly as a module: `window.Blockly`
 * only carries `Msg`, so `Blockly.getMainWorkspace()` / `Blockly.Blocks` do not
 * exist. The open block-code workspace is still reachable through React state of
 * the component that owns `.injectionDiv`. This source string defines
 * `gkcBlockly()`, which returns `window.Blockly` when it is a full Blockly (tests,
 * older editors) and otherwise a small facade:
 *
 *   getMainWorkspace()  the open workspace (null when no block-code editor is open)
 *   Blocks              { type: true } for every type in the workspace's toolbox
 *   INPUT_VALUE         1 (Blockly ConnectionType.INPUT_VALUE)
 *   utils.xml           createElement for mutations
 *   toolbox             [{ name, types }] as shown in the editor's categories
 *
 * Nothing is created in the workspace to find things out. (It used to try seven block types
 * that are registered but not in the toolbox — math_modulo, logic_negate, … — on every call,
 * to fill a list nothing read: each try that worked made and removed a block in the user's
 * block code. Those types are not offered to the builder: live Gimkit (2026-12-07) never
 * runs a block code that contains math_modulo.)
 *
 * The workspace found for an editor is remembered on that editor's own element: Blockly makes
 * one ".injectionDiv" per workspace and removes it together with the workspace, so the walk
 * through React's state happens once per opened editor instead of on every call.
 */
export const BLOCKLY_SHIM = `
function gkcBlockly() {
  const full = window.Blockly;
  if (full && typeof full.getMainWorkspace === "function" && full.Blocks) return full;
  if (typeof document === "undefined") return full || null;

  const findWs = () => {
    const divs = [...document.querySelectorAll(".injectionDiv")].filter((d) => {
      const r = d.getBoundingClientRect();
      return r.width > 50 && r.height > 50;
    });
    // The workspace remembered for this editor element — if it still is one, and still this element's.
    const recall = (div) => {
      const known = div.__gkcWorkspace;
      if (!known || typeof known.getAllBlocks !== "function" || typeof known.newBlock !== "function") return null;
      try {
        const svg = typeof known.getParentSvg === "function" ? known.getParentSvg() : null;
        if (svg && typeof div.contains === "function" && !div.contains(svg)) return null;
      } catch (e) { return null; }
      return known;
    };
    const remember = (div, found) => {
      try { div.__gkcWorkspace = found; } catch (e) {}
      return found;
    };
    const seen = new Set();
    const scan = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 4 || seen.has(o)) return null;
      if (typeof Node !== "undefined" && o instanceof Node) return null;
      seen.add(o);
      try {
        if (typeof o.getAllBlocks === "function" && typeof o.newBlock === "function" && !o.isFlyout && !o.internalIsFlyout) return o;
      } catch (e) {}
      let keys = [];
      try { keys = Object.keys(o).slice(0, 80); } catch (e) {}
      for (const k of keys) {
        let v;
        try { v = o[k]; } catch (e) { continue; }
        const r = scan(v, depth + 1);
        if (r) return r;
      }
      return null;
    };
    for (const div of divs) {
      const known = recall(div);
      if (known) return known;
      for (let el = div; el; el = el.parentElement) {
        const fk = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
        if (!fk) continue;
        for (let f = el[fk], d = 0; f && d < 40; d += 1, f = f.return) {
          let s = f.memoizedState;
          let i = 0;
          while (s && i < 40) {
            const r = scan(s.memoizedState, 0);
            if (r && r.injectionDiv === div) return remember(div, r);
            if (r && !r.injectionDiv) return remember(div, r);
            s = s.next;
            i += 1;
          }
          const r = scan(f.memoizedProps, 0);
          if (r) return remember(div, r);
        }
      }
    }
    return null;
  };

  const ws = findWs();
  const toolbox = [];
  const Blocks = {};
  if (ws) {
    const walk = (n, cat) => {
      if (!n) return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, cat)); return; }
      if (n.kind === "category") {
        const c = { name: n.name, custom: n.custom || null, types: [] };
        toolbox.push(c);
        (n.contents || []).forEach((x) => walk(x, c));
        if (n.custom === "VARIABLE") { Blocks.variables_set = true; Blocks.variables_get = true; Blocks.math_change = true; }
        return;
      }
      if (n.kind === "block" && n.type) { Blocks[n.type] = true; if (cat) cat.types.push(n.type); }
      (n.contents || []).forEach((x) => walk(x, cat));
    };
    const lt = ws.options && ws.options.languageTree;
    walk(lt && (lt.contents || lt), null);
  }
  return {
    shim: true,
    Msg: full && full.Msg,
    getMainWorkspace: () => ws,
    Blocks,
    toolbox,
    INPUT_VALUE: 1,
    NEXT_STATEMENT: 3,
    utils: { xml: { createElement: (tag) => document.createElementNS("https://developers.google.com/blockly/xml", tag) } },
  };
}
`;
