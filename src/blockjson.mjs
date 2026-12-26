/**
 * Offline block compiler: block-program AST → the exact JSON Gimkit's block editor saves
 * (Blockly's workspace serialization), with no browser involved.
 *
 *   const { json, pieces, errors } = compileProgram(ast, { device: "Text" });
 *
 * The output is what the editor itself sends in SET_CODE_GRID_JSON, so the direct driver
 * can save block code without opening the block editor, and the piece count is exact
 * (it is the number of blocks in the JSON — Gimkit allows 75 per block code).
 *
 * Rules learned from the live server (2026-12, see docs/PROTOCOL.md):
 *  - Only toolbox blocks execute. A block code containing any other registered block
 *    (remainder, not, loops, lists, ternary, constrain, text append…) silently never
 *    runs, so `%` and `not` are expanded into toolbox blocks here.
 *  - The server type-checks connections like the editor does and rejects the whole save
 *    on a mismatch (a number plugged into a text input), so values are converted where a
 *    conversion exists ("create text with" turns anything into text) and reported as
 *    errors where none does.
 *  - Block ids only need to be unique; they are generated deterministically so compiling
 *    the same program twice gives byte-identical JSON (unchanged code is not re-saved).
 */
import { blockSpec, findBlockType, blockOfDevice, blockAllowed, devicesWithBlock, findDevice, loadCatalog, norm } from "./catalog.mjs";

export const BLOCK_CAP = 75;

const ARITH_OP = { "+": "ADD", "-": "MINUS", "*": "MULTIPLY", "/": "DIVIDE", "^": "POWER" };
const CMP_OP = { "<": "LT", ">": "GT", "<=": "LTE", ">=": "GTE", "==": "EQ", "!=": "NEQ" };
const SINGLE_OP = { abs: "ABS", sqrt: "ROOT", neg: "NEG", ln: "LN", log10: "LOG10", exp: "EXP", pow10: "POW10" };
const TRIG_OP = { sin: "SIN", cos: "COS", tan: "TAN", asin: "ASIN", acos: "ACOS", atan: "ATAN" };
const ROUND_OP = { round: "ROUND", floor: "ROUNDDOWN", ceil: "ROUNDUP" };
const NUMBER_TEST = { even: "EVEN", odd: "ODD", prime: "PRIME", whole: "WHOLE", positive: "POSITIVE", negative: "NEGATIVE" };
const PLAYER = {
  name: "current_character_name",
  id: "current_character_id",
  health: "current_character_health",
  shield: "current_character_shield",
  team: "current_character_team_number",
  score: "triggering_player_score",
};
const GAME = { live: "is_a_live_game", assignment: "is_an_assignment", seconds: "seconds_into_game" };
const FEED = { everyone: "add_activity_feed_item_for_everyone", player: "add_activity_feed_item_for_triggering_player", host: "add_activity_feed_item_for_game_host" };

/** "The other player" blocks differ per device. */
const OTHER = {
  characterProximity: {
    name: "other_character_name",
    team: "other_character_team_number",
    getProp: "other_character_get_property",
    setProp: "other_character_set_property",
    broadcast: "other_character_message_broadcaster",
  },
  knockoutManager: {
    name: "knockout_manager_other_character_name",
    id: "knockout_manager_other_character_id",
    team: "knockout_manager_other_character_team_number",
    getProp: "knockout_manager_other_character_get_property",
    setProp: "knockout_manager_other_character_set_property",
    broadcast: "knockout_manager_other_character_message_broadcaster",
  },
  tagZone: { name: "tag_zone_other_character_name", team: "tag_zone_other_character_team_number" },
};
/** How a person writes each "other player" block (for messages). */
const OTHER_WORDS = { name: "other.name", id: "other.id", team: "other.team", getProp: 'other.prop("name")', setProp: "other property name = value", broadcast: "other broadcast channel" };

/** Other wordings people use for a block's name (normalized → block type). The words on the block always work. */
const BLOCK_NAME_ALIASES = { addactivityfeeditemforallplayers: "add_activity_feed_item_for_everyone" };

/** `text = ...` is a different block on each device that can show text. */
const SET_TEXT = { textBillboard: "set_billboard_text", guiDevice: "set_gui_text" };

