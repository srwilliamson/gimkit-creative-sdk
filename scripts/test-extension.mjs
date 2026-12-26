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

  // what the menu cannot do is said by Check, and Build then sends nothing
  await page.locator("#gkcBuilderInput").fill('place trigger "Shot" at r6c0\nscreenshot before\nclick 100,100');
  await page.locator("#gkcBuilderCheck").click();
  text = await until(/— (OK|FAIL)/);
  ok(/\[line 2\] screenshot works only from a terminal/.test(text) && /\[line 3\] click works only from a terminal/.test(text) && /FAIL/.test(text), "Check names the commands the menu cannot do (screenshot, click)", text);
  const sentBefore = await page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.log.length);
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/Validation failed/);
  ok(/Validation failed with 2 problem/.test(text) && (await page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.log.length)) === sentBefore, "…and Build sends nothing for such a script", text);

  // a save that does not get through: the menu says NOT saved, and the next Build sends the save
  await page.evaluate(() => {
    const b = globalThis.__GKC_TEST_BRIDGE__;
    const real = b.call.bind(b);
    window.__failSave = 1;
    b.call = (method, ...args) => {
      if (method === "send" && args[0] === "SAVE" && window.__failSave > 0) {
        window.__failSave -= 1;
        return Promise.reject(new Error("no connection"));
      }
      return real(method, ...args);
    };
  });
  const saves = () => page.evaluate(() => globalThis.__GKC_TEST_BRIDGE__.log.filter((m) => m.type === "SAVE").length);
  const savesBefore = await saves();
  await page.locator("#gkcBuilderInput").fill('place trigger "Unsaved" at r7c0');
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  ok(/NOT saved/.test(text) && !/Built and saved/.test(text) && /! The map was built but NOT saved/.test(text) && (await saves()) === savesBefore, "a save that fails: the log says NOT saved, in words, and never Built and saved", text.split("\n").slice(-5).join(" | "));
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  ok(/Built and saved/.test(text) && (await saves()) === savesBefore + 1, "the next Build sends the save, although the script changes nothing more", text.split("\n").slice(-4).join(" | "));
  await page.locator("#gkcBuilderBuild").click();
  text = await until(/summary: /);
  ok(/Nothing to change/.test(text) && (await saves()) === savesBefore + 1, "a build that changes nothing says so and does not save again", text.split("\n").slice(-3).join(" | "));

  // Tab indents the selected lines instead of replacing them, and Ctrl+Z takes it back
  const box = page.locator("#gkcBuilderInput");
  const LINES = 'blocks "S" {\none\ntwo\n}';
  await box.fill("");
  await box.click();
  await page.keyboard.type('blocks "S" {');
  for (const word of ["one", "two", "}"]) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(word);
  }
  await page.evaluate(() => {
    const t = document.querySelector("#gkcBuilderInput");
    t.setSelectionRange(t.value.indexOf("one"), t.value.indexOf("two") + 3);
  });
  await page.keyboard.press("Tab");
  const indented = await box.inputValue();
  await page.keyboard.press("Shift+Tab");
  const back = await box.inputValue();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Control+z");
  const undone = await box.inputValue();
  ok(indented === 'blocks "S" {\n  one\n  two\n}' && back === LINES && undone === LINES, "Tab indents the selected lines, Shift+Tab and Ctrl+Z take it back", JSON.stringify([indented, back, undone]));
  // Ctrl+Enter builds from anywhere in the panel, also after a click on Check (the caret stays in the box)
  await box.fill('place trigger "ByKey" at r8c0');
  await page.locator("#gkcBuilderCheck").click();
  await until(/— (OK|FAIL)/);
  await page.keyboard.press("Control+Enter");
  text = await until(/summary: /);
  ok(/Run summary: 1\/1 ok/.test(text), "Ctrl+Enter builds after a click on Check", text.split("\n").slice(-3).join(" | "));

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
      window.__keys = [];
      window.addEventListener("keydown", (e) => window.__keys.push(e.key));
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
        return [front.backgroundColor, front.paddingTop, front.paddingBottom, front.borderRadius, front.fontSize, front.lineHeight, front.color, front.transform, edge.backgroundColor, getComputedStyle(el.querySelector(".btn-shadow")).backgroundColor].join(" | ");
      };
      const i = mine.querySelector("i");
      return { add: box(add), mine: box(mine), sameLook: look(add) === look(mine), look: look(mine), wrap: mine.parentElement.className, icon: i.className, iconText: i.textContent, label: mine.getAttribute("aria-label"), floating: getComputedStyle(document.querySelector("#gkcBuilderButton")).display, mode: globalThis.__gkcBuilder.menu.mode };
    });
  const near = (a, b) => Math.abs(a - b) <= 0.6;

  {
    const { c, p, errs } = await withBar('.fa-terminal::before{content:">"}');
    let m = await measure(p);
    ok(m.mode === "docked" && m.floating === "none", "the button is the copy beside the +, not the floating one", JSON.stringify({ mode: m.mode, floating: m.floating }));
    ok(near(m.mine.top, m.add.top) && near(m.mine.height, m.add.height) && near(m.mine.width, m.add.width), "level with the +, as tall and as wide", JSON.stringify([m.mine, m.add]));
    ok(near(m.add.left - m.mine.right, 8), "one gap (8 px) to its left", String(m.add.left - m.mine.right));
    ok(m.sameLook && m.wrap === "wrapX flex", "same colours, padding, corners, text size and resting lift as the +", m.look);
    ok(/\bfa-terminal\b/.test(m.icon) && !/fa-plus/.test(m.icon) && m.label === "Build from a script", "its icon is the terminal one of the page's icon font, its label says what it does", JSON.stringify([m.icon, m.label]));
    await p.locator("#gkcBuilderDockButton").hover();
    await p.waitForTimeout(350);
    ok((await p.evaluate(() => getComputedStyle(document.querySelector("#gkcBuilderDockButton .btn-front")).transform)) === "matrix(1, 0, 0, 1, 0, -6)", "it lifts under the mouse as the page's buttons do");
    await p.locator("#gkcBuilderDockButton").click();
    const panel = await p.locator("#gkcBuilderPanel").boundingBox();
    const clicks = await p.evaluate(() => window.__clicks);
    await p.waitForTimeout(450); // the drawer slides in over 0.3 s
    const drawn = await p.locator("#gkcBuilderPanel").boundingBox();
    ok(!!panel && !!drawn && drawn.x === 1280 - 600 && drawn.y === 0 && drawn.width === 600 && drawn.height === 800, "a click opens the panel as a drawer on the right: 600 px wide, the window's full height", JSON.stringify(drawn));
    ok(!(await p.locator("#gkcBuilderDockButton").isVisible()), "while the drawer is open the button is away, like the editor's own buttons");
    ok(clicks.add === 0 && clicks.page === 0, "the click is the menu's alone: the page and its + did not get it", JSON.stringify(clicks));
    // keys: with the panel open and the caret in the box they are the menu's; with the panel
    // closed again they are the editor's (the copy must not keep the keyboard)
    await p.keyboard.type("w");
    const typedInBox = await p.evaluate(() => [window.__keys.length, document.querySelector("#gkcBuilderInput").value.endsWith("w")]);
    await p.keyboard.press("Escape"); // closes the drawer, as it closes the editor's
    await p.waitForTimeout(450);
    await p.keyboard.press("w");
    await p.keyboard.press("Space");
    const afterClose = await p.evaluate(() => ({ keys: window.__keys.join(","), panel: getComputedStyle(document.querySelector("#gkcBuilderDrawer")).display, focus: document.activeElement && document.activeElement.id }));
    ok(typedInBox[0] === 0 && typedInBox[1] && afterClose.keys === "w, " && afterClose.panel === "none" && afterClose.focus !== "gkcBuilderDockButton", "with the panel closed the editor gets its keys again (Space does not reopen the menu)", JSON.stringify([typedInBox, afterClose]));
    await p.locator("#gkcBuilderDockButton").click();
    // a click on the mask beside the drawer closes it, and the button is back
    await p.mouse.click(200, 400);
    await p.waitForTimeout(450);
    ok(!(await p.locator("#gkcBuilderPanel").isVisible()) && (await p.locator("#gkcBuilderDockButton").isVisible()), "a click beside the drawer closes it and brings the button back");
    // the + goes away (the editor's own Add panel is open): ours goes in the same frame, and comes back with it
    const gone = await p.evaluate(
      () =>
        new Promise((resolve) => {
          document.querySelector("#bar").style.display = "none";
          requestAnimationFrame(() => resolve(getComputedStyle(document.querySelector("#gkcBuilderDock")).display));
        }),
    );
    ok(gone === "none" && !(await p.locator("#gkcBuilderButton").isVisible()), "it goes away with the +, in the same frame", gone);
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
