/**
 * Configure Gimkit Creative devices — sidebar-only editing with verification.
 */
import {
  clickAt,
  dismissDevicePanel,
  reactFindClick,
  waitUntil,
} from "./editor-actions.mjs";
import { log, getViewport } from "./config.mjs";
import { cfgLog, cfgLogPanel, cfgLogProbe, cfgLogSummary, probeConfigureUi } from "./configure-log.mjs";

const SIDEBAR_MIN_LEFT = 0.52;

/** GKC Property panel: ant-select[0]=Name, [1]=Type, [2]=Scope, [3]=Broadcast */
const PROP_SELECT = { name: 0, type: 1, scope: 2, broadcast: 3 };
const FIELD_MS = 1500;

/** Smallest right-side Property sidebar — not the full page wrapper. */
async function getDevicePanel(page, { silent = false } = {}) {
  const info = await page.evaluate(() => {
    const vpW = innerWidth;
    let best = null;
    let bestArea = Infinity;
    for (const el of document.querySelectorAll("div, aside, section")) {
      // Size and place first: reading an element's text is the costly part, and nearly every
      // element on the page is ruled out by where it is. (Same tests as before, other order.)
      const r = el.getBoundingClientRect();
      if (r.left < vpW * 0.4) continue;
      if (r.width < 140 || r.width > 640) continue;
      if (r.height < 120 || r.height > 960) continue;
      const t = el.innerText || "";
      if (!/property name/i.test(t) || !/property type/i.test(t) || !/default value/i.test(t)) continue;
      const area = r.width * r.height;
      if (area < bestArea) {
        bestArea = area;
        best = el;
      }
    }
    if (!best) return { found: false };
    document.querySelectorAll("[data-gkc-device-panel]").forEach((e) => {
      e.removeAttribute("data-gkc-device-panel");
    });
    best.setAttribute("data-gkc-device-panel", "1");
    const r = best.getBoundingClientRect();
    return { found: true, x: r.x, y: r.y, w: r.width, h: r.height };
  });

  if (!info?.found) {
    if (!silent) cfgLog("getDevicePanel: no sidebar (x>40% width, w 140-640)");
    return null;
  }
  if (!silent) {
    cfgLog(
      `getDevicePanel: (${Math.round(info.x)},${Math.round(info.y)}) ${Math.round(info.w)}x${Math.round(info.h)}`,
    );
  }
  return page.locator('[data-gkc-device-panel="1"]');
}

function valuesMatch(want, got) {
  if (String(want) === String(got)) return true;
  const a = parseFloat(want);
  const b = parseFloat(got);
  return !Number.isNaN(a) && !Number.isNaN(b) && Math.abs(a - b) < 1e-5;
}

/**
 * Is the name (or channel) Gimkit shows the one that was asked for? The whole text must be
 * the same, capitals included: Gimkit treats "Score" and "score" as two different
 * properties and "Go" and "go" as two different channels.
 */
export function sameName(want, got) {
  return String(want ?? "").trim() === String(got ?? "").trim();
}

/** Tag name vs default inputs — name is ant-select[0]; default is plain input between Type and Scope. */
async function tagPropertyFieldInputs(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-gkc-device-panel='1']");
    if (!root) return { ok: false };

    root.querySelectorAll("[data-gkc-name-input],[data-gkc-default-input]").forEach((el) => {
      el.removeAttribute("data-gkc-name-input");
      el.removeAttribute("data-gkc-default-input");
    });

    const selects = [...root.querySelectorAll(".ant-select")].filter((s) => s.getBoundingClientRect().width > 40);
    // Live Gimkit (2026-12-07): every option is a card with an <h5> label. A Text
    // property's Default Value is itself an ant-select (AutoComplete) and the
    // "transmit on" / "Broadcast value change" rows add two more, so positions shift
    // with the type. Match each select to its card label; fall back to positions.
    const labelOf = (el) => {
      for (let e = el; e && e !== root; e = e.parentElement) {
        const h = e.querySelector && e.querySelector("h5");
        if (h && e.contains(el)) return (h.textContent || "").trim().toLowerCase();
      }
      return "";
    };
    const byLabel = (re) => selects.find((s) => re.test(labelOf(s)));
    const nameSelect = byLabel(/^property name$/) || selects[0];
    const typeSelect = byLabel(/^property type$/) || selects[1];
    const scopeSelect = byLabel(/^property scope$/) || selects[2];

    const nameInput = nameSelect?.querySelector("input:not([type='hidden']):not([type='checkbox'])") ?? null;
    const typeBottom = typeSelect?.getBoundingClientRect().bottom ?? 0;
    const scopeTop = scopeSelect?.getBoundingClientRect().top ?? Infinity;

    let defaultInput = null;
    for (const inp of root.querySelectorAll("input:not([type='hidden']):not([type='checkbox'])")) {
      if (nameSelect?.contains(inp) || typeSelect?.contains(inp) || scopeSelect?.contains(inp)) continue;
      const r = inp.getBoundingClientRect();
      if (r.width < 20 || r.height < 8) continue;
      if (r.top < typeBottom - 2) continue;
      if (Number.isFinite(scopeTop) && r.top > scopeTop - 2) continue;
      defaultInput = inp;
      break;
    }

    if (nameInput) nameInput.setAttribute("data-gkc-name-input", "1");
    if (defaultInput) defaultInput.setAttribute("data-gkc-default-input", "1");

    const chipOf = (sel) => (sel?.querySelector(".ant-select-selection-item")?.textContent || "").trim();
    const chip = (i) => chipOf([nameSelect, typeSelect, scopeSelect][i]);
    return {
      ok: true,
      hasName: !!nameInput,
      hasDefault: !!defaultInput,
      name: ((nameInput?.value || chip(0) || "") + "").trim(),
      type: chip(1),
      value: ((defaultInput?.value ?? "") + "").trim(),
      scope: chip(2),
    };
  });
}

/**
 * Instant DOM read — uses tagged fields so default never reads as property name.
 * `mustFind`: answer { ok: false } when no Property sidebar is found now (without it, the
 * fields of the sidebar tagged last are read, as before).
 */
async function readPanelFields(page, { mustFind = false } = {}) {
  const panel = await getDevicePanel(page, { silent: true });
  if (mustFind && !panel) return { ok: false };
  const tagged = await tagPropertyFieldInputs(page);
  if (!tagged.ok) return { ok: false };
  return { ok: true, name: tagged.name, type: tagged.type, value: tagged.value, scope: tagged.scope };
}

async function waitForDefaultValueField(page) {
  for (let i = 0; i < 10; i += 1) {
    const tagged = await tagPropertyFieldInputs(page);
    if (tagged.hasDefault && tagged.value !== "") return tagged.value;
    if (tagged.hasDefault) return "0";
    await page.waitForTimeout(200);
  }
  return "0";
}

async function fillPropertyName(page, panel, name) {
  const tagged = await tagPropertyFieldInputs(page);
  if (!tagged.hasName) {
    cfgLog(`  [Property Name] FAIL: name combobox input not found`);
    return false;
  }
  const input = panel.locator("[data-gkc-name-input='1']");
  try {
    await input.click({ force: true, timeout: FIELD_MS });
    await input.fill(String(name));
    await page.keyboard.press("Tab");
    await page.waitForTimeout(200);
    const readBack = (await tagPropertyFieldInputs(page)).name;
    const ok = sameName(name, readBack);
    cfgLog(`  [Property Name] fill="${name}" wrote=${ok} readBack="${readBack}"`);
    return ok;
  } catch (e) {
    cfgLog(`  [Property Name] FAIL: ${e.message?.slice(0, 80) || "unknown"}`);
    return false;
  }
}

/**
 * Make a real keystroke and a real blur happen in the Property Name box, without changing
 * the name: delete its last character, type it again, then click the box's own label.
 *
 * Why: fill() puts the name in the box, but Gimkit only saves it once something real
 * happens in the panel afterwards. Number and Text properties get that from retyping the
 * default value (fillDefaultValue). A True/False default is a dropdown — nothing is typed,
 * and when it already shows the wanted value nothing is clicked either — so the name was
 * lost when the panel closed. The label click (not Tab or Enter) ends the edit the way that
 * is known to keep exactly the typed text in Gimkit's suggestion boxes (see fillChannelField).
 */
