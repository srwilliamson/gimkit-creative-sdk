/**
 * Stand-in for Node's "fs" in the browser build of the SDK (see scripts/build-extension.mjs).
 * Nothing is read from or written to a disk. The lines the SDK would append to its log file
 * are handed to listeners instead: that is how the build menu shows the progress of a run.
 */
const listeners = new Set();

/** Be told every line the SDK logs. Returns a function that stops it. */
export function onLogLine(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const existsSync = () => false;
export const mkdirSync = () => undefined;
export const appendFileSync = (file, data) => {
  if (!/build\.log$/.test(String(file))) return;
  const line = String(data).replace(/\r?\n$/, "");
  for (const fn of listeners) {
    try {
      fn(line);
    } catch {
      /* a listener's mistake must not stop a build */
    }
  }
};
export const writeFileSync = () => undefined;
export const readFileSync = (file) => {
  throw new Error(`there are no files to read in the browser build (${file})`);
};
export const statSync = () => ({ size: 0, isFile: () => false, isDirectory: () => false });
export const readdirSync = () => [];
export const renameSync = () => undefined;
export const unlinkSync = () => undefined;
export const rmSync = () => undefined;
export const copyFileSync = () => undefined;

export default { existsSync, mkdirSync, appendFileSync, writeFileSync, readFileSync, statSync, readdirSync, renameSync, unlinkSync, rmSync, copyFileSync };
