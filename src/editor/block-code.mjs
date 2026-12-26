/**
 * Block-code workspaces. Gimkit's Blocks tab is a *list* of block codes: a fresh
 * device has none, and creating one means picking an event ("When triggered",
 * "When receiving on channel…", "When button pressed", …) and, for channel
 * events, typing the channel. Only then does a Blockly workspace exist.
 *
 * The card layout of the Blocks tab and the block editor's header were captured from the
 * live editor (2026-12). The older "create block code" button path further down has never
 * been seen live; every step returns what it saw, and `gkc probe` dumps the same
 * information for a data fix.
 */
import { cfgLog } from "./configure-log.mjs";
import { waitUntil } from "./editor-actions.mjs";
import { BLOCKLY_SHIM } from "./blockly-shim.mjs";
import { pickDropdownOption } from "./device-editor.mjs";

/** Run fn(B, ws, arg) in the page with B = gkcBlockly() (live Gimkit has no window.Blockly API). */
async function withBlockly(page, fnSource, arg = null) {
  return page.evaluate(
    ({ shim, src, a }) => {
      // eslint-disable-next-line no-eval
      eval(shim);
      // eslint-disable-next-line no-undef
      const B = gkcBlockly();
      const ws = B && B.getMainWorkspace ? B.getMainWorkspace() : null;
      return new Function("return (" + src + ");")()(B, ws, a);
    },
    { shim: BLOCKLY_SHIM, src: fnSource, a: arg },
  );
}

const CREATE_RE = /create\s*(new\s*)?block\s*code|add\s*(new\s*)?block\s*code|new\s*block\s*code|^\+?\s*block\s*code$|^create$|^add\s*blocks?$|^\+$/i;

/**
 * Click the device panel's "Blocks" tab. Live Gimkit (2026-12): it is a card in the
 * top-left device menu ("Options" / "Blocks"), not an ant tab. A synthetic React
 * click walked up to an ancestor's onClick and CLOSED the device panel, so use a real
 * mouse click on the smallest visible element whose text is exactly "Blocks".
 */
export async function openBlocksTab(page) {
  const pt = await page.evaluate(() => {
    let best = null;
    for (const el of document.querySelectorAll("div, span, p, h1, h2, h3, h4, h5, button, [role='tab']")) {
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!/^blocks$/i.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const area = r.width * r.height;
      if (!best || area < best.area) best = { x: r.left + r.width / 2, y: r.top + r.height / 2, area };
    }
    return best;
  });
  let hit = false;
  if (pt) {
    await page.mouse.click(pt.x, pt.y);
    hit = true;
  } else {
    // A device without block code has no Blocks tab. Asking how many there are answers at
    // once; clicking one that is not there waited the whole 2 s on every attempt.
    const tab = page.getByRole("tab", { name: /^blocks$/i }).first();
    if (!(await tab.count().catch(() => 0))) return false;
    hit = await tab
      .click({ force: true, timeout: 2000 })
      .then(() => true)
      .catch(() => false);
  }
  await page.waitForTimeout(800);
  return hit;
}

/**
 * What the Blocks tab's list looks like right now: every short text on the right of the
 * window together with the place it is at — or null while neither heading of the list
 * ("Edit an existing block", "Create a new block") is shown.
 */
async function blocksListSnapshot(page) {
  return page.evaluate(() => {
    const out = [];
    let listed = false;
    for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, div, span, p, button, [role='button']")) {
      if (el.children.length > 2) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 90) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.left < innerWidth * 0.4) continue;
      if (/^(edit an existing block|create a new block)$/i.test(t)) listed = true;
      if (out.length < 300) out.push(t + "@" + Math.round(r.left) + "," + Math.round(r.top) + "," + Math.round(r.width) + "," + Math.round(r.height));
    }
    return listed ? out.join("|") : null;
  });
}

