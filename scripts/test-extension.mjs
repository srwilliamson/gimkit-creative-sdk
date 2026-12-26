#!/usr/bin/env node
/**
 * Try the extension build in a real (headless) browser, offline:
 *
 *   node scripts/test-extension.mjs [--shot <file.png>]
 *
 * 1. the TEST build (stand-in editor inside) on a page that forbids eval, as a strict site
 *    would: open the menu, paste the demo script, Check, Build, Build again, mistakes;
 * 2. the real build on an empty page: no editor there, so no button and no errors.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import { chromium } from "playwright";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const shotAt = process.argv.includes("--shot") ? process.argv[process.argv.indexOf("--shot") + 1] : null;
const build = (extra) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build-extension.mjs"), ...extra], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status || 1);
};
build([]);
build(["--test"]);
const realSrc = fs.readFileSync(path.join(ROOT, "extension", "dist", "gkc-builder.js"), "utf8");
const testSrc = fs.readFileSync(path.join(ROOT, "extension", "dist", "gkc-builder.test.js"), "utf8");
const demo = fs.readFileSync(path.join(ROOT, "examples", "demo.gkc"), "utf8");

let failed = 0;
const ok = (cond, what, detail = "") => {
  if (!cond) failed += 1;
  console.log(`${cond ? "  ✓" : "  ✗"} ${what}${cond || !detail ? "" : ` — ${detail}`}`);
};
// A page that allows no script of its own and no eval: what runs is put there the way a
// content script is (not subject to the page's rules), but eval inside it would still be refused.
const STRICT = `<!doctype html><html><head><title>t</title></head><body><canvas style="position:fixed;inset:0;width:100vw;height:100vh"></canvas></body></html>`;

const browser = await chromium.launch({ channel: "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
try {
  // ------------------------------------------------------------ 1. the menu, against the stand-in editor
  console.log("The build menu against the stand-in editor (page forbids eval):");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shotAt ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // A real address with a real header: the page forbids every script of its own, and eval.
  const serve = (p) => p.route("http://gkc.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", headers: { "content-security-policy": "script-src 'none'" }, body: STRICT }));
  await serve(page);
  await page.goto("http://gkc.test/editor");
  // (Asked from a timer: code that the test itself hands to the page is exempt from the page's rules,
  // like a content script — what that code does LATER, as the build does, is not.)
  const evalRefused = await page.evaluate(
    () =>
      new Promise((resolve) =>
        setTimeout(() => {
          try {
            // eslint-disable-next-line no-eval
            (0, eval)("1");
            resolve(false);
          } catch {
            resolve(true);
          }
        }, 0),
      ),
  );
  ok(evalRefused, "the test page really refuses eval");
  // Keys and clicks must not reach the page (in Gimkit: the editor's hotkeys).
  await page.evaluate(() => {
    window.__seen = { keydown: 0, keyup: 0, mousedown: 0, wheel: 0 };
    for (const t of Object.keys(window.__seen)) window.addEventListener(t, () => (window.__seen[t] += 1));
  });
  await page.evaluate(testSrc);
  const logText = () => page.locator("#gkcBuilderLog").innerText();
  const until = async (re, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const text = await logText();
      if (re.test(text) && /\(\d+\.\d s\)\s*$/.test(text)) return text;
      if (Date.now() - t0 > ms) return text;
      await page.waitForTimeout(50);
    }
  };

  await page.locator("#gkcBuilderButton").waitFor({ state: "visible", timeout: 5000 });
  ok(true, "the Build button is on the page");
  await page.locator("#gkcBuilderButton").click();
  ok(await page.locator("#gkcBuilderPanel").isVisible(), "a click opens the panel");
  ok(/Editor ready · 0 devices, 0 wires · memory 0 \/ /.test(await page.locator("#gkcBuilderStatus").innerText()), "the status line shows the empty map", await page.locator("#gkcBuilderStatus").innerText());

  await page.locator("#gkcBuilderInput").fill(demo);
  await page.locator("#gkcBuilderCheck").click();
  let text = await until(/— (OK|FAIL)/);
  ok(/10 actions, about 1,456 of 100,000 map memory, 0 error\(s\), 0 warning\(s\) — OK/.test(text), "Check: the demo script is fine", text);
  ok((await page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.call("devices"))).length === 0, "Check built nothing");

  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  ok(/Run summary: 10\/10 ok/.test(text), "Build: 10 of 10 steps", text.split("\n").slice(-4).join(" | "));
  ok(/Built and saved/.test(text), "Build says it saved");
  const built = await page.evaluate(async () => {
    const b = globalThis.__GKC_TEST_BRIDGE__;
    const devices = await b.call("devices");
    return { types: devices.map((d) => d.type).sort(), sent: b.log.length, saved: b.log.some((m) => m.type === "SAVE") };
  });
  ok(JSON.stringify(built.types) === JSON.stringify(["button", "characterSpawnPad", "property", "textBillboard", "trigger"]), "the five devices are on the map", JSON.stringify(built.types));
  ok(built.saved, "the map was saved (SAVE sent)");
  ok(/Editor ready · 5 devices/.test(await page.locator("#gkcBuilderStatus").innerText()), "the status line follows", await page.locator("#gkcBuilderStatus").innerText());
  if (shotAt) {
    await page.screenshot({ path: shotAt });
    console.log(`  (screenshot: ${shotAt})`);
  }

  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  const again = await page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.log.length);
  ok(/Run summary: 10\/10 ok/.test(text) && again === built.sent, "Build again: 10 of 10 and nothing new is sent", `${again - built.sent} more message(s)`);

  await page.locator("#gkcBuilderInput").fill("frobnicate the map");
  await page.locator("#gkcBuilderCheck").click();
  text = await until(/Unknown command|—/);
  ok(/✗ Line 1: Unknown command: "frobnicate the map"/.test(text), "a line that is no command is named with its line", text);

  await page.locator("#gkcBuilderInput").fill('place trigger "Twin" at r5c0\nplace trigger "Twin" at r5c1');
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/Validation failed|summary/);
  const count = await page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.log.length);
  ok(/Validation failed with 1 problem/.test(text) && count === again, "a script with a mistake builds nothing", text.split("\n").slice(0, 4).join(" | "));

  await page.locator("#gkcBuilderInput").fill('{ "devices": [ { "type": "trigger", "name": "FromJson", "at": "r3c3" } ] }');
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  ok(/Run summary: 1\/1 ok/.test(text), "a JSON map builds too", text.split("\n").slice(-3).join(" | "));

  // typing: letters go into the box and nowhere else
  await page.locator("#gkcBuilderInput").fill("");
  await page.locator("#gkcBuilderInput").click();
  await page.keyboard.type("e wasd 123");
  await page.mouse.wheel(0, 200);
  const seen = await page.evaluate(() => window.__seen);
  ok((await page.locator("#gkcBuilderInput").inputValue()) === "e wasd 123" && seen.keydown === 0 && seen.keyup === 0 && seen.mousedown === 0, "what is typed and clicked in the menu does not reach the page", JSON.stringify(seen));
  await page.waitForTimeout(450); // the box is remembered a moment after the last key
  await page.reload();
  await page.evaluate(testSrc);
  await page.locator("#gkcBuilderPanel").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  ok((await page.locator("#gkcBuilderPanel").isVisible()) && (await page.locator("#gkcBuilderInput").inputValue()) === "e wasd 123", "after a reload the panel is open again with the script in it");
  ok(errors.length === 0, "no error in the page", errors.slice(0, 3).join(" | "));
  await ctx.close();

  // ------------------------------------------------------------ 2. the real build where there is no editor
  console.log("The real build on a page without an editor:");
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page2 = await ctx2.newPage();
  const errors2 = [];
  page2.on("pageerror", (e) => errors2.push(String(e.message)));
  await page2.route("http://gkc.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", headers: { "content-security-policy": "script-src 'none'" }, body: STRICT }));
  await page2.goto("http://gkc.test/somewhere");
  await page2.evaluate(realSrc);
  await page2.waitForTimeout(2600);
  ok(!(await page2.locator("#gkcBuilderButton").isVisible()), "no button");
  const st = await page2.evaluate(() => globalThis.__gkcBuilder.status());
  ok(st && st.ready === false && st.reason === "no-editor", "status says there is no editor", JSON.stringify(st));
  const res = await page2.evaluate(() => globalThis.__gkcBuilder.build('place trigger "Gate" at r0c0').then(() => "built", (e) => e.message));
  ok(/not ready \(no-editor\)/.test(res), "a build is refused with the reason", res);
  ok(errors2.length === 0, "no error in the page", errors2.slice(0, 3).join(" | "));
  await ctx2.close();
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
