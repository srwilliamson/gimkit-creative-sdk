/**
 * The SDK's own Chrome: the installed Google Chrome started as a normal browser
 * (not through Playwright's launcher) with the SDK profile and a DevTools port,
 * then attached to over CDP.
 *
 * Why not chromium.launchPersistentContext:
 *   - Google blocks "Continue with Google" in a Playwright-launched Chrome; in a
 *     normally started Chrome the sign-in works.
 *   - A launched Chrome dies with the Node process, so every `gkc run` started on
 *     the dashboard and waited for someone to reopen the map. This Chrome stays
 *     open between runs: the next run attaches and the map is still loaded.
 *   - The occlusion / background-throttling switches below keep the editor's
 *     canvas ticking while the window is covered by another app (a covered tab
 *     otherwise stops processing clicks on the map).
 *
 * `<profile>/gkc-chrome.json` remembers the port so the next run can find it.
 */
import fs from "fs";
import net from "net";
import path from "path";
import { spawn, execFile } from "child_process";

const MARKER = "gkc-chrome.json";

/** Path of the installed Google Chrome (GKC_CHROME_PATH overrides), or null. */
export function findChrome() {
  const env = process.env.GKC_CHROME_PATH;
  if (env) return fs.existsSync(env) ? env : null;
  const cands = [];
  if (process.platform === "win32") {
    for (const base of [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]) {
      if (base) cands.push(path.join(base, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (process.platform === "darwin") {
    cands.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    if (process.env.HOME) cands.push(path.join(process.env.HOME, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
  } else {
    for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
      for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) cands.push(path.join(dir, bin));
    }
  }
  return cands.find((p) => fs.existsSync(p)) || null;
}

/** DevTools endpoint info for a port, or null when nothing answers there. */
export async function cdpVersion(port, timeoutMs = 1500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const v = await res.json();
    return v && v.webSocketDebuggerUrl ? v : null;
  } catch {
    return null;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function readMarker(profileDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(profileDir, MARKER), "utf8"));
  } catch {
    return null;
  }
}

/** The port Chrome itself recorded for this profile (<profile>/DevToolsActivePort), or null. */
function activePort(profileDir) {
  try {
    const port = Number(fs.readFileSync(path.join(profileDir, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

/** Command lines of the running Chrome processes (empty when they cannot be listed). */
function chromeCommandLines() {
  const [cmd, args] =
    process.platform === "win32"
      ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }"]]
      : ["ps", ["-axww", "-o", "command="]];
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? [] : String(stdout).split(/\r?\n/).filter(Boolean)));
  });
}

/**
 * The DevTools port in a Chrome command line that runs on this profile, or null.
 * (Exported for the tests.) Only the browser's main process counts — its helpers carry --type=.
 */
export function portFromCommandLine(line, profileDir) {
  const flat = (p) => path.resolve(String(p)).replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
  if (/\s--type=/.test(line)) return null;
  const dir = /--user-data-dir=(?:"([^"]+)"|(\S+))/.exec(line);
  const port = /--remote-debugging-port=(\d+)/.exec(line);
  if (!dir || !port || flat(dir[1] || dir[2]) !== flat(profileDir)) return null;
  const n = Number(port[1]);
  return n > 0 ? n : null;
}

/**
 * Port of a Chrome that is already running on this profile with a DevTools port, or null.
 * Looks at what the SDK wrote down, then at what Chrome wrote down, then at the running
 * Chrome processes themselves (a Chrome started by hand with --remote-debugging-port=N
 * records the port nowhere).
 */
export async function runningSdkChrome(profileDir) {
  const m = readMarker(profileDir);
  const ports = [m && Number.isInteger(m.port) ? m.port : null, activePort(profileDir)].filter(Boolean);
  for (const port of new Set(ports)) {
    if (await cdpVersion(port)) return port;
  }
  for (const line of await chromeCommandLines()) {
    const port = portFromCommandLine(line, profileDir);
    if (port && (await cdpVersion(port))) {
      try {
        fs.writeFileSync(path.join(profileDir, MARKER), JSON.stringify({ port, foundAt: new Date().toISOString() }, null, 2));
      } catch {
        /* the marker only saves the lookup next time */
      }
      return port;
    }
  }
  return null;
}

/** Switches for the SDK Chrome (exported for the tests). */
export function chromeArgs({ profileDir, port, url, headless = false, width = 1516, height = 1040 }) {
  return [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-popup-blocking",
    // keep the map's canvas running while the window is covered or in the background
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-features=CalculateNativeWinOcclusion",
    `--window-size=${width},${height}`,
    ...(headless ? ["--headless=new"] : []),
    ...(url ? [url] : []),
  ];
}

/**
 * Make sure an SDK Chrome is running on `profileDir` and return its DevTools port.
 * Reuses a running one (reused: true); otherwise starts Chrome detached so it
 * outlives this process. Throws when Chrome is not installed or does not come up.
 */
export async function ensureSdkChrome({ profileDir, url = null, headless = false, timeoutMs = 20000 } = {}) {
  const running = await runningSdkChrome(profileDir);
  if (running) return { port: running, reused: true };

  const exe = findChrome();
  if (!exe) throw new Error("Google Chrome was not found — install it or set GKC_CHROME_PATH to chrome's executable");
  fs.mkdirSync(profileDir, { recursive: true });
  const port = await freePort();
  const child = spawn(exe, chromeArgs({ profileDir, port, url, headless }), { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cdpVersion(port, 800)) {
      fs.writeFileSync(path.join(profileDir, MARKER), JSON.stringify({ port, pid: child.pid, startedAt: new Date().toISOString() }, null, 2));
      return { port, reused: false };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `Chrome started but its DevTools port ${port} never answered. A Chrome window using the profile ${profileDir} is probably already open without a debugging port — close that window and run again.`,
  );
}