const typeWord = (out) => (!out ? "a value" : out.includes("Number") ? "a number" : out.includes("Boolean") ? "a true/false value" : out.includes("String") ? "text" : out.join("/"));
const wantWord = (check) => (check.includes("Number") ? "a number" : check.includes("Boolean") ? "true/false" : check.includes("String") ? "text" : check.join("/"));

class Compiler {
  constructor({ device = null, propTypes = null } = {}) {
    this.device = device ? findDevice(device) : null;
    this.propTypes = propTypes;
    this.n = 0;
    this.pieces = 0;
    this.vars = new Map();
    this.errors = [];
    this.warnings = [];
    this.used = new Set();
    this.where = "";
    // The statement being compiled, and for each error the statement it was found in (null: the whole program).
    this.current = null;
    this.errorAt = [];
    this.describe = null;
    // Block types whose absence on this device has already been reported.
    this.reported = new Set();
  }

  error(msg) {
    const full = this.where ? `${msg} in "${this.where}"` : msg;
    if (this.errors.includes(full)) return;
    this.errors.push(full);
    this.errorAt.push(this.current);
  }

  warn(msg) {
    const full = this.where ? `${msg} in "${this.where}"` : msg;
    if (!this.warnings.includes(full)) this.warnings.push(full);
  }

  varId(name) {
    if (!this.vars.has(name)) {
      const twin = [...this.vars.keys()].find((v) => v.toLowerCase() === name.toLowerCase());
      if (twin) {
        this.error(`Variables "${twin}" and "${name}" differ only by capital letters — Gimkit treats them as one variable; pick one spelling`);
        return this.vars.get(twin);
      }
      this.vars.set(name, `gkcVar_${name}`);
    }
    return this.vars.get(name);
  }

  /** Create a block of `type`. Checks that Gimkit will actually run it on this device. */
  block(type, extra = {}) {
    const spec = blockSpec(type);
    if (!spec) this.error(`Unknown block type "${type}"`);
    else if (!this.reported.has(type) && !blockAllowed(type, this.device)) {
      if (spec.device) {
        const where = devicesWithBlock(type).map((d) => d.name);
        this.error(`"${spec.label.replace(/\s*\?/g, "")}" is only available in block code on ${where.join(" / ") || "its own device"}${this.device ? `, not on ${this.device.name}` : ""}`);
      } else this.error(`"${spec.label.replace(/\s*\?/g, "")}" (${type}) is not in Gimkit's block toolbox — a block code containing it never runs`);
    }
    this.used.add(type);
    this.pieces += 1;
    this.n += 1;
    return { type, id: `gkc_${this.n.toString(36)}`, ...extra };
  }

  outOf(type) {
    const spec = blockSpec(type);
    if (!spec || spec.out === undefined) return undefined;
    return spec.out === "any" ? null : spec.out;
  }

  /** Make `child` ({ b, out }) acceptable for an input with `check`, converting where a block exists for it. */
  fit(child, check, what) {
    if (!child) return null;
    if (child.out === undefined) {
      this.error(`${what} needs a value, but ${child.b.type} is a statement block`);
      return child.b;
    }
    if (!check || !child.out || child.out.some((c) => check.includes(c))) return child.b;
    if (check.includes("String")) return this.toText(child).b;
    if (check.includes("Boolean") && child.out.includes("Number")) {
      // Gimkit treats a number as "is not 0"; the Boolean input needs it spelled out.
      return this.make("logic_compare", { fields: { OP: "NEQ" }, inputs: [["A", child], ["B", this.leaf("math_number", { NUM: 0 })]] }).b;
    }
    this.error(
      `${what} needs ${wantWord(check)} but got ${typeWord(child.out)}${check.includes("Number") && child.out.includes("String") ? " — text can only become a number when it comes from a property or a variable (set X = …, then number(X))" : ""}`,
    );
    return child.b;
  }

  leaf(type, fields) {
    return { b: this.block(type, fields ? { fields } : {}), out: this.outOf(type) };
  }

