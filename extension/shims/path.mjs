/** Stand-in for Node's "path" in the browser build: enough to put names of (never written) files together. */
const clean = (p) => {
  const out = [];
  for (const part of String(p).replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return (String(p).startsWith("/") ? "/" : "") + out.join("/");
};
export const sep = "/";
export const join = (...parts) => clean(parts.filter((p) => p !== undefined && p !== null && p !== "").join("/")) || ".";
export const resolve = (...parts) => {
  let at = "";
  for (const p of parts) at = String(p).startsWith("/") || /^[A-Za-z]:/.test(String(p)) ? String(p) : `${at}/${p}`;
  return clean(at.startsWith("/") || /^[A-Za-z]:/.test(at) ? at : `/${at}`);
};
export const dirname = (p) => {
  const s = clean(p);
  const i = s.lastIndexOf("/");
  return i <= 0 ? (s.startsWith("/") ? "/" : ".") : s.slice(0, i);
};
export const basename = (p, ext = "") => {
  const name = clean(p).split("/").pop() || "";
  return ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
};
export const extname = (p) => {
  const name = basename(p);
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i) : "";
};
export const isAbsolute = (p) => String(p).startsWith("/") || /^[A-Za-z]:/.test(String(p));
export const relative = (from, to) => clean(to);

export default { sep, join, resolve, dirname, basename, extname, isAbsolute, relative };
