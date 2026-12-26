/**
 * Gimkit Creative editor UI — overlay-safe clicks, keeps Devices panel open between placements.
 */
import { CONFIG, log, getViewport, envNumber } from "./config.mjs";
import { GKC, scanEditorState, parseMapId, navigateToEditUrl } from "./gkc-knowledge.mjs";

// Playwright reads a timeout of 0 as "wait for ever", so the least accepted value is 1 ms.
const CLICK_TIMEOUT = envNumber(process.env.GKC_CLICK_TIMEOUT_MS, 2500, { min: 1 });

export const REACT_CLICK_FN = `function reactClick(el) {
  if (!el) return false;
  const evt = {
    type: "click",
    preventDefault() {},
    stopPropagation() {},
    nativeEvent: new MouseEvent("click", { bubbles: true, cancelable: true, view: window }),
    target: el,
    currentTarget: el,
    bubbles: true,
    cancelable: true,
  };
  const fiberKey = Object.keys(el).find(
    (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"),
  );
  let fiber = fiberKey ? el[fiberKey] : null;
  for (let d = 0; fiber && d < 45; d += 1) {
    const props = fiber.memoizedProps || fiber.pendingProps;
    if (props) {
      for (const name of ["onClick", "onPointerUp", "onMouseUp", "onTouchEnd"]) {
        if (typeof props[name] === "function") {
          props[name](evt);
          return true;
        }
      }
    }
    fiber = fiber.return;
  }
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const target = document.elementFromPoint(x, y) || el;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 }),
    );
  }
  if (typeof target.click === "function") target.click();
  return true;
}`;

export async function clickAt(page, x, y) {
  await page.mouse.click(x, y);
  await page.waitForTimeout(120);
}

/**
 * Look instead of sleeping: wait until `test()` answers yes, for at most `timeout` ms.
 * Resolves to the last answer — a yes as soon as there was one, a no when the time ran out.
 *
 * It stands where a fixed `waitForTimeout(timeout)` was followed by one look. A page that is
 * ready early is not kept waiting. A page that needs the whole time gets the whole time: the
 * last look starts when the old sleep would have ended, never before — so a "no" costs what
 * it cost before, and a slow page is treated no worse than it was.
 *
 * `every` is the pause between two looks. Time is counted by the clock and by the pauses
 * asked for, whichever is further on, so the wait also ends on a test page whose pauses
 * take no time at all. Each look is told how much of the time has passed: `test(elapsedMs)`.
 */
export async function waitUntil(page, test, { timeout = 500, every = 50 } = {}) {
  const step = Math.max(1, every);
  const started = Date.now();
  let paused = 0;
  const elapsed = () => Math.max(Date.now() - started, paused);
  for (;;) {
    const lookedAt = elapsed();
    const answer = await test(lookedAt);
    if (answer || lookedAt >= timeout) return answer;
    const now = elapsed();
    const left = Math.max(0, timeout - now);
    // No room for another whole look before the end: wait for the end, and look once more there.
    const pause = left <= step + (now - lookedAt) ? left : step;
    if (pause > 0) await page.waitForTimeout(pause);
    paused += pause;
  }
}

export async function clickTextForce(page, patterns) {
  const list = Array.isArray(patterns) ? patterns : [patterns];
  for (const pattern of list) {
    const loc = page.getByText(pattern, { exact: false }).first();
    if (await loc.isVisible({ timeout: 800 }).catch(() => false)) {
      await loc.click({ force: true, timeout: CLICK_TIMEOUT }).catch(() => {});
      return true;
    }
  }
  return false;
}

/**
 * Find the largest visible element whose text/aria-label satisfies `matcher(text, el, arg)`
 * and click it through React's handler. `matcher` is serialized into the page, so it
 * must not close over local variables — pass them via `arg` instead.
 */
