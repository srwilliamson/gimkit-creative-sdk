/**
 * The `.gkc` command language — plain-English-ish lines that compile to actions.
 *
 *   layout origin 72,72 gap 95,68
 *   place trigger "Forward Pass" at r6c0
 *   place property input1 at r1c0
 *   place item granter at r3c3                   // multi-word device types work unnamed
 *   place "Damage Boost" "DB" at r4c4            // any Gimkit device: quote the type if unknown
 *   property input1 = 0                          // position looked up by name
 *   property "weight1-1" = -80 at r2c0           // or explicit
 *   property title = "hi" type Text scope player
 *   button "Run NN" transmits nn-forward at r7c2
 *   button "Run NN" transmits nn-forward message "Run the network"
 *   trigger "Forward Pass" receives nn-forward   // position by name
 *   trigger "Step" receives go hidden delay 2 max 1
 *   text "=== XOR ===" size 32 at r0c0
 *   option "Forward Pass" "Trigger Delay" = 2    // any option by its sidebar label
 *   blocks "Forward Pass" {                      // multi-line block program (REPLACES existing code)
 *     set A = {input1}
 *     property output1 = A
 *   }
 *   blocks "Set input1=1": property input1 = 1   // one-liner
 *   blocks "Forward Pass" append { ... }         // keep existing blocks, add after them
 *   blocks "Result" on nn-done { text = ... }    // block code for event "when receiving on channel"
 *   blocks "Zone A" when triggered { ... }       // block code for event "when triggered"
 *   place lifecycle "Start" at r0c1 {            // any device, any option, by its label in the editor
 *     Event = Game Starts
 *     "When event occurs, transmit on" = start
 *   }
 *   options "Forward Pass" { Trigger Delay = 2; Max Triggers = 1 }
 *   option map "Game Clock" = "Count Up"         // map options
 *   wire "Run NN" -> "Forward Pass"              // wire: main output → main input
 *   wire "Run NN" "Button pressed" -> "Forward Pass" "Deactivate trigger"
 *   unwire "Run NN" -> "Forward Pass"  |  remove "Old Trigger"   // unwire takes the same connection names as wire
 *   read "Forward Pass"  |  read at r6c0         // show what a device is set to
 *   terrain "Grass" 240,240 to 249,243           // paint a box of tiles (tile numbers, not pixels)
 *   terrain "Boardwalk" 240,240 wall layer 2     // one tile, as a wall, on layer 2 (layers 1–5, default 3)
 *   terrain clear 240,240 to 249,243             // remove the tiles there (add "layer N" for one layer)
 *   wait 500 | wait 1.5s | click 100,200 | press e | screenshot after-place | prepare
 *
 * Positions: `at 400,300` (screen) | `at r2c1` (layout grid) | `at world 16000,16000` (map
 * coordinates) | `at "Device Name"` | omitted → by own name. A position is the last thing on
 * its line (before a { } body).
 * Comments: `# …` and `// …`, on a line of their own or after a command (a space after the #).
 * `place X "Name" at ...` also remembers Name → position for later lines.
 * Names with spaces must be quoted: place trigger "Forward Pass" at r0c0.
 */
import { normalizeDeviceType, DEVICE_TYPES } from "./actions.mjs";
import { parseProgram, lintProgram, PROP_REF_RE, PROP_REF_INNER } from "./blocks.mjs";
import { norm } from "./catalog.mjs";
import { declaredPropTypes, resolvePropTypes } from "./proptypes.mjs";

const NAME = `"[^"]+"|'[^']+'|[A-Za-z0-9_\\-.=]+`;
/** A position written as numbers: r2c1 (layout grid), 400,300 (screen) or world 16000,16000 (map). */
const COORDS = `r\\d+\\s*c\\d+|world\\s+-?\\d+\\s*,\\s*-?\\d+|-?\\d+\\s*,\\s*-?\\d+`;
const POS = `"[^"]+"|'[^']+'|${COORDS}`;
const POSITION_WORDS = 'r1c2, 100,200, world 100,200 or "Device Name"';
const PROPERTY_TYPES = { number: "Number", text: "Text", "true/false": "True/False", boolean: "True/False", bool: "True/False" };
const PROPERTY_SCOPES = new Set(["global", "player", "team"]);

/**
 * Device options with dedicated syntax. `option` is the option's real key in Gimkit's
 * schema (what the direct driver sets); `label` is a case-insensitive regex source matched
 * against the sidebar label text and `kind` the control to expect (what UI mode drives).
 * Every other option of every device is reachable with `option` / `options { }`.
 */
export const DEVICE_OPTIONS = {
  trigger: {
    hidden: { flag: true, option: "visibleInGame", label: "visible", display: "Visible In-Game", kind: "select", value: "No" },
    invisible: { flag: true, option: "visibleInGame", label: "visible", display: "Visible In-Game", kind: "select", value: "No" },
    visible: { flag: true, option: "visibleInGame", label: "visible", display: "Visible In-Game", kind: "select", value: "Yes" },
    delay: { option: "triggerDelay", label: "delay", display: "Trigger Delay", kind: "number" },
    max: { option: "maxTriggers", label: "max(imum)?\\s*triggers?", display: "Max Triggers", kind: "number" },
    transmits: { option: "channelToTrigger", label: "when triggered, transmit", display: "When triggered, transmit on", kind: "text" },
  },
  button: {
    message: { option: "guiMessage", label: "button message|message", display: "Button Message", kind: "text" },
    hidden: { flag: true, option: "visibleInGame", label: "visible", display: "Visible In-Game", kind: "select", value: "No" },
    visible: { flag: true, option: "visibleInGame", label: "visible", display: "Visible In-Game", kind: "select", value: "Yes" },
  },
  text: {
    size: { option: "fontSize", label: "text size|font size|size", display: "Text Size", kind: "number" },
    color: { option: "color", label: "text color", display: "Text Color", kind: "text" },
  },
};

/**
 * Take the quotes off a value that is one quoted text ("Hello", 'Hello'). A quote mark that is
 * only part of the words — He said "hi", Players', 5' 10" — stays.
 */
function unquote(s) {
  const t = String(s ?? "").trim();
  const q = t[0];
  if (t.length >= 2 && (q === '"' || q === "'") && t[t.length - 1] === q) return t.slice(1, -1);
  return t;
}

/**
 * Does the quote mark at text[i] open a quoted text? Only at the start of a word — the start of
 * the line, or after a space or one of = : ; , ( [ { — and only when the same mark closes it
 * later on that line. An apostrophe inside or after a word (Don't, Player's, Players') never does.
 */
function opensQuote(text, i) {
  return closingQuote(text, i) >= 0;
}

/** Where the quoted text that opens at text[i] closes, or -1 when that mark does not open one (see opensQuote). */
function closingQuote(text, i) {
  const ch = text[i];
  if (ch !== '"' && ch !== "'") return -1;
  // Straight after a letter or a digit it is part of the word: Don't, Players', 5' 10".
  if (i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1])) return -1;
  // A value in double quotes right after = or : may run over several lines — the way to write a
  // line break in a text. An apostrophe never does.
  const value = ch === '"' && /[=:]\s*$/.test(text.slice(Math.max(0, i - 12), i));
  for (let j = i + 1; j < text.length; j += 1) {
    if (text[j] === "\\") j += 1;
    else if (text[j] === "\n" && !value) return -1;
    else if (text[j] === ch) return j;
  }
  return -1;
}

/**
 * In a { } body, a value in double quotes right after = or : may run over several lines, and
 * may hold quote marks of its own ("She said "hi""). So it does not end at the next mark but
 * at the first one that is the LAST THING OF ITS ENTRY: before a line end, a ";", a comment or
 * the end of the body — and that is not the second of a pair on its line: in
 *     Header Text = "Line one            Header Text = "Welcome
 *     She said "hi""                       Content Text = He said "hi"
 * the left value ends at its last mark (the two before it are a pair inside the text); on the
 * right the two marks of the second line are a pair of their own, and the first value was
 * never closed.
 */