async function retypeLastNameCharacter(page, panel, name) {
  const text = String(name);
  if (!panel) return false;
  const tagged = await tagPropertyFieldInputs(page);
  if (!text || !tagged.hasName || !sameName(text, tagged.name)) {
    // Retyping one character only makes sense when the box holds the name already.
    cfgLog(`  [Property Name] not retyping: the box shows "${tagged.name ?? ""}", not "${text}"`);
    return false;
  }
  const label = await page.evaluate(() => {
    const root = document.querySelector("[data-gkc-device-panel='1']");
    if (!root) return null;
    for (const h of root.querySelectorAll("h5")) {
      if (!/^property name$/i.test((h.textContent || "").trim())) continue;
      const r = h.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue; // hidden copy of another tab
      return { x: r.left + Math.min(r.width, 120) / 2, y: r.top + r.height / 2 };
    }
    return null;
  });
  const input = panel.locator("[data-gkc-name-input='1']");
  try {
    await input.click({ force: true, timeout: FIELD_MS });
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(80);
    await page.keyboard.type([...text].pop(), { delay: 50 });
    await page.waitForTimeout(300);
    if (label) await page.mouse.click(label.x, label.y);
    else await page.keyboard.press("Tab"); // no label found: leave the box the way fillPropertyName does
    await page.waitForTimeout(500);
  } catch (e) {
    cfgLog(`  [Property Name] retype failed: ${e.message?.slice(0, 60)}`);
    return false;
  }
  const readBack = (await tagPropertyFieldInputs(page)).name;
  const ok = sameName(text, readBack);
  cfgLog(`  [Property Name] retyped its last character so the panel saves (left by ${label ? "label click" : "Tab"}) readBack="${readBack}" ok=${ok}`);
  return ok;
}

async function fillDefaultValue(page, panel, value) {
  const prep = await tagPropertyFieldInputs(page);
  if (!prep.hasDefault) {
    cfgLog(`  [Default Value] FAIL: numeric input between Type and Scope not found`);
    return false;
  }

  // Even when it already matches, type it for real: Gimkit only saves the (filled) name
  // once a real keystroke + blur happens in the panel.
  if (valuesMatch(value, prep.value)) cfgLog(`  [Default Value] already "${prep.value}", retyping so the panel saves`);
  else if (prep.value !== "") cfgLog(`  [Default Value] replacing "${prep.value}" with ${value}`);

  const str = String(value);
  const input = panel.locator("[data-gkc-default-input='1']");

  // REAL interaction only — synthetic .value writes read back fine but Gimkit does
  // NOT persist them (proven: synthetic value failed self-check, real name/type saved).
  try {
    await input.click({ force: true, timeout: FIELD_MS, clickCount: 3 });
    await page.keyboard.press("Control+A").catch(() => {});
    await page.keyboard.press("Delete").catch(() => {});
    await page.waitForTimeout(80);
    await page.keyboard.type(str, { delay: 50 });
    await page.waitForTimeout(150);
    await page.keyboard.press("Tab"); // real blur → Gimkit saves
    await page.waitForTimeout(300);
  } catch (e) {
    cfgLog(`  [Default Value] type failed: ${e.message?.slice(0, 60)}`);
  }

  const readBack = (await tagPropertyFieldInputs(page)).value ?? "";
  const ok = valuesMatch(value, readBack);
  cfgLog(`  [Default Value] typed "${str}" wrote=${ok} readBack="${readBack}"`);
  if (!ok) cfgLog(`  [Default Value] FAIL: readback mismatch`);
  return ok;
}

/** Read/write fields — GKC puts Name + Default Value inputs inside .ant-select comboboxes. */
async function readLabeledField(panel, labelText, kind = "input") {
  const label = labelText.toLowerCase();
  const t = { timeout: FIELD_MS };
  if (kind === "input") {
    if (label === "property name") {
      const inputVal = (
        await panel.locator("input:not([type='checkbox']):not([type='hidden'])").first().inputValue(t).catch(() => "")
      ).trim();
      if (inputVal) return inputVal;
      return (
        (await panel
          .locator(".ant-select")
          .nth(PROP_SELECT.name)
          .locator(".ant-select-selection-item")
          .textContent(t)
          .catch(() => "")) || ""
      ).trim();
    }
    if (label === "default value") {
      const n = await panel.locator("input:not([type='checkbox']):not([type='hidden'])").count();
      if (n < 2) return "";
      return (await panel.locator("input:not([type='checkbox']):not([type='hidden'])").nth(1).inputValue(t).catch(() => "")).trim();
    }
    return "";
  }
  if (kind === "select") {
    const idx =
      label === "property type" ? PROP_SELECT.type : label === "property scope" ? PROP_SELECT.scope : null;
    if (idx == null) return "";
    const n = await panel.locator(".ant-select").count();
    if (n <= idx) return "";
    return (
      (await panel.locator(".ant-select").nth(idx).locator(".ant-select-selection-item").textContent(t).catch(() => "")) ||
      ""
    ).trim();
  }
  return "";
}

async function fillLabeledInput(page, panel, labelText, value) {
  const label = labelText.toLowerCase();
  if (label === "default value") return fillDefaultValue(page, panel, value);
  if (label === "property name") return fillPropertyName(page, panel, value);
  cfgLog(`  [${labelText}] FAIL: unknown input label`);
  return false;
}

/**
 * Where the option called `optionText` (a regex source, matched whole and without regard to
 * capitals) stands in an open dropdown list: "left,top,width,height" — or null while no such
 * option is shown.
 */
async function dropdownOptionPlace(page, optionText) {
  return page
    .evaluate((source) => {
      const re = new RegExp("^" + source + "$", "i");
      const lists = ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item, [role='listbox'] [role='option'], [role='option']";
      for (const item of document.querySelectorAll(lists)) {
        if (!re.test((item.textContent || "").replace(/\s+/g, " ").trim())) continue;
        const r = item.getBoundingClientRect();
        if (r.width < 8 || r.height < 6) continue; // a hidden copy for screen readers
        return [r.left, r.top, r.width, r.height].map((n) => Math.round(n)).join(",");
      }
      return null;
    }, optionText)
    .catch(() => null);
}

/**
 * Click the option `optionText` (a regex source) of the dropdown that has just been opened.
 *
 *   wait    how long the option may take to appear, in ms. A fixed pause of this length used to
 *           stand here (400 ms, plus what each caller slept before calling). Now the driver goes
 *           on as soon as the option is shown at the same place on two looks in a row — the list
 *           has finished opening — and a list that never shows it gets the whole time, as before.
 *   picked  optional: an async test that the choice has arrived (the dropdown's own box reads it).
 *           With it the 400 ms after the click end as soon as the test holds.
 */
