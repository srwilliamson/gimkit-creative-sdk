import { group, test, assert, fromRoot } from "./harness.mjs";
import fs from "fs";
import { parseScript, GkcMap } from "../src/index.mjs";

group("smoke");
test("the output directory is a throwaway one", () => {
  assert.match(process.env.GKC_OUTPUT_DIR, /gkc-test-/);
});
test("every example parses", () => {
  for (const f of fs.readdirSync(fromRoot("examples"))) {
    if (!f.endsWith(".gkc")) continue;
    assert.ok(parseScript(fs.readFileSync(fromRoot("examples", f), "utf8")).length > 0, f);
  }
});
test("the measured runtime fixture rehearses without failures", async () => {
  const map = await GkcMap.rehearse({ quiet: true });
  const report = await map.run(fs.readFileSync(fromRoot("test/fixtures/runtime/measured.gkc"), "utf8"));
  assert.equal(report.failed.length, 0, JSON.stringify(report.failed));
});