const endsEntry = (text, from) => /^[^\S\n]*(?:;|\n|$|#(?:\s|$)|\/\/)/.test(text.slice(from));
const afterEquals = (text, i) => /[=:][^\S\n]*$/.test(text.slice(Math.max(0, i - 12), i));

/**
 * Where the double-quoted value that opens at body[i] closes (see endsEntry), or -1.
 * A forgotten closing quote must not take the NEXT option's value for its own end
 * ({ A = "one; B = "two" }): a mark that opens another value, after this one's entry has run
 * out (a ";" or a line end lies between), means this one was never closed.
 */
function closingValueQuote(body, i) {
  let crossed = false;
  let marks = 0; // on this line, after the opening one
  for (let j = i + 1; j < body.length; j += 1) {
    const c = body[j];
    if (c === "\\") j += 1;
    else if (c === "\n") {
      crossed = true;
      marks = 0;
    } else if (c === ";") crossed = true;
    else if (c === '"') {
      marks += 1;
      if (marks % 2 === 1 && endsEntry(body, j + 1)) return j;
      if (crossed && afterEquals(body, j)) return -1;
    }
  }
  return -1;
}

/** A value that opens a double quote and never closes it ("Welcome). A mark only at the end (5' 10") is a letter. */
const unclosedQuote = (value) => /^"[^"]*$/.test(String(value).trim()) && String(value).trim().length > 1;

/** An error that belongs to a later line of a command that spans lines (0 = the command's first line). */
function lineError(message, lineOffset = 0) {
  const err = new Error(message);
  err.lineOffset = lineOffset;
  return err;
}

/**
 * The error parseScript throws: one "Line N: …" line for each problem ([{ line, message }]).
 * The lines are also on the error one by one, as `problems` (a list of texts, as the errors
 * of a JSON map spec carry them), for a caller that lists them itself.
 */
function scriptError(found) {
  const problems = found.map((p) => `Line ${p.line}: ${p.message}`);
  const err = new Error(problems.join("\n"));
  err.problems = problems;
  return err;
}

const countNewlines = (text) => text.split("\n").length - 1;

/**
 * Strip a trailing comment: `// …` or `# …`. A comment starts at the beginning of the
 * line or after a space, never inside quotes or a {property} name, so `https://…` stays
 * intact. A `#` must also be followed by a space (or end the line), so a colour like
 * `#ff0000` stays a value. `mode` is where the line is:
 *   "line"     a command line;
 *   "options"  inside a place/options { } body: the same rule, and a line may also START with #comment;
 *   "blocks"   inside a blocks { } body: every `#` after a space starts a comment (the block language's rule).
 */
function stripLineComment(line, mode = "line") {
  let inStr = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "{") {
      const close = line.indexOf("}", i);
      if (close > i && PROP_REF_INNER.test(line.slice(i + 1, close))) {
        i = close;
        continue;
      }
    }
    const fresh = i === 0 || /[\s;]/.test(line[i - 1]);
    if (fresh && ch === "#") {
      const spaced = i + 1 >= line.length || /\s/.test(line[i + 1]);
      const startsLine = mode === "options" && !line.slice(0, i).trim();
      if (mode === "blocks" || spaced || startsLine) return line.slice(0, i);
    }
    if (fresh && ch === "/" && line[i + 1] === "/") return line.slice(0, i);
    if (opensQuote(line, i)) inStr = ch;
  }
  return line;
}

/**
 * One line of a command that is not block code: its comment cut off and its braces counted,
 * like stripLineComment and braceDelta together — but knowing that a double-quoted VALUE in a
 * { } body may run over several lines, and that nothing inside such a value is a comment or a
 * brace. `depth` is how many { are open before this line; `valueOpen` whether such a value
 * is open at its start. Returns { text, delta, valueOpen }.
 */
function scanCommandLine(line, depth, valueOpen) {
  let delta = 0;
  let i = 0;
  // (The same rule as closingValueQuote: the last thing of its entry, and not the second of a pair on this line.)
  const closeOnLine = (from) => {
    let marks = 0;
    for (let j = from; j < line.length; j += 1) {
      if (line[j] === "\\") j += 1;
      else if (line[j] === '"') {
        marks += 1;
        if (marks % 2 === 1 && /^\s*(?:;|\}|$|#(?:\s|$)|\/\/)/.test(line.slice(j + 1))) return j;
      }
    }
    return -1;
  };
  if (valueOpen) {
    // A line that is only "}" ends the body all the same: a forgotten closing quote must not
    // take the rest of the file with it (the option's own check then says which quote is open).
    if (/^\s*\}\s*$/.test(line)) return { text: line, delta: -1, valueOpen: false };
    const close = closeOnLine(0);
    if (close < 0) return { text: line, delta: 0, valueOpen: true };
    i = close + 1;
  }
  let inStr = null;
  for (; i < line.length; i += 1) {
    const ch = line[i];
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "{") {
      const close = line.indexOf("}", i);
      if (close > i && PROP_REF_INNER.test(line.slice(i + 1, close))) {
        i = close;
        continue;
      }
    }
    const fresh = i === 0 || /[\s;]/.test(line[i - 1]);
    if (fresh && ch === "#") {
      const spaced = i + 1 >= line.length || /\s/.test(line[i + 1]);
      const startsLine = depth > 0 && !line.slice(0, i).trim();
      if (spaced || startsLine) return { text: line.slice(0, i), delta, valueOpen: false };
    }
    if (fresh && ch === "/" && line[i + 1] === "/") return { text: line.slice(0, i), delta, valueOpen: false };
    const inBody = depth + delta > 0;
    if (inBody && ch === '"' && afterEquals(line, i) && !(i > 0 && /[\p{L}\p{N}]/u.test(line[i - 1]))) {
      // A value in double quotes. It ends on this line at a mark that is the last thing of its entry…
      const close = closeOnLine(i + 1);
      if (close >= 0) {
        i = close;
        continue;
      }
      // …or it goes on in the next line — unless the marks on this line pair up with it ("a" b:
      // the quoted part simply ends there, as it always did), or another option's value opens
      // further on in the line ({ A = "one; B = "two" }: the first was never closed, which the
      // option's own check reports; here the line just has to be read to its end).
      let marks = 0;
      let first = -1;
      let crossed = false;
      let another = false;
      for (let j = i + 1; j < line.length && !another; j += 1) {
        if (line[j] === "\\") j += 1;
        else if (line[j] === ";") crossed = true;
        else if (line[j] === '"') {
          marks += 1;
          if (first < 0) first = j;
          if (crossed && afterEquals(line, j)) another = true;
        }
      }
      if (!another && marks % 2 === 0) return { text: line, delta, valueOpen: true };
      i = first;
      continue;
    }
    if (opensQuote(line, i)) inStr = ch;
    else if (ch === "{") delta += 1;
    else if (ch === "}") delta -= 1;
  }
  return { text: line, delta, valueOpen: false };
}

/** Count `{` / `}` that are outside quotes and are not `{property}` references. */
function braceDelta(line) {
  const stripped = line.replace(PROP_REF_RE, "");
  let depth = 0;
  let inStr = null;
  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (opensQuote(stripped, i)) inStr = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
  }
  return depth;
}

function splitLines(src) {
  // Keep `blocks ... { ... }` (and place/options) bodies together. Each command keeps its own
  // lines as they are in the file — one per line, indentation included — so a mistake inside
  // a body can be reported with its real line and column.
  const out = [];
  let cur = "";
  let depth = 0;
  let startLine = 0;
  let mode = "line";
  let valueOpen = false; // a double-quoted value of a { } body is open across lines
  let valueLine = 0;
  const lines = String(src).split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    // Block code has its own rules for # and quotes; every other command is read by scanCommandLine.
    const blocks = depth > 0 ? mode === "blocks" : /^\s*blocks?\b/i.test(lines[idx]);
    let line;
    let delta;
    if (blocks) {
      line = stripLineComment(lines[idx], depth > 0 ? mode : "line");
      delta = braceDelta(line);
    } else {
      const scan = scanCommandLine(lines[idx], depth, valueOpen);
      if (scan.valueOpen && !valueOpen) valueLine = idx + 1;
      ({ text: line, delta, valueOpen } = scan);
    }
    if (depth === 0 && !line.trim()) continue;
    if (depth === 0) {
      startLine = idx + 1;
      mode = /^\s*blocks?\b/i.test(line) ? "blocks" : "options";
      cur = line;
    } else cur += `\n${line}`;
    depth += delta;
    if (depth <= 0) {
      depth = 0;
      if (cur.trim()) out.push({ text: cur.trimEnd(), line: startLine });
      cur = "";
    }
  }
  if (cur.trim()) {
    if (depth > 0 && valueOpen) throw scriptError([{ line: valueLine, message: 'the quote that opens the value on this line is never closed — end the text with another " (a text in double quotes may run over several lines, but it has to end)' }]);
    if (depth > 0) throw scriptError([{ line: startLine, message: 'unclosed "{" — the { on this line is never closed. Put a } on a line of its own after the last line that belongs inside' }]);
    out.push({ text: cur.trimEnd(), line: startLine });
  }
  return out;
}

