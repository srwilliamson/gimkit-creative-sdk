/**
 * Generic device options: find a sidebar label ("Trigger Delay", "Visible In-Game",
 * "Button Message", ...) and drive the control right below it — ant-select, switch,
 * checkbox, input or textarea — with real keyboard/mouse events, then reopen the
 * device and read the value back. (A value the freshly opened device already shows is
 * accepted as it is: nothing is written and nothing reopened.) Labels are matched
 * case-insensitively by regex so the same code serves the dedicated `hidden` / `delay N`
 * syntax and the escape hatch `option "Device" "Label" = value`.
 */
import { dismissDevicePanel, waitUntil } from "./editor-actions.mjs";
import { cfgLog } from "./configure-log.mjs";
import { openDeviceForItem, openDeviceAt, showAllOptionsTab, locateSteady, readsLikeEmpty, pickDropdownOption, isAnyDevicePanelOpen, SIDEBAR_MIN_LEFT } from "./device-editor.mjs";

const TRUE_WORDS = ["Yes", "True", "On", "Enabled", "Show", "Visible"];
const FALSE_WORDS = ["No", "False", "Off", "Disabled", "Hide", "Hidden"];

/**
 * In-page: locate the label and the nearest control below/beside it; tag the control.
 * Returns geometry + the control kind + current value, or { ok:false, reason, labels }.
 */
async function locateOptionField(page, labelPattern) {
  return page.evaluate(
    ({ minLeft, pattern }) => {
      const re = new RegExp(pattern, "i");
      const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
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

      const labels = [];
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
      const selector = ".ant-select, .ant-switch, button[role='switch'], .ant-checkbox, input[type='checkbox'], .ant-radio-group, .ant-segmented, input:not([type='hidden']):not([type='color']):not([type='range']), textarea";
      // Live Gimkit (2026-12-07): each option is a card whose label is an <h5>, and the
      // other tabs (Featured / Configuration / …) stay mounted as hidden 0x0 copies.
      // Prefer a visible <h5> whose text matches; its card holds exactly one control.
      let header = null;
      let best = null;
      const h5s = [...sb.querySelectorAll("h5")].filter(visible);
      for (const h of h5s) {
        const t = norm(h.textContent);
        if (labels.length < 60 && !labels.includes(t)) labels.push(t);
      }
      const exact = h5s.find((h) => re.test(norm(h.textContent)) && new RegExp("^(?:" + pattern + ")$", "i").test(norm(h.textContent)));
      header = exact || h5s.find((h) => re.test(norm(h.textContent))) || null;
      if (header) {
        for (let e = header.parentElement; e && e !== sb; e = e.parentElement) {
          if (e.querySelectorAll("h5").length > 1) break; // walked past this option's card
          const c = [...e.querySelectorAll(selector)].find(visible);
          if (c) { best = c; break; }
        }
      }
      if (!header) {
        for (const el of sb.querySelectorAll("div, span, p, label, h1, h2, h3, h4, strong, b")) {
          const t = norm(el.textContent);
          if (!t || t.length > 80) continue;
          if (el.children.length > 2) continue;
          if (!visible(el)) continue;
          if (labels.length < 60 && !labels.includes(t)) labels.push(t);
          if (!header && re.test(t)) header = el;
        }
      }
      if (!header) return { ok: false, reason: "label-not-found", labels };
      const ht = header.getBoundingClientRect();

      let bestScore = Infinity;
      if (!best) for (const c of sb.querySelectorAll(selector)) {
        if (header.contains(c)) continue;
        if (!visible(c)) continue;
        const r = c.getBoundingClientRect();
        if (r.width < 14 || r.height < 10) continue;
        if (/search all options/i.test(c.getAttribute?.("placeholder") || "")) continue;
        const dy = r.top - ht.bottom;
        const sameRow = r.top < ht.bottom && r.bottom > ht.top;
        const score = sameRow ? Math.abs(r.left - ht.right) / 10 : dy;
        if (!sameRow && (dy < -6 || dy > 160)) continue;
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      if (!best) return { ok: false, reason: "no-control-below-label", labels };

      sb.querySelectorAll("[data-gkc-option-field]").forEach((e) => e.removeAttribute("data-gkc-option-field"));
      best.setAttribute("data-gkc-option-field", "1");

      if (best.tagName === "INPUT" && best.closest && best.closest(".ant-select")) best = best.closest(".ant-select");
      let kind = "input";
      let current = "";
      if (best.classList.contains("ant-select-auto-complete")) {
        // Free-text field with suggestions (Button Message, channel names, Text defaults):
        // the value lives in the inner <input>, not in a selection chip.
        kind = "autocomplete";
        const inner = best.querySelector("input");
        current = inner ? inner.value : "";
      } else if (best.classList.contains("ant-select") || best.querySelector?.(".ant-select")) {
        kind = "select";
        current = norm(best.querySelector(".ant-select-selection-item")?.textContent || "");
      } else if (best.classList.contains("ant-switch") || best.getAttribute("role") === "switch") {
        kind = "switch";
        current = best.classList.contains("ant-switch-checked") || best.getAttribute("aria-checked") === "true" ? "true" : "false";
      } else if (best.classList.contains("ant-checkbox") || (best.tagName === "INPUT" && best.type === "checkbox")) {
        kind = "checkbox";
        const inp = best.tagName === "INPUT" ? best : best.querySelector("input");
        current = inp && inp.checked ? "true" : "false";
      } else if (best.classList.contains("ant-radio-group") || best.classList.contains("ant-segmented")) {
        kind = "radio";
        current = norm(best.querySelector(".ant-radio-button-wrapper-checked, .ant-radio-wrapper-checked, .ant-segmented-item-selected")?.textContent || "");
      } else if (best.tagName === "TEXTAREA") {
        kind = "textarea";
        current = best.value ?? "";
      } else {
        current = best.value ?? "";
      }
      const clickEl = kind === "select" || kind === "autocomplete" ? best.querySelector(".ant-select-selector") || best : best;
      const r = clickEl.getBoundingClientRect();
      return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2, hx: ht.left + Math.min(ht.width, 100) / 2, hy: ht.top + ht.height / 2, kind, current, label: norm(header.textContent).slice(0, 60) };
    },
    { minLeft: SIDEBAR_MIN_LEFT, pattern: labelPattern },
  );
}

