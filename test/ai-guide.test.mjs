/**
 * AI-GUIDE.md is made by scripts/make-ai-guide.mjs from docs/ai/, docs/LANGUAGE.md and the
 * SDK's tables. It has to be made again when one of them changes; the script also checks and
 * builds (against the stand-in editor) every script the guide shows.
 */
import { spawnSync } from "child_process";
import fs from "fs";
import { group, test, assert, fromRoot } from "./harness.mjs";

group("AI guide");

test("AI-GUIDE.md is up to date, and every script in it passes the check and builds", () => {
  const r = spawnSync(process.execPath, [fromRoot("scripts", "make-ai-guide.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /AI-GUIDE\.md is up to date/);
});

test("it has its five parts, an entry for every device an ordinary account can place, and no device it cannot", () => {
  const guide = fs.readFileSync(fromRoot("AI-GUIDE.md"), "utf8");
  for (const part of ["# Part 1 — The rules", "# Part 2 — Scripts that work", "# Part 3 — The complete language reference", "# Part 4 — Every device you can place", "# Part 5 — Names to copy, and what cannot be placed"]) assert.ok(guide.includes(part), part);
  const part4 = guide.slice(guide.indexOf("# Part 4"), guide.indexOf("# Part 5"));
  for (const name of ["Trigger", "Button", "Text", "Property", "Spawn Pad", "Zone", "Item Granter", "Wire Repeater", "Lifecycle", "End Game"]) assert.ok(part4.includes(`### ${name}\n`), name);
  assert.ok(!part4.includes("### Achievement\n"), "a staff-only device has no entry among the placeable ones");
  assert.ok(guide.slice(guide.indexOf("# Part 5")).includes("Achievement"), "it is named among those that cannot be placed");
});