/**
 * After the click on "Blocks": wait until the list of block codes is there and has stopped
 * changing — the same texts at the same places on two looks in a row — for at most `timeout`
 * ms. Resolves to whether that was seen.
 *
 * It stands where a fixed pause was. Whether an existing block code is opened or a new one is
 * created is decided from this list, so it is not read while it is still being drawn; and when
 * the list never shows (or never settles) the whole pause passes, as before.
 */
export async function waitForBlocksList(page, timeout = 500) {
  let last = null;
  return waitUntil(
    page,
    async () => {
      const now = await blocksListSnapshot(page).catch(() => null);
      const steady = now !== null && now === last;
      last = now;
      return steady;
    },
    { timeout, every: 100 },
  );
}

/** Number of blocks in the current Blockly workspace (0 when there is none). */
export async function countWorkspaceBlocks(page) {
  return withBlockly(page, String((B, ws) => {
    if (!ws) return 0;
    return ws.getAllBlocks?.(false)?.length || 0;
  }));
}

/** True when a Blockly workspace with a visible SVG exists on the page. */
export async function hasBlocklyWorkspace(page) {
  return withBlockly(page, String((B, ws) => {
    if (!ws) return false;
    const svg = document.querySelector(".blocklySvg, .blocklyWorkspace");
    if (!svg) return true;
    const r = svg.getBoundingClientRect();
    return r.width > 50 && r.height > 50;
  }));
}

async function waitForWorkspace(page, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await hasBlocklyWorkspace(page)) return true;
    await page.waitForTimeout(200);
  }
  return false;
}

/** Short clickable texts visible in the right-hand sidebar (Blocks tab). */
export async function readSidebarTexts(page) {
  return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll("button, [role='button'], [role='tab'], [role='menuitem'], [role='option'], li, div, span, p, h3, h4")) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.left < innerWidth * 0.4) continue;
      if (el.children.length > 3) continue;
      const t = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 90) continue;
      if (!out.includes(t)) out.push(t);
      if (out.length >= 80) break;
    }
    return out;
  });
}

const escapeRegExp = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const oneSpaced = (x) => String(x ?? "").replace(/\s+/g, " ").trim();

/**
 * The flags a pattern is tested with inside the page. A pattern keeps its own flags — the
 * page used to force "i" on everything, which made an exact channel match impossible.
 * (Plain strings stay case-insensitive; "g"/"y" would make repeated tests skip matches.)
 */
export function testFlags(pattern) {
  return pattern instanceof RegExp ? pattern.flags.replace(/[gy]/g, "") : "i";
}

/**
 * Matches the Blocks-tab card of the block code that listens on `channel`, and nothing
 * else. Live cards read "When receiving on channel t-show", with a small label "t-show".
 *
 * The WHOLE channel must match, capitals included: Gimkit treats "Go" and "go" as two
 * channels, and a channel called "show" must not open the card of "t-show" (matching any
 * card that merely contains the name loaded programs into the wrong block code).
 */
export function channelCardPattern(channel) {
  return new RegExp("^(?:When receiving on channel\\s+)?" + escapeRegExp(oneSpaced(channel)) + "$");
}

/**
 * Which channel does the open block-code editor say it is for? `texts` are the short
 * texts beside the editor (its header reads "When receiving on channel t-show").
 *   "match"   — a header for `channel` is there
 *   "other"   — a header is there, but only for another channel (`shows` names it)
 *   "unknown" — no such header was found (nothing can be said either way)
 */
export function blockCodeHeaderVerdict(texts, channel) {
  const want = oneSpaced(channel);
  let shows = null;
  for (const text of texts || []) {
    const m = oneSpaced(text).match(/^When receiving on channel\s+(.+)$/i);
    if (!m) continue;
    if (m[1] === want) return { verdict: "match", shows: want };
    if (shows === null) shows = m[1];
  }
  return shows === null ? { verdict: "unknown", shows: null } : { verdict: "other", shows };
}