  /**
   * A block with value inputs. inputs: [[name, child, checkOverride?]]. The check comes
   * from the catalog; mutator-added inputs (IF1, ADD2, DIVISOR…) pass their own.
   */
  make(type, { fields = null, inputs = [], extraState = undefined, statements = [] } = {}) {
    const spec = blockSpec(type) || { inputs: [] };
    const b = this.block(type);
    if (extraState !== undefined) b.extraState = extraState;
    if (fields && Object.keys(fields).length) b.fields = fields;
    const ins = {};
    for (const [name, child, checkOverride] of inputs) {
      if (!child) continue;
      const decl = spec.inputs.find((i) => i.name === name);
      const check = checkOverride !== undefined ? checkOverride : decl ? decl.check : null;
      ins[name] = { block: this.fit(child, check, `${spec.label ? `"${spec.label.replace(/\s*\?/g, "").trim()}"` : type}`) };
    }
    for (const [name, head] of statements) if (head) ins[name] = { block: head };
    if (Object.keys(ins).length) b.inputs = ins;
    return { b, out: this.outOf(type) };
  }

  /** Call a block positionally: value inputs in declaration order. */
  call(type, args) {
    const spec = blockSpec(type) || { inputs: [] };
    const valueInputs = spec.inputs.filter((i) => i.kind === "value");
    return this.make(type, { inputs: args.map((a, i) => [valueInputs[i] ? valueInputs[i].name : `ARG${i}`, a]) });
  }

  /**
   * The value a text block (length, letter, find, part of) works on. Measured in a test game:
   * given a NUMBER these blocks have no answer (length, random letter: the result is unset) or
   * stop the block code (letter #, first/last letter, find, part of). So a property that is
   * declared as a Number or True/False gets "create text with" around it — also inside
   * number(…), which is built as the property's own block.
   */
  textArg(e) {
    const child = this.expr(e);
    const p = Array.isArray(e) && e[0] === "tonum" && Array.isArray(e[1]) ? e[1] : e;
    const declared = Array.isArray(p) && p[0] === "prop" && this.propTypes ? (this.propTypes.get ? this.propTypes.get(p[1]) : this.propTypes[p[1]]) : null;
    return declared && !/text/i.test(declared) ? this.toText(child) : child;
  }

  toText(child) {
    if (child.out && child.out.length === 1 && child.out[0] === "String") return child;
    // "create text with" one item: turns any value into text (verified live).
    return this.make("text_join", { extraState: { itemCount: 1 }, inputs: [["ADD0", child, null]] });
  }

  joinItems(e, out = []) {
    if (Array.isArray(e) && e[0] === "join") {
      this.joinItems(e[1], out);
      this.joinItems(e[2], out);
    } else if (Array.isArray(e) && e[0] === "tostr") this.joinItems(e[1], out);
    else out.push(e);
    return out;
  }

  otherBlock(kind) {
    const having = Object.entries(OTHER).filter(([, t]) => t[kind]);
    // No device known yet (a script is parsed before its devices exist): nothing can be judged,
    // so the block of the first device that has one stands in — as "text = …" does.
    if (!this.device) return having[0][1][kind];
    const table = OTHER[this.device.id];
    if (table && table[kind]) return table[kind];
    const devices = having.map(([d]) => (findDevice(d) || { name: d }).name);
    this.error(`"${OTHER_WORDS[kind] || "other"}" (the other player) is only available in block code on ${devices.join(" / ")}, not on ${this.device.name}`);
    const type = having[0][1][kind];
    this.reported.add(type); // one mistake, one error
    return type;
  }

