import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** SDK package root (…/gimkit-creative-sdk). */
export const ROOT = path.resolve(__dirname, "..", "..");

/**
 * A number from an environment variable. The fallback is used only when the variable is
 * not set, is not a number, or is below `min` — so "0" counts as a real setting
 * (`Number(x) || fallback` silently turned GKC_PLACE_DELAY_MS=0 back into 900).
 */
export function envNumber(value, fallback, { min = 0 } = {}) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

export const CONFIG = {
  profileDir: process.env.GKC_PROFILE_DIR || path.join(ROOT, "browser-profile"),
  creativeUrl: process.env.GKC_CREATIVE_URL || "https://www.gimkit.com/creative",
  outputDir: process.env.GKC_OUTPUT_DIR || path.join(ROOT, "build-output"),
  /** Pause after the click that places a device (click driver). 0 is allowed. */
  placeDelayMs: envNumber(process.env.GKC_PLACE_DELAY_MS, 900),
  /** Default grid spacing in screen pixels (icons overlap below ~90px). A gap of 0 would stack every device, so the least is 1. */
  minScreenGapX: envNumber(process.env.GKC_MIN_GAP_X, 95, { min: 1 }),
  minScreenGapY: envNumber(process.env.GKC_MIN_GAP_Y, 68, { min: 1 }),
};

let quiet = false;
export function setQuiet(v) {
  quiet = !!v;
}

export function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  if (!quiet) console.log(line);
  try {
    fs.mkdirSync(CONFIG.outputDir, { recursive: true });
    fs.appendFileSync(path.join(CONFIG.outputDir, "build.log"), line + "\n", "utf8");
  } catch {
    /* logging must never crash the bot */
  }
}

/** Real viewport size — page.viewportSize() is null under CDP attach, so read innerWidth. */
export async function getViewport(page) {
  try {
    const v = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    if (v && v.width > 200 && v.height > 200) return v;
  } catch {
    /* fall through */
  }
  return page.viewportSize() || { width: 1500, height: 900 };
}