/** Read the open editor's header, looking again for up to `ms` while none is shown yet. */
async function readBlockCodeHeader(page, channel, ms = 1000) {
  const t0 = Date.now();
  for (;;) {
    const texts = await readSidebarTexts(page);
    const found = blockCodeHeaderVerdict(texts, channel);
    if (found.verdict !== "unknown" || Date.now() - t0 >= ms) return { ...found, texts };
    await page.waitForTimeout(200);
  }
}

/**
 * Live Gimkit Blocks tab (2026-12-07):
 *   Edit an existing block      ← one card per block code ("When triggered...", …), "…" menu
 *   Create a new block  +500 memory
 *                               ← one card per available event; clicking one creates it
 * Click the smallest visible element matching `re` inside one of those two sections.
 * (The largest match is a full-width row whose centre is empty space.)
 */
async function clickBlockCard(page, re, section) {
  const pt = await page.evaluate(
    ({ src, flags, section: sec }) => {
      const re = new RegExp(src, flags);
      const headerTop = (txt) => {
        for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, div, span, p")) {
          if (el.children.length > 2) continue;
          if ((el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase() !== txt) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 4 && r.height > 4 && r.left > innerWidth * 0.4) return r.bottom;
        }
        return null;
      };
      const existTop = headerTop("edit an existing block");
      const createTop = headerTop("create a new block");
      let lo;
      let hi;
      if (sec === "existing") {
        if (existTop == null) return null;
        lo = existTop;
        hi = createTop != null && createTop > existTop ? createTop - 30 : Infinity;
      } else {
        if (createTop == null) return null;
        lo = createTop;
        hi = existTop != null && existTop > createTop ? existTop - 30 : Infinity;
      }
      let best = null;
      for (const el of document.querySelectorAll("div, span, p, button, [role='button']")) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!t || t.length > 90 || !re.test(t)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.left < innerWidth * 0.4) continue;
        if (r.top < lo || r.top > hi) continue;
        const area = r.width * r.height;
        if (!best || area < best.area || (area === best.area && r.top < best.y)) best = { x: r.left + r.width / 2, y: r.top + r.height / 2, area, t };
      }
      return best;
    },
    { src: re.source, flags: testFlags(re), section },
  );
  if (!pt) return null;
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(600);
  return pt.t;
}

/** Click the largest visible element (right of 40% width) whose text matches. */
async function clickSidebarText(page, pattern, { minLeft = 0.4 } = {}) {
  const pt = await page.evaluate(
    ({ src, flags, left }) => {
      const re = new RegExp(src, flags);
      let best = null;
      for (const el of document.querySelectorAll("button, [role='button'], [role='tab'], [role='menuitem'], [role='option'], li, div, span, p, a")) {
        const t = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
        if (!t || t.length > 90 || !re.test(t)) continue;
        if (el.children.length > 4) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.left < innerWidth * left) continue;
        const area = r.width * r.height;
        if (!best || area > best.area) best = { x: r.left + r.width / 2, y: r.top + r.height / 2, area, t };
      }
      return best;
    },
    { src: pattern.source || String(pattern), flags: testFlags(pattern), left: minLeft },
  );
  if (!pt) return null;
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(450);
  return pt.t;
}

/** Any visible menu/list options (ant-dropdown, listbox, modal buttons) with their text. */
async function readMenuOptions(page) {
  return page.evaluate(() => {
    const out = [];
    const sel = ".ant-dropdown:not(.ant-dropdown-hidden) [role='menuitem'], .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, [role='listbox'] [role='option'], .ant-modal button, .ant-modal [role='button'], .ant-popover button, .ant-popover li";
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  });
}

function eventPattern(event) {
  if (!event) return null;
  if (event.kind === "channel") return /receiv|channel|signal/i;
  if (event.kind === "triggered") return /when\s*triggered|triggered/i;
  if (event.kind === "custom") return new RegExp(escapeRegExp(event.label), "i");
  return null;
}