async function pickDropdownOption(page, optionText, { wait = 400, picked = null } = {}) {
  let place = null;
  await waitUntil(
    page,
    async () => {
      const now = await dropdownOptionPlace(page, optionText);
      const steady = now !== null && now === place;
      place = now;
      return steady;
    },
    { timeout: wait },
  );
  const afterClick = () => (picked ? waitUntil(page, picked, { timeout: 400 }) : page.waitForTimeout(400));
  const re = new RegExp(`^${optionText}$`, "i");

  const scan = await page.evaluate(() => {
    const opts = [];
    for (const dd of document.querySelectorAll(".ant-select-dropdown")) {
      const hidden = dd.classList.contains("ant-select-dropdown-hidden");
      const r = dd.getBoundingClientRect();
      if (hidden || r.height < 4) continue;
      for (const item of dd.querySelectorAll(".ant-select-item-option, [role='option']")) {
        const t = (item.textContent || "").replace(/\s+/g, " ").trim();
        if (t) opts.push(t);
      }
    }
    return opts;
  });
  cfgLog(`  dropdown scan: ${JSON.stringify(scan)}`);

  const tries = [
    page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option").filter({ hasText: re }),
    page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item").filter({ hasText: re }),
    page.getByRole("option", { name: optionText, exact: true }),
    page.locator("[role='listbox'] [role='option']").filter({ hasText: re }),
  ];

  for (const loc of tries) {
    try {
      const target = loc.first();
      if (await target.isVisible({ timeout: 1200 }).catch(() => false)) {
        await target.click({ force: true, timeout: 2500 });
        await afterClick();
        cfgLog(`  picked "${optionText}" via Playwright`);
        return true;
      }
    } catch {
      /* next */
    }
  }

  cfgLog(`  dropdown miss for "${optionText}" — coordinate click`);
  const at = await page.evaluate((opt) => {
    const want = opt.toLowerCase();
    for (const item of document.querySelectorAll(".ant-select-item-option, [role='option']")) {
      const t = (item.textContent || "").replace(/\s+/g, " ").trim();
      if (t.toLowerCase() !== want) continue;
      const r = item.getBoundingClientRect();
      if (r.width < 8 || r.height < 6) continue;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  }, optionText);

  if (at) {
    await page.mouse.click(at.x, at.y);
    await afterClick();
    cfgLog(`  clicked "${optionText}" at (${Math.round(at.x)},${Math.round(at.y)})`);
    return true;
  }
  return false;
}

function selectIndexForLabel(labelText) {
  const label = labelText.toLowerCase();
  if (label === "property type") return PROP_SELECT.type;
  if (label === "property scope") return PROP_SELECT.scope;
  if (/broadcast/i.test(label)) return PROP_SELECT.broadcast;
  return PROP_SELECT.type;
}

async function readSelectChip(panel, idx) {
  return ((await panel.locator(".ant-select").nth(idx).locator(".ant-select-selection-item").textContent({ timeout: FIELD_MS }).catch(() => "")) || "").trim();
}

async function setLabeledSelect(page, panel, labelText, optionText, idxOverride = null) {
  const idx = idxOverride ?? selectIndexForLabel(labelText);
  const selectCount = await panel.locator(".ant-select").count();
  if (selectCount <= idx) {
    cfgLog(`  [${labelText}] FAIL: only ${selectCount} selects in panel (need idx ${idx})`);
    return false;
  }
  const select = panel.locator(".ant-select").nth(idx);
  const readCurrent = () => (idxOverride != null ? readSelectChip(panel, idx) : readLabeledField(panel, labelText, "select"));
  const current = (await readCurrent()) || "";
  cfgLog(`  [${labelText}] current="${current || "?"}" want="${optionText}" (select idx ${idx})`);
  if (new RegExp(`^${optionText}$`, "i").test(current)) {
    cfgLog(`  [${labelText}] already "${optionText}"`);
    return true;
  }

  try {
    await select.locator(".ant-select-selector").click({ force: true, timeout: 3000 });
  } catch (e) {
    cfgLog(`  [${labelText}] FAIL: could not click select — ${e.message?.slice(0, 60)}`);
    return false;
  }
  cfgLog(`  [${labelText}] opened dropdown`);
  const shows = async () => new RegExp(`^${optionText}$`, "i").test((await readCurrent()) || "");

  // (650 ms stood here, and 400 ms more inside pickDropdownOption: it now looks for the option for that long.)
  if (await pickDropdownOption(page, optionText, { wait: 1050, picked: shows })) {
    // (400 ms stood here.) Until the dropdown's own box reads the choice.
    await waitUntil(page, shows, { timeout: 400 });
    const after = await readCurrent();
    const ok = new RegExp(`^${optionText}$`, "i").test(after);
    cfgLog(`  [${labelText}] after pick="${after}" ok=${ok}`);
    return ok;
  }

  if (/^number$/i.test(optionText)) {
    cfgLog(`  [${labelText}] keyboard fallback on select idx ${idx}`);
    await select.locator(".ant-select-selector").click({ force: true }).catch(() => {});
    await page.waitForTimeout(250);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(120);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const after = await readCurrent();
    const ok = /^number$/i.test(after);
    cfgLog(`  [${labelText}] after keyboard="${after}" ok=${ok}`);
    return ok;
  }
  cfgLog(`  [${labelText}] FAIL: pickDropdownOption returned false`);
  return false;
}

async function readPropertyPanel(page) {
  // One search for the sidebar, not two: readPanelFields looks for it itself.
  const fields = await readPanelFields(page, { mustFind: true });
  if (!fields.ok) return { ok: false };
  return { ...fields, channel: "" };
}

async function isDevicePanelOpen(page) {
  return page.evaluate(() => {
    const vpW = innerWidth;
    for (const el of document.querySelectorAll("div, aside, section")) {
      // Size and place first, the element's text only for what is left (same tests, other order).
      const r = el.getBoundingClientRect();
      if (r.left < vpW * 0.38 || r.width < 120 || r.height < 100) continue;
      const t = el.innerText || "";
      if (!/property name/i.test(t) || !/property type/i.test(t)) continue;
      return true;
    }
    const body = document.body?.innerText?.slice(0, 2500) || "";
    return /property name/i.test(body) && /property type|default value/i.test(body);
  });
}

/** Generic: ANY device settings sidebar open (property, trigger, button, text). */
async function isAnyDevicePanelOpen(page) {
  return page.evaluate(() => {
    const vpW = innerWidth;
    const vpH = innerHeight;
    const re =
      /property name|when receiving on channel|when getting a signal|when button pressed|when the button is pressed|transmit on channel|broadcast on|all options|appearance|device options|edit wire/i;
    for (const el of document.querySelectorAll("div, aside, section")) {
      const r = el.getBoundingClientRect();
      if (r.left < vpW * 0.38) continue;
      if (r.width < 160 || r.width > 720) continue;
      if (r.height < 170 || r.height > vpH + 60) continue;
      if (re.test(el.innerText || "")) return true;
    }
    return false;
  });
}

/**
 * Click the open panel's "All Options" tab, when it has one. Resolves to whether a tab was
 * clicked.
 *
 * A Property panel has no such tab. Asking Playwright to click one made it wait its whole
 * 2 s timeout for an element that never comes — four times per `property` command. So the
 * fallback first asks how many such tabs exist (answered at once) and, when there is none,
 * returns straight away without the settling pause that only a real click needs.
 */
async function clickAllOptionsTab(page) {
  let hit = await reactFindClick(page, (t) => /^all options$/i.test(t));
  if (!hit) {
    const tab = page.getByRole("tab", { name: /all options/i }).first();
    if (!(await tab.count().catch(() => 0))) return false;
    hit = await tab
      .click({ force: true, timeout: 2000 })
      .then(() => true)
      .catch(() => false);
  }
  await page.waitForTimeout(400);
  return !!hit;
}

/**
 * Is the "All Options" tab marked as the selected one? Runs inside the page.
 *
 * Yes only when an element whose whole text is "All Options" says so itself, the way tab
 * rows do: aria-selected="true", or a class that ends in "active", "selected" or "checked"
 * (ant-tabs-tab-active, …). Anything else — no such tab, a tab that is not selected, or a tab
 * row that marks its tabs some other way — is a no.
 */
export function allOptionsTabIsSelected() {
  for (const el of document.querySelectorAll("[role='tab'], button, [role='button'], a, div, span, li, label")) {
    if (!/^all options$/i.test((el.textContent || "").replace(/\s+/g, " ").trim())) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue; // a hidden copy
    if (el.getAttribute("aria-selected") === "true") return true;
    if (/(^|[\s_-])(active|selected|checked)(\s|$)/i.test(typeof el.className === "string" ? el.className : "")) return true;
  }
  return false;
}

/**
 * Make sure the "All Options" tab is the one showing. Resolves to whether it is (or was clicked).
 *
 * openDeviceAt clicks that tab whenever it opens a device, and every step that works in the
 * panel then clicked it a second time — 400 ms each — although it was selected already. The
 * second click is kept as what it is good for, a safety net: it happens only when the page
 * does not say that the tab is selected.
 */
export async function showAllOptionsTab(page) {
  const selected = await page.evaluate(allOptionsTabIsSelected).catch(() => false);
  if (selected === true) return true;
  // (configure.log shows how often this happens: on every open means the page does not mark its selected tab.)
  cfgLog("  All Options is not marked as selected — clicking it again");
  return clickAllOptionsTab(page);
}

/**
 * Would a box that has not been filled in yet read like this as well? An empty box does, and so
 * does a switch that is off. A look that reads such a value proves less than one that reads
 * "go" or "Yes", so nothing is concluded from it before the time the old fixed pause ended.
 */
export function readsLikeEmpty(value) {
  const text = String(value ?? "").trim().toLowerCase();
  return text === "" || text === "false";
}

/**
 * Find a box of the open panel with `locate()` — which answers { ok, x, y, … } — and go on once
 * the box stands at the same place on two looks in a row, for at most `timeout` ms. Resolves to
 * the last look.
 *
 * It stands where a fixed pause was followed by one look. The box is about to be clicked by its
 * coordinates, so what counts is that the panel has stopped moving — which the pause only hoped
 * for. A box that is not found, or does not hold still, gets the whole time, as before.
 *
 * `believeEarly(look)`: may this look end the wait before the time is up? It says no for a
 * look that would lead to doing NOTHING on thin evidence (see readsLikeEmpty); that conclusion
 * is then drawn from the look at the end, where the old code drew it.
 */
export async function locateSteady(page, locate, timeout, believeEarly = () => true) {
  let last = null;
  await waitUntil(
    page,
    async () => {
      const now = await locate();
      const steady = !!(now && now.ok && last && last.ok && now.x === last.x && now.y === last.y);
      last = now;
      return steady && believeEarly(now);
    },
    { timeout },
  );
  return last;
}

async function panelIsTarget(page, targetName, deviceType) {
  if (!targetName || deviceType === "text") return true;
  // Triggers/buttons have no "Property Name" field — accept any device panel open.
  if (deviceType === "trigger" || deviceType === "button") {
    return isAnyDevicePanelOpen(page);
  }
  const panel = await readPropertyPanel(page);
  if (!panel.ok) return false;
  const want = targetName.toLowerCase();
  const got = (panel.name || "").toLowerCase();
  if (got === want) return true;
  if (!got || got === "text here..." || got === "property..." || got === "property") return false;
  return false;
}

function isPlaceholderName(name) {
  const n = (name || "").toLowerCase().trim();
  return !n || n === "property..." || n === "property" || n === "text here..." || n === "text here";
}

function* spiralOffsets(maxRadius = 72, step = 12) {
  yield { dx: 0, dy: 0 };
  for (let r = step; r <= maxRadius; r += step) {
    for (let dx = -r; dx <= r; dx += step) {
      yield { dx, dy: -r };
      yield { dx, dy: r };
    }
    for (let dy = -r + step; dy <= r - step; dy += step) {
      yield { dx: -r, dy };
      yield { dx: r, dy };
    }
  }
}

async function readOpenedPanelName(page) {
  const fields = await readPanelFields(page); // finds the sidebar itself
  return (fields.name || "").toLowerCase().trim();
}

/**
 * Open the Property at its placement coords first — the spiral search around them is only
 * for when another device answers there. (Which device this is, is decided without regard
 * to capitals: a Property called "Score" at this spot is the one to rename to "score".
 * Whether the name was SAVED as asked is checked exactly, later.)
 *
 * A Property that has no name yet is taken as the one that is meant ONLY on the exact spot:
 * there it is the Property the script has just placed. Next to the spot it is a neighbour that
 * has not been named yet — naming it would give every Property in that column the name of the
 * one before it — so around the spot only a panel that shows the wanted name is accepted.
 *
 * Resolves to { ok, method }: "coords", "spiral", "no-panel" (nothing opened), or a sentence
 * starting with "wrong-device" when only other Properties answered there.
 */
export async function openDeviceForConfigure(page, item, { takenNames = new Set() } = {}) {
  const label = item.name || item.label;
  const anchor = item.configureAt || item.placeAt || { x: 400, y: 400 };
  const { x: baseX, y: baseY } = anchor;
  const want = (label || "").toLowerCase();
  const seen = new Set(); // names of the other Properties that answered ("" for one without a name)

  // (openDeviceAt closes whatever is open before it clicks.)
  if (await openDeviceAt(page, baseX, baseY)) {
    await clickAllOptionsTab(page);
    // A Property panel has no "All Options" tab, so nothing above waits for one any more
    // (two 2 s timeouts used to pass here by accident). Give the panel a moment to draw
    // before its first read. An empty name is accepted below as "a fresh Property" — so
    // before believing an empty one, look again a few times.
    await page.waitForTimeout(350);
    let got = await readOpenedPanelName(page);
    for (let i = 0; i < 6 && !got; i += 1) {
      await page.waitForTimeout(50);
      got = await readOpenedPanelName(page);
    }
    if (!got || got === want || isPlaceholderName(got)) {
      cfgLog(`  open "${label}" via coords click (${baseX},${baseY}) panelName="${got || "(empty)"}"`);
      return { ok: true, method: "coords", click: { x: baseX, y: baseY } };
    }
    if (takenNames.has(got)) {
      log(`  Coords hit "${got}" (taken) — spiral search for "${label}"`);
    } else {
      log(`  Coords hit "${got}" not "${label}" — spiral search`);
    }
    seen.add(got);
    await dismissDevicePanel(page);
  }

  const vp = await getViewport(page);
  let baseXClamped = baseX;
  if (baseXClamped > vp.width * 0.52) baseXClamped = Math.round(vp.width * 0.38);

  let opens = 0;
  const MAX_OPENS = 14; // cap so a missing device fails fast instead of looping

  for (const { dx, dy } of spiralOffsets(40, 12)) {
    if (dx === 0 && dy === 0) continue; // coords already tried above
    const x = baseXClamped + dx;
    const y = baseY + dy;
    if (x < 40 || y < 60 || x > vp.width * 0.58 || y > vp.height - 60) continue;

    await dismissDevicePanel(page);
    await clickAt(page, x, y);
    await page.waitForTimeout(320);
    if (!(await isDevicePanelOpen(page))) continue;

    opens += 1;
    let got = await readOpenedPanelName(page);
    // "No name" now turns a panel away, so it is not taken from a panel that is still drawing.
    for (let i = 0; i < 6 && !got; i += 1) {
      await page.waitForTimeout(50);
      got = await readOpenedPanelName(page);
    }
    const unnamed = !got || isPlaceholderName(got);
    // Off the exact spot the wanted name decides. (Without a wanted name there is nothing to go by but "has none".)
    const isTarget = want ? got === want : unnamed;
    if (!isTarget) {
      seen.add(unnamed ? "" : got);
      await dismissDevicePanel(page);
      if (opens >= MAX_OPENS) break;
      continue;
    }

    await clickAllOptionsTab(page);
    cfgLog(`  open "${label}" via spiral click (${x},${y}) panelName="${got || "(empty)"}"`);
    return { ok: true, method: "spiral", click: { x, y } };
  }

  cfgLog(
    `  open "${label}" FAIL: no panel after spiral around (${baseXClamped},${baseY}); saw [${[...seen].map((n) => n || "(no name)").join(", ")}]`,
  );
  if (!seen.size) return { ok: false, method: "no-panel" };
  return { ok: false, method: otherPropertiesAnswer(label, { x: baseX, y: baseY }, [...seen]) };
}

/**
 * Why a Property could not be opened although Property panels did open there, in words.
 * `names`: the names those panels showed ("" for a Property without a name). Starts with
 * "wrong-device": the runner does not repeat such an action (the same panels would answer).
 */
export function otherPropertiesAnswer(label, at, names) {
  const named = names.filter(Boolean).map((n) => `"${n}"`);
  const shown = [...named, ...(names.some((n) => !n) ? [`${named.length ? "and " : ""}one that has no name yet`] : [])].join(", ");
  return `wrong-device: no Property called "${label}" opens at (${at.x},${at.y}) — the clicks there and close by open ${shown}. A Property without a name is only taken as "${label}" on the exact spot. Devices that stand close together answer each other's clicks: give them more room (a larger layout gap), or run without --ui — the direct driver finds a device by its name`;
}

// ---------------------------------------------------------------- is this the device that was meant?
/**
 * A device's panel does not say what kind of device it is — it only lists that device's
 * settings, each under a heading. So the kind is told from those headings: a Trigger's panel
 * shows "Trigger Delay", a Button's "Button Message". While an action for a known kind of
 * device runs, a panel whose headings are mostly NOT that kind's settings is another device
 * answering the click (two devices that overlap), and is not opened.
 */
let expected = null; // { name, labels: Set of lower-case setting names } | null
let mismatch = null; // { name, shows: [headings], at: { x, y } } of the last panel turned away

/** Say which kind of device the following clicks mean (null: any). `labels`: that device's setting names. */
export function expectDevice(name, labels) {
  expected = name && labels && labels.length ? { name, labels: new Set(labels.map(spelled)) } : null;
  mismatch = null;
}

/** The panel last turned away because it belonged to another kind of device, or null. */
export const wrongDevicePanel = () => mismatch;

const spelled = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

/** Does a panel with these headings belong to a device with these settings? Unknown (too little to go by) counts as yes. */
export function headingsFit(headings, labels) {
  const shown = [...new Set((headings || []).map(spelled).filter(Boolean))];
  if (shown.length < 2) return true;
  const known = shown.filter((h) => labels.has(h)).length;
  return known * 2 >= shown.length;
}

async function panelHeadings(page) {
  return page
    .evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll("h5")) {
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.height < 8 || r.left < innerWidth * 0.45) continue;
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (t && t.length < 80) out.push(t);
      }
      return out;
    })
    .catch(() => []);
}

