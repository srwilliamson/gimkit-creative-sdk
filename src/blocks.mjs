/**
 * Block programs: write Gimkit block code as text and parse it to an AST. The AST is
 * compiled offline (src/blockjson.mjs) into the exact JSON Gimkit's block editor saves.
 *
 * Text syntax (one statement per line or `;`-separated):
 *
 *   set A = {input1}                      // variable A = Get Property "input1"
 *   set Z1 = {bias1} + A * {weight1-1}    // arithmetic on vars/props/numbers (+ - * / %)
 *   if Z1 < 0 then set Z1 = 0             // single-line if [else <stmt>]
 *   if A > 1 and B == 0 { ... }           // and / or / not, true / false
 *   if A > 1 { ... } else if A < 0 { ... } else { ... }
 *   property output1 = A                  // Set Property "output1" = A
 *   property net = round(({H1}*{w31} + H2*{w32}) / 100 + {bias3})
 *   property label = "hello"              // text literal → Text block
 *   text = "XOR = " + {net_output}        // Set Text (Text devices); + with text = join
 *   broadcast "nn-done"                   // Broadcast Message On Channel
 *   relu H1                               // sugar: if H1 < 0 then set H1 = 0
 *   var X                                 // declare a variable read before it is set
 *   block "Add Activity Feed Item For Everyone" "Hello"      // any Gimkit block by its name
 *   # comment  |  // comment
 *
 *   X += 1 ; X -= 2 ; change X by 3       // "change X by" block
 *   property score += 10                  // read-modify-write a property
 *   notify("Title", "Body")               // any statement block as a call (see README)
 *   feed("Hello everyone")                // activity feed (feed_player / feed_host)
 *
 * Operators: + - * / % ^   < > <= >= == !=   and or not
 * Functions: round floor ceil abs sqrt neg ln log10 exp pow10 sin cos tan asin acos atan
 *   random(a,b) text(x) number(x) len(x) commas(n)
 *   iseven isodd isprime iswhole ispositive isnegative divisible(a,b)
 *   substr(s,from,to) charat(s,i) firstchar(s) lastchar(s) randomchar(s) indexof(s,x) lastindexof(s,x)
 *   teamscore(n) islive() isassignment() gametime()   — plus any value block by name: get_minutes()
 * Player data: player.name .id .team .score .health .shield ; other.name .team .id .prop("x")
 *
 * Identifiers: bare `A` = variable, `{name}` or prop(name) = Property device.
 * Anything goes inside braces: {weight1-1} {Forward Pass} {Score ✓}. Bare
 * identifiers are letters/digits/underscore only — `weight1-1` outside braces
 * is `weight1 - 1`, which the linter rejects (variable never assigned).
 */

import { compileProgram } from "./blockjson.mjs";
import { blockSpec, findBlockType, norm } from "./catalog.mjs";

// Inner text of `{...}` that counts as a property reference (vs. an if-block body):
// starts with a non-space, contains no `{ } = ;` or newline (statement bodies do).
export const PROP_REF_INNER = /^[^\s{}=;\n][^{}=;\n]*$/;
export const PROP_REF_RE = /\{[^\s{}=;\n][^{}=;\n]*\}/g;

/** Gimkit's per-workspace block cap (documented "75 blocks per block code"). */
export const BLOCK_CAP = 75;

const KEYWORDS = new Set(["if", "else", "then", "set", "let", "var", "declare", "property", "prop", "relu", "broadcast", "text", "block", "and", "or", "not", "true", "false", "settext", "other", "player"]);
const TEXT_FUNCS = new Set(["text", "str", "tostring"]);

/** name(x) → one-argument blocks. */
const FN1 = {
  round: "round", floor: "floor", ceil: "ceil", abs: "abs", sqrt: "sqrt", neg: "neg", ln: "ln", log10: "log10", exp: "exp", pow10: "pow10",
  sin: "sin", cos: "cos", tan: "tan", asin: "asin", acos: "acos", atan: "atan",
  len: "len", length: "len", commas: "commas", firstchar: "firstchar", lastchar: "lastchar", randomchar: "randomchar", teamscore: "teamscore",
};
const FN2 = { random: "random", randint: "random", charat: "charat", char: "charat", letter: "charat", indexof: "indexof", find: "indexof", lastindexof: "lastindexof", findlast: "lastindexof", divisible: "divisible", isdivisible: "divisible" };
const NUMBER_TESTS = { iseven: "even", isodd: "odd", isprime: "prime", iswhole: "whole", ispositive: "positive", isnegative: "negative" };
const GAME_FUNCS = { islive: "live", isassignment: "assignment", gametime: "seconds", secondsintogame: "seconds" };
const PLAYER_FIELDS = { name: "name", id: "id", team: "team", teamnumber: "team", score: "score", health: "health", shield: "shield" };
const OTHER_FIELDS = { name: "name", id: "id", team: "team", teamnumber: "team" };
/** Short names for device value blocks: minutes() → "Get Minutes". Any block also works by its own name. */
const VALUE_BLOCK_ALIASES = {
  minutes: "get_minutes", seconds: "get_seconds", timeleft: "get_time_left_formatted", playercount: "get_player_count",
  playerx: "player_position_detector_player_x_position", playery: "player_position_detector_player_y_position",
  amount: "get_amount", zombies: "active_zombies_count", prophealth: "get_current_prop_health", prophealthpercent: "get_current_prop_health_percent",
  propmaxhealth: "get_max_prop_health", action: "get_called_action_name",
};
/** Short names for statement blocks: notify("a", "b") → "Send Notification". */
const STATEMENT_BLOCK_ALIASES = {
  notify: "send_custom_notification", damage: "damage_custom", heal: "grant_health_custom", image: "set_image", framecolor: "set_frame_color",
  textcolor: "set_text_color", header: "set_header", content: "set_content", objective: "set_assignment_objective",
  percent: "set_percentage_complete", addpercent: "increment_percentage_complete",
};
const FEED_CALLS = { feed: "everyone", feedall: "everyone", feedplayer: "player", feedhost: "host" };

// ---------------------------------------------------------------- where things are in the text
/**
 * The place of offset `pos` in `src`: its line (1 = the first line of src), its column in
 * that line, and the text of the line (only the part between `from` and `to`, the program).
 */
function locate(src, pos, from = 0, to = src.length) {
  const p = Math.max(0, Math.min(pos, src.length));
  const lineStart = p === 0 ? 0 : src.lastIndexOf("\n", p - 1) + 1;
  let lineEnd = src.indexOf("\n", p);
  if (lineEnd < 0) lineEnd = src.length;
  let line = 1;
  for (let i = 0; i < lineStart; i += 1) if (src[i] === "\n") line += 1;
  return { line, column: p - lineStart + 1, text: src.slice(Math.max(lineStart, from), Math.max(lineStart, from, Math.min(lineEnd, to))).trim() };
}

