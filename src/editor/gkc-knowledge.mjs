/**
 * Gimkit Creative (GKC) — the editor's addresses and hotkeys, and how to tell which
 * screen a tab is on. Device types, options, block types and limits live in the catalog
 * captured from the live editor (src/data/catalog.json), not here.
 */

export const GKC = {
  urls: {
    creative: "https://www.gimkit.com/creative",
    edit: (mapId) => `https://www.gimkit.com/edit?id=${mapId}`,
    host: (mapId) => `https://www.gimkit.com/host?id=${mapId}`,
  },

  /** Documented editor hotkeys */
  hotkeys: {
    addMenu: "e",
    wireMenu: "z",
    eraser: "q",
    duplicateDevice: "c",
    dismissMenu: "Escape",
  },
};

export function parseMapId(url) {
  try {
    const u = new URL(url);
    const id = u.searchParams.get("id");
    if (id) return id;
    const m = url.match(/[?&]id=([a-f0-9]+)/i);
    return m?.[1] || null;
  } catch {
    return null;
  }
}

/**
 * Detect build mode vs playtest vs dashboard.
 * Note: GKC collaborative sessions use /host?id= WITH a join code while still building.
 */
export async function scanEditorState(page) {
  if (!page || page.isClosed()) {
    return { mode: "closed", canPlace: false, hints: [] };
  }

  return page.evaluate(({ hotkeyAdd }) => {
    const body = document.body?.innerText?.slice(0, 5000) || "";
    const url = location.href;
    const path = location.pathname.toLowerCase();

    const hasJoinCode = /\bjoin code\b/i.test(body);
    const hasStartGame = /start game/i.test(body);
    const hasPlayHud = /answer questions|while running|travel further|shop\b|energy\b/i.test(body);
    const hasEditChrome =
      hasStartGame ||
      /editing options|grid snap|show grid|showcase|permissions/i.test(body);

    const isHostUrl = /\/host\b/i.test(path) || /\/host\b/i.test(url);
    const isEditUrl = /\/edit\b/i.test(path) || /\/edit\b/i.test(url);
    const isCreativeDash = /\/creative\b/i.test(path);

    // Host + edit URLs are both valid build surfaces (host shows join code while editing)
    const onBuildUrl = isHostUrl || isEditUrl;
    const inPlaytest = hasPlayHud && !hasJoinCode;

    let mode = "unknown";
    if (isEditUrl) mode = "edit";
    else if (isHostUrl) mode = hasJoinCode ? "host" : "host";
    else if (isCreativeDash) mode = "dashboard";
    else if (inPlaytest) mode = "play";

    const canPlace = onBuildUrl && !inPlaytest;

    const hints = [];
    if (isHostUrl && hasJoinCode) {
      hints.push("Host session (join code visible) — OK for placing devices if you are the map owner");
    }
    if (isEditUrl) {
      hints.push("Edit URL — build mode");
    }
    if (!canPlace && isCreativeDash) {
      hints.push("Open a map from Creative — click a map card to enter host/edit");
    }
    if (inPlaytest) {
      hints.push("Stop playtest (play button) to return to build mode");
    }
    if (canPlace) {
      hints.push(`Press ${hotkeyAdd.toUpperCase()} or + (top-right) → Devices → search → click map`);
    }

    return {
      mode,
      canPlace,
      url,
      isHostUrl,
      isEditUrl,
      hasJoinCode,
      hasStartGame,
      hasEditChrome,
      inPlaytest,
      hints,
    };
  }, { hotkeyAdd: GKC.hotkeys.addMenu });
}

export function scoreGkcPage(url, title = "") {
  let score = 0;
  let host = "";
  let pathname = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    pathname = u.pathname;
  } catch {
    /* not a URL */
  }
  // Only a tab that is ON gimkit.com counts — not another site whose address mentions it.
  if (!/(^|\.)gimkit\.com$/i.test(host)) return url === "about:blank" ? -100 : 0;
  score += 20;
  if (/^\/edit\b/i.test(pathname)) score += 80;
  if (/^\/host\b/i.test(pathname)) score += 75;
  if (/^\/creative\b/i.test(pathname)) score += 40;
  if (/host\s*\|\s*gimkit/i.test(title)) score += 30;
  if (/creative|gimkit creative/i.test(title)) score += 10;
  if (url === "about:blank") score -= 100;
  return score;
}

/** Optional: try /edit URL if /host placement fails */
export async function navigateToEditUrl(page) {
  const mapId = parseMapId(page.url());
  if (!mapId) return { ok: false, reason: "no-map-id" };
  const editUrl = GKC.urls.edit(mapId);
  await page.goto(editUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForTimeout(2000);
  const state = await scanEditorState(page);
  return { ok: state.canPlace, editUrl, state };
}