/**
 * How long a click on the map is given to open a device's panel: the two pauses (120 ms after
 * the click, then 450 ms) that stood between the click and the one look at the page.
 */
const OPEN_WAIT_MS = 570;

/**
 * Click (x,y) — then 8 px below and above it — until a device panel opens there; click its
 * "All Options" tab; and, while an action for a known kind of device runs, turn a panel of
 * another kind away. Resolves to whether a panel is open.
 *
 * `anyDevice`: any device's panel counts (otherwise only a Property's). For those the page is
 * looked at until the panel is there, instead of once after 570 ms: a panel that opens at once
 * is used at once, and a click that opens nothing costs the same 570 ms as before. A Property
 * panel is still given the whole 570 ms before anything is read from it — what is read next
 * there (is its name empty?) must not come from a panel that is still being drawn.
 */
export async function openDeviceAt(page, x, y, { anyDevice = false } = {}) {
  await dismissDevicePanel(page);
  const vp = await getViewport(page);
  if (x > vp.width * 0.52) x = Math.round(vp.width * 0.38);

  const detect = anyDevice ? isAnyDevicePanelOpen : isDevicePanelOpen;
  for (const pt of [
    { x, y },
    { x, y: y + 8 },
    { x, y: y - 8 },
  ]) {
    let open = false;
    let tabDone = false;
    if (anyDevice) {
      await page.mouse.click(pt.x, pt.y);
      let seenAfter = 0;
      open = await waitUntil(
        page,
        async (elapsed) => {
          seenAfter = elapsed;
          return detect(page);
        },
        { timeout: OPEN_WAIT_MS, every: 75 },
      );
      if (open && !(await clickAllOptionsTab(page)) && seenAfter < OPEN_WAIT_MS) {
        // The panel was there early, but no "All Options" tab was found in it. Either it has none
        // (a Property), or it is not drawn completely yet. So this panel gets the time every
        // panel got before — the rest of the 570 ms — and the tab one more try, before anything
        // is read from it.
        await page.waitForTimeout(OPEN_WAIT_MS - seenAfter);
        await clickAllOptionsTab(page);
      }
      tabDone = true;
    } else {
      await clickAt(page, pt.x, pt.y);
      await page.waitForTimeout(450);
      open = await detect(page);
    }
    if (open) {
      if (!tabDone) await clickAllOptionsTab(page);
      if (expected) {
        const shows = await panelHeadings(page);
        if (!headingsFit(shows, expected.labels)) {
          mismatch = { name: expected.name, shows: shows.slice(0, 4), at: { x: pt.x, y: pt.y } };
          log(`  The panel that opened at (${pt.x},${pt.y}) shows ${shows.slice(0, 3).map((h) => `"${h}"`).join(", ")} — not a ${expected.name}'s settings: another device answers the click there`);
          await dismissDevicePanel(page);
          return false;
        }
      }
      return true;
    }
  }
  return false;
}