/**
 * An error at a known place of the program text. The message ends with the line and its
 * text; `line`, `lineText` and `plain` (the message without that ending) are also on the
 * error, for a caller that knows the line's number in a larger file.
 */
function sourceError(msg, src, pos, from = 0, to = src.length) {
  const at = locate(src, pos, from, to);
  const err = new Error(`${msg} (line ${at.line}: "${at.text}")`);
  err.plain = msg;
  err.line = at.line;
  err.lineText = at.text;
  return err;
}

/** A number written out in full (JavaScript would print 1e+21 or 1e-7, which the language does not read). */
function plainNumber(n) {
  const text = String(n);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const [, sign, whole, fraction = "", exponent] = m;
  const shift = Number(exponent);
  const digits = whole + fraction;
  if (shift < 0) return `${sign}0.${"0".repeat(Math.max(0, -shift - whole.length))}${digits}`;
  if (shift >= fraction.length) return sign + digits + "0".repeat(shift - fraction.length);
  return `${sign}${digits.slice(0, whole.length + shift)}.${digits.slice(whole.length + shift)}`;
}

/**
 * Where each parsed statement came from: { src, pos, end } (offsets of its first and last
 * character in the text it was parsed from). Kept beside the syntax tree, not in it, so the
 * tree stays plain data; a statement built by hand simply has no entry.
 */
const ORIGIN = new WeakMap();

/** The line a statement starts on, counted from the first line of the text it was parsed from (null if unknown). */
function statementLine(statement) {
  const o = statement && typeof statement === "object" ? ORIGIN.get(statement) : null;
  return o ? locate(o.src, o.pos).line : null;
}

/** A statement in the words it was written with (its first line); written back from the tree when that is not known. */
function describeStatement(statement) {
  const o = statement && typeof statement === "object" ? ORIGIN.get(statement) : null;
  const written = o ? o.src.slice(o.pos, o.end).split("\n")[0].trim() : "";
  return written || formatProgram({ statements: [statement] }).split("\n")[0];
}

// ---------------------------------------------------------------- tokenizer
function readString(s, i, to, from) {
  const q = s[i];
  let out = "";
  let j = i + 1;
  while (j < to) {
    const ch = s[j];
    if (ch === "\\" && j + 1 < to) {
      const nx = s[j + 1];
      out += nx === "n" ? "\n" : nx === "t" ? "\t" : nx;
      j += 2;
      continue;
    }
    if (ch === q) return { value: out, end: j + 1 };
    if (ch === "\n") break;
    out += ch;
    j += 1;
  }
  throw sourceError(`Unclosed string starting at column ${locate(s, i).column}`, s, i, from, to);
}

