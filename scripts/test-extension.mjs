#!/usr/bin/env node
/**
 * Try the extension build in a real (headless) browser, offline:
 *
 *   node scripts/test-extension.mjs [--shot <file.png>]
 *
 * 1. the TEST build (stand-in editor inside) on a page that forbids eval, as a strict site
 *    would: open the menu, paste the demo script, Check, Build, Build again, mistakes;
 * 2. the real build on an empty page: no editor there, so no button and no errors;
 * 3. a page with a button built like the editor's own "+" (markup and rules as read from the
 *    real page): the menu's button is a copy of it, one gap to its left, and follows it.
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
  // ------------------------------------------------------------ 3. beside the editor's own "+" button
  console.log('Beside a button built like the editor\'s own "+":');
  // The markup of Gimkit's Add button and the rules that style it, as read from the real page
  // (the wrapper's class is a generated one there; any name does here).
  const BAR = (extraCss = "") => `<!doctype html><html><head><title>t</title><style>
    body{margin:0;font:16px/1.5 sans-serif;background:#9bbf5f}
    .flex{display:flex} .wrapX{align-items:flex-end}
    .wrapX .btn-pushable{position:relative;border:none;background:none;padding:0;transition:filter 250ms}
    .wrapX .btn-shadow{position:absolute;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,.25);transform:translateY(2px)}
    .wrapX .btn-edge{position:absolute;top:0;left:0;width:100%;height:100%}
    .wrapX .btn-front{display:block;position:relative;color:#fff;transform:translateY(-4px);user-select:none}
    .wrapX .btn-pushable:hover .btn-front{transform:translateY(-6px)}
    .fas{font-style:normal;font-weight:900;display:inline-block}
    .fa-plus::before{content:"+"}
    ${extraCss}
  </style></head><body><canvas style="position:fixed;inset:0;width:100vw;height:100vh"></canvas>
  <div id="bar" style="position:fixed;top:20px;right:20px;height:49px;display:flex"><div class="wrapX flex"><button type="button" class="btn-pushable" aria-label="Add (E)" style="cursor: pointer; width: auto;"><span class="btn-shadow" style="border-radius: 8px;"></span><span class="btn-edge" style="background: rgb(52, 31, 93); border-radius: 8px;"></span><span class="btn-front" style="background: rgb(74, 44, 131); font-size: 14px; border-radius: 8px; padding: 12px 18px; font-weight: normal;"><i class="fas fa-plus"></i></span></button></div></div>
  </body></html>`;
  const withBar = async (extraCss) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const p = await c.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(String(e.message)));
    await p.route("http://gkc.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", headers: { "content-security-policy": "script-src 'none'" }, body: BAR(extraCss) }));
    await p.goto("http://gkc.test/editor");
    await p.evaluate(() => {
      window.__clicks = { add: 0, page: 0 };
      document.querySelector("#bar button").addEventListener("click", () => (window.__clicks.add += 1));
      document.addEventListener("click", () => (window.__clicks.page += 1));
    });
    await p.evaluate(testSrc);
    await p.locator("#gkcBuilderDockButton").waitFor({ state: "visible", timeout: 5000 });
    return { c, p, errs };
  };
  const measure = (p) =>
    p.evaluate(() => {
      const box = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, width: b.width, height: b.height };
      };
      const add = document.querySelector("#bar button");
      const mine = document.querySelector("#gkcBuilderDockButton");
      const look = (el) => {
        const front = getComputedStyle(el.querySelector(".btn-front"));
        const edge = getComputedStyle(el.querySelector(".btn-edge"));
        return [front.backgroundColor, front.padding, front.borderRadius, front.fontSize, front.lineHeight, front.color, front.transform, edge.backgroundColor, getComputedStyle(el.querySelector(".btn-shadow")).backgroundColor].join(" | ");
      };
      const i = mine.querySelector("i");
      return { add: box(add), mine: box(mine), sameLook: look(add) === look(mine), look: look(mine), wrap: mine.parentElement.className, icon: i.className, iconText: i.textContent, label: mine.getAttribute("aria-label"), floating: getComputedStyle(document.querySelector("#gkcBuilderButton")).display, mode: globalThis.__gkcBuilder.menu.mode };
    });
  const near = (a, b) => Math.abs(a - b) <= 0.6;

  {
    const { c, p, errs } = await withBar('.fa-terminal::before{content:">"}');
    let m = await measure(p);
    ok(m.mode === "docked" && m.floating === "none", "the button is the copy beside the +, not the floating one", JSON.stringify({ mode: m.mode, floating: m.floating }));
    ok(near(m.mine.top, m.add.top) && near(m.mine.height, m.add.height), "level with the + and as tall", JSON.stringify([m.mine, m.add]));
    ok(near(m.add.left - m.mine.right, 8), "one gap (8 px) to its left", String(m.add.left - m.mine.right));
    ok(m.sameLook && m.wrap === "wrapX flex", "same colours, padding, corners, text size and resting lift as the +", m.look);
    ok(/\bfa-terminal\b/.test(m.icon) && !/fa-plus/.test(m.icon) && m.label === "Build from a script", "its icon is the terminal one of the page's icon font, its label says what it does", JSON.stringify([m.icon, m.label]));
    await p.locator("#gkcBuilderDockButton").hover();
    await p.waitForTimeout(350);
    ok((await p.evaluate(() => getComputedStyle(document.querySelector("#gkcBuilderDockButton .btn-front")).transform)) === "matrix(1, 0, 0, 1, 0, -6)", "it lifts under the mouse as the page's buttons do");
    await p.locator("#gkcBuilderDockButton").click();
    const panel = await p.locator("#gkcBuilderPanel").boundingBox();
    const clicks = await p.evaluate(() => window.__clicks);
    ok(!!panel && panel.y >= m.mine.top + m.mine.height && panel.x + panel.width <= 1280 && panel.y + panel.height <= 800, "a click opens the panel below it, inside the window", JSON.stringify(panel));
    ok(clicks.add === 0 && clicks.page === 0, "the click is the menu's alone: the page and its + did not get it", JSON.stringify(clicks));
    // the + goes away (the editor's own Add panel is open): with our panel open the button stays…
    await p.evaluate(() => (document.querySelector("#bar").style.display = "none"));
    await p.waitForTimeout(700);
    ok(await p.locator("#gkcBuilderDockButton").isVisible(), "while our panel is open the button stays when the + goes away");
    // …and with our panel closed it goes with the +, and comes back with it, wherever the + is then
    await p.locator("#gkcBuilderDockButton").click();
    await p.waitForTimeout(700);
    ok(!(await p.locator("#gkcBuilderDockButton").isVisible()) && !(await p.locator("#gkcBuilderButton").isVisible()), "with our panel closed it goes away with the +");
    await p.evaluate(() => {
      const bar = document.querySelector("#bar");
      bar.style.display = "flex";
      bar.style.right = "140px";
      bar.style.top = "60px";
    });
    await p.waitForTimeout(700);
    m = await measure(p);
    ok((await p.locator("#gkcBuilderDockButton").isVisible()) && near(m.mine.top, m.add.top) && near(m.add.left - m.mine.right, 8), "it comes back with the + and follows it to a new place", JSON.stringify([m.mine, m.add]));
    ok(errs.length === 0, "no error in the page", errs.slice(0, 3).join(" | "));
    await c.close();
  }
  {
    // a page whose icon font has no terminal icon: the same idea in letters
    const { c, p, errs } = await withBar("");
    const m = await measure(p);
    ok(m.iconText === ">_" && m.icon === "" && near(m.mine.top, m.add.top) && near(m.mine.height, m.add.height), "without that icon in the page's font the button shows >_ and keeps its size", JSON.stringify([m.icon, m.iconText, m.mine.height, m.add.height]));
    ok(errs.length === 0, "no error in the page", errs.slice(0, 3).join(" | "));
    await c.close();
  }
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