/**
 * Open the device an action means by clicking where it was placed.
 * Resolves to { ok, method }: "coords" (open), "no-panel" (nothing opened there) or
 * "wrong-device" (a Property with another name answered).
 */
export async function openDeviceForItem(page, item) {
  const label = item.name || item.label;

  // (openDeviceAt closes whatever is open before it clicks.)
  const anyDevice = item.type !== "property";
  const { x, y } = item.configureAt || item.placeAt || { x: 400, y: 400 };
  if (!(await openDeviceAt(page, x, y, { anyDevice }))) return { ok: false, method: "no-panel" };
  if (await panelIsTarget(page, label, item.type)) return { ok: true, method: "coords" };
  const panel = await readPropertyPanel(page);
  log(`  Coords (${x},${y}) opened "${panel.name || "?"}" not "${label}" - skipped`);
  await dismissDevicePanel(page);
  return { ok: false, method: "wrong-device" };
}

const typeMatches = (got, want) => new RegExp(`^${String(want).replace(/[/]/g, "\\/")}$`, "i").test(String(got || "").trim());

/**
 * Make the open Property's type `wantType`. Resolves to { ok, touched } — `touched`: its
 * dropdown was used (so the panel may be rebuilding the Default Value box for the new type).
 */
async function ensurePropertyType(page, wantType = "Number") {
  const panel = await getDevicePanel(page);
  if (!panel) {
    log("  WARN: device panel not found for type change");
    return { ok: false, touched: false };
  }

  let state = await readPropertyPanel(page);
  if (typeMatches(state.type, wantType)) return { ok: true, touched: false };

  log(`  Setting Property Type -> ${wantType}`);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await setLabeledSelect(page, panel, "Property Type", wantType);
    // (600 ms stood here.) Until the panel reads the new type — the whole time when it does not.
    await waitUntil(
      page,
      async () => {
        state = await readPropertyPanel(page);
        return typeMatches(state.type, wantType);
      },
      { timeout: 600 },
    );
    if (typeMatches(state.type, wantType)) return { ok: true, touched: true };
  }

  log(`  WARN: Property Type still "${state.type || "?"}" after retries (wanted ${wantType})`);
  return { ok: false, touched: true };
}

/**
 * Index, among the dropdowns (".ant-select") inside `root`, of the one that sits under the
 * heading (h5) whose whole text matches `headingSource` (a regex source, matched without
 * regard to capitals). -1 when there is none.
 *
 * Each row of a Property panel is a small box holding its heading and its control, so the
 * heading of a dropdown is the first h5 met while walking up from it. Runs inside the page
 * (sent there as source), so it must not use anything from outside itself.
 */
export function selectIndexUnderHeading(root, headingSource) {
  const heading = new RegExp(headingSource, "i");
  const all = [...root.querySelectorAll(".ant-select")];
  return all.findIndex((sel) => {
    for (let e = sel; e && e !== root; e = e.parentElement) {
      const h = e.querySelector && e.querySelector("h5");
      if (h) return heading.test((h.textContent || "").trim());
    }
    return false;
  });
}

async function selectIndexFor(panel, headingSource) {
  // Playwright sends the function itself into the page and calls it with (panel element, heading).
  return panel.evaluate(selectIndexUnderHeading, headingSource).catch(() => -1);
}

/**
 * Index (among the panel's .ant-select elements) of the one under the "Property Scope"
 * label. The old guess (2, or 3 when there are >= 4 selects) broke on live Gimkit, where
 * Text defaults and the transmit/broadcast rows are selects too.
 */
async function scopeSelectIndex(panel) {
  const idx = await selectIndexFor(panel, "^property scope$");
  if (idx >= 0) return idx;
  const n = await panel.locator(".ant-select").count();
  return n >= 4 ? 3 : PROP_SELECT.scope;
}
async function readScope(panel) {
  const idx = await scopeSelectIndex(panel);
  return ((await panel.locator(".ant-select").nth(idx).locator(".ant-select-selection-item").textContent({ timeout: FIELD_MS }).catch(() => "")) || "").trim();
}

/** Make the open Property's scope `wantScope`. Resolves to { ok, touched } — `touched`: its dropdown was used. */
async function ensurePropertyScope(page, wantScope = "global") {
  const panel = await getDevicePanel(page);
  if (!panel) return { ok: false, touched: false };
  if (typeMatches(await readScope(panel), wantScope)) return { ok: true, touched: false };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await setLabeledSelect(page, panel, "Property Scope", wantScope, await scopeSelectIndex(panel))) return { ok: true, touched: true };
    await page.waitForTimeout(400);
  }
  return { ok: false, touched: true };
}

/** Does the panel's current default match the requested one, honouring the property type? */
function defaultMatches(type, want, got) {
  if (/true\/false/i.test(type)) {
    const norm = (v) => (/^(true|yes|on|1)$/i.test(String(v).trim()) ? "true" : /^(false|no|off|0)$/i.test(String(v).trim()) ? "false" : String(v).trim().toLowerCase());
    return norm(want) === norm(got);
  }
  if (/text/i.test(type)) return String(want).trim() === String(got ?? "").trim();
  return valuesMatch(want, got);
}

/**
 * Is a freshly opened Property already exactly what was asked for?
 * `want` is { name, type, value, scope }; `shown` is what the panel shows.
 *
 * Only Number and Text properties can say yes: a True/False default lives in a dropdown
 * that this read does not cover, so those are always written.
 */
export function propertyAlreadySet(want, shown) {
  if (!shown || !shown.ok || /true\/false/i.test(String(want.type))) return false;
  return (
    sameName(want.name, shown.name) &&
    typeMatches(shown.type, want.type) &&
    defaultMatches(want.type, want.value, shown.value) &&
    typeMatches(shown.scope, want.scope)
  );
}

/**
 * Was a Property saved as asked? `read` is what the REOPENED panel shows, or null when the
 * device could not be opened again. Not being able to look proves nothing, so that is a
 * failure too — never a pass on the strength of what was typed a moment ago.
 */
export function propertyVerdict(want, read) {
  if (!read || !read.ok) {
    return {
      ok: false,
      reopened: false,
      detail: "verify-reopen-failed: the Property could not be opened again to check what Gimkit saved",
    };
  }
  const nameOk = sameName(want.name, read.name);
  const typeOk = typeMatches(read.type, want.type);
  const valOk = defaultMatches(want.type, want.value, read.value);
  const scopeOk = typeMatches(read.scope, want.scope);
  const wrong = [];
  if (!nameOk) wrong.push(`the name is "${read.name ?? ""}" (wanted "${want.name}")`);
  if (!typeOk) wrong.push(`the type is "${read.type ?? ""}" (wanted ${want.type})`);
  if (!valOk) wrong.push(`the default is "${read.value ?? ""}" (wanted ${JSON.stringify(want.value)})`);
  if (!scopeOk) wrong.push(`the scope is "${read.scope ?? ""}" (wanted ${want.scope})`);
  const flags = `name=${nameOk} val=${valOk} type=${typeOk} scope=${scopeOk}`;
  return {
    ok: wrong.length === 0,
    reopened: true,
    nameOk,
    typeOk,
    valOk,
    scopeOk,
    detail: wrong.length ? `${flags} — after reopening, ${wrong.join("; ")}` : flags,
  };
}