/** Tokens of s[from..to). Positions count from the start of s, so errors can name the real line and column. */
function tokenize(src, from = 0, to = String(src).length) {
  const tokens = [];
  let i = from;
  const s = String(src);
  const push = (t, v, start) => tokens.push({ t, v, pos: start, end: i });
  while (i < to) {
    const ch = s[i];
    const start = i;
    if (ch === "\n") {
      i += 1;
      push("nl", "\n", start);
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ((ch === "/" && s[i + 1] === "/") || (ch === "#" && (i === from || /[\s;]/.test(s[i - 1])))) {
      while (i < to && s[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "{") {
      const end = s.indexOf("}", i);
      const inner = end < 0 || end >= to ? "" : s.slice(i + 1, end);
      if (end >= 0 && end < to && PROP_REF_INNER.test(inner)) {
        i = end + 1;
        push("prop", inner.trim(), start);
        continue;
      }
      i += 1;
      push("op", "{", start);
      continue;
    }
    if (ch === '"' || ch === "'") {
      const r = readString(s, i, to, from);
      i = r.end;
      push("str", r.value, start);
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(s[i + 1] || ""))) {
      let j = i;
      while (j < to && /[0-9.]/.test(s[j])) j += 1;
      const raw = s.slice(i, j);
      const n = Number(raw);
      if (!Number.isFinite(n)) throw sourceError(`Bad number "${raw}" — write it with digits and at most one point, like 12 or 1.5`, s, i, from, to);
      i = j;
      push("num", n, start);
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < to && /[A-Za-z0-9_]/.test(s[j])) j += 1;
      i = j;
      push("id", s.slice(start, j), start);
      continue;
    }
    const two = s.slice(i, Math.min(i + 2, to));
    if (two === "+=" || two === "-=") {
      i += 2;
      push("op", two, start);
      continue;
    }
    if (["<=", ">=", "==", "!=", "<>", "&&", "||"].includes(two)) {
      i += 2;
      push("op", two === "<>" ? "!=" : two === "&&" ? "and" : two === "||" ? "or" : two, start);
      continue;
    }
    if (ch === "." && /[A-Za-z_]/.test(s[i + 1] || "")) {
      i += 1;
      push("op", ".", start);
      continue;
    }
    if (ch === "!") {
      i += 1;
      push("op", "not", start);
      continue;
    }
    if ("+-*/%^()<>=,;}".includes(ch)) {
      i += 1;
      push("op", ch, start);
      continue;
    }
    throw sourceError(`Unexpected character "${ch}" at column ${locate(s, i).column}`, s, i, from, to);
  }
  push("eof", null, i);
  return tokens;
}

// ---------------------------------------------------------------- type helpers
/** Does this expression produce text (so `+` means join)? */
export function isTextExpr(e, propTypes = null) {
  if (!Array.isArray(e)) return false;
  const k = e[0];
  if (k === "prop" && propTypes) {
    const t = propTypes.get ? propTypes.get(e[1]) : propTypes[e[1]];
    return /text/i.test(t || "");
  }
  return exprType(e, null) === "text";
}

/** Rewrite `+` into `join` wherever an operand is text-typed (bottom-up). */
export function retypeExpr(e, propTypes = null) {
  if (!Array.isArray(e)) return e;
  const k = e[0];
  if (LEAF.has(k)) return e;
  const out = [k, ...e.slice(1).map((c) => (Array.isArray(c) ? retypeExpr(c, propTypes) : c))];
  if (k === "+" && (isTextExpr(out[1], propTypes) || isTextExpr(out[2], propTypes))) out[0] = "join";
  return out;
}

export function retypeProgram(program, propTypes = null) {
  const visit = (list) =>
    (list || []).map((s) => {
      const c = { ...s };
      if (c.expr) c.expr = retypeExpr(c.expr, propTypes);
      if (c.cond) c.cond = retypeExpr(c.cond, propTypes);
      if (c.then) c.then = visit(c.then);
      if (c.else) c.else = visit(c.else);
      if (c.args) c.args = c.args.map((a) => ({ ...a, expr: retypeExpr(a.expr, propTypes) }));
      // X += "text" / property p += "text" only become joins once the types are known.
      const out = c.op === "change" && isTextExpr(c.expr, propTypes) ? { op: "setVar", name: c.name, expr: ["join", ["var", c.name], c.expr] } : c;
      if (ORIGIN.has(s)) ORIGIN.set(out, ORIGIN.get(s)); // the copy was written in the same place
      return out;
    });
  return { statements: visit(program.statements) };
}

// ---------------------------------------------------------------- parser
const CMP_OPS = ["<", ">", "<=", ">=", "==", "!=", "="];

class Parser {
  /** Parses src[from..to); positions, lines and columns in errors count from the start of src. */
  constructor(src, from = 0, to = null) {
    this.src = String(src);
    this.from = Math.max(0, from);
    this.to = to == null ? this.src.length : Math.min(to, this.src.length);
    this.toks = tokenize(this.src, this.from, this.to);
    this.i = 0;
  }
  peek(off = 0) {
    return this.toks[Math.min(this.i + off, this.toks.length - 1)];
  }
  next() {
    const t = this.toks[this.i];
    if (this.i < this.toks.length - 1) this.i += 1;
    return t;
  }
  isOp(v) {
    const p = this.peek();
    return p.t === "op" && p.v === v;
  }
  isKw(v) {
    const p = this.peek();
    return (p.t === "id" && p.v.toLowerCase() === v) || (p.t === "op" && p.v === v);
  }
  eatOp(v, what = "") {
    if (!this.isOp(v)) throw this.error(`Expected "${v}"${what ? ` ${what}` : ""} but found ${this.describe(this.peek())}`);
    return this.next();
  }
  describe(tok) {
    if (tok.t === "eof") return "end of program";
    if (tok.t === "nl") return "end of line";
    if (tok.t === "prop") return `{${tok.v}}`;
    if (tok.t === "str") return `"${tok.v}"`;
    return `"${tok.v}"`;
  }
  error(msg, tok = this.peek()) {
    return sourceError(msg, this.src, tok.pos, this.from, this.to);
  }
  skipSeparators() {
    while (this.peek().t === "nl" || this.isOp(";")) this.next();
  }
  /** Raw source text of the tokens from `from` (inclusive) to current position (exclusive). */
  rawSince(fromTok) {
    const last = this.toks[this.i - 1] || fromTok;
    return this.src.slice(fromTok.pos, last.end).trim();
  }
  atStatementEnd() {
    const p = this.peek();
    return p.t === "eof" || p.t === "nl" || this.isOp(";") || this.isOp("}");
  }
  /** End of an unquoted run of words (a channel name, a block's arguments): also stops at `else`. */
  atBareEnd() {
    return this.atStatementEnd() || this.isKw("else");
  }

  // ---- expressions: or → and → not → comparison → sum → term → unary → primary
  parseExpr() {
    return this.parseOr();
  }
  parseCondition() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.isKw("or")) {
      this.next();
      left = ["or", left, this.parseAnd()];
    }
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.isKw("and")) {
      this.next();
      left = ["and", left, this.parseNot()];
    }
    return left;
  }
  parseNot() {
    if (this.isKw("not")) {
      this.next();
      return ["not", this.parseNot()];
    }
    return this.parseComparison();
  }
  parseComparison() {
    const left = this.parseSum();
    const p = this.peek();
    if (p.t === "op" && CMP_OPS.includes(p.v)) {
      this.next();
      const right = this.parseSum();
      const q = this.peek();
      if (q.t === "op" && CMP_OPS.includes(q.v)) {
        throw this.error(`Chained comparisons are not supported — write "a ${p.v} b and b ${q.v} c"`, q);
      }
      return ["cmp", p.v === "=" ? "==" : p.v, left, right];
    }
    return left;
  }
  parseSum() {
    let left = this.parseTerm();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.next().v;
      left = [op, left, this.parseTerm()];
    }
    return left;
  }
  parseTerm() {
    let left = this.parseUnary();
    while (this.isOp("*") || this.isOp("/") || this.isOp("%")) {
      const op = this.next().v;
      left = [op, left, this.parseUnary()];
    }
    return left;
  }
  parseUnary() {
    if (this.isOp("-")) {
      this.next();
      const e = this.parseUnary();
      if (e[0] === "num") return ["num", -e[1]];
      return ["neg", e];
    }
    if (this.isOp("+")) {
      this.next();
      return this.parseUnary();
    }
    return this.parsePower();
  }
  /** a ^ b, right-associative, binds tighter than unary minus: -2 ^ 2 is -(2 ^ 2). */
  parsePower() {
    const base = this.parsePrimary();
    if (this.isOp("^")) {
      this.next();
      return ["^", base, this.parseUnary()];
    }
    return base;
  }
  parseArgs(nameTok) {
    this.eatOp("(");
    const args = [];
    if (!this.isOp(")")) {
      args.push(this.parseExpr());
      while (this.isOp(",")) {
        this.next();
        args.push(this.parseExpr());
      }
    }
    this.eatOp(")", `to close ${nameTok.v}(`);
    return args;
  }
  parsePrimary() {
    const p = this.next();
    if (p.t === "num") {
      // 1e5, 2x, 5px: letters stuck to a number.
      const glued = this.peek();
      if (glued.t === "id" && glued.pos === p.end) {
        const sci = /^(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+/.exec(this.src.slice(p.pos, this.to));
        const full = sci && Number.isFinite(Number(sci[0])) ? plainNumber(Number(sci[0])) : "";
        if (sci && full && full.length <= 40) throw this.error(`A number is written out in full: write ${full}, not ${sci[0]}`, p);
        if (sci) throw this.error(`A number is written out in full, with digits only — "${sci[0]}" is not read as a number`, p);
        const raw = this.src.slice(p.pos, glued.end);
        throw this.error(`"${raw}" is not a number — a number is written with digits only, like 5 or 2.5 (for ${this.src.slice(p.pos, p.end)} times ${glued.v} write ${this.src.slice(p.pos, p.end)} * ${glued.v})`, p);
      }
      return ["num", p.v];
    }
    if (p.t === "prop") return ["prop", p.v];
    if (p.t === "str") return ["text", p.v];
    if (p.t === "op" && p.v === "(") {
      const e = this.parseExpr();
      this.eatOp(")", "to close the parenthesis");
      return e;
    }
    if (p.t === "id") {
      const name = p.v;
      const lower = name.toLowerCase();
      if (lower === "true" || lower === "false") return ["bool", lower === "true"];
      if (this.isOp("(")) {
        const args = this.parseArgs(p);
        const need = (n) => {
          if (args.length !== n) throw this.error(`${name}() takes exactly ${n} argument${n === 1 ? "" : "s"}`, p);
        };
        if (lower === "prop" || lower === "property" || lower === "get") {
          need(1);
          const a = args[0];
          if (!["prop", "var", "text"].includes(a[0])) {
            throw this.error(`${name}() takes one property name — write {name}, or quote it: ${name}("weight1-1")`, p);
          }
          return ["prop", a[1]];
        }
        if (FN1[lower]) {
          need(1);
          return [FN1[lower], args[0]];
        }
        if (FN2[lower]) {
          need(2);
          return [FN2[lower], args[0], args[1]];
        }
        if (NUMBER_TESTS[lower]) {
          need(1);
          return ["is", NUMBER_TESTS[lower], args[0]];
        }
        if (GAME_FUNCS[lower]) {
          need(0);
          return ["game", GAME_FUNCS[lower]];
        }
        if (lower === "substr" || lower === "substring") {
          need(3);
          return ["substr", args[0], args[1], args[2]];
        }
        if (TEXT_FUNCS.has(lower)) {
          need(1);
          return ["tostr", args[0]];
        }
        if (lower === "number" || lower === "num" || lower === "tonumber") {
          need(1);
          return ["tonum", args[0]];
        }
        if (lower === "max" || lower === "min") {
          throw this.error(
            `${name}() has no Gimkit block. Use an if instead: "set X = a" then "if X ${lower === "max" ? "<" : ">"} b then set X = b" (or "relu X" for max(X, 0))`,
            p,
          );
        }
        // Any value block, by short alias, by its type id, or by the words on it: get_minutes()
        const blockType = VALUE_BLOCK_ALIASES[norm(name)] || findBlockType(name);
        const spec = blockType ? blockSpec(blockType) : null;
        if (spec && spec.out !== undefined) return ["call", blockType, ...args];
        if (spec) throw this.error(`${name}() is a statement block, not a value — put it on its own line`, p);
        throw this.error(`Unknown function ${name}() — known: round floor ceil abs sqrt neg ln log10 exp pow10 sin cos tan random text number len commas substr charat indexof iseven isprime divisible teamscore islive gametime prop, or any value block by name`, p);
      }
      if ((lower === "player" || lower === "other") && this.isOp(".")) {
        this.next();
        const f = this.next();
        const field = (f.v || "").toString().toLowerCase();
        if (lower === "other" && (field === "prop" || field === "property") && this.isOp("(")) {
          const args = this.parseArgs(f);
          if (args.length !== 1) throw this.error("other.prop() takes exactly 1 argument", f);
          const a = args[0];
          return ["otherprop", a[0] === "var" || a[0] === "prop" ? ["text", a[1]] : a];
        }
        const map = lower === "player" ? PLAYER_FIELDS : OTHER_FIELDS;
        if (f.t !== "id" || !map[field]) {
          throw this.error(`Unknown ${lower} field "${f.v}" — use ${lower === "player" ? "player.name, .id, .team, .score, .health or .shield" : 'other.name, .id, .team or .prop("name")'}`, f);
        }
        return [lower, map[field]];
      }
      if (KEYWORDS.has(lower)) throw this.error(`Unexpected keyword "${name}" inside an expression`, p);
      return ["var", name];
    }
    if (p.t === "eof" || p.t === "nl") throw this.error("Expression is incomplete", p);
    throw this.error(`Unexpected ${this.describe(p)} in expression`, p);
  }

  // ---- statements
  parseStatements(inBlock = false) {
    const out = [];
    for (;;) {
      this.skipSeparators();
      const p = this.peek();
      if (p.t === "eof") {
        if (inBlock) throw this.error('Missing closing "}"', p);
        return out;
      }
      if (this.isOp("}")) {
        if (!inBlock) throw this.error('Unexpected "}" with no matching "{"', p);
        return out;
      }
      const s = this.parseStatement();
      if (s) out.push(s);
      this.endStatement();
    }
  }
  endStatement() {
    if (this.atStatementEnd()) return;
    const p = this.peek();
    if (this.isKw("else")) throw this.error('"else" must follow an if — put it on the same line as the closing "}" or after "then <statement>"', p);
    throw this.error(`Unexpected ${this.describe(p)} after statement — missing operator, newline or ";"?`, p);
  }
  parseBody(what) {
    const p = this.peek();
    if (p.t === "prop") {
      // A one-statement body like {broadcast go} reads as a {property} name to the tokenizer.
      this.next();
      return new Parser(this.src, p.pos + 1, p.end - 1).parseStatements(false);
    }
    this.eatOp("{", `to start the ${what} body`);
    const body = this.parseStatements(true);
    this.eatOp("}", `to close the ${what} body`);
    return body;
  }
  elseFollows() {
    let j = this.i;
    while (this.toks[j] && this.toks[j].t === "nl") j += 1;
    const t = this.toks[j];
    if (t && t.t === "id" && t.v.toLowerCase() === "else") {
      this.i = j;
      return true;
    }
    return false;
  }
  /** One statement; where it was written is remembered for messages (see ORIGIN). */
  parseStatement() {
    const first = this.peek();
    const s = this.parseStatementBody();
    if (s && typeof s === "object") {
      const last = this.toks[this.i - 1] || first;
      ORIGIN.set(s, { src: this.src, pos: first.pos, end: Math.max(first.end, last.end) });
    }
    return s;
  }
  parseStatementBody() {
    const p = this.peek();
    if (p.t !== "id") {
      if (p.t === "prop") throw this.error(`Cannot assign to {${p.v}} like that — write "property ${p.v} = <expr>"`, p);
      throw this.error(`Expected a statement but found ${this.describe(p)}`, p);
    }
    const kw = p.v.toLowerCase();
    const nextIsEq = this.peek(1).t === "op" && this.peek(1).v === "=";

    if (p.t === "id" && this.peek(1).t === "op" && (this.peek(1).v === "+=" || this.peek(1).v === "-=") && !KEYWORDS.has(kw)) {
      const id = this.next();
      const op = this.next().v;
      return this.changeStatement(id.v, op, this.parseExpr());
    }
    if (kw === "change" && this.peek(1).t === "id" && this.peek(2).t === "id" && this.peek(2).v.toLowerCase() === "by") {
      this.next();
      const id = this.next();
      this.next();
      return this.changeStatement(id.v, "+=", this.parseExpr());
    }
    if (kw === "other" && this.peek(1).t === "id" && ["property", "prop", "broadcast"].includes(this.peek(1).v.toLowerCase())) {
      this.next();
      const s = this.parseStatement();
      s.other = true;
      return s;
    }
    if (kw === "relu") {
      this.next();
      const id = this.next();
      if (id.t !== "id") throw this.error(`relu needs a variable name, found ${this.describe(id)}`, id);
      // The statement inside was not written by anyone: a message about it shows "relu X" too.
      const clamp = { op: "setVar", name: id.v, expr: ["num", 0] };
      ORIGIN.set(clamp, { src: this.src, pos: p.pos, end: id.end });
      return { op: "if", cond: ["cmp", "<", ["var", id.v], ["num", 0]], then: [clamp] };
    }
    if (kw === "if") return this.parseIf();
    if (kw === "else") throw this.error('"else" without a matching if', p);
    if (kw === "then") throw this.error('"then" without an if', p);

    if ((kw === "text" && nextIsEq) || kw === "settext") {
      this.next();
      if (this.isOp("=")) this.next();
      const expr = this.parseExpr();
      return { op: "setText", expr: retypeExpr(expr) };
    }

    if (kw === "set" || kw === "let" || kw === "var" || kw === "declare") {
      this.next();
      const nxt = this.peek();
      const nxtLower = nxt.t === "id" ? nxt.v.toLowerCase() : "";
      if (["property", "prop"].includes(nxtLower) && !(this.peek(1).t === "op" && this.peek(1).v === "=")) return this.parseSetProperty();
      if (nxtLower === "text" && this.peek(1).t === "op" && this.peek(1).v === "=") {
        this.next();
        this.next();
        return { op: "setText", expr: retypeExpr(this.parseExpr()) };
      }
      const id = this.next();
      if (id.t !== "id") throw this.error(`${p.v} needs a variable name, found ${this.describe(id)}`, id);
      if (KEYWORDS.has(id.v.toLowerCase())) throw this.error(`"${id.v}" is a keyword and cannot be a variable name`, id);
      if ((kw === "var" || kw === "declare") && !this.isOp("=")) return { op: "declare", name: id.v };
      this.eatOp("=", `after variable name "${id.v}"`);
      return { op: "setVar", name: id.v, expr: retypeExpr(this.parseExpr()) };
    }

    if (kw === "property" || kw === "prop") return this.parseSetProperty();

    if (kw === "broadcast") {
      this.next();
      if (this.isKw("on")) this.next();
      if (this.isKw("channel")) this.next();
      const first = this.peek();
      const second = this.peek(1);
      // A computed channel: broadcast ("room-" + {n})  or  broadcast "room-" + {n}  or  broadcast {n}
      // ({n} is the VALUE of the property, as everywhere else in the language).
      if (this.isOp("(") || first.t === "prop" || (first.t === "str" && second.t === "op" && second.v === "+")) {
        const expr = retypeExpr(["join", ["text", ""], this.parseExpr()]);
        const only = expr[2];
        if (only[0] === "text") return { op: "broadcast", channel: only[1] };
        return { op: "broadcast", expr: only[0] === "join" || exprType(only) === "text" ? only : ["tostr", only] };
      }
      if (first.t === "str") {
        this.next();
        return { op: "broadcast", channel: first.v };
      }
      if (first.t !== "id" && first.t !== "num") throw this.error("broadcast needs a channel name", first);
      while (!this.atBareEnd()) this.next();
      return { op: "broadcast", channel: this.rawSince(first) };
    }

    // `block "Name" …`; anything else after the word gets the message that says to quote the name
    // (but `block = 1` and `block(…)` are still an assignment and a call).
    if ((kw === "block" || kw === "call") && !nextIsEq && !(this.peek(1).t === "op" && this.peek(1).v === "(")) return this.parseGenericBlock();

    // A statement block written as a call: notify("Title", "Body"), grant(), set_image("https://…")
    if (this.peek(1).t === "op" && this.peek(1).v === "(" && !nextIsEq) return this.parseCallStatement();

    // Bare assignment: `A = expr`
    if (nextIsEq) {
      const id = this.next();
      this.next();
      if (KEYWORDS.has(id.v.toLowerCase())) throw this.error(`"${id.v}" is a keyword and cannot be a variable name`, id);
      return { op: "setVar", name: id.v, expr: retypeExpr(this.parseExpr()) };
    }

    throw this.error(`Cannot parse block statement starting with "${p.v}"`, p);
  }
  changeStatement(name, op, rhs) {
    if (KEYWORDS.has(name.toLowerCase())) throw this.error(`"${name}" is a keyword and cannot be a variable name`);
    const expr = retypeExpr(rhs);
    // Text cannot go into "change X by": X += "a" appends instead.
    if (isTextExpr(expr)) {
      if (op === "-=") throw this.error(`Cannot subtract text from "${name}"`);
      return { op: "setVar", name, expr: ["join", ["var", name], expr] };
    }
    return { op: "change", name, expr: op === "-=" ? (expr[0] === "num" ? ["num", -expr[1]] : ["neg", expr]) : expr };
  }
  /** name(args…) on its own line: a statement block by alias, type id or the words on it. */
  parseCallStatement() {
    const nameTok = this.next();
    const lower = norm(nameTok.v);
    const args = this.parseArgs(nameTok).map((e) => retypeExpr(e));
    const need = (n) => {
      if (args.length !== n) throw this.error(`${nameTok.v}() takes exactly ${n} argument${n === 1 ? "" : "s"}`, nameTok);
    };
    if (FEED_CALLS[lower]) {
      need(1);
      return { op: "feed", target: FEED_CALLS[lower], expr: args[0] };
    }
    if (lower === "settext") {
      need(1);
      return { op: "setText", expr: args[0] };
    }
    if (lower === "grant") {
      if (args.length > 1) throw this.error("grant() takes no argument, or the amount", nameTok);
      return { op: "block", name: args.length ? "grant_custom" : "grant", args: args.map((expr) => ({ expr })) };
    }
    const type = STATEMENT_BLOCK_ALIASES[lower] || findBlockType(nameTok.v);
    const spec = type ? blockSpec(type) : null;
    if (!spec) throw this.error(`Cannot parse block statement starting with "${nameTok.v}" — no statement block has that name`, nameTok);
    if (spec.out !== undefined) throw this.error(`${nameTok.v}() is a value, not a statement — use it in an expression (set X = ${nameTok.v}(…))`, nameTok);
    return { op: "block", name: type, args: args.map((expr) => ({ expr })) };
  }
  parseSetProperty() {
    const kwTok = this.next(); // property | prop
    const first = this.peek();
    let name;
    if (first.t === "prop" || first.t === "str") {
      this.next();
      name = first.v;
    } else {
      if (first.t !== "id" && first.t !== "num") throw this.error("property needs a name", first);
      while (!this.isOp("=") && !this.isOp("+=") && !this.isOp("-=") && !["eof", "nl"].includes(this.peek().t)) this.next();
      name = this.rawSince(first);
      if (!name) throw this.error("property needs a name", kwTok);
    }
    if (this.isOp("+=") || this.isOp("-=")) {
      // property score += 10  →  Set Property "score" = Get Property "score" + 10
      const op = this.next().v[0];
      return { op: "setProp", prop: name, expr: retypeExpr([op, ["prop", name], this.parseExpr()]) };
    }
    this.eatOp("=", `after property name "${name}"`);
    const expr = retypeExpr(this.parseExpr());
    if (expr[0] === "round") return { op: "setPropRound", prop: name, expr: expr[1] };
    return { op: "setProp", prop: name, expr };
  }
  /** block "<visible block name>" [key = expr | expr] [, ...] */
  parseGenericBlock() {
    const kwTok = this.next();
    const nameTok = this.next();
    if (nameTok.t !== "str") throw this.error(`${kwTok.v} needs the block's visible name in quotes, e.g. block "Add Activity Feed Item For Everyone" "Hi"`, nameTok);
    const args = [];
    while (!this.atBareEnd()) {
      if (this.isOp(",")) {
        this.next();
        continue;
      }
      let key;
      if (this.peek().t === "id" && this.peek(1).t === "op" && this.peek(1).v === "=") {
        key = this.next().v;
        this.next();
      }
      args.push({ key, expr: retypeExpr(this.parseExpr()) });
    }
    return { op: "block", name: nameTok.v, args };
  }
  parseIf() {
    const ifTok = this.next();
    const cond = retypeExpr(this.parseExpr());
    const node = { op: "if", cond };
    if (this.isKw("then")) {
      this.next();
      const s = this.parseStatement();
      node.then = s ? [s] : [];
      if (this.isKw("else")) {
        this.next();
        const e = this.parseStatement();
        node.else = e ? [e] : [];
      }
      return node;
    }
    if (!this.isOp("{") && this.peek().t !== "prop") {
      throw this.error(`if needs "then <statement>" or a "{ ... }" body, found ${this.describe(this.peek())}`, ifTok);
    }
    node.then = this.parseBody("if");
    if (this.elseFollows()) {
      this.next();
      if (this.isKw("if")) node.else = [this.parseIf()];
      else node.else = this.parseBody("else");
    }
    return node;
  }
}