/**
 * Split "... at <pos>" off the end of a command: { head, at } (at is null when no position is
 * written). The word `at` only counts outside quotes. `bareName` is set when the position is
 * an unquoted device name (`at Other`), which a caller with free text before it cannot tell
 * from more text. `freeText`: what comes before is words without quotes (text Meet at 5,5
 * sharp), so an `at` that is not followed by exactly a position is part of those words.
 */
function splitAt(rest, line, { freeText = false } = {}) {
  const text = String(rest);
  // Every `at` that is a word of its own and has something after it.
  const starts = [];
  const re = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+/g;
  let w;
  while ((w = re.exec(text))) if (/^at$/i.test(w[0]) && text.slice(re.lastIndex).trim()) starts.push({ index: w.index, end: re.lastIndex });
  const shown = String(line ?? rest).trim();
  const extraAfter = (pos, extra) => {
    const hint = extra.startsWith("#")
      ? `A comment needs a space after the #:  # ${extra.slice(1).trim()}`
      : `The position is written last: put "${extra}" before "at ${pos}" (or inside the quotes, if it belongs to a text)`;
    return new Error(`Cannot parse "${shown}" — did not understand "${extra}" after the position ${pos}. ${hint}`);
  };
  // A position written out (r1c2, 100,200, world …, "Name") wins over an unquoted device name.
  for (const st of starts) {
    const tail = text.slice(st.end).trim();
    if (new RegExp(`^(?:${POS})$`, "i").test(tail)) return { head: text.slice(0, st.index).trim(), at: tail };
  }
  for (const st of starts) {
    const tail = text.slice(st.end).trim();
    const head = text.slice(0, st.index).trim();
    if (/^[A-Za-z0-9_\-. ]+$/.test(tail)) {
      // `at r1c2 extra` is a position with something after it, not a device called "r1c2 extra".
      const more = tail.match(new RegExp(`^(${COORDS})\\s+(\\S.*)$`, "i"));
      if (more && !freeText) throw extraAfter(more[1], more[2]);
      return { head, at: tail, bareName: true };
    }
  }
  for (const st of freeText ? [] : starts) {
    const more = text.slice(st.end).trim().match(new RegExp(`^(${POS})\\s+(\\S[\\s\\S]*)$`, "i"));
    if (more) throw extraAfter(more[1], more[2]);
  }
  return { head: text.trim(), at: null };
}

/** Split a string into whitespace-separated words, keeping quoted strings intact. */
function words(s) {
  const out = [];
  const re = /"[^"]*"|'[^']*'|\S+/g;
  let m;
  while ((m = re.exec(s))) out.push(m[0]);
  return out;
}

/**
 * Device type + optional name from the head of a place command:
 *   trigger "Forward Pass"  |  property input1  |  item granter  |  "Damage Boost" "DB"  |  damage boost "DB"
 */