async function fillPropertyFields(page, name, defaultValue, { propertyType = "Number", scope = "global" } = {}) {
  cfgLog(`--- fillPropertyFields name="${name}" default=${defaultValue} type=${propertyType} scope=${scope} ---`);
  await clickAllOptionsTab(page);
  await page.waitForTimeout(350);

  let panel = await getDevicePanel(page);
  if (!panel) {
    cfgLog("FAIL: getDevicePanel returned null");
    cfgLogProbe("no-panel", await probeConfigureUi(page));
    log("  WARN: no device panel — is a device selected?");
    return { nameOk: false, valOk: false, typeOk: false, panel: { ok: false } };
  }

  const before = await readPropertyPanel(page);
  cfgLogPanel("before", before);

  // Already exactly as asked: a freshly opened panel shows what Gimkit has saved, so there
  // is nothing to write and nothing a second open could add.
  if (propertyAlreadySet({ name, type: propertyType, value: defaultValue, scope }, before)) {
    cfgLog("  already set exactly as asked — nothing to write");
    return { nameOk: true, valOk: true, typeOk: true, scopeOk: true, panel: before, unchanged: true };
  }

  // The pause lets the panel rebuild its Default Value box for a new type (no page test can
  // tell the old box from the new one). A type that was right already rebuilds nothing.
  if ((await ensurePropertyType(page, propertyType)).touched) await page.waitForTimeout(500);
  panel = await getDevicePanel(page, { silent: true });
  if (!panel) {
    cfgLog("FAIL: panel lost after type change");
    return { nameOk: false, valOk: false, typeOk: false, scopeOk: false, panel: { ok: false } };
  }

  const isBool = /true\/false/i.test(propertyType);
  if (!isBool) {
    const autoDefault = await waitForDefaultValueField(page);
    cfgLog(`  [Default Value] after ${propertyType} type GKC shows "${autoDefault || "0"}"`);
  }

  // Likewise: the pause follows a scope that was changed, not one that was only read.
  if ((await ensurePropertyScope(page, scope)).touched) await page.waitForTimeout(300);
  panel = await getDevicePanel(page, { silent: true });

  await fillLabeledInput(page, panel, "Property Name", name);
  await page.waitForTimeout(350);
  panel = await getDevicePanel(page, { silent: true });
  if (isBool) {
    await setBooleanDefault(page, panel, defaultValue);
    // Nothing is typed for a True/False default, so the keystroke + blur that makes Gimkit
    // save the filled name has to happen in the name box itself.
    await retypeLastNameCharacter(page, panel, name);
  } else await fillLabeledInput(page, panel, "Default Value", defaultValue);
  await page.waitForTimeout(350);

  const after = await readPropertyPanel(page);
  if (isBool) after.value = await readBooleanDefault(page, panel);
  cfgLogPanel("after", after);
  if (!after.type || !typeMatches(after.type, propertyType) || !after.name) {
    cfgLogProbe("after-fail", await probeConfigureUi(page));
  }

  return {
    nameOk: sameName(name, after.name),
    valOk: defaultMatches(propertyType, defaultValue, after.value),
    typeOk: typeMatches(after.type, propertyType),
    scopeOk: typeMatches(after.scope, scope),
    panel: after,
  };
}

/**
 * True/False properties show the default as a dropdown between Type and Scope. It is
 * found by its own "Default Value" heading, the same way the scope dropdown is — counting
 * dropdowns (the third of four) picks the wrong one when the panel shows extra dropdowns.
 * Only when no such heading is found does the old position guess apply.
 */
async function booleanDefaultSelect(panel) {
  const idx = await selectIndexFor(panel, "^default value$");
  if (idx >= 0) return panel.locator(".ant-select").nth(idx);
  const n = await panel.locator(".ant-select").count();
  if (n < 4) return null;
  return panel.locator(".ant-select").nth(2);
}
async function readBooleanDefault(page, panel) {
  const sel = await booleanDefaultSelect(panel);
  if (!sel) return "";
  return ((await sel.locator(".ant-select-selection-item").textContent({ timeout: FIELD_MS }).catch(() => "")) || "").trim();
}
async function setBooleanDefault(page, panel, value) {
  const want = /^(true|yes|on|1)$/i.test(String(value)) ? "true" : "false";
  const sel = await booleanDefaultSelect(panel);
  if (!sel) {
    cfgLog(`  [Default Value] FAIL: no True/False default dropdown found (no "Default Value" heading, fewer than 4 dropdowns)`);
    return false;
  }
  const current = await readBooleanDefault(page, panel);
  if (defaultMatches("True/False", want, current)) return true;
  await sel.locator(".ant-select-selector").click({ force: true, timeout: 3000 }).catch(() => {});
  const shows = async () => defaultMatches("True/False", want, await readBooleanDefault(page, panel));
  // (500 ms stood here, and 400 ms more inside pickDropdownOption: the first word is looked for that long.)
  let wait = 900;
  for (const opt of want === "true" ? ["True", "true", "Yes"] : ["False", "false", "No"]) {
    if (await pickDropdownOption(page, opt, { wait, picked: shows })) break;
    wait = 400;
  }
  // (300 ms stood here.) Until the dropdown's own box reads the choice.
  await waitUntil(page, shows, { timeout: 300 });
  const after = await readBooleanDefault(page, panel);
  const ok = defaultMatches("True/False", want, after);
  cfgLog(`  [Default Value] boolean want=${want} readBack="${after}" ok=${ok}`);
  return ok;
}

/**
 * Locate the channel field, which in Gimkit is an Ant-design combobox (".ant-select")
 * sitting directly under a section header:
 *   Button  → "When button pressed, transmit on"
 *   Trigger → "When receiving on channel"
 * The visible "Channel name…" is the ant-select placeholder (NOT an <input> placeholder),
 * which is why a plain-input search wrongly grabbed "Button Message". We find the header,
 * then take the nearest .ant-select (or input) just below it, and tag it.
 */
async function focusChannelInput(page, kind) {
  return page.evaluate(
    ({ minLeft, wantKind }) => {
      const headerRe = wantKind === "out" ? /transmit on/i : /receiving on|getting a signal/i;
      // section headers we must NOT target (avoid activate/deactivate rows for buttons)
      const avoidRe = wantKind === "out" ? /activate|deactivate|receiving/i : /deactivate|activate/i;

      const panels = [...document.querySelectorAll("div, aside, section")].filter((d) => {
        const r = d.getBoundingClientRect();
        return r.left > innerWidth * minLeft && r.width > 160 && r.width < 800 && r.height > 180;
      });
      panels.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return ra.width * ra.height - rb.width * rb.height;
      });
      const sb = panels[0];
      if (!sb) return { ok: false, reason: "no-sidebar" };

      // Find the section header element (short text).
      let header = null;
      for (const el of sb.querySelectorAll("div, span, p, label, h1, h2, h3, strong, b")) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!t || t.length > 70) continue;
        if (avoidRe.test(t)) continue;
        if (headerRe.test(t)) {
          // Gimkit keeps the other tabs (Featured / Availability / Channels) mounted but
          // hidden (0x0 rects). A hidden header has top=0, which made the search-options
          // box look "just below" it and swallowed the typed channel name.
          const hr = el.getBoundingClientRect();
          if (hr.width < 2 || hr.height < 2) continue;
          header = el;
          break;
        }
      }
      if (!header) return { ok: false, reason: "no-header" };
      const ht = header.getBoundingClientRect();

      // Nearest ant-select or wide input just below the header.
      const cands = [
        ...sb.querySelectorAll(
          ".ant-select, input:not([type='hidden']):not([type='checkbox']):not([type='radio'])",
        ),
      ];
      let best = null;
      let bestDy = Infinity;
      for (const c of cands) {
        const r = c.getBoundingClientRect();
        if (r.width < 60 || r.height < 10) continue;
        if (c.matches?.("input.ant-input-lg") || /search all options/i.test(c.getAttribute?.("placeholder") || "")) continue;
        const dy = r.top - ht.bottom;
        if (dy < -6 || dy > 220) continue; // must be right under this header
        if (dy < bestDy) {
          bestDy = dy;
          best = c;
        }
      }
      if (!best) return { ok: false, reason: "no-field-below-header" };

      const isSelect = best.classList.contains("ant-select") || !!best.querySelector?.(".ant-select");
      sb.querySelectorAll("[data-gkc-channel-field]").forEach((e) =>
        e.removeAttribute("data-gkc-channel-field"),
      );
      best.setAttribute("data-gkc-channel-field", "1");

      // Click point: for ant-select use the selector box; else the input.
      const clickEl = isSelect ? best.querySelector(".ant-select-selector") || best : best;
      const r = clickEl.getBoundingClientRect();
      return {
        ok: true,
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        isSelect,
        hx: ht.left + Math.min(ht.width, 120) / 2,
        hy: ht.top + ht.height / 2,
        header: (header.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40),
      };
    },
    { minLeft: SIDEBAR_MIN_LEFT, wantKind: kind },
  );
}