export function parseExpression(src) {
  const p = new Parser(src);
  const e = p.parseExpr();
  if (p.peek().t !== "eof") throw p.error(`Trailing tokens in expression: ${p.describe(p.peek())}`);
  return retypeExpr(e);
}

/**
 * Parse a block program (text) → { statements: [...] }. Accepts an existing AST too.
 * Throws with line context on syntax errors and on lint errors (see lintProgram).
 *
 * `propTypes` (property name → "Number" | "Text" | "True/False"): the types are applied
 * before the program is checked and the typed program is returned, so `{label} + 1` with a
 * Text property is a join, as it is in a real build.
 * `from` / `to`: parse only that part of `src` (a blocks body inside a larger text); lines
 * and columns in errors still count from the start of `src`.
 * A thrown error carries `line` (and `errors` / `errorLines` for lint errors) next to its message.
 */
export function parseProgram(src, { lint = true, propTypes = null, device = null, appended = false, known = null, from = 0, to = null } = {}) {
  if (src && typeof src === "object" && Array.isArray(src.statements)) return src;
  if (Array.isArray(src)) return { statements: src };
  const p = new Parser(src || "", from, to);
  const statements = p.parseStatements(false);
  let program = { statements };
  if (propTypes) program = retypeProgram(program, propTypes);
  if (lint) {
    const { errors, errorLines } = lintProgram(program, { propTypes, device, appended, known });
    if (errors.length) {
      const err = new Error(errors.join("\n"));
      err.errors = errors;
      err.errorLines = errorLines;
      err.line = errorLines.find((n) => n != null) ?? null;
      throw err;
    }
  }
  return program;
}