/**
 * Make sure a Blockly workspace for `event` is open in the device's Blocks tab.
 *   1. Workspace already open → use it.
 *   2. Existing list entry for exactly this channel / this event → click it.
 *   3. Otherwise: create a block code for the event (and type the channel).
 * For a channel event the open editor's header is then checked: when it names ANOTHER
 * channel, the editor is closed and { ok: false, reason: "wrong-block-code" } comes back,
 * before anything is built into somebody else's block code.
 * Returns { ok, method, seen } — `seen` carries the sidebar texts for diagnosis.
 */
export async function ensureBlockWorkspace(page, { event = null } = {}) {
  const res = await openWorkspaceFor(page, event);
  if (!res.ok || !event || event.kind !== "channel") return res;
  const header = await readBlockCodeHeader(page, event.channel);
  if (header.verdict !== "other") {
    if (header.verdict === "unknown") cfgLog(`  [blocks] no "When receiving on channel …" header found beside the editor — cannot confirm the channel`);
    return res;
  }
  cfgLog(`  [blocks] WRONG block code: the editor is for channel "${header.shows}", wanted "${event.channel}" — closing it`);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(500);
  return { ok: false, method: res.method, reason: "wrong-block-code", shows: header.shows, seen: { ...res.seen, header: header.texts.slice(0, 25) } };
}

