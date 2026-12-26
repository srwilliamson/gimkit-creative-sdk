/** Stand-in for Node's global "process" in the browser build: no environment, no arguments. */
export const process = {
  env: {},
  argv: [],
  platform: "browser",
  versions: {},
  cwd: () => "/",
  exit: () => undefined,
  on: () => undefined,
  stdout: { write: () => true, isTTY: false },
  stderr: { write: () => true, isTTY: false },
};