function splitDeviceType(head, line) {
  const trimmed = head.trim();
  let m;
  if ((m = trimmed.match(/^("[^"]+"|'[^']+')\s*(.*)$/))) return { type: unquote(m[1]), rest: m[2].trim(), quotedType: true };
  const lower = trimmed.toLowerCase();
  const known = Object.keys(DEVICE_TYPES).sort((a, b) => b.length - a.length);
  for (const k of known) {
    if (lower === k) return { type: k, rest: "" };
    if (lower.startsWith(k + " ")) return { type: k, rest: trimmed.slice(k.length).trim() };
  }
  // Unknown type: words before a trailing quoted name are the type.
  if ((m = trimmed.match(/^(.*?)\s*("[^"]+"|'[^']+')$/))) {
    if (!m[1].trim()) throw new Error(`Cannot parse place command: "${line}" — missing device type before the name`);
    return { type: m[1].trim(), rest: m[2] };
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { type: parts[0], rest: "" };
  // Several unquoted words and no known prefix: it's an unnamed multi-word device type.
  return { type: trimmed, rest: "", unknownMultiWord: true };
}

function parseDeviceName(rest, line) {
  if (!rest) return undefined;
  const m = rest.match(new RegExp(`^(${NAME})$`));
  const position = new RegExp(`^(?:${COORDS})$`, "i");
  if (m && !position.test(rest)) return unquote(m[1]);
  // A position with the word "at" forgotten:  place trigger "T" r0c0  |  place trigger r0c0
  const noAt = rest.match(new RegExp(`^(?:("[^"]+"|'[^']+'|\\S+)\\s+)?(${COORDS})$`, "i"));
  if (noAt) {
    const fixed = line.slice(0, line.length - noAt[2].length).trimEnd();
    throw new Error(`Cannot parse place command: "${line}" — missing "at" before the position ${noAt[2]}: write ${line.endsWith(noAt[2]) ? `${fixed} at ${noAt[2]}` : `at ${noAt[2]}`}`);
  }
  // A quoted name followed by something else: the quotes are fine, the rest is not understood.
  const quoted = rest.match(/^("[^"]+"|'[^']+')\s*(\S[\s\S]*)$/);
  if (quoted) throw new Error(`Cannot parse place command: "${line}" — did not understand "${quoted[2]}" after the name ${quoted[1]}; expected: place <device type> "Name" at <pos>  (a position is ${POSITION_WORDS})`);
  // A name whose quote is never closed:  place trigger "Gate at r0c0
  const open = rest.match(/^(["'])([^"']*)$/);
  if (open) {
    const at = open[2].match(new RegExp(`^(.*?)\\s+at\\s+(${COORDS}|\\S.*)$`, "i"));
    const name = (at ? at[1] : open[2]).trim() || "Name";
    throw new Error(`Cannot parse place command: "${line}" — the quote that opens the name is never closed; end it with another ${open[1]}, for example: place trigger ${open[1]}${name}${open[1]} at ${at ? at[2] : "r0c0"}`);
  }
  throw new Error(`Cannot parse place command: "${line}" — a device name with spaces must be quoted, e.g. place trigger "${rest}" at r0c0`);
}

function parsePropertyValue(rawVal, line) {
  if (/^-?\d+(\.\d+)?$/.test(rawVal)) {
    const n = Number(rawVal);
    if (!Number.isInteger(n)) {
      throw new Error(
        `Property default ${rawVal} is not an integer in "${line}" — Gimkit stores whole numbers only. Scale it (e.g. ×100 → ${Math.round(n * 100)}) and divide in block code.`,
      );
    }
    return n;
  }
  if (/^(true|false)$/i.test(rawVal)) return rawVal.toLowerCase() === "true";
  // Not in quotes and not a number that can be read: a typing mistake in a number (1.2.3, 5.),
  // which must not quietly become a Text property.
  if (!/^["']/.test(rawVal)) {
    throw new Error(`Property default ${rawVal} is not a number in "${line}" — write a whole number like 12, or put it in quotes to store it as text: "${rawVal}"`);
  }
  return unquote(rawVal);
}

/** Literal option value: number, "text", yes/no/true/false, or a bare word. */
function parseOptionValue(raw) {
  const v = String(raw).trim();
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^(true|yes|on)$/i.test(v)) return true;
  if (/^(false|no|off)$/i.test(v)) return false;
  return unquote(v);
}

/**
 * Parse trailing device options (`hidden delay 2 max 1`, `message "Go"`, `size 24`)
 * against the DEVICE_OPTIONS table for that device kind.
 */
function parseDeviceOptions(rest, deviceKind, line) {
  const table = DEVICE_OPTIONS[deviceKind] || {};
  const toks = words(rest);
  const options = [];
  // The same setting written twice (delay 2 delay 3, hidden visible) is a mistake, not "the last one wins".
  const given = new Map(); // option key → { word, value }
  const once = (spec, word, value) => {
    const earlier = given.get(spec.option);
    if (earlier) {
      const show = (v) => (typeof v === "string" ? `"${v}"` : String(v));
      if (spec.flag || earlier.flag) {
        throw new Error(
          earlier.word === word
            ? `"${word}" is given twice in "${line}" — keep one`
            : `"${earlier.word}" and "${word}" are both given in "${line}" — they set the same thing (${spec.display}); keep one`,
        );
      }
      throw new Error(`"${word}" is given twice (${show(earlier.value)} and ${show(value)}) in "${line}" — keep one`);
    }
    given.set(spec.option, { word, value, flag: !!spec.flag });
  };
  for (let i = 0; i < toks.length; i += 1) {
    const key = toks[i].toLowerCase();
    const spec = Object.hasOwn(table, key) ? table[key] : null;
    if (!spec) {
      const allowed = Object.keys(table).join(", ");
      throw new Error(`Unknown ${deviceKind} option "${toks[i]}" in "${line}" — allowed: ${allowed}${allowed ? "" : "(none)"}. For anything else use: option "${deviceKind} name" "Sidebar Label" = value`);
    }
    if (spec.flag) {
      once(spec, key, spec.value);
      options.push({ key, option: spec.option, label: spec.label, display: spec.display, kind: spec.kind, value: spec.value });
      continue;
    }
    const raw = toks[i + 1];
    if (raw == null) throw new Error(`Option "${toks[i]}" needs a value in "${line}"`);
    i += 1;
    const value = spec.kind === "text" ? unquote(raw) : parseOptionValue(raw);
    if (spec.kind === "number" && typeof value !== "number") throw new Error(`Option "${key}" needs a number in "${line}", got ${JSON.stringify(value)}`);
    once(spec, key, value);
    options.push({ key, option: spec.option, label: spec.label, display: spec.display, kind: spec.kind, value });
  }
  return options;
}

/** Split a body into entries at newlines and `;` that are outside quotes: [{ text, line }] (line 0 = the body's first line). */
/**
 * In a { } body: does the quote mark at body[i] open a quoted text? As opensQuote — and when the
 * text would swallow a ";" or a line end, only if its closing mark is the last thing of its
 * entry. Otherwise a forgotten closing quote would take the NEXT option's opening quote for its
 * own end and swallow that option without a word.
 */
function quoteOpensHere(body, i) {
  return quoteCloseHere(body, i) >= 0;
}

/** Where the quoted text that opens at body[i] closes, or -1 when that mark opens none (see quoteOpensHere). */
function quoteCloseHere(body, i) {
  const ch = body[i];
  if (ch !== '"' && ch !== "'") return -1;
  // A value in double quotes: up to the mark that ends its entry, also over several lines.
  if (ch === '"' && afterEquals(body, i) && !(i > 0 && /[\p{L}\p{N}]/u.test(body[i - 1]))) {
    const whole = closingValueQuote(body, i);
    if (whole >= 0) return whole;
  }
  const close = closingQuote(body, i);
  if (close < 0) return -1;
  if (!/[;\n]/.test(body.slice(i + 1, close))) return close;
  const rest = body.slice(close + 1).match(/^[^\S\n]*(?:(?:#\s|\/\/).*)?(?=[;\n]|$)/);
  return rest ? close : -1;
}

function splitEntries(body) {
  const out = [];
  let cur = "";
  let curLine = 0;
  let lineNo = 0;
  const add = (ch) => {
    if (!cur.trim() && ch.trim()) curLine = lineNo;
    cur += ch;
  };
  const end = () => {
    out.push({ text: cur.trim(), line: curLine });
    cur = "";
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const close = quoteCloseHere(body, i);
    if (close >= 0) {
      // The quoted text whole, with whatever is in it (line ends, ";", quote marks of its own).
      for (let j = i; j <= close; j += 1) {
        add(body[j]);
        if (body[j] === "\n") lineNo += 1;
      }
      i = close;
    } else if (ch === "\n" || ch === ";") {
      end();
      if (ch === "\n") lineNo += 1;
    } else add(ch);
  }
  end();
  return out.filter((e) => e.text && !e.text.startsWith("#"));
}

/**
 * Body of `options "X" { ... }` / `place ... { ... }`: one `Label = value` per line (or
 * separated by `;`). The label is the option's name in the editor, quoted or not.
 * Returns { label: value } in order. `lineBase`: how many lines below the command's first
 * line the body starts, so a mistake is reported on its own line.
 */
function parseOptionsBody(body, line, lineBase = 0) {
  const changes = {};
  const raw = {};
  Object.defineProperty(changes, "raw", { value: raw, enumerable: false });
  let openSingle = null;
  const entries = splitEntries(body);
  const isOption = (text) => /^("[^"]+"|'[^']+'|[^=:"']+?)\s*[=:]\s*([\s\S]+)$/.test(text);
  for (const [at, entry] of entries.entries()) {
    const offset = lineBase + entry.line;
    // On the command's own line the command is quoted; on a later line the entry IS that line.
    const inLine = offset === 0 ? ` in "${line}"` : "";
    const m = entry.text.match(/^("[^"]+"|'[^']+'|[^=:"']+?)\s*[=:]\s*([\s\S]+)$/);
    if (!m && openSingle) {
      // The lines after a value that opened a single quote, up to the one that closes it: its other lines.
      let last = at;
      while (last < entries.length && !isOption(entries[last].text) && !/'\s*$/.test(entries[last].text)) last += 1;
      if (last < entries.length && /'\s*$/.test(entries[last].text) && !isOption(entries[last].text)) {
        throw lineError(`Cannot parse option "${openSingle.text}" — a text that goes over several lines is written in double quotes: ${openSingle.label} = "${openSingle.value.replace(/^'/, "")} … ${entries[last].text.replace(/'\s*$/, "")}"`, openSingle.offset);
      }
    }
    if (!m) throw lineError(`Cannot parse option "${entry.text}"${inLine} — expected: Label = value`, offset);
    // A value that opens a single quote and does not close it on its line ('Tis the season is fine;
    // remembered in case the next line turns out to be its second half).
    openSingle = /^'[^']*$/.test(m[2].trim()) ? { text: entry.text, label: m[1].trim(), value: m[2].trim(), offset } : null;
    const label = unquote(m[1]);
    // Words that cannot be kept as a label here (and that no option is called).
    if (label === "raw" || label === "__proto__") throw lineError(`Cannot parse option "${entry.text}"${inLine} — "${label}" is not the name of an option`, offset);
    // The same option is the same whatever its capitals or spaces ("trigger delay", "triggerDelay").
    const spelled = (s) => String(s).trim().toLowerCase().replace(/\s+/g, " ");
    const same = Object.keys(raw).find((k) => spelled(k) === spelled(label));
    if (same !== undefined) throw lineError(`Option "${same}" is set twice${inLine} (${raw[same]} and ${unquote(m[2])})${same === label ? "" : ` — "${label}" is the same option`} — keep one`, offset);
    // `A = 1, B = 2`: a comma does not separate options, so this would set A to the text "1, B = 2".
    const second = /^["']/.test(m[2]) ? null : m[2].match(/,\s*(?:"[^"]+"|'[^']+'|[A-Za-z][^,=:"']*?)\s*=\s*\S/);
    if (second) {
      const before = m[2].slice(0, second.index).trim();
      const after = m[2].slice(second.index + 1).trim();
      throw lineError(
        `Cannot parse option "${entry.text}"${inLine} — it looks like two options on one line. Separate them with ";" or put each on its own line: ${m[1]} = ${before}; ${after}  (if the comma belongs to the value, put the value in quotes)`,
        offset,
      );
    }
    // A value that opens a quote and never closes it: say so, instead of keeping the stray mark.
    if (unclosedQuote(m[2])) {
      throw lineError(`Cannot parse option "${entry.text}"${inLine} — the quote that opens the value is never closed; end it with another " (or leave the quotes out)`, offset);
    }
    changes[label] = parseOptionValue(m[2]);
    raw[label] = unquote(m[2]);
  }
  return changes;
}

/**
 * Split a trailing `{ ... }` body (outside quotes) off a command: { head, body, bodyStart }
 * (body null when absent; bodyStart is where the body begins in `text`).
 */
function splitBody(text, line) {
  let inStr = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (opensQuote(text, i)) inStr = ch;
    else if (ch === "{") {
      const rest = text.slice(i + 1);
      const close = rest.lastIndexOf("}");
      if (close < 0 || rest.slice(close + 1).trim()) throw new Error(`Cannot parse "${line}" — the { ... } body must end with "}"`);
      return { head: text.slice(0, i).trim(), body: rest.slice(0, close), bodyStart: i + 1 };
    }
  }
  return { head: text.trim(), body: null, bodyStart: -1 };
}

/** Index of the first `{` or `:` that is outside quotes (and not inside a `{prop}` ref). */
function findBodyStart(s) {
  let inStr = null;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inStr) {
      if (ch === "\\") i += 1;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (opensQuote(s, i)) inStr = ch;
    else if (ch === "{" || ch === ":") return i;
  }
  return -1;
}

/** Header of a blocks command: [at POS] [on CH | when triggered | when "Event"] [append|clear|replace]. */
function parseBlocksHeader(header, name, line) {
  const out = { at: null, mode: "replace", event: undefined };
  const toks = words(header);
  let eventWords = null;
  let modeWord = null;
  // A block code runs on ONE event: a second one is a mistake, not "the last one wins".
  const setEvent = (event, from, to) => {
    const written = toks.slice(from, to + 1).join(" ");
    if (out.event) {
      throw new Error(`blocks "${name}": two events are given (${eventWords} and ${written}) in "${line}" — a block code runs on one event. Keep one, or write a second blocks command for the other`);
    }
    out.event = event;
    eventWords = written;
  };
  for (let i = 0; i < toks.length; i += 1) {
    const w = toks[i].toLowerCase();
    if (w === "at") {
      let j = i + 1;
      // `at world 100,200`: map coordinates, as in place.
      const world = /^world$/i.test(toks[j] || "") && /^-?\d/.test(toks[j + 1] || "");
      if (world) j += 1;
      const pos = toks[j];
      if (!pos) throw new Error(`blocks "${name}": "at" needs a position in "${line}"`);
      // `at 100, 200` may have been split into several words
      let spec = pos;
      while (toks[j + 1] !== undefined && (/,\s*$/.test(spec) || (/^-?\d+$/.test(spec) && toks[j + 1] === ","))) {
        j += 1;
        spec += toks[j];
      }
      if (/^-?\d+,$/.test(spec) && toks[j + 1]) {
        j += 1;
        spec += toks[j];
      }
      if (world) spec = `world ${spec}`;
      if (!new RegExp(`^(?:${POS})$`, "i").test(spec)) throw new Error(`blocks "${name}": bad position "${spec}" in "${line}" — a position is ${POSITION_WORDS}`);
      if (out.at !== null) throw new Error(`blocks "${name}": the position is given twice (at ${out.at} and at ${spec}) in "${line}" — keep one`);
      out.at = spec;
      i = j;
    } else if (w === "on" || w === "receiving" || w === "receives") {
      let j = i + 1;
      if (toks[j] && /^(channel|on)$/i.test(toks[j])) j += 1;
      const ch = toks[j];
      if (!ch) throw new Error(`blocks "${name}": "on" needs a channel name in "${line}"`);
      setEvent({ kind: "channel", channel: unquote(ch) }, i, j);
      i = j;
    } else if (w === "when") {
      const what = toks[i + 1];
      if (!what) throw new Error(`blocks "${name}": "when" needs an event, e.g. when triggered  |  when "Button Pressed"  |  on <channel>`);
      const lw = what.toLowerCase();
      if (lw === "triggered") setEvent({ kind: "triggered" }, i, i + 1);
      else if (lw === "receiving" || lw === "receives") {
        let j = i + 2;
        if (toks[j] && /^(on|channel)$/i.test(toks[j])) j += 1;
        if (toks[j] && /^(on|channel)$/i.test(toks[j])) j += 1;
        if (!toks[j]) throw new Error(`blocks "${name}": "when receiving" needs a channel in "${line}"`);
        setEvent({ kind: "channel", channel: unquote(toks[j]) }, i, j);
        i = j;
        continue;
      } else setEvent({ kind: "custom", label: unquote(what) }, i, i + 1);
      i += 1;
    } else if (w === "append" || w === "clear" || w === "replace") {
      if (modeWord) throw new Error(`blocks "${name}": ${modeWord === w ? `"${w}" is given twice` : `"${modeWord}" and "${w}" are both given`} in "${line}" — keep one`);
      modeWord = w;
      out.mode = w;
    } else {
      throw new Error(`blocks "${name}": unexpected "${toks[i]}" in the header of "${line}" — expected [at <pos>] [on <channel> | when triggered] [append]`);
    }
  }
  return out;
}

/** How each command is written, for a command word that came with nothing (or nothing understood) after it. */
const USAGE = {
  layout: 'use "layout origin X,Y gap X,Y" or "layout fit ROWSxCOLS"',
  place: 'expected: place <device type> "Name" at <pos>  (for example: place trigger "Start" at r0c0)',
  property: "expected: property <name> = <value> [type Number|Text|True/False] [scope global|player|team] [at <pos>]",
  button: 'expected: button "Name" transmits <channel> [message "..."] [at <pos>]',
  trigger: 'expected: trigger "Name" receives <channel> [hidden] [delay N] [max N] [at <pos>]',
  text: 'expected: text "Hello" [size N] [color #RRGGBB] [at <pos>]',
  option: 'expected: option "Device Name" "Sidebar Label" = value [at <pos>]',
  options: 'expected: options "Device Name" { Label = value ... }',
  wire: 'expected: wire "From Device" ["output name"] -> "To Device" ["input name"]',
  unwire: 'expected: unwire "From Device" ["output name"] -> "To Device" ["input name"]',
  remove: 'expected: remove "Device Name"  or  remove at <pos>',
  blocks: 'expected: blocks "Name" [at <pos>] [on <channel>] [append] { ... }  or  blocks "Name": <one statement>',
  read: 'expected: read "Device Name"  or  read at <pos>',
  click: "expected: click X,Y  (for example: click 100,200)",
  press: "expected: press <key>  (for example: press e, press ctrl+z)",
  screenshot: "expected: screenshot [name]",
  prepare: "expected: prepare  (on a line of its own)",
};
const COMMAND_WORDS = { add: "place", put: "place", prop: "property", setting: "option", configure: "options", settings: "options", connect: "wire", disconnect: "unwire", delete: "remove", block: "blocks" };

/**
 * Parse one command line → action object (positions unresolved: `at` is a spec string
 * or null; `name` may be used to look the position up). Returns null for blank.
 *
 * `propTypes` (optional Map: property name → type) are the properties the script declares;
 * they are only used to count the blocks of a blocks command (the 75-block limit).
 * An error about a later line of a command that spans lines carries `lineOffset` (0 = the
 * command's first line), or `entries` ([{ lineOffset, message }]) when it lists several.
 */
export function parseCommand(command, options = null) {
  const propTypes = (options && options.propTypes) || null;
  const input = String(command ?? "");
  let line = input;
  const l = line.trim();
  if (!l) return null;
  let m;
  // Where `l` starts in `input`, and the line (0 = first) that offset `index` of `l` is on.
  const base = input.length - input.trimStart().length;
  const lineOf = (index) => countNewlines(input.slice(0, base + index));

  if ((m = l.match(/^layout\s+(.+)$/i))) {
    const a = { kind: "layout" };
    let rest = m[1];
    const take = (re, fn) => {
      const mm = rest.match(re);
      if (!mm) return;
      fn(mm);
      rest = `${rest.slice(0, mm.index)} ${rest.slice(mm.index + mm[0].length)}`;
    };
    take(/\borigin\s+(-?\d+)\s*,\s*(-?\d+)/i, (mm) => {
      a.originX = Number(mm[1]);
      a.originY = Number(mm[2]);
    });
    take(/\bgap\s+(\d+)\s*,\s*(\d+)/i, (mm) => {
      a.gapX = Number(mm[1]);
      a.gapY = Number(mm[2]);
    });
    take(/\bfit\s+(\d+)\s*(?:rows?)?\s*[x,]\s*(\d+)(?:\s*col(?:umn)?s?)?/i, (mm) => {
      a.fitRows = Number(mm[1]);
      a.fitCols = Number(mm[2]);
    });
    const usage = 'use "layout origin X,Y gap X,Y" or "layout fit ROWSxCOLS"';
    if (rest.trim()) throw new Error(`Cannot parse layout command: "${line}" — did not understand "${rest.trim().replace(/\s+/g, " ")}"; ${usage}`);
    if (a.originX == null && a.gapX == null && a.fitRows == null) throw new Error(`Cannot parse layout command: "${line}" — ${usage}`);
    if (a.fitRows != null && (a.originX != null || a.gapX != null)) throw new Error(`Cannot parse layout command: "${line}" — "fit" works out the origin and gap itself; use it on its own`);
    if (a.fitRows != null && (a.fitRows < 1 || a.fitCols < 1)) throw new Error(`Cannot parse layout command: "${line}" — fit needs at least 1 row and 1 column`);
    if (a.gapX != null && (a.gapX < 1 || a.gapY < 1)) throw new Error(`Cannot parse layout command: "${line}" — gaps must be at least 1`);
    return a;
  }

  if (/^prepare$/i.test(l)) return { kind: "prepare" };
  if ((m = l.match(/^wait\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?)?$/i))) {
    const unit = (m[2] || "ms").toLowerCase();
    const ms = Math.round(Number(m[1]) * (unit === "ms" ? 1 : 1000));
    if (unit === "ms" && !Number.isInteger(Number(m[1]))) throw new Error(`Cannot parse wait command: "${line}" — milliseconds must be whole (or use seconds: wait 1.5s)`);
    return { kind: "wait", ms };
  }
  if (/^wait\b/i.test(l)) throw new Error(`Cannot parse wait command: "${line}" — use "wait 500", "wait 500ms" or "wait 1.5s"`);
  if ((m = l.match(/^click\s+(-?\d+)\s*,\s*(-?\d+)$/i))) return { kind: "click", x: Number(m[1]), y: Number(m[2]) };
  if ((m = l.match(/^press\s+(\S+)$/i))) return { kind: "press", key: normalizeKey(m[1]) };
  if ((m = l.match(/^screenshot(?:\s+(\S+))?$/i))) return { kind: "screenshot", name: m[1] || undefined };
  if ((m = l.match(/^(?:note|say|#)\s*(.*)$/i))) return { kind: "note", text: m[1] };

  // place <type> ["Name"] at <pos>
  if ((m = l.match(/^(?:place|add|put)\s+([\s\S]+)$/i))) {
    const first = l.split("\n")[0];
    const parts = splitBody(m[1], first);
    const { head, at } = splitAt(parts.head, first);
    line = first;
    if (!head) throw new Error(`Cannot parse place command: "${line}" — missing device type; ${USAGE.place}`);
    const { type, rest, quotedType, unknownMultiWord } = splitDeviceType(head, line);
    if (!/^[A-Za-z][A-Za-z0-9 /'-]*$/.test(type)) throw new Error(`Cannot parse place command: "${line}" — bad device type "${type}"`);
    const name = parseDeviceName(rest, line);
    if (!at && !name) throw new Error(`Cannot parse place command: "${line}" — needs "at <pos>" (unnamed devices cannot be looked up later)`);
    const a = { kind: "place", deviceType: normalizeDeviceType(type), name, at };
    if (quotedType) a.quotedType = true;
    if (unknownMultiWord) a.unknownType = true;
    if (parts.body !== null) {
      const options = parseOptionsBody(parts.body, first, lineOf(l.length - m[1].length + parts.bodyStart));
      if (Object.keys(options).length) {
        a.options = options;
        a.raw = options.raw;
      }
    }
    return a;
  }

  // property <name> = <value> [type Number] [scope global] [at <pos>]
  if ((m = l.match(/^(?:set\s+)?(?:property|prop)\s+(.+)$/i))) {
    const { head, at } = splitAt(m[1], line);
    const mm = head.match(
      new RegExp(`^("[^"]+"|'[^']+'|[A-Za-z0-9_\\-.]+)\\s*=\\s*(-?[0-9.][0-9.]*|"[^"]*"|'[^']*'|true|false)((?:\\s+(?:type|scope)\\s+\\S+)*)$`, "i"),
    );
    if (!mm) {
      // 1e5: a number is written out in full.
      const sci = head.split("=").slice(1).join("=").trim().match(/^-?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+(?=\s|$)/);
      if (sci) {
        const n = Number(sci[0]);
        throw new Error(`Cannot parse property command: "${line}" — a number is written out in full${Number.isSafeInteger(n) ? `: write ${n}, not ${sci[0]}` : `, with digits only — "${sci[0]}" is not read as a number`}`);
      }
      if (/^[A-Za-z0-9_\-.]+(\s+[A-Za-z0-9_\-.]+)+\s*=/.test(head)) {
        throw new Error(`Cannot parse property command: "${line}" — a property name with spaces must be quoted: property "${head.split("=")[0].trim()}" = ...`);
      }
      if (/=\s*(?=[^\s"'\d\-tf])/i.test(head) || /[{}+*/]/.test(head.split("=").slice(1).join("="))) {
        throw new Error(`Cannot parse property command: "${line}" — the default must be a literal (number, "text", true/false). To compute a value at runtime use blocks: blocks "Trigger" { property x = ... }`);
      }
      throw new Error(`Cannot parse property command: "${line}" — expected: property <name> = <value> [type Number|Text|True/False] [scope global|player|team] [at <pos>]`);
    }
    const value = parsePropertyValue(mm[2], line);
    const inferredType = typeof value === "number" ? "Number" : typeof value === "boolean" ? "True/False" : "Text";
    let propertyType = inferredType;
    let scope = "global";
    const given = new Map(); // "type" / "scope" → the value written for it
    for (const opt of mm[3].matchAll(/(type|scope)\s+(\S+)/gi)) {
      const key = opt[1].toLowerCase();
      const val = opt[2];
      if (given.has(key)) {
        const before = given.get(key);
        throw new Error(before.toLowerCase() === val.toLowerCase() ? `"${key}" is given twice in "${line}" — keep one` : `"${key}" is given twice (${before} and ${val}) in "${line}" — keep one`);
      }
      given.set(key, val);
      if (key === "type") {
        const typeKey = String(val).toLowerCase();
        const t = Object.hasOwn(PROPERTY_TYPES, typeKey) ? PROPERTY_TYPES[typeKey] : undefined;
        if (!t) throw new Error(`Unknown property type "${val}" in "${line}" — use Number, Text or True/False`);
        propertyType = t;
      } else if (key === "scope") {
        const s = String(val).toLowerCase();
        if (!PROPERTY_SCOPES.has(s)) throw new Error(`Unknown property scope "${val}" in "${line}" — use global, player or team`);
        scope = s;
      }
    }
    if (propertyType !== inferredType) {
      throw new Error(`Property default ${JSON.stringify(value)} is ${inferredType} but type ${propertyType} was requested in "${line}"`);
    }
    const a = { kind: "property", name: unquote(mm[1]), default: value, propertyType, scope, at };
    if (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER) a.warning = `Default ${mm[2]} is beyond the exact integer range (±2^53); Gimkit will round it`;
    return a;
  }

  // button "Name" transmits <channel> [message "..."] [at <pos>]
  if ((m = l.match(/^button\s+(.+)$/i))) {
    const { head, at } = splitAt(m[1], line);
    const mm = head.match(new RegExp(`^(${NAME})\\s+(?:transmits?|sends?|broadcasts?|->|on|channel)\\s+(?:on\\s+)?(?:channel\\s+)?(${NAME})(?:\\s+(.*))?$`, "i"));
    if (!mm) throw new Error(`Cannot parse button command: "${line}" — expected: button "Name" transmits <channel> [message "..."] [at <pos>] (quote names/channels with spaces)`);
    const options = parseDeviceOptions(mm[3] || "", "button", line);
    return { kind: "button", name: unquote(mm[1]), channel: unquote(mm[2]), at, ...(options.length ? { options } : {}) };
  }

  // trigger "Name" receives <channel> [hidden|visible] [delay N] [max N] [at <pos>]
  if ((m = l.match(/^trigger\s+(.+)$/i))) {
    const { head, at } = splitAt(m[1], line);
    const mm = head.match(new RegExp(`^(${NAME})\\s+(?:receives?|listens?(?:\\s+to)?|<-|on|channel)\\s+(?:on\\s+)?(?:channel\\s+)?(${NAME})(?:\\s+(.*))?$`, "i"));
    if (!mm) throw new Error(`Cannot parse trigger command: "${line}" — expected: trigger "Name" receives <channel> [hidden] [delay N] [max N] [at <pos>] (quote names/channels with spaces; a trigger with no channel is: place trigger "Name" at <pos>)`);
    const options = parseDeviceOptions(mm[3] || "", "trigger", line);
    return { kind: "trigger", name: unquote(mm[1]), channel: unquote(mm[2]), at, ...(options.length ? { options } : {}) };
  }

  // text "content" [size N] [at <pos>]
  if ((m = l.match(/^text\s+(.+)$/i))) {
    const noContent = `Cannot parse text command: "${line}" — missing content: write the words to show in quotes, like text "Hello" at r0c0  (or: place text "Name" at r0c0)`;
    // `text at r0c0` would otherwise be read as a Text that says "at r0c0".
    if (/^at\s+\S/i.test(m[1])) throw new Error(noContent);
    const { head, at, bareName } = splitAt(m[1], line, { freeText: !/^["']/.test(m[1]) });
    // text Meet at noon: is "at noon" part of the words, or a device called noon?
    if (bareName && !/^["']/.test(head)) {
      throw new Error(`Cannot parse text command: "${line}" — cannot tell whether "at ${at}" belongs to the words to show or is a position. Put the words in quotes: text "${head} at ${at}"  (with a position: text "${head}" at "${at}")`);
    }
    let content = head;
    let options = [];
    const mm = head.match(/^("[^"]+"|'[^']+')\s+(.+)$/);
    if (mm) {
      content = mm[1];
      options = parseDeviceOptions(mm[2], "text", line);
    }
    if (unclosedQuote(content)) {
      throw new Error(`Cannot parse text command: "${line}" — the quote that opens the words is never closed; end it with another ", for example: text ${content.trim()}"${at ? ` at ${at}` : ""}`);
    }
    content = unquote(content);
    if (!content) throw new Error(noContent);
    return { kind: "text", text: content, name: content, at, ...(options.length ? { options } : {}) };
  }

  // option "Device" "Label" = value [at <pos>]
  if ((m = l.match(/^(?:option|set\s+option|setting)\s+(.+)$/i))) {
    const form = new RegExp(`^(${NAME})\\s+("[^"]+"|'[^']+')\\s*=\\s*(.+)$`);
    // A value of plain words (not in quotes, not a number or yes/no) may itself contain " at ".
    const whole = m[1].match(form);
    const freeText = !!whole && !/^["']/.test(whole[3]) && typeof parseOptionValue(whole[3].split(/\s+/)[0]) === "string";
    let { head, at, bareName } = splitAt(m[1], line, { freeText });
    let mm = head.match(form);
    if (!mm && whole && bareName) {
      // option "Sign" "Text" = at home: nothing stands before "at", so it is the value.
      mm = whole;
      at = null;
      bareName = false;
    }
    if (!mm) throw new Error(`Cannot parse option command: "${line}" — expected: option "Device Name" "Sidebar Label" = value [at <pos>]  (several at once: options "Device Name" { Label = value ... })`);
    if (unclosedQuote(mm[3])) {
      throw new Error(`Cannot parse option command: "${line}" — the quote that opens the value is never closed; end it with another " (or leave the quotes out)`);
    }
    const value = parseOptionValue(mm[3]);
    // option "P" "Header Text" = Meet at the gate: is "at the gate" part of the text, or a device called "the gate"?
    if (bareName && typeof value === "string" && !/^["']/.test(mm[3].trim())) {
      throw new Error(`Cannot parse option command: "${line}" — cannot tell whether "at ${at}" belongs to the value or is a position. Put the value in quotes: option ${mm[1]} ${mm[2]} = "${mm[3].trim()} at ${at}"  (with a position: option ${mm[1]} ${mm[2]} = "${mm[3].trim()}" at "${at}")`);
    }
    return { kind: "option", name: unquote(mm[1]), label: unquote(mm[2]), value, raw: { [unquote(mm[2])]: unquote(mm[3]) }, at };
  }

  // options "Device" [at <pos>] { Label = value ... }
  if ((m = l.match(/^(?:options|configure|settings)\s+([\s\S]+)$/i))) {
    const first = l.split("\n")[0];
    const parts = splitBody(m[1], first);
    if (parts.body === null) throw new Error(`Cannot parse options command: "${first}" — expected: options "Device Name" { Label = value ... }`);
    const { head, at } = splitAt(parts.head, first);
    const mm = head.match(new RegExp(`^(${NAME})$`));
    if (!mm) throw new Error(`Cannot parse options command: "${first}" — expected: options "Device Name" { Label = value ... } (quote names with spaces)`);
    const changes = parseOptionsBody(parts.body, first, lineOf(l.length - m[1].length + parts.bodyStart));
    if (!Object.keys(changes).length) throw new Error(`options "${unquote(mm[1])}" sets nothing in "${first}"`);
    return { kind: "option", name: unquote(mm[1]), changes, raw: changes.raw, at };
  }

  // wire "From" ["output"] -> "To" ["input"]   |   unwire "From" ["output"] -> "To" ["input"]
  if ((m = l.match(/^(wire|connect|unwire|disconnect)\s+(.+)$/i))) {
    const un = /^(unwire|disconnect)$/i.test(m[1]);
    const mm = m[2].match(new RegExp(`^(${NAME})(?:\\s+("[^"]+"|'[^']+'))?(?:\\s*(?:->|→)\\s*|\\s+to\\s+)(${NAME})(?:\\s+("[^"]+"|'[^']+'))?$`, "i"));
    if (!mm) throw new Error(`Cannot parse ${un ? "unwire" : "wire"} command: "${line}" — expected: wire "From Device" ["output name"] -> "To Device" ["input name"]`);
    const a = { kind: un ? "unwire" : "wire", from: unquote(mm[1]), to: unquote(mm[3]) };
    // unwire keeps the connection names exactly as wire does: naming one removes that wire only.
    if (mm[2]) a.fromConnection = unquote(mm[2]);
    if (mm[4]) a.toConnection = unquote(mm[4]);
    return a;
  }

  // terrain "Name" X,Y [to X2,Y2] [wall|floor] [layer N]   |   terrain clear X,Y [to X2,Y2] [layer N]
  if ((m = l.match(/^terrain\b\s*(.*)$/i))) {
    const usage = `Cannot parse terrain command: "${line}" — expected: terrain "Grass" 240,240 [to 249,243] [wall] [layer 1-5]  or  terrain clear 240,240 [to 249,243] [layer 1-5]  (positions are tile numbers)`;
    const num = "(-?\\d+(?:\\.\\d+)?)";
    const mm = m[1].match(new RegExp(`^("[^"]*"|'[^']*'|[A-Za-z][\\w' -]*?)\\s+(?:(?:at|from)\\s+)?(?:tiles?\\s+)?${num}\\s*,\\s*${num}(?:\\s+(?:to|-|→|->)\\s*(?:tiles?\\s+)?${num}\\s*,\\s*${num})?((?:\\s+(?:wall|floor|layer\\s+-?\\d+))*)$`, "i"));
    if (!mm) throw new Error(usage);
    const what = unquote(mm[1]);
    const clear = /^(clear|remove|erase|none)$/i.test(what) && !/^["']/.test(mm[1]);
    const flags = mm[6] || "";
    const a = { kind: "terrain", x1: Number(mm[2]), y1: Number(mm[3]), x2: Number(mm[4] ?? mm[2]), y2: Number(mm[5] ?? mm[3]) };
    if (clear) a.clear = true;
    else a.terrain = what;
    const layers = [...flags.matchAll(/layer\s+(-?\d+)/gi)].map((x) => x[1]);
    if (layers.length > 1) throw new Error(`Cannot parse terrain command: "${line}" — "layer" is given twice (${layers.join(" and ")}) — keep one`);
    const layer = layers.length ? [null, layers[0]] : null;
    if (layer) a.layer = Number(layer[1]);
    if (/\bwall\b/i.test(flags) && /\bfloor\b/i.test(flags)) throw new Error(`Cannot parse terrain command: "${line}" — "wall" and "floor" are both given — keep one`);
    if (/\bwall\b/i.test(flags)) {
      if (clear) throw new Error(`terrain clear takes no "wall" — it removes whatever is there: "${line}"`);
      a.wall = true;
    }
    return a;
  }

  // remove "Device"   |   remove at <pos>
  if ((m = l.match(/^(?:remove|delete)\s+(?:device\s+)?(.+)$/i))) {
    const { head, at } = splitAt(m[1], line);
    const usage = `Cannot parse remove command: "${line}" — expected: remove "Device Name"  or  remove at <pos>`;
    if (head && !new RegExp(`^(${NAME})$`).test(head)) throw new Error(usage);
    if (!head && !at) throw new Error(usage);
    return { kind: "remove", name: head ? unquote(head) : undefined, at };
  }

  // blocks "Name" [at <pos>] [on <channel> | when triggered] [append|clear] { program }   |   blocks "Name" [...]: one-liner
  if ((m = l.match(new RegExp(`^blocks?\\s+(${NAME})([\\s\\S]*)$`, "i")))) {
    const first = l.split("\n")[0];
    const name = unquote(m[1]);
    const rest = m[2];
    const bodyAt = findBodyStart(rest);
    if (bodyAt < 0) throw new Error(`Cannot parse blocks command: "${first}" — ${USAGE.blocks}`);
    const header = rest.slice(0, bodyAt).trim();
    // The program is read where it stands in `input` (not from a copy), so a mistake in it
    // is found on its own line and column.
    const restStart = base + l.length - rest.length;
    let from = restStart + bodyAt + 1;
    let to = restStart + rest.length;
    if (rest[bodyAt] === "{") {
      const close = rest.lastIndexOf("}");
      if (close <= bodyAt || rest.slice(close + 1).trim()) throw new Error(`blocks "${name}": the program body must end with "}"`);
      to = restStart + close;
    }
    while (from < to && /\s/.test(input[from])) from += 1;
    while (to > from && /\s/.test(input[to - 1])) to -= 1;
    const program = input.slice(from, to);
    const { at, mode, event } = parseBlocksHeader(header, name, first);
    if (!program) throw new Error(`blocks "${name}" has an empty program in "${first}"`);
    // Each mistake goes with the line it is on (counted from the command's first line).
    const blocksError = (found) => {
      const err = new Error(`blocks "${name}": ${found.map((f) => f.message).join("\n")}`);
      err.entries = found.map((f) => ({ lineOffset: Number.isInteger(f.line) ? f.line - 1 : 0, message: `blocks "${name}": ${f.inScript || f.message}` }));
      return err;
    };
    // Appended statements join the code the device already has and share its variables.
    const appended = mode === "append";
    let ast;
    try {
      ast = parseProgram(input, { lint: false, from, to });
    } catch (err) {
      // In a script the line number goes in front; here the line's own text is enough.
      throw blocksError([{ line: err.line, message: err.message, inScript: err.plain === undefined ? err.message : `${err.plain} ("${err.lineText}")` }]);
    }
    // The property types only count blocks here; whether they fit is judged by the runner,
    // which checks every block code again with the devices it knows.
    const lint = lintProgram(ast, { appended, countTypes: propTypes });
    if (lint.errors.length) {
      // Too many blocks, and the program reads a property whose type this script does not say:
      // the map's own property may make it fewer (number({p}) of a Number property) — or more.
      // Then it is not for the parser to refuse; the check counts again, with the map's properties.
      const tooMany = (e) => /^Program needs \d+ blocks/.test(e);
      const typeUnknown = (lint.propsRead || []).some((p) => !(propTypes && propTypes.has(p)));
      if (!(typeUnknown && lint.errors.every(tooMany))) throw blocksError(lint.errors.map((message, i) => ({ line: lint.errorLines[i], message })));
    }
    const a = {
      kind: "blocks",
      name,
      at,
      clear: mode !== "append",
      program,
      ast,
      warnings: lint.warnings,
    };
    if (event) a.event = event;
    return a;
  }

  // read "Device"   |   read at <pos>   |   read "Device" at <pos>
  if ((m = l.match(/^read\s+(?:property\s+)?(.+)$/i))) {
    let { head, at } = splitAt(m[1], line);
    // A position written without "at" (read r1c1) is still a position.
    if (!at && new RegExp(`^(?:${COORDS})$`, "i").test(head)) {
      at = head;
      head = "";
    }
    if (head && !new RegExp(`^(?:${NAME}|[A-Za-z0-9_\\-.]+(?:\\s+[A-Za-z0-9_\\-.]+)*)$`).test(head)) throw new Error(`Cannot parse read command: "${line}" — ${USAGE.read}`);
    // No "at" key unless a position was written: a name alone is looked up on the map.
    const a = { kind: "read" };
    if (head) a.name = unquote(head);
    if (at) a.at = at;
    return a;
  }

  // A command word with nothing (or nothing understood) after it: show how it is written.
  const firstLine = l.split("\n")[0];
  const word = firstLine.split(/\s+/)[0].toLowerCase();
  const known = Object.hasOwn(COMMAND_WORDS, word) ? COMMAND_WORDS[word] : word;
  if (Object.hasOwn(USAGE, known)) throw new Error(`Cannot parse ${known} command: "${firstLine}" — ${USAGE[known]}`);
  throw new Error(`Unknown command: "${firstLine}"`);
}

/** Map friendly key names onto Playwright's. */
function normalizeKey(key) {
  const k = key.trim();
  if (k.length === 1) return k.toLowerCase();
  if (k.split("+").some((p) => !p.trim())) {
    throw new Error(`Cannot parse press command: "press ${k}" — write the keys with + between them, for example press ctrl+z (the plus key itself is written: plus, as in press ctrl+plus)`);
  }
  const parts = k.split("+").map((p) => {
    if (/^plus$/i.test(p)) return "+";
    const lower = p.toLowerCase();
    const map = { ctrl: "Control", control: "Control", cmd: "Meta", meta: "Meta", alt: "Alt", shift: "Shift", esc: "Escape", escape: "Escape", enter: "Enter", return: "Enter", tab: "Tab", space: " ", del: "Delete", delete: "Delete", backspace: "Backspace" };
    if (map[lower]) return map[lower];
    return p.length === 1 ? lower : p[0].toUpperCase() + p.slice(1);
  });
  return parts.join("+");
}

/**
 * Parse a whole `.gkc` script → array of unresolved actions. Throws with the line number on
 * error — the line of the mistake itself, also inside a body that spans lines. Several
 * mistakes in one block program give one line each ("Line N: …"); the error's `problems`
 * holds those lines as a list.
 */
export function parseScript(src, opts) {
  const actions = [];
  const commands = splitLines(src);
  // The types of the properties this script declares (wherever in the script, as the runner
  // knows them when it builds — see src/proptypes.mjs): a blocks command is counted with them,
  // because number({p}) needs fewer blocks for a Number property and a text function one more.
  // Every way of saying a type counts: a property line, place property { Property Type = … },
  // an options line, and a remove. Whether the types fit is the runner's check.
  // (opts.propTypes: properties declared somewhere else — the devices of a JSON map, for its "then" lines.)
  const said = [];
  for (const { text } of commands) {
    if (!/^\s*(?:(?:set\s+)?prop(?:erty)?|place|add|put|options?|set\s+option|settings?|configure|remove|delete)\s/i.test(text)) continue;
    try {
      const a = parseCommand(text);
      if (a) said.push(a);
    } catch {
      /* a mistake in this line is reported in its turn, below */
    }
  }
  const propTypes = resolvePropTypes(declaredPropTypes(said), opts && opts.propTypes ? opts.propTypes : null);
  for (const { text, line } of commands) {
    let a;
    try {
      a = parseCommand(text, { propTypes });
    } catch (err) {
      if (Array.isArray(err.entries) && err.entries.length) throw scriptError(err.entries.map((e) => ({ line: line + e.lineOffset, message: e.message })));
      throw scriptError([{ line: line + (Number.isInteger(err.lineOffset) ? err.lineOffset : 0), message: err.message }]);
    }
    if (!a) continue;
    actions.push({ ...a, line, source: text.trim().split("\n")[0].slice(0, 80) });
  }
  return actions;
}