  // ---------------------------------------------------------------- expressions
  expr(e) {
    if (!Array.isArray(e)) {
      this.error(`Malformed expression ${JSON.stringify(e)}`);
      return this.leaf("math_number", { NUM: 0 });
    }
    const k = e[0];
    if (k === "num") return this.leaf("math_number", { NUM: e[1] });
    if (k === "text") return this.leaf("text", { TEXT: String(e[1]) });
    if (k === "bool") return this.leaf("logic_boolean", { BOOL: e[1] ? "TRUE" : "FALSE" });
    if (k === "prop") return this.call("get_property", [this.leaf("text", { TEXT: String(e[1]) })]);
    if (k === "var") return this.leaf("variables_get", { VAR: { id: this.varId(e[1]) } });
    if (ARITH_OP[k]) return this.make("math_arithmetic", { fields: { OP: ARITH_OP[k] }, inputs: [["A", this.expr(e[1])], ["B", this.expr(e[2])]] });
    // remainder (math_modulo) never runs live: a % b = a - b * floor(a / b)
    if (k === "%") {
      const unstable = (x) => Array.isArray(x) && (["random", "randomchar"].includes(x[0]) || (x[0] === "game" && x[1] === "seconds") || x.some(unstable));
      if (unstable(e[1]) || unstable(e[2])) {
        this.error('"%" is built from blocks that read each side twice (a - b * floor(a / b)), so a random number or the game time inside it would change between the two reads — store it in a variable first: set R = random(1, 6), then use R % 2');
      }
      return this.expr(["-", e[1], ["*", e[2], ["floor", ["/", e[1], e[2]]]]]);
    }
    if (k === "cmp") return this.make("logic_compare", { fields: { OP: CMP_OP[e[1]] || "EQ" }, inputs: [["A", this.expr(e[2])], ["B", this.expr(e[3])]] });
    if (k === "and" || k === "or") return this.make("logic_operation", { fields: { OP: k.toUpperCase() }, inputs: [["A", this.expr(e[1])], ["B", this.expr(e[2])]] });
    // not (logic_negate) never runs live: not x = (x = false)
    if (k === "not") return this.expr(["cmp", "==", e[1], ["bool", false]]);
    if (ROUND_OP[k]) return this.make("math_round", { fields: { OP: ROUND_OP[k] }, inputs: [["NUM", this.expr(e[1])]] });
    if (SINGLE_OP[k]) return this.make("math_single", { fields: { OP: SINGLE_OP[k] }, inputs: [["NUM", this.expr(e[1])]] });
    if (TRIG_OP[k]) return this.make("math_trig", { fields: { OP: TRIG_OP[k] }, inputs: [["NUM", this.expr(e[1])]] });
    if (k === "is") {
      return this.make("math_number_property", {
        extraState: '<mutation divisor_input="false"></mutation>',
        fields: { PROPERTY: NUMBER_TEST[e[1]] || "EVEN" },
        inputs: [["NUMBER_TO_CHECK", this.expr(e[2])]],
      });
    }
    if (k === "divisible") {
      return this.make("math_number_property", {
        extraState: '<mutation divisor_input="true"></mutation>',
        fields: { PROPERTY: "DIVISIBLE_BY" },
        inputs: [["NUMBER_TO_CHECK", this.expr(e[1])], ["DIVISOR", this.expr(e[2]), ["Number"]]],
      });
    }
    if (k === "random") return this.make("math_random_int", { inputs: [["FROM", this.expr(e[1])], ["TO", this.expr(e[2])]] });
    if (k === "join") {
      const items = this.joinItems(e);
      return this.make("text_join", { extraState: { itemCount: items.length }, inputs: items.map((it, i) => [`ADD${i}`, this.expr(it), null]) });
    }
    if (k === "tostr") return this.toText(this.expr(e[1]));
    if (k === "tonum") {
      const declared = e[1][0] === "prop" && this.propTypes ? (this.propTypes.get ? this.propTypes.get(e[1][1]) : this.propTypes[e[1][1]]) : null;
      const child = this.expr(e[1]);
      if (child.out && child.out.length === 1 && child.out[0] === "Number") return child;
      if (declared && /number/i.test(declared)) return child;
      if (child.out && !child.out.includes("Number")) {
        this.error(`number() got ${typeWord(child.out)} — text can only become a number when it comes from a property or a variable (set X = …, then number(X))`);
        return child;
      }
      // "5" * 1 is 5 on Gimkit's server (JavaScript arithmetic).
      return this.make("math_arithmetic", { fields: { OP: "MULTIPLY" }, inputs: [["A", child], ["B", this.leaf("math_number", { NUM: 1 })]] });
    }
    if (k === "len") return this.make("text_length", { inputs: [["VALUE", this.textArg(e[1])]] });
    if (k === "substr") {
      return this.make("text_getSubstring", {
        extraState: '<mutation at1="true" at2="true"></mutation>',
        fields: { WHERE1: "FROM_START", WHERE2: "FROM_START" },
        inputs: [["STRING", this.textArg(e[1])], ["AT1", this.expr(e[2])], ["AT2", this.expr(e[3])]],
      });
    }
    if (k === "charat") {
      return this.make("text_charAt", { extraState: '<mutation at="true"></mutation>', fields: { WHERE: "FROM_START" }, inputs: [["VALUE", this.textArg(e[1])], ["AT", this.expr(e[2])]] });
    }
    if (k === "firstchar" || k === "lastchar" || k === "randomchar") {
      const where = { firstchar: "FIRST", lastchar: "LAST", randomchar: "RANDOM" }[k];
      return this.make("text_charAt", { extraState: '<mutation at="false"></mutation>', fields: { WHERE: where }, inputs: [["VALUE", this.textArg(e[1])]] });
    }
    if (k === "indexof" || k === "lastindexof") {
      return this.make("text_indexOf", { fields: { END: k === "indexof" ? "FIRST" : "LAST" }, inputs: [["VALUE", this.textArg(e[1])], ["FIND", this.expr(e[2])]] });
    }
    if (k === "commas") return this.call("number_with_commas", [this.expr(e[1])]);
    if (k === "player") return this.leaf(PLAYER[e[1]] || PLAYER.name);
    if (k === "teamscore") return this.call("get_team_score", [this.expr(e[1])]);
    if (k === "game") return this.leaf(GAME[e[1]] || GAME.seconds);
    if (k === "other") return this.leaf(this.otherBlock(e[1]));
    if (k === "otherprop") return this.call(this.otherBlock("getProp"), [this.expr(e[1])]);
    if (k === "call") return this.generic(e[1], e.slice(2).map((x) => ({ expr: x })), true);
    this.error(`Expression "${k}" has no Gimkit block`);
    return this.leaf("math_number", { NUM: 0 });
  }