// ---------------------------------------------------------------- lint
const LEAF = new Set(["num", "text", "bool", "prop", "var", "player", "other", "game"]);
const ARITH = new Set(["+", "-", "*", "/", "%", "^"]);
/** One-number-in, number-out functions (their argument must be a number). */
const MATH_FUNCS = new Set(["round", "floor", "ceil", "abs", "sqrt", "neg", "ln", "log10", "exp", "pow10", "sin", "cos", "tan", "asin", "acos", "atan"]);
const NUMERIC_FUNCS = new Set([...MATH_FUNCS, "random", "tonum", "len", "indexof", "lastindexof", "teamscore"]);
const TEXT_KINDS = new Set(["text", "join", "tostr", "substr", "charat", "firstchar", "lastchar", "randomchar", "commas"]);
const BOOL_KINDS = new Set(["bool", "cmp", "and", "or", "not", "is", "divisible"]);

export function walkExpr(e, fn) {
  if (!Array.isArray(e)) return;
  fn(e);
  if (LEAF.has(e[0])) return;
  for (const child of e.slice(1)) walkExpr(child, fn);
}

/** Static type of an expression: "number" | "text" | "bool" | null (unknown). */
export function exprType(e, propTypes = null) {
  if (!Array.isArray(e)) return null;
  const k = e[0];
  if (k === "num" || ARITH.has(k) || NUMERIC_FUNCS.has(k)) return "number";
  if (TEXT_KINDS.has(k)) return "text";
  if (BOOL_KINDS.has(k)) return "bool";
  if (k === "player" || k === "other") return e[1] === "name" || e[1] === "id" ? "text" : "number";
  if (k === "game") return e[1] === "seconds" ? "number" : "bool";
  if (k === "call") {
    const spec = blockSpec(e[1]);
    const out = spec && Array.isArray(spec.out) && spec.out.length === 1 ? spec.out[0] : null;
    return out === "Number" ? "number" : out === "String" ? "text" : out === "Boolean" ? "bool" : null;
  }
  if (k === "prop" && propTypes) {
    const t = propTypes.get ? propTypes.get(e[1]) : propTypes[e[1]];
    if (/number/i.test(t || "")) return "number";
    if (/text/i.test(t || "")) return "text";
    if (/true/i.test(t || "")) return "bool";
  }
  return null;
}