async function fillChannelField(page, channel, kind) {
  await showAllOptionsTab(page);

  // (250 ms stood here.) The channel box, with what it reads, until it stands at the same place
  // on two looks in a row. "Nothing to type" is not concluded early from an empty box.
  const focus = await locateSteady(
    page,
    async () => {
      const look = await focusChannelInput(page, kind);
      if (look.ok) look.current = await readChannelField(page);
      return look;
    },
    250,
    (look) => !(sameName(channel, look.current) && readsLikeEmpty(look.current)),
  );
  if (!focus.ok) {
    cfgLog(`  [channel ${kind}] FAIL: ${focus.reason}`);
    return { found: false, read: "", reason: focus.reason };
  }
  cfgLog(`  [channel ${kind}] header="${focus.header}" isSelect=${focus.isSelect}`);

  // Already this channel: a freshly opened device shows what Gimkit has saved, so there is
  // nothing to type. (Capitals count: "Go" and "go" are two different channels.)
  const current = focus.current;
  if (sameName(channel, current)) {
    cfgLog(`  [channel ${kind}] already "${current}" — nothing to type`);
    return { found: true, read: current, unchanged: true };
  }

  // Open the combobox and type the channel name (real keyboard).
  await page.mouse.click(focus.x, focus.y);
  await page.waitForTimeout(350);
  await page.keyboard.press("Control+A").catch(() => {});
  await page.waitForTimeout(50);
  await page.keyboard.press("Delete").catch(() => {});
  await page.keyboard.type(String(channel), { delay: 50 });

  // Live Gimkit (2026-12): the channel field is an ant AutoComplete that suggests
  // EXISTING channels containing the typed text. Enter/Tab commit the highlighted
  // suggestion (typing "t-c" can save "t-click"), and Escape while the dropdown is
  // open throws the typed text away. A real mouse click on the field's own header
  // closes the dropdown and commits exactly what was typed.
  await page.waitForTimeout(300);
  await page.mouse.click(focus.hx, focus.hy);
  await page.waitForTimeout(500);

  const readBack = await readChannelField(page);
  cfgLog(`  [channel ${kind}] committed "${channel}" readBack="${readBack}"`);
  return { found: true, read: readBack || "" };
}

/**
 * Reopen a device by coords and read back its saved channel (true persistence check).
 * Resolves to null when the device could not be opened again — which is not the same as
 * "it has no channel", and must never count as saved.
 *
 * `want` is the channel that was typed. A panel that has just opened shows what Gimkit has
 * stored, so the first look that reads exactly that channel settles it; any other answer is
 * only believed after the time the fixed pauses took (200 ms, and 150 ms before the read).
 */
async function reopenAndReadChannel(page, item, kind, want, { keepOpen = false } = {}) {
  // The caller has just closed the panel, and openDeviceAt checks that once more.
  const at = item.configureAt || item.placeAt || { x: 400, y: 400 };
  if (!(await openDeviceAt(page, at.x, at.y, { anyDevice: true }))) return null;
  await showAllOptionsTab(page);
  // Find and tag the channel box (this only looks; it does not click). When it cannot be
  // found again there is nothing to read, which is "could not check", not "empty".
  let v = null;
  await waitUntil(
    page,
    async () => {
      const focus = await focusChannelInput(page, kind);
      v = focus.ok ? await readChannelField(page) : null;
      return v !== null && sameName(want, v) && !readsLikeEmpty(v);
    },
    { timeout: 350 },
  );
  if (v === null) return null;
  // (keepOpen: the channel is saved and the panel is wanted by the next setting — see setDeviceOption.)
  if (keepOpen && sameName(want, v)) return v;
  await page.keyboard.press("Escape").catch(() => {}); // close any opened dropdown
  return v;
}

export { readPropertyPanel, clickAllOptionsTab, pickDropdownOption, tagGenericPanel, isAnyDevicePanelOpen, SIDEBAR_MIN_LEFT };

/** Read the channel text from the exact field we just targeted. */
async function readChannelField(page) {
  return page.evaluate(() => {
    const el = document.querySelector("[data-gkc-channel-field='1']");
    if (!el) return "";
    // Ant-select: value renders as a selection-item chip.
    const chip = el.querySelector?.(".ant-select-selection-item");
    if (chip) {
      const t = (chip.textContent || "").trim();
      if (t && !/channel name/i.test(t)) return t;
    }
    // Plain input case.
    if (el.tagName === "INPUT") {
      const v = (el.value || "").trim();
      if (v) return v;
    }
    const inner = el.querySelector?.("input");
    if (inner && inner.value) return inner.value.trim();
    return "";
  });
}

export async function configurePropertyDevice(
  page,
  item,
  defaultValue,
  { takenNames = new Set(), propertyType = "Number", scope = "global" } = {},
) {
  cfgLog(`========== Property "${item.name}" default=${defaultValue} type=${propertyType} scope=${scope} ==========`);
  const opened = await openDeviceForConfigure(page, item, { takenNames });
  if (!opened.ok) {
    cfgLogSummary(`FAIL Property "${item.name}" — open failed (${opened.method})`);
    return { ok: false, reason: opened.method };
  }
  cfgLog(`  open OK via ${opened.method}${opened.click ? ` @ (${opened.click.x},${opened.click.y})` : ""}`);

  const check = await fillPropertyFields(page, item.name, defaultValue, { propertyType, scope });
  await dismissDevicePanel(page);

  if (check.unchanged) {
    takenNames.add(item.name.toLowerCase());
    cfgLogSummary(`OK Property "${item.name}" ${propertyType}=${defaultValue} ${scope} (already set — nothing written)`);
    return { ok: true, reason: null, ...check };
  }

  // Verify by REOPENING the device — confirms the value actually persisted. When the reopen
  // fails there is nothing to confirm it with, so that counts as not saved (it used to pass
  // on what the panel showed right after typing, which is exactly what Gimkit may drop).
  const v = await reopenAndReadProperty(page, item, propertyType);
  await dismissDevicePanel(page);
  const verdict = propertyVerdict({ name: item.name, type: propertyType, value: defaultValue, scope }, v);
  const ok = verdict.ok;
  let detail = verdict.detail;
  if (verdict.reopened) cfgLog(`  VERIFY reopen: name="${v.name}" type="${v.type}" val="${v.value}" scope="${v.scope}" -> ${ok}`);
  else cfgLog("  VERIFY reopen: FAIL — could not open the Property again, so nothing confirms it was saved");

  if (ok) {
    takenNames.add(item.name.toLowerCase());
    cfgLogSummary(`OK Property "${item.name}" ${propertyType}=${defaultValue} ${scope}`);
  } else {
    // Negative defaults are the classic Gimkit gotcha: the field accepts "-80" but some
    // editor builds store 0 or strip the sign. Report the fix Gimkit users rely on.
    const readBack = v && v.ok ? v.value : check.panel?.value;
    if (typeof defaultValue === "number" && defaultValue < 0 && !defaultMatches(propertyType, defaultValue, readBack)) {
      detail += ` — negative default did not persist (read "${readBack ?? ""}"). Workaround: keep the default 0 and set it at game start: place a Lifecycle (event "Game Start") transmitting "init", a trigger receiving "init" with blocks "Init" { property ${item.name} = ${defaultValue} }`;
    }
    cfgLogSummary(`FAIL Property "${item.name}" — ${detail}`);
  }
  return { ok, reason: ok ? null : detail, ...check };
}

/** Reopen device by coords and read its property panel (true persistence check). */
async function reopenAndReadProperty(page, item, propertyType = "Number") {
  // The caller has just closed the panel, and openDeviceAt checks that once more.
  const at = item.configureAt || item.placeAt || { x: 400, y: 400 };
  if (!(await openDeviceAt(page, at.x, at.y))) return null;
  await page.waitForTimeout(200);
  let fields = await readPanelFields(page);
  // An empty name here fails the action, so do not take it from a panel that is still
  // drawing: look again a few times (nothing else waits before this read any more).
  for (let i = 0; i < 6 && (!fields.ok || !fields.name); i += 1) {
    await page.waitForTimeout(50);
    fields = await readPanelFields(page);
  }
  if (fields.ok && /true\/false/i.test(propertyType)) {
    const panel = await getDevicePanel(page, { silent: true });
    if (panel) {
      fields.value = await readBooleanDefault(page, panel);
      fields.scope = await readScope(panel);
    }
  }
  return fields;
}