function wantWords(value) {
  if (value === true) return TRUE_WORDS;
  if (value === false) return FALSE_WORDS;
  return [String(value)];
}

/**
 * Compare a read-back value with the requested one, the forgiving way a dropdown is
 * matched: booleans accept Yes/No etc., numbers compare as numbers, words ignore capitals.
 */
export function optionValueMatches(want, got) {
  const g = String(got ?? "").trim().toLowerCase();
  if (want === true) return TRUE_WORDS.some((w) => w.toLowerCase() === g) || g === "true" || g === "1";
  if (want === false) return FALSE_WORDS.some((w) => w.toLowerCase() === g) || g === "false" || g === "0";
  // An empty box is not the number 0 (Number("") is 0, which made "nothing read" pass as 0).
  if (typeof want === "number") return g !== "" && Number(g) === want;
  return String(want).trim().toLowerCase() === g;
}

/** Controls where the value is one of a fixed list of choices (matched without regard to capitals). */
const CHOICE_KINDS = new Set(["select", "radio", "switch", "checkbox"]);
const ON_WORD = /^(yes|true|on|1)$/i;
const OFF_WORD = /^(no|false|off|0)$/i;

/**
 * Does a control of this `kind` show the wanted value?
 *
 * Choices (dropdown, radio, switch, checkbox) are matched the forgiving way they are
 * picked. Typed text (input, textarea, autocomplete — channels, messages, names) must be
 * exactly the same, capitals included: Gimkit stores text exactly as written and treats
 * "Go" and "go" as two different channels. Numbers always compare as numbers.
 */
export function optionShows(want, shown, kind = "input") {
  if (kind === "switch" || kind === "checkbox") {
    // A switch reads back as "true" / "false"; accept the same on/off words it is driven with.
    const w = String(want).trim();
    const s = String(shown ?? "").trim().toLowerCase();
    if ((ON_WORD.test(w) || OFF_WORD.test(w)) && (s === "true" || s === "false")) return ON_WORD.test(w) === (s === "true");
  }
  if (typeof want === "boolean" || typeof want === "number" || CHOICE_KINDS.has(kind)) return optionValueMatches(want, shown);
  return String(want).trim() === String(shown ?? "").trim();
}

