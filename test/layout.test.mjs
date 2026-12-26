/**
 * Layout (src/layout.mjs): grid cells → screen positions, named devices, map positions,
 * and the part of the editor window the click driver can reach.
 *
 * Ported from the old single-file suite. Changed on purpose since then: the default
 * origin is 100,120 (72,72 sat under the editor's top-left toolbar), there is one safe
 * zone for checking, fitting and clicking, and "layout fit" stays inside it.
 */
import { group, test, assert } from "./harness.mjs";
import { Layout } from "../src/index.mjs";

group("layout");

test("grid → coords, named lookup, string specs", () => {
  const L = new Layout({ originX: 72, originY: 72, gapX: 95, gapY: 68 });
  assert.deepEqual(L.grid(1, 2), { x: 262, y: 140 });
  assert.deepEqual(L.resolve("r1c2"), { x: 262, y: 140 });
  assert.deepEqual(L.resolve("400,300"), { x: 400, y: 300 });
  L.remember("Run NN", { x: 1, y: 2 }, "Button");
  assert.deepEqual(L.resolve('"Run NN"'), { x: 1, y: 2 });
  assert.deepEqual(L.resolve("run nn"), { x: 1, y: 2 });
  assert.equal(L.resolve("nope"), null);
});

test("the default grid starts at 100,120, clear of the editor's top-left toolbar", () => {
  const L = new Layout();
  assert.deepEqual([L.originX, L.originY], [100, 120]);
  assert.deepEqual(L.grid(0, 0), { x: 100, y: 120 });
  assert.deepEqual(L.grid(1, 2), { x: 100 + 2 * L.gapX, y: 120 + L.gapY });
  assert.ok(Layout.inSafeZone(L.grid(0, 0), { width: 1500, height: 900 }));
});

test("positions can also be given as objects, and as map coordinates", () => {
  const L = new Layout({ originX: 72, originY: 72, gapX: 95, gapY: 68 });
  assert.deepEqual(L.resolve({ row: 1, col: 2 }), { x: 262, y: 140 });
  assert.deepEqual(L.resolve({ x: 5, y: 6 }), { x: 5, y: 6 });
  L.remember("Run NN", { x: 1, y: 2 }, "Button");
  assert.deepEqual(L.resolve({ at: "Run NN" }), { x: 1, y: 2 });
  assert.deepEqual(L.lookup("RUN NN"), { x: 1, y: 2, type: "Button" });
  // "world X,Y" is a spot on the map itself, wherever the camera looks.
  assert.deepEqual(L.resolve("world 16000,16000"), { x: 16000, y: 16000, world: true });
  assert.deepEqual(L.resolve({ world: [16000, 16000] }), { x: 16000, y: 16000, world: true });
  L.remember("Far", { x: 16000, y: 16000, world: true }, "Trigger");
  assert.deepEqual(L.resolve("Far"), { x: 16000, y: 16000, world: true });
  assert.equal(L.resolve(""), null);
  assert.equal(L.resolve(null), null);
});

test("the safe zone is the part of the window where a click reaches the map", () => {
  const vp = { width: 1500, height: 900 };
  const z = Layout.safeZone(vp);
  // left toolbar, top bar, the device sidebar (opens at about half the width), bottom bar
  assert.deepEqual(z, { left: 50, top: 76, right: 770, bottom: 798 });
  assert.equal(Layout.inSafeZone({ x: 100, y: 120 }, vp), true);
  assert.equal(Layout.inSafeZone({ x: 72, y: 72 }, vp), false, "the old default origin is under the toolbar");
  assert.equal(Layout.inSafeZone({ x: 1400, y: 300 }, vp), false, "under the device sidebar");
  assert.equal(Layout.inSafeZone({ x: 100, y: 850 }, vp), false, "under the bottom bar");
});

test("fitToViewport shrinks gaps to fit", () => {
  // The old test allowed the grid to end 105 px above the bottom edge. The rule now is the
  // safe zone itself: every cell of a fitted grid must be somewhere a click reaches.
  for (const [vp, rows, cols] of [
    [{ width: 1200, height: 700 }, 10, 3],
    [{ width: 1500, height: 900 }, 6, 8],
    [{ width: 1500, height: 900 }, 12, 5],
    [{ width: 1920, height: 1080 }, 10, 10],
  ]) {
    const L = new Layout().fitToViewport(vp, rows, cols);
    for (const cell of [L.grid(0, 0), L.grid(rows - 1, 0), L.grid(0, cols - 1), L.grid(rows - 1, cols - 1)]) {
      assert.ok(Layout.inSafeZone(cell, vp), `${rows}x${cols} in ${vp.width}x${vp.height}: cell (${cell.x},${cell.y}) is outside ${JSON.stringify(Layout.safeZone(vp))}`);
    }
  }
  // 10 rows do not fit a 700 px high window at the default row gap, so the gap shrinks.
  const small = new Layout().fitToViewport({ width: 1200, height: 700 }, 10, 3);
  assert.ok(small.gapY < new Layout().gapY, `row gap ${small.gapY}`);
});
