/**
 * Tiny test harness. A test file (test/<name>.test.mjs) registers its tests while it is
 * imported; test/run-tests.mjs imports the files and runs what they registered.
 *
 *   import { group, test, assert } from "./harness.mjs";
 *   group("layout");
 *   test("r1c2 resolves", () => { assert.equal(1, 1); });
 */
import assert from "assert/strict";
import path from "path";
import { fileURLToPath } from "url";

export { assert };

/** The repository root, and a helper for paths inside it. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const fromRoot = (...parts) => path.join(ROOT, ...parts);

const registered = [];
let currentGroup = "";

/** Start a named group; the tests registered after it are listed under it. */
export function group(name) {
  currentGroup = String(name);
}

/** Register a test. `fn` may be async; it fails by throwing. */
export function test(name, fn) {
  registered.push({ group: currentGroup, name: String(name), fn });
}

/** Take (and clear) everything registered so far. Used by the runner. */
export function takeRegistered() {
  currentGroup = "";
  return registered.splice(0, registered.length);
}

/** Run `fn` and resolve with the error it throws (failing if it does not throw). */
export async function errorOf(fn) {
  try {
    await fn();
  } catch (err) {
    return err;
  }
  throw new assert.AssertionError({ message: "expected an error, but nothing was thrown" });
}