async function pickRadioOption(page, words) {
  return page.evaluate((ws) => {
    const root = document.querySelector("[data-gkc-option-field='1']");
    if (!root) return false;
    const items = [...root.querySelectorAll("label, .ant-segmented-item, [role='radio']")];
    for (const w of ws) {
      const hit = items.find((i) => (i.textContent || "").trim().toLowerCase() === w.toLowerCase());
      if (hit) {
        const r = hit.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return false;
  }, words);
}

/** What the tagged control (the one locateOptionField found last) shows right now. */
async function readTaggedOption(page) {
  return page.evaluate(() => {
    const el = document.querySelector("[data-gkc-option-field='1']");
    if (!el) return "";
    if (el.classList.contains("ant-select-auto-complete")) return (el.querySelector("input")?.value || "").trim();
    const chip = el.querySelector?.(".ant-select-selection-item");
    if (chip) return (chip.textContent || "").trim();
    if (el.classList.contains("ant-switch") || el.getAttribute("role") === "switch") return el.classList.contains("ant-switch-checked") || el.getAttribute("aria-checked") === "true" ? "true" : "false";
    const cb = el.tagName === "INPUT" && el.type === "checkbox" ? el : el.querySelector?.("input[type='checkbox']");
    if (cb) return cb.checked ? "true" : "false";
    const checked = el.querySelector?.(".ant-radio-button-wrapper-checked, .ant-radio-wrapper-checked, .ant-segmented-item-selected");
    if (checked) return (checked.textContent || "").trim();
    return (el.value ?? "").toString().trim();
  });
}

/** Drive the tagged control to `value`. Returns the value read straight after. */
async function driveOptionField(page, field, value) {
  const words = wantWords(value);
  if (field.kind === "select") {
    if (words.some((w) => w.toLowerCase() === String(field.current).toLowerCase())) return field.current;
    await page.mouse.click(field.x, field.y);
    // Does the dropdown's own box read one of the wanted words?
    const shows = async () => {
      const now = String(await readTaggedOption(page)).toLowerCase();
      return words.some((w) => w.toLowerCase() === now);
    };
    // (450 ms stood here, and 400 ms more inside pickDropdownOption: the first word is looked for that long.)
    let wait = 850;
    let picked = false;
    for (const w of words) {
      if (await pickDropdownOption(page, w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), { wait, picked: shows })) {
        picked = true;
        break;
      }
      wait = 400;
    }
    if (!picked) {
      // Searchable select: type the value and confirm.
      await page.keyboard.type(String(words[0]), { delay: 40 });
      await page.waitForTimeout(300);
      await page.keyboard.press("Enter").catch(() => {});
    }
    // (300 ms stood here.) Until the box reads the choice — the whole time when it does not.
    await waitUntil(page, shows, { timeout: 300 });
    await page.keyboard.press("Escape").catch(() => {});
  } else if (field.kind === "autocomplete") {
    if (String(field.current).trim() !== String(value).trim()) {
      await page.mouse.click(field.x, field.y);
      await page.waitForTimeout(150);
      await page.keyboard.press("Control+A").catch(() => {});
      await page.keyboard.press("Delete").catch(() => {});
      await page.keyboard.type(String(value), { delay: 30 });
      await page.waitForTimeout(250);
      // Enter/Tab would commit a highlighted suggestion; a click on the label commits the text.
      await page.mouse.click(field.hx, field.hy);
      await page.waitForTimeout(350);
    }
  } else if (field.kind === "switch" || field.kind === "checkbox") {
    const wantOn = value === true || ON_WORD.test(String(value).trim());
    const isOn = field.current === "true";
    if (wantOn !== isOn) {
      await page.mouse.click(field.x, field.y);
      await page.waitForTimeout(300);
    }
  } else if (field.kind === "radio") {
    const pt = await pickRadioOption(page, words);
    if (pt) {
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(300);
    }
  } else {
    if (String(field.current).trim() !== String(value).trim()) {
      await page.mouse.click(field.x, field.y);
      await page.waitForTimeout(150);
      await page.keyboard.press("Control+A").catch(() => {});
      await page.keyboard.press("Delete").catch(() => {});
      await page.waitForTimeout(60);
      await page.keyboard.type(String(value), { delay: 30 });
      await page.waitForTimeout(120);
      await page.keyboard.press("Tab").catch(() => {}); // real blur = Gimkit saves
      await page.waitForTimeout(300);
    }
  }
  return readTaggedOption(page);
}

/**
 * Set one option on the device at item.configureAt. `labelPattern` is a regex source
 * (case-insensitive). Reopens the device to verify persistence. Never throws.
 *
 * Several settings of one device follow each other (a channel and its options, an
 * options { … } command). Each used to close the panel after its re-check, and the next
 * opened the same device again. The panel a re-check has just read from is a freshly opened
 * one that nothing was written into — exactly what the next setting would open — so it can
 * be handed on:
 *   panelOpen  the device's panel is open and untouched since it was opened (the step before
 *              left it so): the first try works in it instead of closing and reopening
 *   keepOpen   when this setting ends at such a panel (its re-check passed, or the value was
 *              there already), leave it open and say so: { …, open: true }
 * Every value is still written in a panel session of its own, closed after it, and read
 * back from a panel opened afresh.
 */
export async function setDeviceOption(page, item, { label, labelPattern, value }, { panelOpen = false, keepOpen = false } = {}) {
  const pattern = labelPattern || String(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  cfgLog(`========== Option "${item.name}" [${label || pattern}] = ${JSON.stringify(value)} ==========`);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    // (Is the panel that was handed on really still there? If not: open the device, as always.)
    const handedOn = attempt === 1 && panelOpen && (await isAnyDevicePanelOpen(page));
    if (!handedOn) {
      const opened = await openDeviceForItem(page, item);
      if (!opened.ok) return { ok: false, reason: `open-failed:${opened.method}` };
    }
    await showAllOptionsTab(page);
    // (300 ms stood here.) The option's control, until it stands at the same place on two looks
    // in a row. "Already as wanted" is not concluded early from an empty box or a switch that is off.
    const field = await locateSteady(
      page,
      () => locateOptionField(page, pattern),
      300,
      (look) => !(optionShows(value, look.current, look.kind) && readsLikeEmpty(look.current)),
    );
    if (!field.ok) {
      await dismissDevicePanel(page);
      return { ok: false, reason: field.reason, labels: field.labels };
    }
    cfgLog(`  [option] label="${field.label}" kind=${field.kind} current="${field.current}"`);
    // Already as wanted: what a freshly opened device shows is what Gimkit has saved, so
    // there is nothing to write and nothing a second open could add.
    if (optionShows(value, field.current, field.kind)) {
      if (!keepOpen) await dismissDevicePanel(page);
      cfgLog(`  [option] already ${JSON.stringify(value)} — nothing to write`);
      return { ok: true, read: field.current, label: field.label, kind: field.kind, unchanged: true, ...(keepOpen ? { open: true } : {}) };
    }
    const immediate = await driveOptionField(page, field, value);
    await dismissDevicePanel(page);

    // Reopen and read back. `read` stays null when the device could not be reopened or the
    // option not found again: that proves nothing, so it never counts as saved (an empty
    // read used to pass for a wanted 0 or "").
    const at = item.configureAt || item.placeAt || { x: 400, y: 400 };
    let read = null;
    let kind = field.kind;
    if (await openDeviceAt(page, at.x, at.y, { anyDevice: true })) {
      await showAllOptionsTab(page);
      // (250 ms stood here.) Read until the control shows the wanted value — what a panel that has
      // just opened shows is what Gimkit stored. Any other answer only after the whole time.
      await waitUntil(
        page,
        async () => {
          const again = await locateOptionField(page, pattern);
          read = again.ok ? again.current : null;
          if (again.ok) kind = again.kind;
          return read !== null && optionShows(value, read, kind) && !readsLikeEmpty(read);
        },
        { timeout: 250 },
      );
    }
    const ok = read !== null && optionShows(value, read, kind);
    // Saved, and the panel it was read from is wanted by the next setting: it stays open.
    const handOn = ok && keepOpen;
    if (!handOn) await dismissDevicePanel(page);
    cfgLog(`  [option] want=${JSON.stringify(value)} immediate="${immediate}" readBack=${read === null ? "(could not reopen)" : `"${read}"`} ok=${ok} attempt=${attempt}`);
    if (ok) return { ok: true, read, label: field.label, kind: field.kind, ...(handOn ? { open: true } : {}) };
    if (attempt === 2) return { ok: false, reason: optionFailure(value, read), read: read ?? "", label: field.label, kind: field.kind };
  }
  return { ok: false, reason: "option-not-persisted" };
}

/** Why an option counts as not saved, in words. Keeps the short code first (logs and retries look for it). */
export function optionFailure(want, read) {
  if (read === null) return "option-not-persisted: the device could not be opened again to check what Gimkit saved";
  return `option-not-persisted: after reopening it shows "${read}" (wanted ${JSON.stringify(want)})`;
}

/** Read all short labels of the open device panel (for `gkc probe`). */
export async function readPanelLabels(page) {
  return page.evaluate((minLeft) => {
    const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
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
    if (!sb) return [];
    const out = [];
    for (const el of sb.querySelectorAll("div, span, p, label, h1, h2, h3, h4, strong, b")) {
      const t = norm(el.textContent);
      if (!t || t.length > 80 || el.children.length > 2) continue;
      if (!out.includes(t)) out.push(t);
    }
    return out;
  }, SIDEBAR_MIN_LEFT);
}