async function openWorkspaceFor(page, event) {
  const seen = { sidebar: [], menu: [] };
  const evRe = eventPattern(event);

  // An editor that is open already is taken as it is. Nothing is clicked "by channel name"
  // here: with the editor open, the only texts that contain the name are its own header —
  // or, for a channel called "channel", the "Channel Browser" button.
  if (await hasBlocklyWorkspace(page)) return { ok: true, method: "already-open", seen };

  seen.sidebar = await readSidebarTexts(page);
  cfgLog(`  [blocks] no workspace yet; sidebar: ${JSON.stringify(seen.sidebar.slice(0, 25))}`);

  // 2a. Live layout: "Edit an existing block" card for this event / exactly this channel.
  const existingRe = event && event.kind === "channel" ? channelCardPattern(event.channel) : evRe || /^when\s/i;
  const existing = await clickBlockCard(page, existingRe, "existing");
  if (existing && (await waitForWorkspace(page, 4000))) return { ok: true, method: `existing-card:${existing}`, seen };
  // 2b. Live layout: create from the "Create a new block" card for the event.
  const createRe = evRe || /^when\s/i;
  const card = await clickBlockCard(page, createRe, "create");
  if (card) {
    cfgLog(`  [blocks] created block code from card "${card}"`);
    if (event && event.kind === "channel") await typeChannelPrompt(page, event.channel);
    if (await waitForWorkspace(page, 5000)) return { ok: true, method: `created-card:${card}`, seen };
    seen.after = await readSidebarTexts(page);
    return { ok: false, method: `card-but-no-workspace:${card}`, seen, reason: "no-block-workspace" };
  }

  // 2c. Other layouts: an existing block-code entry for this channel/event?
  if (event && event.kind === "channel") {
    const hit = await clickSidebarText(page, channelCardPattern(event.channel));
    if (hit && (await waitForWorkspace(page, 2500))) return { ok: true, method: `existing-entry:${hit}`, seen };
  } else if (evRe) {
    const hit = await clickSidebarText(page, evRe);
    if (hit && (await waitForWorkspace(page, 2500))) return { ok: true, method: `existing-entry:${hit}`, seen };
  } else {
    // No event given: open the first existing block code if any ("When ..." entries).
    const hit = await clickSidebarText(page, /^when\s/i);
    if (hit && (await waitForWorkspace(page, 2500))) return { ok: true, method: `existing-entry:${hit}`, seen };
  }

  // 3. Create a new block code.
  const created = await clickSidebarText(page, CREATE_RE);
  if (!created) {
    return { ok: false, method: "no-create-button", seen, reason: "no-block-workspace" };
  }
  cfgLog(`  [blocks] clicked "${created}"`);
  await page.waitForTimeout(500);

  // Event chooser: a menu/list/modal with "When ..." options, or a select.
  seen.menu = await readMenuOptions(page);
  if (!seen.menu.length) seen.menu = (await readSidebarTexts(page)).filter((t) => /^when\s|receiv|trigger/i.test(t));
  cfgLog(`  [blocks] event options: ${JSON.stringify(seen.menu.slice(0, 15))}`);
  let chosen = null;
  if (evRe) {
    chosen = (await clickSidebarText(page, evRe, { minLeft: 0 })) || null;
    if (!chosen) {
      const opt = seen.menu.find((t) => evRe.test(t));
      if (opt && (await pickDropdownOption(page, escapeRegExp(opt)))) chosen = opt;
    }
  } else if (seen.menu.length) {
    chosen = (await clickSidebarText(page, new RegExp(escapeRegExp(seen.menu[0]), "i"), { minLeft: 0 })) || null;
  }
  if (chosen) cfgLog(`  [blocks] chose event "${chosen}"`);
  await page.waitForTimeout(500);

  // Channel prompt (channel events): type the channel into the focused/nearest input, confirm.
  if (event && event.kind === "channel") {
    const typed = await page.evaluate(() => {
      const active = document.activeElement;
      const isField = (el) => el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.type !== "checkbox";
      let field = isField(active) ? active : null;
      if (!field) {
        const cands = [...document.querySelectorAll(".ant-modal input, .ant-popover input, input:not([type='hidden']):not([type='checkbox'])")].filter((i) => {
          const r = i.getBoundingClientRect();
          return r.width > 60 && r.height > 10 && r.left > innerWidth * 0.3;
        });
        field = cands[cands.length - 1] || null;
      }
      if (!field) return false;
      field.focus();
      const r = field.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (typed) {
      await page.mouse.click(typed.x, typed.y);
      await page.waitForTimeout(150);
      await page.keyboard.press("Control+A").catch(() => {});
      await page.keyboard.press("Delete").catch(() => {});
      await page.keyboard.type(String(event.channel), { delay: 40 });
      await page.waitForTimeout(400);
      if (!(await pickDropdownOption(page, escapeRegExp(event.channel)))) {
        await page.keyboard.press("Enter").catch(() => {});
      }
      await page.waitForTimeout(300);
      await page.keyboard.press("Tab").catch(() => {});
    }
    // Confirm buttons, if a modal is used.
    await clickSidebarText(page, /^(create|confirm|done|save|ok|add)$/i, { minLeft: 0 }).catch(() => null);
  } else {
    await clickSidebarText(page, /^(create|confirm|done|save|ok|add)$/i, { minLeft: 0 }).catch(() => null);
  }

  if (await waitForWorkspace(page, 5000)) return { ok: true, method: `created:${created}${chosen ? `→${chosen}` : ""}`, seen };
  seen.after = await readSidebarTexts(page);
  return { ok: false, method: "created-but-no-workspace", seen, reason: "no-block-workspace" };
}

/**
 * Channel prompt after choosing a channel event (layout not yet seen live): type the
 * channel into the focused / last visible input and commit with a real click on the
 * prompt's own text (Enter/Tab pick an autocomplete suggestion; see device-editor.mjs).
 */
async function typeChannelPrompt(page, channel) {
  await page.waitForTimeout(500);
  const field = await page.evaluate(() => {
    const isField = (el) => el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.type !== "checkbox";
    let f = isField(document.activeElement) ? document.activeElement : null;
    if (!f) {
      const cands = [...document.querySelectorAll("input:not([type='hidden']):not([type='checkbox']), textarea")].filter((i) => {
        const r = i.getBoundingClientRect();
        return r.width > 60 && r.height > 10 && !/search all options/i.test(i.placeholder || "");
      });
      f = cands[cands.length - 1] || null;
    }
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, above: { x: r.left + 10, y: Math.max(2, r.top - 14) } };
  });
  cfgLog(`  [blocks] channel prompt field: ${JSON.stringify(field)}`);
  if (!field) return false;
  await page.mouse.click(field.x, field.y);
  await page.keyboard.press("Control+A").catch(() => {});
  await page.keyboard.press("Delete").catch(() => {});
  await page.keyboard.type(String(channel), { delay: 40 });
  await page.waitForTimeout(400);
  await page.mouse.click(field.above.x, field.above.y);
  await page.waitForTimeout(300);
  await clickSidebarText(page, /^(create|confirm|done|save|ok|add)$/i, { minLeft: 0 }).catch(() => null);
  return true;
}

/**
 * Dump the live Blockly registry: for each type, its inputs (name, kind, check),
 * fields (name, value, dropdown options) and rendered text. Used by `gkc probe`.
 */
export async function dumpBlockRegistry(page) {
  return withBlockly(page, String((B, ws) => {
    if (!B) return { ok: false, reason: "no-blockly" };
    if (!ws) return { ok: false, reason: "no-workspace" };
    const out = {};
    for (const type of Object.keys(B.Blocks || {})) {
      // newBlock("variables_*") silently creates a workspace variable "item": never instantiate them.
      if (/^variables_|^math_change$|^text_append$/.test(type)) { out[type] = { note: "variable block (not instantiated)" }; continue; }
      try {
        const b = ws.newBlock(type);
        const inputs = [];
        const fields = [];
        for (const inp of b.inputList || []) {
          if (inp.connection) inputs.push({ name: inp.name, kind: inp.connection.type === B.INPUT_VALUE ? "value" : "statement", check: inp.connection.check_ || inp.connection.getCheck?.() || null });
          for (const f of inp.fieldRow || []) {
            if (!f.name) continue;
            let options = null;
            try {
              if (f.getOptions) options = f.getOptions(false).map((o) => (Array.isArray(o) ? { label: typeof o[0] === "string" ? o[0] : "(img)", value: o[1] } : o));
            } catch (e) {
              options = null;
            }
            fields.push({ name: f.name, value: f.getValue ? f.getValue() : null, options });
          }
        }
        out[type] = {
          text: (b.toString ? b.toString() : "").slice(0, 160),
          tooltip: typeof b.tooltip === "string" ? b.tooltip.slice(0, 160) : undefined,
          output: !!b.outputConnection,
          statement: !!b.previousConnection,
          hat: !!b.nextConnection && !b.previousConnection && !b.outputConnection,
          inputs,
          fields,
        };
        b.dispose(false);
      } catch (e) {
        out[type] = { error: String(e && e.message).slice(0, 120) };
      }
    }
    const tops = (ws.getTopBlocks ? ws.getTopBlocks(true) : []).map((t) => ({ type: t.type, text: (t.toString ? t.toString() : "").slice(0, 120) }));
    return { ok: true, shim: !!B.shim, count: Object.keys(out).length, toolbox: B.toolbox || null, topBlocks: tops, blocks: out };
  }));
}

/**
 * Wait until Gimkit's save indicator ("Saving…", "Unsaved changes") disappears,
 * then a short idle, so the last edit is not lost when the browser closes.
 */
export async function waitForSave(page, { maxMs = 8000, idleMs = 1500 } = {}) {
  const t0 = Date.now();
  let sawSaving = false;
  while (Date.now() - t0 < maxMs) {
    const saving = await page
      .evaluate(() => /saving|unsaved|not saved/i.test(document.body?.innerText?.slice(0, 6000) || ""))
      .catch(() => false);
    if (!saving) break;
    sawSaving = true;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(idleMs).catch(() => {});
  return { waitedMs: Date.now() - t0, sawSaving };
}

// ---------------------------------------------------------------- building block code (UI mode)
/**
 * Runs in the page: load a compiled block-code workspace (the JSON `compileProgram`
 * produces, same shape Gimkit stores) into the open Blockly workspace using only the
 * workspace's own API — live Gimkit does not expose `Blockly.serialization`.
 *
 * arg: { workspace, clear, cap }.  Returns { ok, reason?, built, expected, blockCount, appended }.
 * Exported as source so the tests can run it against a mock workspace.
 */
export const LOAD_WORKSPACE_SOURCE = String((B, ws, arg) => {
  const out = { ok: false, built: 0, expected: 0, blockCount: 0, appended: false };
  if (!ws) return { ...out, reason: "no-workspace" };
  const tops = (arg.workspace && arg.workspace.blocks && arg.workspace.blocks.blocks) || [];
  const count = (s) => {
    let n = 1;
    for (const k of Object.keys(s.inputs || {})) if (s.inputs[k].block) n += count(s.inputs[k].block);
    if (s.next && s.next.block) n += count(s.next.block);
    return n;
  };
  out.expected = tops.reduce((n, t) => n + count(t), 0);
  const all = () => (ws.getAllBlocks ? ws.getAllBlocks(false) : []);
  const before = all().length;
  const existing = arg.clear ? 0 : before;
  // Replacing: the new program is built beside the old one, and the old one is removed only when
  // the new one is complete — so a build that fails leaves the block code as it was. Only when
  // the two together would not fit under the block cap does the old one have to go first.
  const oldTops = arg.clear ? ws.getTopBlocks(false).slice() : [];
  const keepOldUntilBuilt = !!arg.clear && (!arg.cap || before + out.expected <= arg.cap);
  if (arg.cap && existing + out.expected > arg.cap) {
    return { ...out, blockCount: existing, reason: `over-block-cap:${existing + out.expected}` };
  }
  // A block type this editor does not have is found before anything is touched: each type is
  // made once and thrown away again. (Variable blocks are left out — making one creates a variable.)
  const types = [];
  const collect = (s) => {
    if (!types.includes(s.type)) types.push(s.type);
    for (const k of Object.keys(s.inputs || {})) if (s.inputs[k].block) collect(s.inputs[k].block);
    if (s.next && s.next.block) collect(s.next.block);
  };
  tops.forEach(collect);
  // (Not in a block code that is full: the try-out block would be one block too many for a moment.)
  const roomToTry = !arg.cap || before + 1 <= arg.cap;
  for (const type of roomToTry ? types : []) {
    if (type === "variables_set" || type === "variables_get" || type === "math_change") continue;
    const there = new Set(all());
    let failed = null;
    try {
      ws.newBlock(type);
    } catch (err) {
      failed = String((err && err.message) || err);
    }
    // Whatever the try made (the block, and any block it brought with it) goes again.
    for (const b of all()) {
      if (there.has(b) || b.disposed) continue;
      try {
        b.dispose(false);
      } catch (e) {
        /* gone with its parent */
      }
    }
    if (failed) return { ...out, blockCount: all().length, reason: failed };
  }
  const made = [];
  try {
    // Where an appended chain continues: the tail of the existing top-level statement chain.
    let tail = null;
    if (arg.clear) {
      if (!keepOldUntilBuilt) for (const b of oldTops) b.dispose(false);
    } else {
      const chains = ws.getTopBlocks(true).filter((b) => b.nextConnection && !b.outputConnection);
      tail = chains[0] || null;
      while (tail && tail.getNextBlock && tail.getNextBlock()) tail = tail.getNextBlock();
    }
    const varIds = {};
    for (const v of (arg.workspace && arg.workspace.variables) || []) {
      let model = (ws.getVariable && ws.getVariable(v.name)) || null;
      if (!model && ws.createVariable) model = ws.createVariable(v.name, "", v.id);
      varIds[v.id] = model && model.getId ? model.getId() : v.id;
    }
    const build = (state) => {
      const b = ws.newBlock(state.type);
      made.push(b);
      out.built += 1;
      if (state.extraState !== undefined && state.extraState !== null) {
        if (typeof state.extraState === "string") {
          if (typeof b.domToMutation !== "function") throw new Error(`${state.type} cannot take a mutation`);
          b.domToMutation(new DOMParser().parseFromString(state.extraState, "text/xml").documentElement);
        } else if (typeof b.loadExtraState === "function") b.loadExtraState(state.extraState);
        else throw new Error(`${state.type} cannot take extra state`);
      }
      for (const name of Object.keys(state.fields || {})) {
        const field = b.getField(name);
        if (!field) throw new Error(`${state.type} has no field ${name}`);
        const value = state.fields[name];
        field.setValue(value && typeof value === "object" && value.id ? varIds[value.id] || value.id : value);
      }
      if (b.initSvg) b.initSvg();
      for (const name of Object.keys(state.inputs || {})) {
        const child = state.inputs[name].block;
        if (!child) continue;
        const input = b.getInput(name);
        if (!input || !input.connection) throw new Error(`${state.type} has no input ${name}`);
        const cb = build(child);
        const conn = cb.outputConnection || cb.previousConnection;
        if (!conn) throw new Error(`${child.type} cannot be plugged into ${state.type}.${name}`);
        input.connection.connect(conn);
        if (input.connection.targetBlock() !== cb) throw new Error(`${child.type} did not stay in ${state.type}.${name}`);
      }
      if (state.next && state.next.block) {
        const nb = build(state.next.block);
        if (!b.nextConnection || !nb.previousConnection) throw new Error(`${state.next.block.type} cannot follow ${state.type}`);
        b.nextConnection.connect(nb.previousConnection);
        if (b.getNextBlock() !== nb) throw new Error(`${state.next.block.type} did not stay under ${state.type}`);
      }
      if (b.render) b.render();
      return b;
    };
    for (const top of tops) {
      const b = build(top);
      if (tail && tail.nextConnection && b.previousConnection) {
        tail.nextConnection.connect(b.previousConnection);
        out.appended = tail.getNextBlock() === b;
        if (!out.appended) throw new Error("the new blocks did not attach under the existing ones");
        tail = b;
        while (tail.getNextBlock && tail.getNextBlock()) tail = tail.getNextBlock();
      } else if (b.moveBy) b.moveBy(Number(top.x) || 20, Number(top.y) || 20);
    }
    // The new program is complete: now the old one goes.
    if (keepOldUntilBuilt) {
      for (const b of oldTops) if (!b.disposed) b.dispose(false);
    }
  } catch (err) {
    // Never leave half a program behind: remove what this call created.
    for (const b of made.reverse()) {
      try {
        if (!b.disposed) b.dispose(false);
      } catch (e) {
        /* already gone with its parent */
      }
    }
    const lost = !!arg.clear && !keepOldUntilBuilt && before > 0;
    return { ...out, blockCount: all().length, reason: `${String((err && err.message) || err)}${lost ? " — the block code that was there had to be removed first and is now empty" : ""}` };
  }
  out.blockCount = all().length;
  if (out.blockCount !== existing + out.expected) return { ...out, reason: `block-count-mismatch:${out.blockCount}/${existing + out.expected}` };
  return { ...out, ok: true };
});

/**
 * Build a block program in the open block-code workspace. The program is compiled
 * offline (src/blockjson.mjs) to exactly the blocks Gimkit runs, so a program the
 * device cannot run fails here, before anything in the editor changes.
 *
 * Returns { ok, reason?, built, expected, blockCount, errors? }.
 */
export async function buildProgramInWorkspace(page, compiled, { clear = true, cap = 75 } = {}) {
  if (compiled.errors && compiled.errors.length) return { ok: false, reason: compiled.errors[0], errors: compiled.errors, built: 0, expected: compiled.pieces };
  return withBlockly(page, LOAD_WORKSPACE_SOURCE, { workspace: compiled.workspace, clear, cap });
}