/**
 * Semantic checks that the Blockly build cannot catch:
 *  - a variable read before any assignment (almost always a forgotten `{...}`)
 *  - text used in arithmetic, comparing text with numbers, division by zero
 *  - Set Property with a value of the wrong type (when property types are known)
 *  - block count over Gimkit's cap (warning)
 */
/**
 * `appended`: the statements are added to code a device already has, which shares its variables —
 * so a variable read before it is set is a warning, not an error. `known`: variables that
 * earlier code is known to set (no message for those). The result's `varsSet` lists every
 * variable set by the end of the program (with the known ones).
 *
 * `propTypes`: the types are applied first (a Text property makes `+` a join), then checked.
 * `countTypes`: property types used ONLY to count the blocks, for a caller that knows some
 * types but must leave judging them to a later, complete check (a script while it is read).
 * The result's `errorLines` / `warningLines` give, for each message, the line of the statement
 * it is about — counted from the first line of the text the program was parsed from — or null.
 */
export function lintProgram(parsed, { propTypes = null, device = null, appended = false, known = null, countTypes = null } = {}) {
  const program = propTypes ? retypeProgram(parsed, propTypes) : parsed;
  const errors = [];
  const warnings = [];
  const errorLines = [];
  const warningLines = [];
  // The statement being checked: its line goes with every message about it.
  let current = null;
  const fail = (msg, statement = current) => {
    errors.push(msg);
    errorLines.push(statementLine(statement));
  };
  const warn = (msg, statement = current) => {
    warnings.push(msg);
    warningLines.push(statementLine(statement));
  };
  const assigned = new Set(known || []);
  const propsRead = new Set();
  const propsWritten = new Set();
  const channelsBroadcast = new Set();
  let setsText = false;
  let usesPlayer = false;
  let dynamicBroadcast = false;
  const computedBroadcasts = []; // the expressions of broadcasts whose channel name is put together at run time
  const typeOf = (e) => exprType(e, propTypes);

  const checkExpr = (e, where) => {
    walkExpr(e, (node) => {
      const [k] = node;
      if (k === "var" && !assigned.has(node[1])) {
        // A variable that IS set under another spelling: that one is meant, not a property.
        const twin = [...assigned].find((name) => name.toLowerCase() === node[1].toLowerCase());
        if (twin) (appended ? warn : fail)(`Variable "${node[1]}" is read in "${where}", but the variable that was set is spelled "${twin}" — write ${twin} here too (Gimkit treats names that differ only by capital letters as one variable, so keep one spelling)`);
        else if (appended) warn(`Variable "${node[1]}" is read in "${where}" before this appended code sets it — fine if the code already on the device sets it; otherwise it is empty (did you mean the property {${node[1]}}?)`);
        else fail(`Variable "${node[1]}" is read before it is set in "${where}" — did you mean the property {${node[1]}}? (or declare it: var ${node[1]})`);
        assigned.add(node[1]); // report once
      }
      if (k === "prop") propsRead.add(node[1]);
      if (k === "player" || k === "other") usesPlayer = true;
      if (ARITH.has(k) || k === "random" || MATH_FUNCS.has(k)) {
        for (const side of node.slice(1)) {
          const t = typeOf(side);
          if (t === "text") fail(`Text ${describeExpr(side)} used in arithmetic in "${where}" — use number(x) to convert`);
          if (t === "bool") fail(`A true/false value is used in arithmetic in "${where}"`);
        }
      }
      if (k === "cmp") {
        const a = typeOf(node[2]);
        const b = typeOf(node[3]);
        if (a && b && a !== b) fail(`Comparing ${a} with ${b} in "${where}" — Gimkit compares values of the same type only`);
        if (["<", ">", "<=", ">="].includes(node[1]) && (a === "text" || b === "text")) fail(`Ordering comparison on text in "${where}"`);
      }
      if ((k === "and" || k === "or") && [node[1], node[2]].some((s) => typeOf(s) && typeOf(s) !== "bool")) fail(`${k} needs true/false operands in "${where}" — compare first, e.g. A > 0 and B > 0`);
      if (k === "not" && typeOf(node[1]) && typeOf(node[1]) !== "bool") fail(`not needs a true/false operand in "${where}"`);
      if (k === "/" && Array.isArray(node[2]) && node[2][0] === "num" && node[2][1] === 0) fail(`Division by zero in "${where}"`);
      if (k === "%" && Array.isArray(node[2]) && node[2][0] === "num" && node[2][1] === 0) fail(`Modulo by zero in "${where}"`);
      if (k === "num" && Math.abs(node[1]) > Number.MAX_SAFE_INTEGER) warn(`Number ${plainNumber(node[1])} is beyond Gimkit's exact integer range in "${where}"`);
    });
  };
  const visit = (list) => {
    for (const s of list || []) {
      current = s;
      const where = describeStatement(s);
      if (s.op === "declare") assigned.add(s.name);
      else if (s.op === "change") {
        // "change X by" treats a variable that is not a number yet as 0, so X need not be set first.
        checkExpr(s.expr, where);
        const t = typeOf(s.expr);
        if (t && t !== "number") fail(`"${where}" needs a number to change "${s.name}" by`);
        assigned.add(s.name);
      } else if (s.op === "feed") checkExpr(s.expr, where);
      else if (s.op === "setVar") {
        checkExpr(s.expr, where);
        assigned.add(s.name);
      } else if (s.op === "setProp" || s.op === "setPropRound") {
        checkExpr(s.expr, where);
        propsWritten.add(s.prop);
        if (propTypes) {
          const declared = propTypes.get ? propTypes.get(s.prop) : propTypes[s.prop];
          const t = s.op === "setPropRound" ? "number" : typeOf(s.expr);
          if (declared && t) {
            const want = /number/i.test(declared) ? "number" : /text/i.test(declared) ? "text" : "bool";
            if (want !== t) fail(`Property "${s.prop}" is ${declared} but "${where}" assigns a ${t} value`);
          }
        }
        if (s.op === "setPropRound") {
          const t = typeOf(s.expr);
          if (t && t !== "number") fail(`round() needs a number in "${where}"`);
        }
      } else if (s.op === "setText") {
        checkExpr(s.expr, where);
        setsText = true;
      } else if (s.op === "broadcast") {
        if (s.expr) {
          checkExpr(s.expr, where);
          dynamicBroadcast = true;
          computedBroadcasts.push(s.expr);
        } else channelsBroadcast.add(s.channel);
      } else if (s.op === "block") for (const a of s.args || []) checkExpr(a.expr, where);
      else if (s.op === "if") {
        checkExpr(s.cond, where);
        const t = typeOf(s.cond);
        if (t && t !== "bool") warn(`if condition "${where}" is a ${t}, not a comparison — Gimkit treats it as "!= 0"`);
        visit(s.then);
        visit(s.else);
      }
    }
    current = null;
  };
  visit(program.statements);

  // Compile offline: the piece count is exact (it is the number of blocks in the JSON),
  // and the compiler reports what the AST checks above cannot see — blocks Gimkit will
  // not run on this device, and values that do not fit an input.
  const compiled = compileProgram(program, { device, propTypes, describe: describeStatement });
  // Property types change the count (number({p}) is 2 blocks fewer for a Number property).
  const n = !propTypes && countTypes ? compileProgram(retypeProgram(program, countTypes), { device, propTypes: countTypes }).pieces : compiled.pieces;
  if (!errors.length) {
    compiled.errors.forEach((e, i) => {
      if (!/^Program needs \d+ blocks/.test(e)) fail(e, (compiled.errorStatements || [])[i] || null);
    });
  }
  for (const w of compiled.warnings) warn(w, null);
  // Live Gimkit (2026-12-07): the editor shows "78/75 pieces placed" and, on close,
  // silently discards the whole edit (the previous saved version stays).
  if (n > BLOCK_CAP) fail(`Program needs ${n} blocks; Gimkit allows ${BLOCK_CAP} per block code and silently discards the whole edit above that — split it across triggers`, null);
  return {
    errors,
    warnings,
    errorLines,
    warningLines,
    dynamicBroadcast,
    computedBroadcasts,
    propsRead: [...propsRead],
    propsWritten: [...propsWritten],
    channelsBroadcast: [...channelsBroadcast],
    setsText,
    usesPlayer,
    blockEstimate: n,
    varsSet: [...assigned],
  };
}

