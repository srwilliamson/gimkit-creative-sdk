/**
 * Session: connect to Chrome (the SDK's own Chrome, or one given by GKC_CDP_PORT), make
 * sure we are logged into Gimkit and sitting in a map's editor, hand back the page.
 *
 * In direct mode (the default) "ready" means the editor's own state says a map is
 * loaded and editable; nothing on the page is clicked. In ui mode it means the
 * editor's controls are on screen and no panel is in the way.
 */
import fs from "fs";
import path from "path";
import { CONFIG, log } from "./editor/config.mjs";
import { listDashboardMaps, openMapByName } from "./editor/dashboard.mjs";
import { connectAndOpenGimkit, noteLoginHints } from "./editor/browser-launch.mjs";
import { pickCreativePage } from "./editor/gkc-page.mjs";
import { ensureGimkitAuth, isLoggedOut } from "./editor/gkc-login.mjs";
import { prepareEditor, dismissDevicePanel } from "./editor/editor-actions.mjs";
import { scanEditorState, parseMapId } from "./editor/gkc-knowledge.mjs";
import { waitForSave } from "./editor/block-code.mjs";
import { DirectEditor } from "./direct/editor.mjs";

const MAP_URL_RE = /gimkit\.com\/(host|edit)\b/i;

/** How long a run waits for the editor to be ready (or for a person to open a map). */
export function editorTimeoutMs() {
  const raw = process.env.GKC_EDITOR_TIMEOUT_MS;
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 10 * 60 * 1000;
}