  /**
   * Any block by its type id or by the words on it. args: [{ key?, expr }] — keyed args
   * name an input or a field; positional args fill value inputs in order, then fields.
   */
  generic(name, args, asValue) {
    const found = findBlockType(name, this.device) || BLOCK_NAME_ALIASES[norm(name)] || null;
    // A type picked while the device was not known yet: this device's own block with the same words.
    const type = found && this.device ? blockOfDevice(found, this.device) : found;
    if (!type) {
      this.error(`No Gimkit block is called "${name}"`);
      return asValue ? this.leaf("math_number", { NUM: 0 }) : null;
    }
    const spec = blockSpec(type);
    // The catalog's label marks each input with "?" ("Send Notification ? Title ? Content ?"):
    // the block's own name is what comes before the first one.
    const label = spec.label.split("?")[0].trim() || spec.label.replace(/\s*\?/g, "").trim();
    if (asValue && spec.out === undefined) {
      this.error(`"${label}" is a statement block, not a value`);
      return this.leaf("math_number", { NUM: 0 });
    }
    if (!asValue && spec.out !== undefined) {
      this.error(`"${label}" is a value block, not a statement — use it inside an expression`);
      return null;
    }
    const valueInputs = spec.inputs.filter((i) => i.kind === "value");
    const fieldDecls = spec.fields || [];
    const inputs = [];
    const fields = {};
    // How to write this block, in its own words: block "Send Notification" <title>, <content>
    const takes = valueInputs.length + fieldDecls.length;
    const words = (n) => String(n).replace(/_/g, " ").toLowerCase();
    const anonymous = (i) => takes === 1 || words(i.name) === words(type);
    const kindOf = (i) => ((i.check || []).includes("Number") ? "number" : (i.check || []).includes("Boolean") ? "yes or no" : (i.check || []).includes("String") ? "text" : "value");
    const usage = `${asValue ? "" : "block "}"${label}"${takes ? " " : ""}${[...valueInputs, ...fieldDecls].map((i) => `<${anonymous(i) ? kindOf(i) : words(i.name)}>`).join(", ")}`;
    const literal = (e) => (Array.isArray(e) && (e[0] === "num" || e[0] === "text" || e[0] === "bool") ? e[1] : undefined);
    const setField = (decl, e) => {
      const v = literal(e);
      if (v === undefined) return this.error(`"${label}": ${decl.name} is a fixed setting and needs a literal value`);
      let value = decl.kind === "variable" ? { id: this.varId(String(v)) } : v;
      if (decl.options) {
        const hit = decl.options.find((o) => String(o).toLowerCase() === String(v).toLowerCase());
        if (!hit) return this.error(`"${label}": ${decl.name} must be one of ${decl.options.join(", ")}`);
        value = hit;
      }
      if (decl.kind === "colour" && !/^#[0-9a-f]{6}$/i.test(String(v))) return this.error(`"${label}": ${decl.name} needs a color like "#ff0000"`);
      fields[decl.name] = value;
      return undefined;
    };
    let vi = 0;
    let fi = 0;
    for (const a of args) {
      if (a.key) {
        const key = String(a.key).toLowerCase();
        const inp = valueInputs.find((i) => i.name.toLowerCase() === key);
        const fld = fieldDecls.find((f) => f.name.toLowerCase() === key);
        // A value given twice: the second one is not built, so the block count stays the number of blocks in the JSON.
        if (inp ? inputs.some(([n]) => n === inp.name) : fld && fld.name in fields) {
          this.error(`"${label}": ${words((inp || fld).name)} is given twice — give each value once`);
          continue;
        }
        if (inp) inputs.push([inp.name, this.expr(a.expr)]);
        else if (fld) setField(fld, a.expr);
        else this.error(`"${label}" has no input or setting named "${a.key}" (it has: ${[...valueInputs.map((i) => i.name), ...fieldDecls.map((f) => f.name)].join(", ") || "none"})`);
        continue;
      }
      while (vi < valueInputs.length && inputs.some(([n]) => n === valueInputs[vi].name)) vi += 1;
      if (vi < valueInputs.length) {
        inputs.push([valueInputs[vi].name, this.expr(a.expr)]);
        vi += 1;
        continue;
      }
      while (fi < fieldDecls.length && fieldDecls[fi].name in fields) fi += 1;
      if (fi < fieldDecls.length) {
        setField(fieldDecls[fi], a.expr);
        fi += 1;
        continue;
      }
      this.error(`"${label}" takes ${takes} value${takes === 1 ? "" : "s"}, got ${args.length} — write: ${usage}`);
      break;
    }
    const missing = valueInputs.filter((i) => !inputs.some(([n]) => n === i.name));
    if (missing.length) this.error(`"${label}" is missing ${missing.map((i) => (anonymous(i) ? "its value" : words(i.name))).join(", ")} — write: ${usage}`);
    for (const f of fieldDecls) if (!(f.name in fields) && f.default !== undefined && f.kind !== "variable") fields[f.name] = f.default;
    const made = this.make(type, { fields, inputs });
    return asValue ? made : made.b;
  }

  // ---------------------------------------------------------------- statements
  statement(s) {
    if (s.op === "declare") {
      // A variable Gimkit has never set reads as undefined (NaN in maths), so declaring one starts it at 0.
      return this.make("variables_set", { fields: { VAR: { id: this.varId(s.name) } }, inputs: [["VALUE", this.leaf("math_number", { NUM: 0 })]] }).b;
    }
    if (s.op === "setVar") return this.make("variables_set", { fields: { VAR: { id: this.varId(s.name) } }, inputs: [["VALUE", this.expr(s.expr)]] }).b;
    if (s.op === "change") return this.make("math_change", { fields: { VAR: { id: this.varId(s.name) } }, inputs: [["DELTA", this.expr(s.expr)]] }).b;
    if (s.op === "setProp" || s.op === "setPropRound") {
      const value = s.op === "setPropRound" ? ["round", s.expr] : s.expr;
      const name = this.leaf("text", { TEXT: String(s.prop) });
      return this.call(s.other ? this.otherBlock("setProp") : "set_property", [name, this.expr(value)]).b;
    }
    if (s.op === "setText") {
      const id = this.device ? this.device.id : "textBillboard";
      const type = SET_TEXT[id];
      if (!type) {
        this.error(`"text = …" needs a Text or Game Overlay device, not ${this.device.name}`);
        return null;
      }
      return this.call(type, [this.expr(s.expr)]).b;
    }
    if (s.op === "broadcast") {
      const channel = s.expr ? this.expr(s.expr) : this.leaf("text", { TEXT: String(s.channel) });
      return this.call(s.other ? this.otherBlock("broadcast") : "message_broadcaster", [channel]).b;
    }
    if (s.op === "feed") return this.call(FEED[s.target] || FEED.everyone, [this.expr(s.expr)]).b;
    if (s.op === "reluClamp") return this.statement({ op: "if", cond: ["cmp", "<", ["var", s.name], ["num", 0]], then: [{ op: "setVar", name: s.name, expr: ["num", 0] }] });
    if (s.op === "block") return this.generic(s.name, s.args || [], false);
    if (s.op === "if") {
      // if / else if / else chains become one block, as the editor's mutator builds them.
      const branches = [];
      let cur = s;
      let elseBody = null;
      for (;;) {
        branches.push(cur);
        if (cur.else && cur.else.length === 1 && cur.else[0].op === "if") cur = cur.else[0];
        else {
          elseBody = cur.else && cur.else.length ? cur.else : null;
          break;
        }
      }
      const inputs = [];
      const statements = [];
      branches.forEach((br, i) => {
        inputs.push([`IF${i}`, this.expr(br.cond), ["Boolean"]]);
        statements.push([`DO${i}`, this.chain(br.then)]);
      });
      if (elseBody) statements.push(["ELSE", this.chain(elseBody)]);
      const extra = {};
      if (branches.length > 1) extra.elseIfCount = branches.length - 1;
      if (elseBody) extra.hasElse = true;
      return this.make("controls_if", { extraState: Object.keys(extra).length ? extra : undefined, inputs, statements }).b;
    }
    this.error(`Statement "${s.op}" has no Gimkit block`);
    return null;
  }

  chain(list) {
    const blocks = [];
    const outer = this.where;
    const outerStatement = this.current;
    for (const s of list || []) {
      // An error names the statement it is in — the innermost one, also inside an if.
      this.current = s;
      if (this.describe) this.where = this.describe(s);
      const b = this.statement(s);
      this.where = outer;
      this.current = outerStatement;
      if (b) blocks.push(b);
    }
    for (let i = blocks.length - 2; i >= 0; i -= 1) blocks[i].next = { block: blocks[i + 1] };
    return blocks[0] || null;
  }
}

/**
 * Compile a parsed block program.
 *
 * @param {{statements: object[]}} program  AST from parseProgram()
 * @param {object} [opts]
 * @param {string|object} [opts.device]   device type the code is for (enables device blocks, validates availability)
 * @param {Map|object} [opts.propTypes]   property name → "Number" | "Text" | "True/False" (lets number({p}) skip a block)
 * @param {(s: object) => string} [opts.describe]  statement → source text, for error messages
 * @returns {{ workspace: object, json: string, pieces: number, variables: string[], blockTypes: string[], errors: string[], warnings: string[] }}
 *   The result also carries errorStatements (not listed among its keys): errorStatements[i] is the
 *   statement errors[i] was found in, or null when the error is about the whole program.
 */
export function compileProgram(program, { device = null, propTypes = null, describe = null } = {}) {
  const c = new Compiler({ device, propTypes });
  c.describe = describe;
  if (device && !c.device) c.error(`Unknown device type "${device}"`);
  const head = c.chain(program.statements || []);
  const workspace = {};
  if (head) workspace.blocks = { languageVersion: 0, blocks: [{ type: head.type, id: head.id, x: 20, y: 20, ...head }] };
  if (c.vars.size) workspace.variables = [...c.vars].map(([name, id]) => ({ name, id }));
  if (c.pieces > BLOCK_CAP) {
    c.error(`Program needs ${c.pieces} blocks; Gimkit allows ${BLOCK_CAP} per block code — split it across triggers`);
  }
  const result = {
    workspace,
    json: JSON.stringify(workspace),
    pieces: c.pieces,
    variables: [...c.vars.keys()],
    blockTypes: [...c.used],
    errors: c.errors,
    warnings: c.warnings,
  };
  Object.defineProperty(result, "errorStatements", { value: c.errorAt, enumerable: false });
  return result;
}

/** Exact number of blocks a program compiles to. */
export function countPieces(program) {
  return compileProgram(program).pieces;
}

// ---------------------------------------------------------------- reading saved block code
/** Walk every block in a saved workspace (JSON string or object). */
export function walkWorkspace(workspace, fn) {
  const ws = typeof workspace === "string" ? (workspace ? JSON.parse(workspace) : {}) : workspace || {};
  const visit = (b, depth) => {
    if (!b) return;
    fn(b, depth);
    for (const inp of Object.values(b.inputs || {})) {
      visit(inp.block, depth + 1);
      visit(inp.shadow, depth + 1);
    }
    if (b.next) visit(b.next.block, depth);
  };
  for (const top of (ws.blocks && ws.blocks.blocks) || []) visit(top, 0);
  return ws;
}

/** Summary of a saved block code: piece count, block types, properties and channels it touches. */
export function describeWorkspace(workspace) {
  const types = {};
  const propsRead = new Set();
  const propsWritten = new Set();
  const channels = new Set();
  let pieces = 0;
  const literal = (b, input) => {
    const t = b.inputs && b.inputs[input] && b.inputs[input].block;
    return t && t.type === "text" && t.fields ? t.fields.TEXT : null;
  };
  let ws;
  try {
    ws = walkWorkspace(workspace, (b) => {
      pieces += 1;
      types[b.type] = (types[b.type] || 0) + 1;
      const spec = blockSpec(b.type);
      const first = spec && spec.inputs[0] ? spec.inputs[0].name : null;
      if (/get_property$/.test(b.type) && first && literal(b, first) !== null) propsRead.add(literal(b, first));
      if (/set_property$/.test(b.type) && first && literal(b, first) !== null) propsWritten.add(literal(b, first));
      if (/message_broadcaster$/.test(b.type) && first && literal(b, first) !== null) channels.add(literal(b, first));
    });
  } catch (e) {
    return { pieces: 0, types: {}, propsRead: [], propsWritten: [], channels: [], variables: [], error: `not valid block JSON: ${e.message}` };
  }
  const unsupported = Object.keys(types).filter((t) => !blockAllowed(t, null));
  return {
    pieces,
    types,
    propsRead: [...propsRead],
    propsWritten: [...propsWritten],
    channels: [...channels],
    variables: (ws.variables || []).map((v) => v.name),
    neverRuns: unsupported.length ? unsupported : undefined,
  };
}

/**
 * Append one compiled workspace's chain to the end of another's (for `blocks ... append`).
 * Nothing to add (null, "", an empty program) gives the existing code back unchanged.
 */
export function appendWorkspace(existing, added) {
  const base = typeof existing === "string" ? (existing ? JSON.parse(existing) : {}) : JSON.parse(JSON.stringify(existing || {}));
  const extra = typeof added === "string" ? (added ? JSON.parse(added) : {}) : added || {};
  const addTops = (extra.blocks && extra.blocks.blocks) || [];
  if (!addTops.length) return base;
  // Variables. Gimkit treats names that differ only by capital letters as ONE variable, so an
  // added "Score" is the existing "score"; and no two variables may share an id (a variable
  // renamed in the editor keeps its id, which can be the one a new name would get).
  const vars = [...(base.variables || [])];
  const byName = new Map(vars.map((v) => [String(v.name).toLowerCase(), v]));
  const varIds = new Set(vars.map((v) => v.id));
  const renames = new Map();
  for (const v of extra.variables || []) {
    const same = byName.get(String(v.name).toLowerCase());
    if (same) {
      if (same.id !== v.id) renames.set(v.id, same.id);
      continue;
    }
    let id = v.id;
    for (let k = 2; varIds.has(id); k += 1) id = `${v.id}_${k}`;
    if (id !== v.id) renames.set(v.id, id);
    const kept = { ...v, id };
    vars.push(kept);
    byName.set(String(v.name).toLowerCase(), kept);
    varIds.add(id);
  }
  // Re-id the added blocks so they cannot collide with ones already in the workspace.
  const taken = new Set();
  walkWorkspace(base, (b) => taken.add(b.id));
  let n = 0;
  const fresh = () => {
    let id;
    do {
      n += 1;
      id = `gkc_a${n.toString(36)}`;
    } while (taken.has(id));
    taken.add(id);
    return id;
  };
  const copy = JSON.parse(JSON.stringify(addTops[0]));
  walkWorkspace({ blocks: { blocks: [copy] } }, (b) => {
    b.id = fresh();
    // Only the added blocks are re-pointed: the existing ones already use the existing ids.
    for (const f of Object.values(b.fields || {})) if (f && typeof f === "object" && renames.has(f.id)) f.id = renames.get(f.id);
  });
  delete copy.x;
  delete copy.y;
  const tops = (base.blocks && base.blocks.blocks) || [];
  // The program is the first top-level statement chain (a block with no output).
  const root = tops.find((t) => {
    const spec = blockSpec(t.type);
    return !spec || spec.out === undefined;
  });
  if (!root) {
    base.blocks = { languageVersion: 0, blocks: [...tops, { ...copy, x: 20, y: 20 }] };
  } else {
    let tail = root;
    while (tail.next && tail.next.block) tail = tail.next.block;
    tail.next = { block: copy };
  }
  if (vars.length) base.variables = vars;
  return base;
}

export function catalogBlockCap() {
  return loadCatalog().limits.blocksPerCodeGrid || BLOCK_CAP;
}