function describeExpr(e) {
  if (!Array.isArray(e)) return String(e);
  if (e[0] === "text") return JSON.stringify(e[1]);
  return fmtExpr(e);
}

// ---------------------------------------------------------------- formatting
/** Can this property name be written as {name}? (Not with a brace, "=" or ";" in it: those need quotes.) */
const fitsBraces = (name) => PROP_REF_INNER.test(name) && name === name.trim();

function fmtExpr(e) {
  if (!Array.isArray(e)) return String(e);
  const [k, a, b] = e;
  if (k === "num") return plainNumber(a);
  if (k === "prop") return fitsBraces(String(a)) ? `{${a}}` : `prop(${JSON.stringify(String(a))})`;
  if (k === "var") return a;
  if (k === "text") return JSON.stringify(a);
  if (k === "bool") return a ? "true" : "false";
  if (k === "player" || k === "other") return `${k}.${a}`;
  if (k === "otherprop") return `other.prop(${fmtExpr(a)})`;
  if (k === "game") return { live: "islive()", assignment: "isassignment()", seconds: "gametime()" }[a];
  if (k === "is") return `is${a}(${fmtExpr(b)})`;
  if (k === "call") return `${a}(${e.slice(2).map(fmtExpr).join(", ")})`;
  if (k === "substr") return `substr(${fmtExpr(a)}, ${fmtExpr(b)}, ${fmtExpr(e[3])})`;
  if (["charat", "indexof", "lastindexof", "divisible"].includes(k)) return `${k}(${fmtExpr(a)}, ${fmtExpr(b)})`;
  if (MATH_FUNCS.has(k) || ["len", "commas", "firstchar", "lastchar", "randomchar", "teamscore"].includes(k)) return `${k}(${fmtExpr(a)})`;
  if (k === "tostr") return `text(${fmtExpr(a)})`;
  if (k === "tonum") return `number(${fmtExpr(a)})`;
  if (k === "random") return `random(${fmtExpr(a)}, ${fmtExpr(b)})`;
  if (k === "cmp") {
    const side = (x) => (Array.isArray(x) && (x[0] === "cmp" || x[0] === "not") ? `(${fmtExpr(x)})` : fmtExpr(x));
    return `${side(e[2])} ${a} ${side(e[3])}`;
  }
  if (k === "not") return `not ${Array.isArray(a) && a[0] === "cmp" ? `(${fmtExpr(a)})` : fmtExpr(a)}`;
  if (k === "and" || k === "or") return `(${fmtExpr(a)} ${k} ${fmtExpr(b)})`;
  // Inside a join or a sum, a comparison or a "not" keeps parentheses of its own:
  // "Big? " + (A > 5) must not be read back as ("Big? " + A) > 5.
  const part = (x) => (Array.isArray(x) && (x[0] === "cmp" || x[0] === "not") ? `(${fmtExpr(x)})` : fmtExpr(x));
  if (k === "join") return `(${part(a)} + ${part(b)})`;
  // "^" binds tighter than a minus sign: (-2) ^ 2 is 4, but -2 ^ 2 is -(2 ^ 2).
  if (k === "^" && Array.isArray(a) && a[0] === "num" && a[1] < 0) return `((${fmtExpr(a)}) ^ ${part(b)})`;
  return `(${part(a)} ${k} ${part(b)})`;
}