export async function reactFindClick(page, matcher, arg = null) {
  return page.evaluate(
    ({ fnSource, matcherSource, arg: extra }) => {
      // eslint-disable-next-line no-eval
      eval(fnSource);
      // matcherSource is the source of an arrow function: evaluate it, then call it.
      const matchFn = new Function("return (" + matcherSource + ");")();
      const match = (t, el) => matchFn(t, el, extra);
      const hits = [];
      for (const el of document.querySelectorAll(
        "button, [role='button'], a, div, span, svg, img, h3, h4, p, [aria-label]",
      )) {
        const t = (el.getAttribute?.("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
        if (!t && el.tagName !== "IMG" && el.tagName !== "SVG") continue;
        if (!match(t, el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        hits.push({ el, score: r.width * r.height, t });
      }
      hits.sort((a, b) => b.score - a.score);
      return hits[0] ? reactClick(hits[0].el) : false;
    },
    { fnSource: REACT_CLICK_FN, matcherSource: matcher.toString(), arg },
  );
}

export async function readAddPanelState(page) {
  return page.evaluate(() => {
    const body = document.body?.innerText?.slice(0, 4500) || "";
    const devicesOpen =
      /search for devices/i.test(body) ||
      /starting devices|interaction devices|inventory devices/i.test(body);
    const addOpen =
      devicesOpen ||
      (/terrain/i.test(body) && /props/i.test(body) && /devices/i.test(body));
    const deviceDetailOpen = /all options|blocks|when triggered|property name/i.test(body);
    return { addOpen, devicesOpen, deviceDetailOpen };
  });
}

/**
 * What is open that an Escape would close, read in ONE look at the page:
 *   modal             a block-code editor (Blockly modal, "N/75 pieces placed")
 *   deviceDetailOpen  a device panel (the same test readAddPanelState makes)
 * These used to be two page scripts, each reading the whole page text, run before every
 * Escape and once more after it. The tests themselves are unchanged.
 */
async function readOpenLayers(page) {
  return page.evaluate(() => {
    const inj = [...document.querySelectorAll(".injectionDiv")].some((d) => {
      const r = d.getBoundingClientRect();
      return r.width > 50 && r.height > 50;
    });
    const text = document.body?.innerText || "";
    const modal = inj || /\d+\s*\/\s*\d+\s*pieces placed/i.test(text);
    const deviceDetailOpen = /all options|blocks|when triggered|property name/i.test(text.slice(0, 4500));
    return { modal, deviceDetailOpen };
  });
}

/**
 * Close whatever device UI is open. Live Gimkit stacks it: block-code editor (modal)
 * → device panel → map. One Escape per level; the block editor's text ("For This
 * Device", block labels) does not match the panel regex, so check it separately —
 * otherwise the modal stayed open after a `blocks` action.
 */
export async function dismissDevicePanel(page) {
  for (let i = 0; i < 3; i += 1) {
    const { modal, deviceDetailOpen } = await readOpenLayers(page);
    if (!modal && !deviceDetailOpen) return;
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(modal ? 500 : 250);
  }
}

export async function ensureEditMode(page) {
  const before = await scanEditorState(page);
  if (before.canPlace) {
    return {
      ok: true,
      state: before,
      action: before.isHostUrl ? "host-build-ready" : "edit-build-ready",
    };
  }
  if (before.inPlaytest) {
    log("Playtest running — stop game to return to build mode");
    return { ok: false, state: before, action: "in-playtest" };
  }
  const mapId = parseMapId(page.url());
  if (mapId && process.env.GKC_TRY_EDIT_URL === "1") {
    const nav = await navigateToEditUrl(page);
    if (nav.ok) return { ok: true, state: nav.state, action: "navigated-edit-url" };
  }
  return { ok: false, state: before, action: "cannot-build" };
}

export async function clickAddButton(page) {
  const vp = await getViewport(page);
  for (const pt of [
    { x: vp.width - 48, y: 52 },
    { x: vp.width - 72, y: 64 },
  ]) {
    await page.evaluate(
      ({ fnSource, x, y }) => {
        // eslint-disable-next-line no-eval
        eval(fnSource);
        const el = document.elementFromPoint(x, y);
        return el ? reactClick(el) : false;
      },
      { fnSource: REACT_CLICK_FN, x: pt.x, y: pt.y },
    );
    await page.waitForTimeout(400);
    if ((await readAddPanelState(page)).addOpen) return true;
  }
  return reactFindClick(page, (t) => /^\+$|^add$/i.test(t));
}

export async function openAddMenu(page) {
  const state = await readAddPanelState(page);
  if (state.devicesOpen || state.addOpen) return true;

  await page.keyboard.press(GKC.hotkeys.addMenu);
  await page.waitForTimeout(500);
  if ((await readAddPanelState(page)).addOpen) return true;
  return clickAddButton(page);
}

/** Click the "Devices" category tile with a real mouse click (works wherever it sits). */
export async function clickDevicesCategory(page) {
  const box = await page.evaluate(() => {
    const cands = [];
    for (const el of document.querySelectorAll("div, span, p, button, [role='button'], li")) {
      const t = (el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (t !== "devices") continue; // exact label only — not "starting devices" etc.
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 16 || r.width > 320 || r.height > 320) continue;
      cands.push({ x: r.left + r.width / 2, y: r.top + r.height / 2, area: r.width * r.height });
    }
    // smallest exact-text element = the category label/tile, not a big wrapper
    cands.sort((a, b) => a.area - b.area);
    return cands[0] || null;
  });
  if (!box) return false;
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(550);
  return true;
}

/** Must be on Devices sub-panel with search box — not just TERRAIN/PROPS/DEVICES tiles. */
export async function ensureDevicesPanel(page) {
  if ((await readAddPanelState(page)).devicesOpen) return true;

  await dismissDevicePanel(page);

  for (let round = 0; round < 5; round += 1) {
    if (!(await readAddPanelState(page)).addOpen) {
      await openAddMenu(page);
      await page.waitForTimeout(450);
    }

    // Click the Devices category tile (real mouse click).
    await clickDevicesCategory(page);
    if ((await readAddPanelState(page)).devicesOpen) return true;

    // Fallback: React synthetic click on exact "Devices" text.
    await selectDevicesCategory(page);
    await page.waitForTimeout(450);
    if ((await readAddPanelState(page)).devicesOpen) return true;

    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(200);
  }

  return false;
}

export async function selectDevicesCategory(page) {
  if ((await readAddPanelState(page)).devicesOpen) return true;
  const hit = await reactFindClick(page, (t) => /^devices$/i.test(t));
  if (hit) {
    await page.waitForTimeout(450);
    return true;
  }
  return clickTextForce(page, [/^devices$/i, "Devices"]);
}

/**
 * Put `query` into the Devices search box. Resolves to
 *   "typed"  the box was changed: the list is given 650 ms to show the new results
 *   "shown"  the box already held exactly this text — the list on screen IS the result of this
 *            search (the Devices panel stays open between placements, and the one before was
 *            of the same kind), so there is nothing to wait for
 *   false    no search box
 */
export async function searchDevice(page, query) {
  const ok = await page.evaluate(
    ({ q }) => {
      for (const input of document.querySelectorAll("input")) {
        const ph = (input.placeholder || "").toLowerCase();
        if (!ph.includes("search") && !ph.includes("device")) continue;
        const r = input.getBoundingClientRect();
        if (r.width < 40) continue;
        const same = input.value === q;
        input.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(input, q);
        else input.value = q;
        input.dispatchEvent(new InputEvent("input", { bubbles: true, data: q }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return same ? "shown" : "typed";
      }
      return false;
    },
    { q: query },
  );
  if (ok === "shown") return "shown";
  if (ok) {
    await page.waitForTimeout(650);
    return "typed";
  }

  const search = page.locator('input[placeholder*="Search" i], input[placeholder*="device" i]').first();
  if (await search.count().catch(() => 0)) {
    await search.scrollIntoViewIfNeeded().catch(() => {});
    await search.fill(query, { force: true, timeout: CLICK_TIMEOUT }).catch(() => {});
    await page.waitForTimeout(650);
    return "typed";
  }
  return false;
}

/**
 * Which search result to click for a device type.
 *
 * `hits` are the visible results whose text starts with the wanted name:
 * [{ text, left, area }] with `text` already lower-cased. A result whose text IS the name
 * wins over one that only starts with it — searching "Flag" also lists "Flag Capture Zone",
 * and nothing after the click can tell which of the two was placed. Among results of the
 * same kind the long-standing order stays: right-most first, then largest.
 *
 * Returns the index into `hits`, or -1 when there is none. It also runs inside the page
 * (its source is sent there), so it must not use anything defined outside itself.
 */
/**
 * Is this text (of an element in the Devices panel) a search result for the device `name`?
 * The name itself, or a card that starts with it: the name followed by the line that
 * describes the device. That line can be long, so the limit is counted from the name.
 */
export function isDeviceResult(text, name) {
  const t = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  const want = String(name).trim().toLowerCase();
  if (!t || !want || t.length > want.length + 120) return false;
  return t === want || t.startsWith(want);
}

export function chooseDeviceResult(hits, name) {
  const want = String(name).trim().toLowerCase();
  const exact = hits.some((h) => h.text === want);
  let best = -1;
  for (let i = 0; i < hits.length; i += 1) {
    if (exact && hits[i].text !== want) continue;
    if (best < 0 || hits[i].left > hits[best].left || (hits[i].left === hits[best].left && hits[i].area > hits[best].area)) best = i;
  }
  return best;
}

export async function pickDeviceFromResults(page, deviceName) {
  const want = deviceName.trim().toLowerCase();
  const hit = await page.evaluate(
    ({ fnSource, chooseSource, resultSource, name }) => {
      // eslint-disable-next-line no-eval
      eval(fnSource);
      const choose = new Function("return (" + chooseSource + ");")();
      const isResult = new Function("return (" + resultSource + ");")();
      const hits = [];
      // A result card is a heading with the device's name and a line that describes it. The heading
      // is the exact match; the card around it (name + description) can be far longer than the name
      // ("Item Granter" + "Grant/remove items from a player's inventory"), so it is not cut off at a
      // fixed length — seen live: every device with a long description could not be picked.
      for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, h6, button, [role='button'], div, span, p, li")) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        const tl = t.toLowerCase();
        if (isResult(t, name)) {
          const r = el.getBoundingClientRect();
          if (r.width < 20 || r.height < 14) continue;
          if (r.left < innerWidth * 0.45) continue;
          hits.push({ el, text: tl, area: r.width * r.height, left: r.left });
        }
      }
      const i = choose(hits, name);
      if (i < 0) return null;
      // eslint-disable-next-line no-undef
      return { clicked: reactClick(hits[i].el), text: hits[i].text, exact: hits[i].text === name };
    },
    { fnSource: REACT_CLICK_FN, chooseSource: chooseDeviceResult.toString(), resultSource: isDeviceResult.toString(), name: want },
  );
  if (hit && hit.clicked) {
    // No result is called exactly that: say what was clicked instead, so a wrong device can be traced.
    if (!hit.exact) log(`  No search result is named exactly "${deviceName}" — clicked "${hit.text}"`);
    await page.waitForTimeout(400);
    return true;
  }
  return reactFindClick(page, (t, el, name) => t.toLowerCase() === name, want);
}

export function clampPlacementToViewport(vp, x, y) {
  const pad = { left: 50, top: 76, right: 390, bottom: 102 };
  const w = vp?.width || 1500;
  const h = vp?.height || 900;
  return {
    x: Math.round(Math.min(Math.max(x, pad.left), w - pad.right)),
    y: Math.round(Math.min(Math.max(y, pad.top), h - pad.bottom)),
  };
}

export async function placeDeviceAt(page, x, y) {
  const vp = await getViewport(page);
  const pt = clampPlacementToViewport(vp, x, y);
  if (pt.x !== Math.round(x) || pt.y !== Math.round(y)) {
    log(`  Clamped click (${x},${y}) -> (${pt.x},${pt.y}) — was off-screen`);
  }
  await clickAt(page, pt.x, pt.y);
  await page.waitForTimeout(CONFIG.placeDelayMs);
  await dismissDevicePanel(page);
}

export async function prepareEditor(page) {
  const edit = await ensureEditMode(page);
  if (!edit.ok) {
    for (const h of edit.state.hints) log(`  ${h}`);
    return edit;
  }
  const vp = await getViewport(page);
  await clickAt(page, Math.round(vp.width * 0.42), Math.round(vp.height * 0.55));
  await page.waitForTimeout(300);
  return edit;
}

export async function placeOneDevice(page, gkcDeviceType, x, y) {
  await dismissDevicePanel(page);

  if (!(await ensureDevicesPanel(page))) {
    log(`  Could not open Devices panel — press E → Devices manually if stuck`);
    return false;
  }

  let searched = await searchDevice(page, gkcDeviceType);
  if (!searched) {
    log(`  Search box missing — reopening Devices`);
    if (!(await ensureDevicesPanel(page))) return false;
    searched = await searchDevice(page, gkcDeviceType);
    if (!searched) return false;
  }

  let picked = await pickDeviceFromResults(page, gkcDeviceType);
  if (!picked && searched === "shown") {
    // The list that was on screen did not have it after all: give it the time a new search
    // gets, and look once more — so this is never worse than waiting first.
    await page.waitForTimeout(650);
    picked = await pickDeviceFromResults(page, gkcDeviceType);
  }
  if (!picked) {
    // Nothing is in hand: do not click the map, and do not leave Gimkit's Add panel open over it.
    log(`  Could not pick "${gkcDeviceType}" — check Devices search`);
    await dismissDevicePanel(page);
    await page.keyboard.press("Escape").catch(() => {});
    return false;
  }

  await placeDeviceAt(page, x, y);
  return picked;
}

export { scanEditorState };

