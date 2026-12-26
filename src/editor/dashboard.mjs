/**
 * The Gimkit Creative dashboard (gimkit.com/creative): the list under "My Maps".
 *
 * A map is opened for editing by clicking its row; Gimkit then starts an editing
 * server and moves to /host?id=<session>. That address is good for that session only:
 * once Gimkit closes the server (after a few hours) it answers "this link is invalid",
 * and the map has to be opened from the dashboard again. So a map is named, here, by
 * the name it has on the dashboard.
 */
import { CONFIG, log } from "./config.mjs";

const DASHBOARD_RE = /^https?:\/\/([a-z0-9-]+\.)*gimkit\.com\/creative\/?(\?.*)?$/i;

/** Runs in the page: the rows of "My Maps" (a name and a "…" menu each). */
const FIND_ROWS = `(() => {
  const leaves = [...document.querySelectorAll("body *")].filter((el) => el.children.length === 0);
  const head = leaves.find((el) => /^my maps$/i.test((el.textContent || "").trim()));
  if (!head) return null;
  const isRow = (el) => el.children.length === 2 && el.children[0].children.length === 0 && (el.children[0].textContent || "").trim() !== "" && !!el.children[1].querySelector("button");
  let box = head.parentElement;
  let rows = [];
  for (let i = 0; i < 8 && box; i += 1, box = box.parentElement) {
    rows = [...box.querySelectorAll("*")].filter(isRow);
    if (rows.length) break;
  }
  const slots = leaves.find((el) => /^\\d+\\s*\\/\\s*\\d+ slots used$/i.test((el.textContent || "").trim()));
  return { rows, slots: slots ? slots.textContent.trim() : null };
})()`;

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** An error that is the person's to correct (a wrong map name), so callers can say it plainly. */
const mistake = (message) => Object.assign(new Error(message), { userMistake: true });

/** Go to the dashboard (unless already there) and wait for the map list. */
export async function gotoDashboard(page, { timeoutMs = 45000 } = {}) {
  if (!DASHBOARD_RE.test(page.url() || "")) {
    await page.goto(CONFIG.creativeUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
  }
  await page.waitForFunction(() => /my maps/i.test(document.body?.innerText || ""), null, { timeout: timeoutMs });
  // The rows arrive a moment after the heading.
  await page.waitForFunction(`(() => { const r = ${FIND_ROWS}; return !!r && (r.rows.length > 0 || /^0\\s*\\//.test(r.slots || "")); })()`, null, { timeout: 15000 }).catch(() => {});
}

/** The names under "My Maps", top to bottom, and the "N/M slots used" line. Opens the dashboard if needed. */
export async function listDashboardMaps(page) {
  await gotoDashboard(page);
  const found = await page.evaluate(`(() => { const r = ${FIND_ROWS}; return r ? { names: r.rows.map((el) => el.children[0].textContent), slots: r.slots } : null; })()`);
  if (!found) throw new Error('The Creative dashboard did not show a "My Maps" list — is this Chrome signed in to Gimkit?');
  return { names: found.names.map(clean), slots: found.slots };
}

/**
 * Open the map with this name (as written on the dashboard; capitals and spacing do not
 * matter) for editing. Resolves with the editor's address. Throws when no map, or more
 * than one, has the name.
 */
export async function openMapByName(page, name, { timeoutMs = 90000 } = {}) {
  const { names } = await listDashboardMaps(page);
  const want = clean(name).toLowerCase();
  const hits = names.map((n, i) => ({ n, i })).filter((x) => x.n.toLowerCase() === want);
  if (!hits.length) {
    const near = names.filter((n) => n.toLowerCase().includes(want) || want.includes(n.toLowerCase()));
    throw mistake(`No map named "${name}" under My Maps${near.length ? ` — did you mean ${near.map((n) => `"${n}"`).join(", ")}?` : ""} (maps there: ${names.map((n) => `"${n}"`).join(", ") || "none"})`);
  }
  if (hits.length > 1) throw mistake(`${hits.length} maps are named "${hits[0].n}" — rename one on the dashboard, or open the map yourself in the Chrome window`);
  // Click the name itself (the left part of the row), never the row's "…" menu.
  const handle = await page.evaluateHandle(`(() => { const r = ${FIND_ROWS}; return r ? r.rows[${hits[0].i}].children[0] : null; })()`);
  const el = handle.asElement();
  if (!el) throw new Error(`Could not find the row of "${hits[0].n}" on the dashboard`);
  log(`Opening map "${hits[0].n}" from the Creative dashboard…`);
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.click();
  await page.waitForURL(/gimkit\.com\/(host|edit)\b/i, { timeout: timeoutMs });
  return page.url();
}