/** Pretty-print an AST back to text (used by dry-run / docs). */
export function formatProgram(program, indent = "") {
  const propName = (n) => (/^[A-Za-z0-9_]+$/.test(n) ? n : fitsBraces(String(n)) ? `{${n}}` : JSON.stringify(String(n)));
  const lines = [];
  for (const s of program.statements) {
    if (s.op === "declare") lines.push(`${indent}var ${s.name}`);
    else if (s.op === "setVar") lines.push(`${indent}set ${s.name} = ${fmtExpr(s.expr)}`);
    else if (s.op === "setProp") lines.push(`${indent}${s.other ? "other " : ""}property ${propName(s.prop)} = ${fmtExpr(s.expr)}`);
    else if (s.op === "setPropRound") lines.push(`${indent}${s.other ? "other " : ""}property ${propName(s.prop)} = round(${fmtExpr(s.expr)})`);
    else if (s.op === "setText") lines.push(`${indent}text = ${fmtExpr(s.expr)}`);
    else if (s.op === "change") lines.push(`${indent}${s.name} += ${fmtExpr(s.expr)}`);
    else if (s.op === "feed") lines.push(`${indent}${{ everyone: "feed", player: "feed_player", host: "feed_host" }[s.target] || "feed"}(${fmtExpr(s.expr)})`);
    else if (s.op === "broadcast") lines.push(`${indent}${s.other ? "other " : ""}broadcast ${s.expr ? `(${fmtExpr(s.expr)})` : `"${s.channel}"`}`);
    else if (s.op === "block") lines.push(`${indent}block ${JSON.stringify(s.name)}${(s.args || []).map((a) => ` ${a.key ? `${a.key} = ` : ""}${fmtExpr(a.expr)}`).join(",")}`);
    else if (s.op === "if") {
      lines.push(`${indent}if ${fmtExpr(s.cond)} {`);
      lines.push(formatProgram({ statements: s.then || [] }, indent + "  "));
      if (s.else) {
        lines.push(`${indent}} else {`);
        lines.push(formatProgram({ statements: s.else }, indent + "  "));
      }
      lines.push(`${indent}}`);
    }
  }
  return lines.filter((l) => l !== "").join("\n");
}

/**
 * Number of Blockly pieces the program compiles to (Gimkit caps 75 per block code).
 * Exact: it counts the blocks in the JSON the compiler produces. With `propTypes` the count
 * is the one for those property types (number({p}) needs fewer blocks for a Number property).
 */
export function estimateBlockCount(program, propTypes = null) {
  return compileProgram(propTypes ? retypeProgram(program, propTypes) : program, { propTypes }).pieces;
}

/** Compile a (parsed or text) program for a device → { json, workspace, pieces, errors, warnings }. */
export function compileBlocks(program, { device = null, propTypes = null } = {}) {
  const prog = parseProgram(program, { lint: false });
  return compileProgram(propTypes ? retypeProgram(prog, propTypes) : prog, { device, propTypes, describe: describeStatement });
}