/** Find the right-hand sidebar of a non-Property device (Text, Button, ...). Tags it. */
async function tagGenericPanel(page) {
  return page.evaluate((minLeft) => {
    document.querySelectorAll("[data-gkc-generic-panel]").forEach((e) => e.removeAttribute("data-gkc-generic-panel"));
    let best = null;
    let bestArea = Infinity;
    for (const el of document.querySelectorAll("div, aside, section")) {
      const r = el.getBoundingClientRect();
      if (r.left < innerWidth * minLeft || r.width < 160 || r.width > 800 || r.height < 180) continue;
      if (!el.querySelector("input:not([type='hidden']):not([type='checkbox']), textarea")) continue;
      const area = r.width * r.height;
      if (area < bestArea) {
        bestArea = area;
        best = el;
      }
    }
    if (!best) return false;
    best.setAttribute("data-gkc-generic-panel", "1");
    return true;
  }, SIDEBAR_MIN_LEFT);
}

/** Locate the Text device's content field inside the tagged generic panel and tag it. */
async function tagTextContentField(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-gkc-generic-panel='1']");
    if (!root) return { ok: false, reason: "no-panel" };
    root.querySelectorAll("[data-gkc-text-field]").forEach((e) => e.removeAttribute("data-gkc-text-field"));
    const fields = [...root.querySelectorAll("textarea, input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='color']):not([type='range'])")].filter((f) => {
      const r = f.getBoundingClientRect();
      return r.width > 60 && r.height > 10;
    });
    if (!fields.length) return { ok: false, reason: "no-text-field" };
    const labelOf = (f) => {
      let ctx = "";
      let p = f.parentElement;
      for (let d = 0; p && d < 6; d += 1) {
        ctx += " " + (p.innerText || "").slice(0, 120);
        p = p.parentElement;
      }
      return ctx;
    };
    const scored = fields.map((f) => ({
      f,
      score: (f.tagName === "TEXTAREA" ? 3 : 0) + (/\btext\b|content|message|label/i.test(labelOf(f)) ? 2 : 0) - (/font|size|color|rotation|opacity/i.test(labelOf(f).slice(0, 60)) ? 2 : 0),
    }));
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0].f;
    best.setAttribute("data-gkc-text-field", "1");
    const r = best.getBoundingClientRect();
    return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2, tag: best.tagName, value: best.value ?? "" };
  });
}

/**
 * Set a Text device's content with REAL typing (synthetic .value writes do not
 * persist in Gimkit), then reopen the device and read the field back.
 */
export async function configureTextLabel(page, item, label, { keepOpen = false } = {}) {
  const want = String(label);
  let read = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const opened = await openDeviceForItem(page, item);
    if (!opened.ok) return { ok: false, reason: `open-failed:${opened.method}` };
    await showAllOptionsTab(page);
    // (300 ms stood here.) The text box, until it stands at the same place on two looks in a row.
    // "Nothing to type" is not concluded early from an empty box.
    const field = await locateSteady(
      page,
      async () => ((await tagGenericPanel(page)) ? tagTextContentField(page) : { ok: false, reason: "no-text-panel" }),
      300,
      (look) => !(look.value.trim() === want.trim() && readsLikeEmpty(look.value)),
    );
    if (!field.ok) {
      await dismissDevicePanel(page);
      return { ok: false, reason: field.reason };
    }
    // Already this text: a freshly opened device shows what Gimkit has saved, so there is
    // nothing to type and nothing a second open could add.
    if (field.value.trim() === want.trim()) {
      if (!keepOpen) await dismissDevicePanel(page);
      cfgLog(`  [text] already "${want}" — nothing to type`);
      return { ok: true, read: field.value, unchanged: true, ...(keepOpen ? { open: true } : {}) };
    }
    await page.mouse.click(field.x, field.y);
    await page.waitForTimeout(150);
    await page.keyboard.press("Control+A").catch(() => {});
    await page.keyboard.press("Delete").catch(() => {});
    await page.waitForTimeout(80);
    await page.keyboard.type(want, { delay: 30 });
    await page.waitForTimeout(150);
    await page.keyboard.press("Tab").catch(() => {});
    await page.waitForTimeout(300);
    await dismissDevicePanel(page);

    // Reopen → read back. `read` stays null when the device could not be reopened or its
    // text box not found again: that proves nothing, so it never counts as saved.
    const at = item.configureAt || item.placeAt || { x: 400, y: 400 };
    read = null;
    if (await openDeviceAt(page, at.x, at.y, { anyDevice: true })) {
      // (200 ms stood here.) Read until the box shows the text that was typed — what a panel that
      // has just opened shows is what Gimkit stored. Any other answer only after the whole time.
      await waitUntil(
        page,
        async () => {
          read = null;
          if (await tagGenericPanel(page)) {
            const again = await tagTextContentField(page);
            if (again.ok) read = again.value;
          }
          return read !== null && read.trim() === want.trim() && !readsLikeEmpty(read);
        },
        { timeout: 200 },
      );
    }
    // Saved, and the panel it was read from is wanted by the next setting: it stays open (see setDeviceOption).
    const handOn = keepOpen && read !== null && read.trim() === want.trim();
    if (!handOn) await dismissDevicePanel(page);
    cfgLog(`  [text] want="${want}" readBack=${read === null ? "(could not reopen)" : `"${read}"`} attempt=${attempt}`);
    if (read !== null && read.trim() === want.trim()) return { ok: true, read, ...(handOn ? { open: true } : {}) };
  }
  return { ok: false, reason: textFailure(want, read) };
}

/** Why a Text's content counts as not saved, in words (short code first). */
export function textFailure(want, read) {
  if (read === null || read === undefined) return "text-not-persisted: the Text could not be opened again to check what Gimkit saved";
  return `text-not-persisted: after reopening, the Text shows "${read}" (wanted "${want}")`;
}

export async function configureButtonChannel(page, item, channelOut, { keepOpen = false } = {}) {
  const opened = await openDeviceForItem(page, item);
  if (!opened.ok) return { ok: false, reason: opened.method };
  return setAndVerifyChannel(page, item, channelOut, "out", { keepOpen });
}

export async function configureTriggerChannel(page, item, channelIn, { keepOpen = false } = {}) {
  const opened = await openDeviceForItem(page, item);
  if (!opened.ok) return { ok: false, reason: opened.method };
  return setAndVerifyChannel(page, item, channelIn, "in", { keepOpen });
}

/**
 * Why a channel counts as not saved, in words. `saved` is what the reopened device shows,
 * or null when it could not be opened again. Keeps the short code first (logs look for it).
 */
export function channelFailure(channel, saved) {
  if (saved === null || saved === undefined) return "channel-not-persisted: the device (or its channel box) could not be found again to check what Gimkit saved";
  return `channel-not-persisted: after reopening, the channel is "${saved}" (wanted "${channel}" — capitals count)`;
}

/**
 * Set channel, then reopen the device to confirm it PERSISTED; retry once if not.
 * (A channel the freshly opened device already shows is accepted without typing or reopening.)
 *
 * `keepOpen`: options of the same device follow. When this ends at a freshly opened panel that
 * nothing was written into (the re-check passed, or the channel was there already), that panel
 * is left open for them and the answer says so: { …, open: true } — see setDeviceOption.
 */
async function setAndVerifyChannel(page, item, channel, kind, { keepOpen = false } = {}) {
  let saved = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const filled = await fillChannelField(page, channel, kind);
    if (filled.unchanged && keepOpen) return { ok: true, channel, read: filled.read, unchanged: true, open: true };
    await dismissDevicePanel(page);
    if (filled.unchanged) return { ok: true, channel, read: filled.read, unchanged: true };
    saved = await reopenAndReadChannel(page, item, kind, channel, { keepOpen });
    // The whole name must be the same, capitals included; a failed reopen (null) is not a pass.
    const ok = saved !== null && sameName(channel, saved);
    const handOn = ok && keepOpen;
    if (!handOn) await dismissDevicePanel(page);
    cfgLog(`  [channel ${kind}] VERIFY reopen "${item.name}" saved=${saved === null ? "(could not reopen)" : `"${saved}"`} -> ${ok}`);
    if (ok) return { ok: true, channel, read: saved, ...(handOn ? { open: true } : {}) };
    if (attempt < 2) {
      cfgLog(`  [channel ${kind}] not persisted — retrying once`);
      await openDeviceForItem(page, item);
    }
  }
  return { ok: false, channel, reason: channelFailure(channel, saved) };
}