/** True when both URLs point at the same Gimkit map (same id, or the same address). */
export function sameMap(a, b) {
  if (!a || !b) return false;
  const ia = parseMapId(a);
  const ib = parseMapId(b);
  if (ia && ib) return ia === ib;
  return String(a).replace(/[#?].*$/, "") === String(b).replace(/[#?].*$/, "") && !ia && !ib;
}

/** <profile>/gkc-open-map.json: which map (by dashboard name) this SDK last opened, and at what address. */
const openMapFile = () => path.join(CONFIG.profileDir, "gkc-open-map.json");
function readOpenMap() {
  try {
    return JSON.parse(fs.readFileSync(openMapFile(), "utf8"));
  } catch {
    return null;
  }
}
function writeOpenMap(name, url) {
  try {
    fs.mkdirSync(CONFIG.profileDir, { recursive: true });
    fs.writeFileSync(openMapFile(), JSON.stringify({ name, url, at: new Date().toISOString() }, null, 2));
  } catch {
    /* only a convenience */
  }
}

export class GkcSession {
  /**
   * @param {object} [opts]
   * @param {string} [opts.map]      the map's name on the Creative dashboard: opened (and re-opened) from there
   * @param {string} [opts.hostUrl]  or an editor address that is already open (good for one editing session only)
   */
  constructor({ map = process.env.GKC_MAP || null, hostUrl = process.env.GKC_HOST_URL || null, auto = true, editorTimeoutMs: timeout = editorTimeoutMs(), mode = "direct" } = {}) {
    this.mapName = map;
    this.hostUrl = hostUrl;
    this.auto = auto;
    this.editorTimeoutMs = timeout;
    this.mode = mode;
    this.context = null;
    this.browser = null;
    this.attached = false;
    this.page = null;
    this.pagesSource = null;
    /** The direct driver for the current page (direct mode). */
    this.editor = null;
  }

  /** Connect + login + open the map. Resolves with the live editor page. */
  async open() {
    if (this.hostUrl) process.env.GKC_HOST_URL = this.hostUrl;
    const s = await connectAndOpenGimkit();
    this.context = s.context;
    this.browser = s.browser;
    this.attached = s.attached;
    this.page = s.page;
    this.pagesSource = s.pagesSource || s.browser || s.context;

    await noteLoginHints(this.page);
    if (this.auto) {
      await ensureGimkitAuth(this.page, { returnTo: this.hostUrl || this.page.url() });
    }

    // A map was asked for by address: make sure THAT map is the one open, not whichever
    // map happens to be loaded in the window.
    if (this.hostUrl && !sameMap(this.page.url(), this.hostUrl)) {
      const other = MAP_URL_RE.test(this.page.url() || "") ? ` (the window had another map open: ${this.page.url()})` : "";
      log(`Opening map → ${this.hostUrl}${other}`);
      await this.leaveEditor();
      await this.page.goto(this.hostUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
      await this.page.waitForTimeout(4000);
      if (await isLoggedOut(this.page)) {
        await ensureGimkitAuth(this.page, { returnTo: this.hostUrl });
      }
    } else if (!this.hostUrl) {
      this.page = pickCreativePage(this.pagesSource) || this.page;
      if (this.mapName) await this.openNamedMap();
    }
    await this.page.bringToFront().catch(() => {});
    return this.page;
  }

  /** The dashboard name of the map behind the current page, when this SDK opened it by name. */
  knownMapName() {
    const known = readOpenMap();
    return known && known.url && known.url === this.page?.url?.() ? known.name : null;
  }

  /**
   * Make sure the map called `this.mapName` is the one open. An editor this SDK already
   * opened for that name (and that is still connected) is kept; otherwise the map is
   * opened from the Creative dashboard.
   */
  async openNamedMap({ force = false } = {}) {
    const name = this.mapName;
    if (!force && MAP_URL_RE.test(this.page.url() || "") && String(this.knownMapName() || "").toLowerCase() === String(name).toLowerCase()) {
      const s = await DirectEditor.forPage(this.page).status().catch(() => null);
      if (s && s.ready && s.connection === "open") return this.page.url();
    }
    // Whatever editor this tab still holds is closed properly first (see leaveEditor).
    if (await this.leaveEditor()) log("Saved and closed the editing session that was open in this tab.");
    const url = await openMapByName(this.page, name);
    writeOpenMap(name, url);
    this.editor = null;
    return url;
  }

  /**
   * Leave the editing session open in this tab the proper way: save, tell the server that
   * the tab is leaving for good, and give it a moment to finish. Returns true when a live
   * session was left.
   *
   * Why (measured, docs/PROTOCOL.md section 9): a tab that just navigates away or is closed
   * leaves its editing server running with nobody connected. That server saves its own, by
   * then old, state later — minutes later, or when the map has been opened a few more times —
   * and overwrites what newer sessions saved. A server that is told goodbye saves at once and stops.
   */
  async leaveEditor({ settleMs = 4000 } = {}) {
    if (!this.page || this.page.isClosed?.() || !MAP_URL_RE.test(this.page.url() || "")) return false;
    const editor = DirectEditor.forPage(this.page);
    const s = await editor.status().catch(() => null);
    if (!s || !s.ready || s.connection !== "open") return false;
    if (s.phase !== "preGame") {
      log(`The editor in this tab is in "${s.phase}" mode — leaving it as it is (end the test game first to have the map saved).`);
      return false;
    }
    await editor.save().catch(() => {});
    const r = await editor.bridge.call("leave").catch(() => null);
    if (!r || !r.left) return false;
    if (this.editor && this.editor.bridge === editor.bridge) this.editor = null;
    await this.page.waitForTimeout(settleMs);
    return true;
  }

  /** True when the page is Gimkit's "this link is invalid" answer to an editor address whose session has ended. */
  async linkExpired() {
    if (!MAP_URL_RE.test(this.page.url() || "")) return false;
    return this.page.evaluate(() => /link is invalid/i.test(document.body?.innerText || "")).catch(() => false);
  }

  /** If a map got opened in another tab (a person clicked it on the dashboard), follow it. */
  adoptMapTab() {
    if (MAP_URL_RE.test(this.page?.url?.() || "")) return false;
    const best = pickCreativePage(this.pagesSource);
    if (best && best !== this.page && MAP_URL_RE.test(best.url() || "") && (!this.hostUrl || sameMap(best.url(), this.hostUrl))) {
      log(`Following the map tab → ${best.url()}`);
      this.page = best;
      this.editor = null;
      return true;
    }
    return false;
  }

  /**
   * Wait until the map can be edited. On the dashboard with no GKC_HOST_URL it waits for
   * a map to be opened in the window (and lists the visible maps in maps.json meanwhile).
   * Direct mode resolves with the editor's status; ui mode with the scanned page state.
   */
  async waitForEditor() {
    return this.mode === "direct" ? this.waitForEditorDirect() : this.waitForEditorUi();
  }

  async waitForEditorDirect() {
    const deadline = Date.now() + this.editorTimeoutMs;
    let reloads = 0;
    let said = "";
    const say = (msg) => {
      if (msg !== said) log(msg);
      said = msg;
    };
    for (;;) {
      this.adoptMapTab();
      if (!this.editor) this.editor = DirectEditor.forPage(this.page);
      const s = await this.editor.status().catch((err) => ({ ready: false, reason: err.message }));
      if (s.ready && s.phase === "preGame" && !s.offline) {
        if (s.isOwner === false && !(s.permissions && s.permissions.editing)) log("Note: you are not this map's owner — Gimkit may refuse changes.");
        if (s.ghostWires) {
          // The page lists wires the server no longer has (a flaw of the editor page). Fetch the map afresh.
          const fixed = await this.editor.resync().then(() => true, () => false);
          log(`The editor page was showing ${s.ghostWires} wire(s) that no longer exist${fixed ? " — refreshed it from the server" : " (they are ignored)"}.`);
        }
        log(`Editor ready: ${s.counts.devices} devices, ${s.counts.wires} wires, memory ${s.memory.used.toLocaleString("en-US")} / ${s.memory.max.toLocaleString("en-US")}`);
        return s;
      }
      if (Date.now() >= deadline) break;
      // Gimkit closes an editing server after a few hours. The page stays up ("refresh and
      // join again") but its address is dead: the map has to be opened from the dashboard again.
      const ended = (s.ready && s.connection === "lost") || (!s.ready && (await this.linkExpired()));
      if (ended) {
        const name = this.mapName || this.knownMapName();
        if (name && reloads < 2) {
          reloads += 1;
          log(`Gimkit closed this editing session — opening "${name}" again from the dashboard…`);
          this.mapName = name;
          await this.openNamedMap({ force: true });
          continue;
        }
        if (!said) {
          const maps = await listDashboardMaps(this.page).catch(() => ({ names: [] }));
          say(`Gimkit closed this editing session. Open the map again in the Chrome window, or run with --map "<name>"${maps.names.length ? ` (your maps: ${maps.names.map((n) => `"${n}"`).join(", ")})` : ""}…`);
        }
      } else if (s.ready && s.phase !== "preGame") say(`The map is in "${s.phase}" mode — end the game in the Chrome window (and restore the map) to continue…`);
      else if (!MAP_URL_RE.test(this.page.url() || "") && !this.hostUrl) {
        if (!said) {
          const maps = await listDashboardMaps(this.page).catch(() => ({ names: [] }));
          say(`No map is open: open the map to build in the Chrome window, or run with --map "<name>"${maps.names.length ? ` (your maps: ${maps.names.map((n) => `"${n}"`).join(", ")})` : ""}…`);
        }
      } else say(`Waiting for the Gimkit editor to load (${s.reason || "loading"})…`);
      await this.page.waitForTimeout(1000);
    }
    throw new Error(`Timed out after ${Math.round(this.editorTimeoutMs / 1000)} s waiting for a Gimkit Creative map to be open and editable (GKC_EDITOR_TIMEOUT_MS).`);
  }

  async waitForEditorUi() {
    const deadline = Date.now() + this.editorTimeoutMs;
    let last = null;
    let askedForMap = false;
    let reloads = 0;
    let saidEnded = false;
    while (Date.now() < deadline) {
      this.adoptMapTab();
      // Gimkit closes an editing server after a few hours. The page still looks alive, but nothing
      // clicked in it reaches the server any more: the map has to be opened from the dashboard again.
      const s = await DirectEditor.forPage(this.page).status().catch(() => null);
      if ((s && s.ready && s.connection === "lost") || (await this.linkExpired())) {
        const name = this.mapName || this.knownMapName();
        if (name && reloads < 2) {
          reloads += 1;
          log(`Gimkit closed this editing session — opening "${name}" again from the dashboard…`);
          this.mapName = name;
          await this.openNamedMap({ force: true });
          continue;
        }
        if (!saidEnded) {
          saidEnded = true;
          const maps = await listDashboardMaps(this.page).catch(() => ({ names: [] }));
          log(`Gimkit closed this editing session. Open the map again in the Chrome window, or run with --map "<name>"${maps.names.length ? ` (your maps: ${maps.names.map((n) => `"${n}"`).join(", ")})` : ""}…`);
        }
        await this.page.waitForTimeout(1000);
        continue;
      }
      last = await prepareEditor(this.page).catch((e) => ({ ok: false, error: e.message }));
      if (last?.ok || last?.state?.canPlace) {
        await dismissDevicePanel(this.page);
        return last.state || (await scanEditorState(this.page));
      }
      const state = last?.state || (await scanEditorState(this.page).catch(() => null));
      if (state?.mode === "dashboard" && !this.hostUrl) {
        if (!askedForMap) {
          askedForMap = true;
          const maps = await listDashboardMaps(this.page).catch(() => ({ names: [] }));
          log(`On the Creative dashboard: open the map to build in this Chrome window, or run with --map "<name>"${maps.names.length ? ` (your maps: ${maps.names.map((n) => `"${n}"`).join(", ")})` : ""}.`);
        }
      } else {
        log(`Editor not ready (${state?.mode || "?"}) — retrying in 5s${state?.inPlaytest ? " (stop the playtest)" : ""}`);
      }
      await this.page.waitForTimeout(5000);
    }
    throw new Error(`Timed out after ${Math.round(this.editorTimeoutMs / 60000)} min waiting for the Gimkit editor to be in build mode (GKC_EDITOR_TIMEOUT_MS).`);
  }

  /**
   * Close the session. Direct mode asks Gimkit to save the map now (the editor's own
   * "Save" message); ui mode waits for the save indicator to clear so the last
   * blocks/option edit is not lost. The Chrome window stays open unless told otherwise.
   */
  async close({ keepBrowser = true, waitForSave: doWait = true, save = true, leave = false } = {}) {
    const open = this.page && !this.page.isClosed?.();
    if (open && leave) {
      // Close the editing session for good: saved, the server told, the tab back on "My Maps".
      const left = await this.leaveEditor();
      if (left) {
        await this.page.goto(CONFIG.creativeUrl, { waitUntil: "domcontentloaded", timeout: 120000 }).catch(() => {});
        log("Saved the map and closed the editing session.");
      }
      this.left = left;
    } else if (open && this.mode === "direct") {
      if (save && this.editor) {
        const s = await this.editor.status().catch(() => null);
        if (s && s.ready && s.phase === "preGame") await this.editor.save().catch(() => {});
      }
    } else if (open && doWait) {
      await dismissDevicePanel(this.page).catch(() => {});
      const r = await waitForSave(this.page).catch(() => null);
      if (r?.sawSaving) log(`Waited ${r.waitedMs} ms for Gimkit to finish saving.`);
    }
    if (this.attached || keepBrowser) {
      log(this.left ? "Leaving Chrome open (on your list of maps)." : "Leaving Chrome open (map stays loaded).");
      return;
    }
    // Closing the window would abandon the editing server; say goodbye first so it saves and stops.
    if (open && !leave) await this.leaveEditor({ settleMs: 1500 }).catch(() => {});
    await this.context?.close().catch(() => {});
  }
}
