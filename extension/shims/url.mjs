/** Stand-in for Node's "url" in the browser build. */
export const fileURLToPath = (u) => String(u || "file:///gkc-sdk/").replace(/^file:\/\//, "");
export const pathToFileURL = (p) => new URL(`file://${String(p).startsWith("/") ? "" : "/"}${p}`);
export default { fileURLToPath, pathToFileURL };
