/**
 * The offline block compiler (src/blockjson.mjs, reached through compileBlocks in
 * src/blocks.mjs): a block program becomes the workspace JSON that Gimkit's block editor
 * saves.
 *
 * Gimkit loads that JSON without complaint and then silently never runs code that holds a
 * block it does not know, so the tests check every emitted block against the catalog: the
 * type exists and is allowed on the device, every field and input is one the block really
 * has, value blocks sit in value slots, variables are declared, and the mutation data of
 * blocks that grow (if / else, join, "is divisible by") matches their inputs. The same
 * checks then run over thousands of small random programs.
 */
import { group, test, assert } from "./harness.mjs";
import { parseProgram, lintProgram, formatProgram, retypeProgram, estimateBlockCount, compileBlocks, BLOCK_CAP } from "../src/blocks.mjs";
import { compileProgram, countPieces, walkWorkspace, describeWorkspace, appendWorkspace, catalogBlockCap, BLOCK_CAP as COMPILER_CAP } from "../src/blockjson.mjs";
import { loadCatalog, findDevice, blockAllowed } from "../src/catalog.mjs";

const catalog = loadCatalog();

// ---------------------------------------------------------------- helpers
/**
 * Compile source text for a device. The program is parsed without the linter, so compile
 * errors are returned, not thrown. When property types are given, "+" is first turned into
 * a join where a side is text, as every real path (runner, simulator, direct build) does.
 */
function compile(source, options = {}) {
  const program = parseProgram(source, { lint: false });
  return compileProgram(options.propTypes ? retypeProgram(program, options.propTypes) : program, options);
}

/** The first (only) top-level block of a compiled program. */
function top(compiled) {
  return compiled.workspace.blocks ? compiled.workspace.blocks.blocks[0] : null;
}

/** Every block of a workspace, in walking order. */
function allBlocks(workspace) {
  const out = [];
  walkWorkspace(workspace, (b) => out.push(b));
  return out;
}

/**
 * A block tree on one line, so an expected shape can be read and compared at a glance:
 *   type[FIELD="value"]<extra state>{INPUT:child, …} -> next
 * A variable field is written as @<variable id>.
 */
function render(block) {
  if (!block) return "(nothing)";
  let text = block.type;
  if (block.fields) {
    text += `[${Object.entries(block.fields)
      .map(([name, value]) => `${name}=${value && typeof value === "object" ? `@${value.id}` : JSON.stringify(value)}`)
      .join(",")}]`;
  }
  if (block.extraState !== undefined) text += `<${typeof block.extraState === "string" ? block.extraState : JSON.stringify(block.extraState)}>`;
  if (block.inputs) {
    text += `{${Object.entries(block.inputs)
      .map(([name, input]) => `${name}:${render(input.block)}`)
      .join(", ")}}`;
  }
  if (block.next) text += ` -> ${render(block.next.block)}`;
  return text;
}

// Inputs that only exist once a block has grown; the catalog lists the starting shape only.
const GROWN_INPUTS = {
  controls_if: (name) => (/^IF\d+$/.test(name) ? { kind: "value", check: ["Boolean"] } : /^DO\d+$/.test(name) || name === "ELSE" ? { kind: "statement", check: null } : null),
  text_join: (name) => (/^ADD\d+$/.test(name) ? { kind: "value", check: null } : null),
  math_number_property: (name) => (name === "DIVISOR" ? { kind: "value", check: ["Number"] } : null),
};

/**
 * Everything that must hold for a compiled program. Returns a list of problems in plain
 * words (empty when the workspace is sound).
 */
function problemsOf(compiled, deviceName = null) {
  const problems = [];
  const device = deviceName ? findDevice(deviceName) : null;
  const workspace = compiled.workspace;
  const variables = workspace.variables || [];
  const declared = new Map(variables.map((variable) => [variable.id, variable.name]));
  if (declared.size !== variables.length) problems.push("two variables share an id");
  if (new Set(variables.map((variable) => variable.name.toLowerCase())).size !== variables.length) problems.push("two variables share a name (Gimkit ignores capitals)");
  const usedVariables = new Set();
  const ids = new Set();
  let count = 0;

  const visit = (block, role, check, path) => {
    count += 1;
    const at = `${path}/${block.type}`;
    if (typeof block.id !== "string" || !block.id) problems.push(`${at}: no id`);
    if (ids.has(block.id)) problems.push(`${at}: id ${block.id} is used twice`);
    ids.add(block.id);
    const spec = catalog.blocks[block.type];
    if (!spec) {
      problems.push(`${at}: block type is not in the catalog`);
      return;
    }
    if (!blockAllowed(block.type, device)) problems.push(`${at}: not in the toolbox and not a block of ${device ? device.name : "any device"}`);
    if (role === "statement" && spec.out !== undefined) problems.push(`${at}: a value block sits in a statement slot`);
    if (role === "value") {
      if (spec.out === undefined) problems.push(`${at}: a statement block sits in a value slot`);
      else if (check && Array.isArray(spec.out) && !spec.out.some((type) => check.includes(type))) problems.push(`${at}: gives ${JSON.stringify(spec.out)} where ${JSON.stringify(check)} is needed`);
    }

    for (const [name, value] of Object.entries(block.fields || {})) {
      const field = spec.fields.find((f) => f.name === name);
      if (!field) {
        problems.push(`${at}: field ${name} does not exist on this block`);
        continue;
      }
      if (field.kind === "variable") {
        if (!value || typeof value.id !== "string") problems.push(`${at}: variable field has no id`);
        else if (!declared.has(value.id)) problems.push(`${at}: variable ${value.id} is not declared`);
        else usedVariables.add(value.id);
      } else if (field.options && !field.options.includes(value)) {
        problems.push(`${at}: ${name}=${JSON.stringify(value)} is not one of ${field.options.join(", ")}`);
      }
    }
    for (const field of spec.fields) {
      if (field.kind === "variable" && !(block.fields && block.fields[field.name])) problems.push(`${at}: variable field ${field.name} is missing`);
    }

    for (const [name, input] of Object.entries(block.inputs || {})) {
      const slot = spec.inputs.find((i) => i.name === name) || (GROWN_INPUTS[block.type] ? GROWN_INPUTS[block.type](name) : null);
      if (!slot) {
        problems.push(`${at}: input ${name} does not exist on this block`);
        continue;
      }
      if (!input || !input.block) {
        problems.push(`${at}: input ${name} is empty`);
        continue;
      }
      visit(input.block, slot.kind === "statement" ? "statement" : "value", slot.check, at);
    }
    // An empty value socket is a hole in the program: Gimkit reads it as nothing.
    for (const slot of spec.inputs) {
      if (slot.kind !== "value" || (block.inputs && block.inputs[slot.name])) continue;
      if (block.type === "text_join") continue; // its sockets are checked against itemCount below
      if (block.type === "text_charAt" && slot.name === "AT" && block.extraState === '<mutation at="false"></mutation>') continue;
      problems.push(`${at}: value input ${slot.name} is empty`);
    }

    // Blocks that grow carry their size next to their inputs; the two must agree or the
    // editor drops the extra inputs when it loads the code.
    if (block.type === "text_join") {
      const adds = Object.keys(block.inputs || {}).filter((name) => /^ADD\d+$/.test(name)).length;
      if (!block.extraState || block.extraState.itemCount !== adds) problems.push(`${at}: itemCount ${JSON.stringify(block.extraState)} but ${adds} ADD inputs`);
      for (let i = 0; i < adds; i += 1) if (!block.inputs[`ADD${i}`]) problems.push(`${at}: ADD${i} is missing`);
    }
    if (block.type === "controls_if") {
      const ifs = Object.keys(block.inputs || {}).filter((name) => /^IF\d+$/.test(name)).length;
      const state = block.extraState || {};
      if (ifs < 1) problems.push(`${at}: no condition`);
      if ((state.elseIfCount || 0) !== ifs - 1) problems.push(`${at}: elseIfCount ${state.elseIfCount} but ${ifs} IF inputs`);
      if (!!state.hasElse !== !!(block.inputs && block.inputs.ELSE)) problems.push(`${at}: hasElse ${state.hasElse} does not match the ELSE input`);
      for (const name of Object.keys(block.inputs || {})) {
        const m = name.match(/^DO(\d+)$/);
        if (m && !block.inputs[`IF${m[1]}`]) problems.push(`${at}: ${name} has no IF${m[1]}`);
      }
    }
    if (block.type === "math_number_property") {
      const divisible = !!block.fields && block.fields.PROPERTY === "DIVISIBLE_BY";
      if (block.extraState !== `<mutation divisor_input="${divisible}"></mutation>`) problems.push(`${at}: mutation ${block.extraState} does not match PROPERTY=${block.fields && block.fields.PROPERTY}`);
      if (divisible !== !!(block.inputs && block.inputs.DIVISOR)) problems.push(`${at}: DIVISOR input does not match PROPERTY`);
    }
    if (block.type === "text_charAt") {
      const needsIndex = !!block.fields && (block.fields.WHERE === "FROM_START" || block.fields.WHERE === "FROM_END");
      if (block.extraState !== `<mutation at="${needsIndex}"></mutation>`) problems.push(`${at}: mutation ${block.extraState} does not match WHERE=${block.fields && block.fields.WHERE}`);
      if (needsIndex !== !!(block.inputs && block.inputs.AT)) problems.push(`${at}: AT input does not match WHERE`);
    }

    if (block.next) {
      if (spec.out !== undefined) problems.push(`${at}: a value block has a block after it`);
      if (!block.next.block) problems.push(`${at}: "next" is empty`);
      else visit(block.next.block, "statement", null, path);
    }
  };

  const tops = (workspace.blocks && workspace.blocks.blocks) || [];
  if (tops.length > 1) problems.push(`${tops.length} top-level blocks (a block code is one chain)`);
  for (const block of tops) {
    if (!Number.isFinite(block.x) || !Number.isFinite(block.y)) problems.push("the top block has no position");
    visit(block, "statement", null, "");
  }
  if (tops.length && workspace.blocks.languageVersion !== 0) problems.push("languageVersion is not 0");
  if (count !== compiled.pieces) problems.push(`"pieces" says ${compiled.pieces} but the JSON holds ${count} blocks`);
  for (const [id, name] of declared) if (!usedVariables.has(id)) problems.push(`variable ${name} is declared but no block uses it`);
  if (JSON.stringify(JSON.parse(compiled.json)) !== compiled.json) problems.push("the JSON text does not survive parse → stringify");
  if (JSON.stringify(workspace) !== compiled.json) problems.push("the JSON text is not the workspace");
  return problems;
}

/** Assert that a compiled program is sound, showing the source when it is not. */
function assertSound(source, options = {}) {
  const compiled = compile(source, options);
  assert.deepEqual(compiled.errors, [], `compile errors for:\n${source}`);
  assert.deepEqual(problemsOf(compiled, options.device || null), [], `unsound workspace for:\n${source}`);
  return compiled;
}

// ================================================================ the shape of the result
group("compiler: the result");

test("a compiled program has a workspace, its JSON text, counts, variables, block types, errors and warnings", () => {
  const compiled = compileBlocks("set A = 1");
  assert.deepEqual(Object.keys(compiled).sort(), ["blockTypes", "errors", "json", "pieces", "variables", "warnings", "workspace"]);
  assert.equal(compiled.pieces, 2);
  assert.deepEqual(compiled.variables, ["A"]);
  assert.deepEqual([...compiled.blockTypes].sort(), ["math_number", "variables_set"]);
  assert.deepEqual(compiled.errors, []);
  assert.deepEqual(compiled.warnings, []);
});

test("the smallest program compiles to exactly the JSON Gimkit saves for it", () => {
  const compiled = compileBlocks("set A = 1");
  assert.deepEqual(compiled.workspace, {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: "variables_set",
          id: "gkc_2",
          x: 20,
          y: 20,
          fields: { VAR: { id: "gkcVar_A" } },
          inputs: { VALUE: { block: { type: "math_number", id: "gkc_1", fields: { NUM: 1 } } } },
        },
      ],
    },
    variables: [{ name: "A", id: "gkcVar_A" }],
  });
});

test("the JSON text is the workspace, and reads back unchanged", () => {
  const compiled = compileBlocks('set A = {score} + 1\nif A > 1 { broadcast "go" } else { property lives = A }');
  assert.equal(compiled.json, JSON.stringify(compiled.workspace));
  assert.deepEqual(JSON.parse(compiled.json), compiled.workspace);
  assert.equal(JSON.stringify(JSON.parse(compiled.json)), compiled.json);
});

test("statements are one chain under a single top block at 20,20", () => {
  const compiled = compileBlocks("set A = 1\nset B = 2\nbroadcast go");
  const tops = compiled.workspace.blocks.blocks;
  assert.equal(tops.length, 1);
  assert.equal(tops[0].x, 20);
  assert.equal(tops[0].y, 20);
  assert.equal(compiled.workspace.blocks.languageVersion, 0);
  assert.equal(render(tops[0]), 'variables_set[VAR=@gkcVar_A]{VALUE:math_number[NUM=1]} -> variables_set[VAR=@gkcVar_B]{VALUE:math_number[NUM=2]} -> message_broadcaster{broadcast_message_on_channel:text[TEXT="go"]}');
  // Only the top block has a position.
  for (const block of allBlocks(compiled.workspace).slice(1)) assert.ok(!("x" in block) && !("y" in block), `${block.type} has a position`);
});

test("the event is not a block: code starts with an ordinary statement", () => {
  // Which event runs the code ("when triggered", "on <channel>") belongs to the code grid,
  // not to the workspace. Gimkit has no hat blocks, so none may appear.
  for (const source of ["set A = 1", "broadcast go", "if true { broadcast go }", 'feed("hi")', "property score += 1"]) {
    const first = top(compileBlocks(source));
    assert.equal(catalog.blocks[first.type].statement, true, source);
    assert.equal(catalog.blocks[first.type].out, undefined, source);
  }
  // The only blocks that are neither a statement nor a value are Blockly's own function
  // definitions. They are not in Gimkit's toolbox, so the compiler must never emit them.
  const hats = Object.entries(catalog.blocks)
    .filter(([, spec]) => !spec.statement && spec.out === undefined)
    .map(([type]) => type);
  assert.deepEqual(hats.sort(), ["procedures_defnoreturn", "procedures_defreturn"]);
  for (const type of hats) assert.equal(blockAllowed(type, null), false, type);
});

test("an empty program compiles to an empty workspace", () => {
  for (const source of ["", "   \n\n", "# only a comment\n// and another"]) {
    const compiled = compileBlocks(source);
    assert.deepEqual(compiled.workspace, {});
    assert.equal(compiled.json, "{}");
    assert.equal(compiled.pieces, 0);
    assert.deepEqual(compiled.variables, []);
    assert.deepEqual(compiled.errors, []);
  }
});

test("compileBlocks takes source text or an already parsed program", () => {
  const source = "set A = 1\nproperty score = A * 2";
  assert.equal(compileBlocks(source).json, compileBlocks(parseProgram(source)).json);
});

test("block ids are unique, and the same program always gets the same ids", () => {
  const source = 'set A = {score} % 3\nif A > 1 { broadcast go } else if A < 0 { text = "x" + A }\nfeed("done")';
  const first = compileBlocks(source, { device: "Text" });
  const second = compileBlocks(source, { device: "Text" });
  assert.equal(first.json, second.json, "compiling twice must give byte-identical JSON");
  const ids = allBlocks(first.workspace).map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^gkc_[0-9a-z]+$/);
});

test("compiling one program does not shift the ids of the next", () => {
  const alone = compileBlocks("set B = 2").json;
  compileBlocks("set A = 1\nset A = 2\nset A = 3");
  assert.equal(compileBlocks("set B = 2").json, alone);
});

test("a variable is declared once, however often it is used", () => {
  const compiled = compileBlocks("set A = 1\nset A = A + 1\nA += 2\nset B = A");
  assert.deepEqual(compiled.workspace.variables, [
    { name: "A", id: "gkcVar_A" },
    { name: "B", id: "gkcVar_B" },
  ]);
  assert.deepEqual(compiled.variables, ["A", "B"]);
});

test("a program without variables has no variables list", () => {
  const compiled = compileBlocks("property score = 1");
  assert.ok(!("variables" in compiled.workspace));
  assert.deepEqual(compiled.variables, []);
});

test("real saved code has no shadow blocks, and neither has compiled code", () => {
  const compiled = compileBlocks('property score = {score} + 1\nbroadcast go\ntext = "a" + 1\nset A = random(1, 6)');
  walkWorkspace(compiled.workspace, (block) => {
    for (const [name, input] of Object.entries(block.inputs || {})) {
      assert.ok(!input.shadow, `${block.type}.${name} has a shadow block`);
      assert.ok(input.block, `${block.type}.${name} has no block`);
    }
  });
});

// ================================================================ every construct
group("compiler: what each statement and value becomes");

const SET = (value) => `variables_set[VAR=@gkcVar_A]{VALUE:${value}}`;
const NUM = (value) => `math_number[NUM=${value}]`;
const TEXT = (value) => `text[TEXT=${JSON.stringify(value)}]`;
const GET = (name) => `get_property{get_property:${TEXT(name)}}`;
const BROADCAST = (channel) => `message_broadcaster{broadcast_message_on_channel:${TEXT(channel)}}`;

const SHAPES = [
  // ---- variables
  ["set A = 1", 2, SET(NUM(1))],
  ["set A = -1.5", 2, SET(NUM(-1.5))],
  ['set A = "hi"', 2, SET(TEXT("hi"))],
  ['set A = ""', 2, SET(TEXT(""))],
  ["set A = true", 2, SET('logic_boolean[BOOL="TRUE"]')],
  ["set A = false", 2, SET('logic_boolean[BOOL="FALSE"]')],
  ["set A = {score}", 3, SET(GET("score"))],
  ["set A = {weight1-1}", 3, SET(GET("weight1-1"))],
  // a declaration has to be a block too: Gimkit has no "declare", so it is set to 0
  ["var A", 2, SET(NUM(0))],
  ["set A = 1\nset B = A", 4, `${SET(NUM(1))} -> variables_set[VAR=@gkcVar_B]{VALUE:variables_get[VAR=@gkcVar_A]}`],
  ["set A = 1\nA += 2", 4, `${SET(NUM(1))} -> math_change[VAR=@gkcVar_A]{DELTA:${NUM(2)}}`],
  ["set A = 1\nA -= 2", 4, `${SET(NUM(1))} -> math_change[VAR=@gkcVar_A]{DELTA:${NUM(-2)}}`],
  // ---- arithmetic
  ["set A = 1 + 2", 4, SET(`math_arithmetic[OP="ADD"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 - 2", 4, SET(`math_arithmetic[OP="MINUS"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 2 * 3", 4, SET(`math_arithmetic[OP="MULTIPLY"]{A:${NUM(2)}, B:${NUM(3)}}`)],
  ["set A = 6 / 2", 4, SET(`math_arithmetic[OP="DIVIDE"]{A:${NUM(6)}, B:${NUM(2)}}`)],
  ["set A = 2 ^ 3", 4, SET(`math_arithmetic[OP="POWER"]{A:${NUM(2)}, B:${NUM(3)}}`)],
  ["set A = -{p}", 4, SET(`math_single[OP="NEG"]{NUM:${GET("p")}}`)],
  // Gimkit has no remainder block: a % b is built as a - b * floor(a / b)
  ["set A = 7 % 2", 9, SET(`math_arithmetic[OP="MINUS"]{A:${NUM(7)}, B:math_arithmetic[OP="MULTIPLY"]{A:${NUM(2)}, B:math_round[OP="ROUNDDOWN"]{NUM:math_arithmetic[OP="DIVIDE"]{A:${NUM(7)}, B:${NUM(2)}}}}}`)],
  // ---- comparisons and logic
  ["set A = 1 < 2", 4, SET(`logic_compare[OP="LT"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 <= 2", 4, SET(`logic_compare[OP="LTE"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 > 2", 4, SET(`logic_compare[OP="GT"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 >= 2", 4, SET(`logic_compare[OP="GTE"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 == 2", 4, SET(`logic_compare[OP="EQ"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = 1 != 2", 4, SET(`logic_compare[OP="NEQ"]{A:${NUM(1)}, B:${NUM(2)}}`)],
  ["set A = true and false", 4, SET('logic_operation[OP="AND"]{A:logic_boolean[BOOL="TRUE"], B:logic_boolean[BOOL="FALSE"]}')],
  ["set A = true or false", 4, SET('logic_operation[OP="OR"]{A:logic_boolean[BOOL="TRUE"], B:logic_boolean[BOOL="FALSE"]}')],
  // Gimkit has no "not" block: not x is built as x = false
  ["set A = not true", 4, SET('logic_compare[OP="EQ"]{A:logic_boolean[BOOL="TRUE"], B:logic_boolean[BOOL="FALSE"]}')],
  // ---- number functions
  ["set A = round(1.5)", 3, SET(`math_round[OP="ROUND"]{NUM:${NUM(1.5)}}`)],
  ["set A = floor(1.5)", 3, SET(`math_round[OP="ROUNDDOWN"]{NUM:${NUM(1.5)}}`)],
  ["set A = ceil(1.5)", 3, SET(`math_round[OP="ROUNDUP"]{NUM:${NUM(1.5)}}`)],
  ["set A = abs(1)", 3, SET(`math_single[OP="ABS"]{NUM:${NUM(1)}}`)],
  ["set A = sqrt(1)", 3, SET(`math_single[OP="ROOT"]{NUM:${NUM(1)}}`)],
  ["set A = neg(1)", 3, SET(`math_single[OP="NEG"]{NUM:${NUM(1)}}`)],
  ["set A = ln(1)", 3, SET(`math_single[OP="LN"]{NUM:${NUM(1)}}`)],
  ["set A = log10(1)", 3, SET(`math_single[OP="LOG10"]{NUM:${NUM(1)}}`)],
  ["set A = exp(1)", 3, SET(`math_single[OP="EXP"]{NUM:${NUM(1)}}`)],
  ["set A = pow10(1)", 3, SET(`math_single[OP="POW10"]{NUM:${NUM(1)}}`)],
  ["set A = sin(1)", 3, SET(`math_trig[OP="SIN"]{NUM:${NUM(1)}}`)],
  ["set A = cos(1)", 3, SET(`math_trig[OP="COS"]{NUM:${NUM(1)}}`)],
  ["set A = tan(1)", 3, SET(`math_trig[OP="TAN"]{NUM:${NUM(1)}}`)],
  ["set A = asin(1)", 3, SET(`math_trig[OP="ASIN"]{NUM:${NUM(1)}}`)],
  ["set A = acos(1)", 3, SET(`math_trig[OP="ACOS"]{NUM:${NUM(1)}}`)],
  ["set A = atan(1)", 3, SET(`math_trig[OP="ATAN"]{NUM:${NUM(1)}}`)],
  ["set A = random(1, 6)", 4, SET(`math_random_int{FROM:${NUM(1)}, TO:${NUM(6)}}`)],
  ["set A = teamscore(1)", 3, SET(`get_team_score{get_score_of_team:${NUM(1)}}`)],
  // ---- number tests: one block whose shape depends on the test
  ["set A = iseven(2)", 3, SET(`math_number_property[PROPERTY="EVEN"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = isodd(2)", 3, SET(`math_number_property[PROPERTY="ODD"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = isprime(2)", 3, SET(`math_number_property[PROPERTY="PRIME"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = iswhole(2)", 3, SET(`math_number_property[PROPERTY="WHOLE"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = ispositive(2)", 3, SET(`math_number_property[PROPERTY="POSITIVE"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = isnegative(2)", 3, SET(`math_number_property[PROPERTY="NEGATIVE"]<<mutation divisor_input="false"></mutation>>{NUMBER_TO_CHECK:${NUM(2)}}`)],
  ["set A = divisible(4, 2)", 4, SET(`math_number_property[PROPERTY="DIVISIBLE_BY"]<<mutation divisor_input="true"></mutation>>{NUMBER_TO_CHECK:${NUM(4)}, DIVISOR:${NUM(2)}}`)],
  // ---- text
  ['set A = len("abc")', 3, SET(`text_length{VALUE:${TEXT("abc")}}`)],
  ["set A = commas(1000)", 3, SET(`number_with_commas{convert_number_to_text_with_commas:${NUM(1000)}}`)],
  ['set A = substr("abc", 1, 2)', 5, SET(`text_getSubstring[WHERE1="FROM_START",WHERE2="FROM_START"]<<mutation at1="true" at2="true"></mutation>>{STRING:${TEXT("abc")}, AT1:${NUM(1)}, AT2:${NUM(2)}}`)],
  ['set A = charat("abc", 1)', 4, SET(`text_charAt[WHERE="FROM_START"]<<mutation at="true"></mutation>>{VALUE:${TEXT("abc")}, AT:${NUM(1)}}`)],
  ['set A = firstchar("abc")', 3, SET(`text_charAt[WHERE="FIRST"]<<mutation at="false"></mutation>>{VALUE:${TEXT("abc")}}`)],
  ['set A = lastchar("abc")', 3, SET(`text_charAt[WHERE="LAST"]<<mutation at="false"></mutation>>{VALUE:${TEXT("abc")}}`)],
  ['set A = randomchar("abc")', 3, SET(`text_charAt[WHERE="RANDOM"]<<mutation at="false"></mutation>>{VALUE:${TEXT("abc")}}`)],
  ['set A = indexof("abc", "b")', 4, SET(`text_indexOf[END="FIRST"]{VALUE:${TEXT("abc")}, FIND:${TEXT("b")}}`)],
  ['set A = lastindexof("abc", "b")', 4, SET(`text_indexOf[END="LAST"]{VALUE:${TEXT("abc")}, FIND:${TEXT("b")}}`)],
  // + with text is one "create text with" block, however long the chain
  ['set A = "a" + 1', 4, SET(`text_join<{"itemCount":2}>{ADD0:${TEXT("a")}, ADD1:${NUM(1)}}`)],
  ['set A = "a" + "b" + "c"', 5, SET(`text_join<{"itemCount":3}>{ADD0:${TEXT("a")}, ADD1:${TEXT("b")}, ADD2:${TEXT("c")}}`)],
  ['set A = "a" + ("b" + "c")', 5, SET(`text_join<{"itemCount":3}>{ADD0:${TEXT("a")}, ADD1:${TEXT("b")}, ADD2:${TEXT("c")}}`)],
  ['set A = 1 + 2 + "a"', 6, SET(`text_join<{"itemCount":2}>{ADD0:math_arithmetic[OP="ADD"]{A:${NUM(1)}, B:${NUM(2)}}, ADD1:${TEXT("a")}}`)],
  // a number becomes text by joining it with nothing
  ["set A = text(5)", 3, SET(`text_join<{"itemCount":1}>{ADD0:${NUM(5)}}`)],
  ["set A = len(5)", 4, SET(`text_length{VALUE:text_join<{"itemCount":1}>{ADD0:${NUM(5)}}}`)],
  // a property of unknown type becomes a number by multiplying it by 1
  ["set A = number({p})", 5, SET(`math_arithmetic[OP="MULTIPLY"]{A:${GET("p")}, B:${NUM(1)}}`)],
  // ---- the game and the player
  ["set A = islive()", 2, SET("is_a_live_game")],
  ["set A = isassignment()", 2, SET("is_an_assignment")],
  ["set A = gametime()", 2, SET("seconds_into_game")],
  ["set A = player.name", 2, SET("current_character_name")],
  ["set A = player.id", 2, SET("current_character_id")],
  ["set A = player.score", 2, SET("triggering_player_score")],
  ["set A = player.health", 2, SET("current_character_health")],
  ["set A = player.shield", 2, SET("current_character_shield")],
  ["set A = player.team", 2, SET("current_character_team_number")],
  // ---- properties
  ["property score = 1", 3, `set_property{set_property:${TEXT("score")}, value:${NUM(1)}}`],
  ['property score = "x"', 3, `set_property{set_property:${TEXT("score")}, value:${TEXT("x")}}`],
  ['property "My Prop" = true', 3, `set_property{set_property:${TEXT("My Prop")}, value:logic_boolean[BOOL="TRUE"]}`],
  ["property score += 1", 6, `set_property{set_property:${TEXT("score")}, value:math_arithmetic[OP="ADD"]{A:${GET("score")}, B:${NUM(1)}}}`],
  ["property score -= 1", 6, `set_property{set_property:${TEXT("score")}, value:math_arithmetic[OP="MINUS"]{A:${GET("score")}, B:${NUM(1)}}}`],
  ["property score = round({score} / 2)", 7, `set_property{set_property:${TEXT("score")}, value:math_round[OP="ROUND"]{NUM:math_arithmetic[OP="DIVIDE"]{A:${GET("score")}, B:${NUM(2)}}}}`],
  // ---- broadcast
  ["broadcast go", 2, BROADCAST("go")],
  ['broadcast "two words"', 2, BROADCAST("two words")],
  ['broadcast ("room-" + {n})', 5, `message_broadcaster{broadcast_message_on_channel:text_join<{"itemCount":2}>{ADD0:${TEXT("room-")}, ADD1:${GET("n")}}}`],
  ["broadcast (5)", 3, `message_broadcaster{broadcast_message_on_channel:text_join<{"itemCount":1}>{ADD0:${NUM(5)}}}`],
  // ---- activity feed
  ['feed("hi")', 2, `add_activity_feed_item_for_everyone{add_activity_feed_item_for_everyone:${TEXT("hi")}}`],
  ['feed_player("hi")', 2, `add_activity_feed_item_for_triggering_player{add_activity_feed_item_for_triggering_player:${TEXT("hi")}}`],
  ['feed_host("hi")', 2, `add_activity_feed_item_for_game_host{add_activity_feed_item_for_game_host:${TEXT("hi")}}`],
  ["feed(5)", 3, `add_activity_feed_item_for_everyone{add_activity_feed_item_for_everyone:text_join<{"itemCount":1}>{ADD0:${NUM(5)}}}`],
  // ---- if
  ["if true { broadcast go }", 4, `controls_if{IF0:logic_boolean[BOOL="TRUE"], DO0:${BROADCAST("go")}}`],
  ["if true { }", 2, 'controls_if{IF0:logic_boolean[BOOL="TRUE"]}'],
  ["if true { broadcast a } else { broadcast b }", 6, `controls_if<{"hasElse":true}>{IF0:logic_boolean[BOOL="TRUE"], DO0:${BROADCAST("a")}, ELSE:${BROADCAST("b")}}`],
  // an else-if chain is ONE if block that has grown, not ifs inside ifs
  ["if true { broadcast a } else if false { broadcast b }", 7, `controls_if<{"elseIfCount":1}>{IF0:logic_boolean[BOOL="TRUE"], IF1:logic_boolean[BOOL="FALSE"], DO0:${BROADCAST("a")}, DO1:${BROADCAST("b")}}`],
  [
    "if true { broadcast a } else if false { broadcast b } else { broadcast c }",
    9,
    `controls_if<{"elseIfCount":1,"hasElse":true}>{IF0:logic_boolean[BOOL="TRUE"], IF1:logic_boolean[BOOL="FALSE"], DO0:${BROADCAST("a")}, DO1:${BROADCAST("b")}, ELSE:${BROADCAST("c")}}`,
  ],
  [
    "if true { broadcast a } else if false { broadcast b } else if true { broadcast c } else { broadcast d }",
    12,
    `controls_if<{"elseIfCount":2,"hasElse":true}>{IF0:logic_boolean[BOOL="TRUE"], IF1:logic_boolean[BOOL="FALSE"], IF2:logic_boolean[BOOL="TRUE"], DO0:${BROADCAST("a")}, DO1:${BROADCAST("b")}, DO2:${BROADCAST("c")}, ELSE:${BROADCAST("d")}}`,
  ],
  // an else that holds more than one if stays a real else
  [
    "if true { broadcast a } else { if false { broadcast b }\nbroadcast c }",
    10,
    `controls_if<{"hasElse":true}>{IF0:logic_boolean[BOOL="TRUE"], DO0:${BROADCAST("a")}, ELSE:controls_if{IF0:logic_boolean[BOOL="FALSE"], DO0:${BROADCAST("b")}} -> ${BROADCAST("c")}}`,
  ],
  ["if true { if false { broadcast a } }", 6, `controls_if{IF0:logic_boolean[BOOL="TRUE"], DO0:controls_if{IF0:logic_boolean[BOOL="FALSE"], DO0:${BROADCAST("a")}}}`],
  // an empty else is no else
  ["if true { } else { }", 2, 'controls_if{IF0:logic_boolean[BOOL="TRUE"]}'],
  // a number as a condition means "is not zero"
  ["if 5 { broadcast go }", 6, `controls_if{IF0:logic_compare[OP="NEQ"]{A:${NUM(5)}, B:${NUM(0)}}, DO0:${BROADCAST("go")}}`],
  // a property may hold true/false, so it is used as it is
  ["if {flag} { broadcast go }", 5, `controls_if{IF0:${GET("flag")}, DO0:${BROADCAST("go")}}`],
  // relu
  ["set A = 1\nrelu A", 8, `${SET(NUM(1))} -> controls_if{IF0:logic_compare[OP="LT"]{A:variables_get[VAR=@gkcVar_A], B:${NUM(0)}}, DO0:${SET(NUM(0))}}`],
];

for (const [source, pieces, shape] of SHAPES) {
  test(source.replace(/\n/g, " ⏎ "), () => {
    const compiled = compile(source);
    assert.deepEqual(compiled.errors, []);
    assert.equal(render(top(compiled)), shape);
    assert.equal(compiled.pieces, pieces, "block count");
    assert.deepEqual(problemsOf(compiled), []);
  });
}

test("a % b reads a and b twice each, in the right places", () => {
  // a - b * floor(a / b): checked on a case where the two sides differ.
  const compiled = compile("set R = {a} % {b}");
  const minus = top(compiled).inputs.VALUE.block;
  assert.equal(minus.fields.OP, "MINUS");
  assert.equal(render(minus.inputs.A.block), GET("a"));
  const times = minus.inputs.B.block;
  assert.equal(times.fields.OP, "MULTIPLY");
  assert.equal(render(times.inputs.A.block), GET("b"));
  const floor = times.inputs.B.block;
  assert.equal(floor.type, "math_round");
  assert.equal(floor.fields.OP, "ROUNDDOWN");
  const divide = floor.inputs.NUM.block;
  assert.equal(divide.fields.OP, "DIVIDE");
  assert.equal(render(divide.inputs.A.block), GET("a"));
  assert.equal(render(divide.inputs.B.block), GET("b"));
  assert.equal(compiled.pieces, 13);
});

test("text keeps every character", () => {
  for (const value of ["50%", "#1", "x // y", "it's", 'a"b', "{curly}", "été ✓", "line\nbreak", "  spaces  ", "<mutation>", "back\\slash"]) {
    const compiled = compile(`set A = ${JSON.stringify(value)}`);
    assert.equal(top(compiled).inputs.VALUE.block.fields.TEXT, value);
    assert.equal(JSON.parse(compiled.json).blocks.blocks[0].inputs.VALUE.block.fields.TEXT, value);
  }
});

test("numbers are stored as numbers, not text", () => {
  for (const [source, value] of [["0", 0], ["42", 42], ["-3", -3], ["0.25", 0.25], [".5", 0.5], ["1000000", 1000000]]) {
    const field = top(compile(`set A = ${source}`)).inputs.VALUE.block.fields.NUM;
    assert.equal(field, value);
    assert.equal(typeof field, "number");
  }
});

// ================================================================ property types
group("compiler: known property types");

test("number({p}) needs no conversion when p is a Number property", () => {
  const typed = compile("set A = number({p})", { propTypes: { p: "Number" } });
  assert.equal(render(top(typed)), SET(GET("p")));
  assert.equal(typed.pieces, 3);
  assert.deepEqual(problemsOf(typed), []);
});

test("number({p}) keeps the conversion when p is Text or unknown", () => {
  const text = compile("set A = number({p})", { propTypes: { p: "Text" } });
  assert.equal(render(top(text)), SET(`math_arithmetic[OP="MULTIPLY"]{A:${GET("p")}, B:${NUM(1)}}`));
  assert.equal(text.pieces, 5);
  assert.equal(compile("set A = number({p})").pieces, 5);
});

test("a Text property makes + a join", () => {
  const compiled = compile("set A = {p} + 1", { propTypes: { p: "Text" } });
  assert.equal(render(top(compiled)), SET(`text_join<{"itemCount":2}>{ADD0:${GET("p")}, ADD1:${NUM(1)}}`));
});

test("+= with text is a join, for a variable and for a property", () => {
  const variable = compile('set A = "a"\nA += {p}', { propTypes: { p: "Text" } });
  assert.equal(render(top(variable).next.block), `variables_set[VAR=@gkcVar_A]{VALUE:text_join<{"itemCount":2}>{ADD0:variables_get[VAR=@gkcVar_A], ADD1:${GET("p")}}}`);
  assert.deepEqual(problemsOf(variable), []);
  const property = compile('property q += "x"');
  assert.equal(render(top(property)), `set_property{set_property:${TEXT("q")}, value:text_join<{"itemCount":2}>{ADD0:${GET("q")}, ADD1:${TEXT("x")}}}`);
  assert.equal(property.pieces, 6);
  assert.deepEqual(problemsOf(property), []);
});

test("compileBlocks applies the property types itself", () => {
  const compiled = compileBlocks("set A = {p} + 1", { propTypes: { p: "Text" } });
  assert.equal(render(top(compiled)), SET(`text_join<{"itemCount":2}>{ADD0:${GET("p")}, ADD1:${NUM(1)}}`));
  assert.equal(compileBlocks("set A = {p} + 1", { propTypes: { p: "Number" } }).blockTypes.includes("math_arithmetic"), true);
});

test("property types may be given as a Map", () => {
  const compiled = compile("set A = number({p})", { propTypes: new Map([["p", "Number"]]) });
  assert.equal(compiled.pieces, 3);
});

test("number() of a literal text is refused: Gimkit cannot convert it", () => {
  const compiled = compile('set A = number("5")');
  assert.equal(compiled.errors.length, 1);
  assert.match(compiled.errors[0], /number\(\) got text — text can only become a number when it comes from a property or a variable/);
});

test("with the linter given the same property types, its block estimate is the compiler's count", () => {
  for (const [source, propTypes] of [
    ["set A = number({p})", { p: "Number" }],
    ["set A = number({p})", { p: "Text" }],
    ["set A = {p} + 1", { p: "Text" }],
    ["set A = number({p}) + number({q})", { p: "Number", q: "Text" }],
    ["if number({p}) > 1 { property p = number({p}) + 1 }", { p: "Number" }],
  ]) {
    const program = parseProgram(source, { lint: false, propTypes });
    assert.equal(lintProgram(program, { propTypes }).blockEstimate, compileProgram(program, { propTypes }).pieces, source);
  }
});

// ================================================================ device blocks
group("compiler: blocks that belong to a device");

test("text = … is Set Text on a Text device and on a Game Overlay", () => {
  const onText = compile('text = "hi"', { device: "Text" });
  assert.equal(render(top(onText)), `set_billboard_text{set_text:${TEXT("hi")}}`);
  assert.deepEqual(problemsOf(onText, "Text"), []);
  const onOverlay = compile('text = "hi"', { device: "Game Overlay" });
  assert.equal(render(top(onOverlay)), `set_gui_text{set_text:${TEXT("hi")}}`);
  assert.deepEqual(problemsOf(onOverlay, "Game Overlay"), []);
});

test("text = <number> is turned into text first; a join already is text", () => {
  assert.equal(render(top(compile("text = 5", { device: "Text" }))), `set_billboard_text{set_text:text_join<{"itemCount":1}>{ADD0:${NUM(5)}}}`);
  assert.equal(render(top(compile('text = "a" + 1', { device: "Text" }))), `set_billboard_text{set_text:text_join<{"itemCount":2}>{ADD0:${TEXT("a")}, ADD1:${NUM(1)}}}`);
});

test("text = … on a device that cannot show text is an error", () => {
  const compiled = compile('text = "x"', { device: "Trigger" });
  assert.ok(compiled.errors.length >= 1);
  assert.match(compiled.errors[0], /"text = …" needs a Text or Game Overlay device, not Trigger/);
});

const DEVICE_SHAPES = [
  ["Item Granter", "grant()", 1, "grant"],
  ["Item Granter", "grant(5)", 2, `grant_custom{amount:${NUM(5)}}`],
  ["Notification", 'notify("T", "C")', 3, `send_custom_notification{title:${TEXT("T")}, content:${TEXT("C")}}`],
  ["Notification", 'block "Send Notification" "T", "C"', 3, `send_custom_notification{title:${TEXT("T")}, content:${TEXT("C")}}`],
  ["Notification", 'block "Send Notification" title = "T", content = "C"', 3, `send_custom_notification{title:${TEXT("T")}, content:${TEXT("C")}}`],
  ["Text", 'textcolor("#00FF00")', 1, 'set_text_color[set_text_color_to="#00FF00"]'],
  ["Damager", "damage(10)", 2, `damage_custom{amount:${NUM(10)}}`],
  ["Popup", 'header("H")', 2, `set_header{set_header:${TEXT("H")}}`],
  ["Popup", 'content("C")', 2, `set_content{set_content:${TEXT("C")}}`],
  ["Countdown", "set A = minutes()", 2, SET("get_minutes")],
  ["Countdown", "set A = seconds()", 2, SET("get_seconds")],
  ["Countdown", "set A = timeleft()", 2, SET("get_time_left_formatted")],
  // the "other player" blocks are different blocks on each device that has them
  ["Knockout Manager", "set A = other.name", 2, SET("knockout_manager_other_character_name")],
  ["Knockout Manager", "set A = other.id", 2, SET("knockout_manager_other_character_id")],
  ["Knockout Manager", 'set A = other.prop("x")', 3, SET(`knockout_manager_other_character_get_property{get_property_as_knocked_out_player:${TEXT("x")}}`)],
  ["Knockout Manager", "other property deaths = 1", 3, `knockout_manager_other_character_set_property{set_property_as_knocked_out_player:${TEXT("deaths")}, value:${NUM(1)}}`],
  ["Knockout Manager", "other broadcast go", 2, `knockout_manager_other_character_message_broadcaster{broadcast_message_as_knocked_out_player_on_channel:${TEXT("go")}}`],
  ["Tag Zone", "set A = other.name", 2, SET("tag_zone_other_character_name")],
  ["Player Proximity", "set A = other.name", 2, SET("other_character_name")],
  ["Player Proximity", "set A = other.team", 2, SET("other_character_team_number")],
];

for (const [device, source, pieces, shape] of DEVICE_SHAPES) {
  test(`${device}: ${source}`, () => {
    const compiled = compile(source, { device });
    assert.deepEqual(compiled.errors, []);
    assert.equal(render(top(compiled)), shape);
    assert.equal(compiled.pieces, pieces);
    assert.deepEqual(problemsOf(compiled, device), []);
  });
}

test("a device block on another device is an error that names the right device", () => {
  const grant = compile("grant()", { device: "Trigger" });
  assert.match(grant.errors.join("\n"), /"Grant Player Selected Item" is only available in block code on Item Granter, not on Trigger/);
  const minutes = compile("set A = minutes()", { device: "Trigger" });
  assert.match(minutes.errors.join("\n"), /"Get Minutes" is only available in block code on Countdown, not on Trigger/);
});

test("an unknown device type is an error", () => {
  assert.match(compile("set A = 1", { device: "Bogus" }).errors.join("\n"), /Unknown device type "Bogus"/);
});

test("the device may be given by any name the catalog knows, or as the catalog entry", () => {
  const byName = compile('text = "x"', { device: "Text" }).json;
  assert.equal(compile('text = "x"', { device: "text" }).json, byName);
  assert.equal(compile('text = "x"', { device: "textBillboard" }).json, byName);
  assert.equal(compile('text = "x"', { device: "label" }).json, byName);
});

test("blocks outside the toolbox are refused, because Gimkit would never run the code", () => {
  for (const source of ['block "controls_repeat_ext" 3', 'set A = "x"\nblock "text_append" A', 'set A = text_reverse("abc")', "set A = math_random_float()"]) {
    const errors = compile(source).errors.join("\n");
    assert.match(errors, /is not in Gimkit's block toolbox — a block code containing it never runs/, source);
  }
});

test("a setting that is a fixed field needs a literal of the right kind", () => {
  assert.match(compile('textcolor("red")', { device: "Text" }).errors.join("\n"), /needs a color like "#ff0000"/);
  assert.match(compile("textcolor({c})", { device: "Text" }).errors.join("\n"), /is a fixed setting and needs a literal value/);
});

test("a block called with too few or too many values is an error", () => {
  assert.match(compile('notify("Title")', { device: "Notification" }).errors.join("\n"), /is missing content/);
  assert.match(compile('notify("a", "b", "c")', { device: "Notification" }).errors.join("\n"), /"Send Notification" takes 2 values, got 3 — write: block "Send Notification" <title>, <content>/);
});

test("\"other player\" blocks compile when the device is not known yet", () => {
  // A script is parsed before devices exist. Not knowing the device is not the same as the
  // device not having the block: text = … is accepted in that case, and so must these be.
  for (const source of ["set A = other.name", "other property deaths = 1", 'set A = other.prop("x")', "other broadcast go"]) {
    assert.deepEqual(compile(source).errors, [], source);
  }
});

test("one wrong \"other player\" block gives one error", () => {
  const compiled = compile("set A = other.id", { device: "Player Proximity" });
  assert.equal(compiled.errors.length, 1, compiled.errors.join("\n"));
});

test("a block named by its label is the toolbox block of that name", () => {
  // "length of" is the Text block in the toolbox. The compiler picks the list block of the
  // same name, which is not in the toolbox, and then refuses the program.
  const compiled = compile('set A = lengthof("abc")');
  assert.deepEqual(compiled.errors, []);
  assert.equal(render(top(compiled)), SET(`text_length{VALUE:${TEXT("abc")}}`));
});

test("a variable block cannot be made without a variable", () => {
  // item() resolves to Blockly's "get variable" block (its label is "item") and compiles,
  // without any error, to a block that has no variable in it.
  const compiled = compile("set A = item()");
  const sound = problemsOf(compiled);
  assert.ok(compiled.errors.length > 0 || sound.length === 0, `no error was reported, but the workspace is unsound: ${sound.join("; ")}`);
});

test("a named value given twice is an error, and the count matches the JSON", () => {
  const compiled = compile('block "Send Notification" title = "a", title = "b", content = "c"', { device: "Notification" });
  assert.match(compiled.errors.join("\n"), /twice|more than once|already/i, `errors: ${JSON.stringify(compiled.errors)}; emitted: ${render(top(compiled))}`);
});

test("the block count always matches the JSON, also when a value was given twice", () => {
  const compiled = compile('block "Send Notification" title = "a", title = "b", content = "c"', { device: "Notification" });
  assert.equal(compiled.pieces, allBlocks(compiled.workspace).length);
});

// ================================================================ counting blocks
group("compiler: counting blocks");

const COUNTED = [
  "set A = 1",
  "var A",
  "set A = 7 % 2",
  "set A = {a} % {b}",
  "set A = not true",
  'set A = "a" + 1 + {p} + player.name',
  "set A = text(5)",
  "set A = len(5)",
  "set A = number({p})",
  "property score += 1",
  "property score = round({score} / 2)",
  'text = "XOR = " + {net}',
  "text = 5",
  "broadcast go",
  'broadcast ("room-" + {n})',
  'feed("Score: " + {score})',
  "set A = 1\nrelu A",
  "if 5 { broadcast go }",
  "if {flag} { }",
  "var A\nif A > 2 { broadcast a } else if A > 1 { broadcast b } else { broadcast c }",
  "var A\nif A > 1 { if A > 2 { broadcast a } else { broadcast b } }",
  "set A = iseven(2) or divisible(4, 2)",
  'set A = substr("abc", 1, 2) + charat("abc", 1) + firstchar("x")',
  "set A = random(1, 6)\nset B = A % 2\nif B == 0 then property even = true else property even = false",
];

for (const source of COUNTED) {
  test(`estimate = compiled count = blocks in the JSON: ${source.replace(/\n/g, " ⏎ ")}`, () => {
    const program = parseProgram(source, { lint: false });
    const compiled = compileProgram(program);
    const inJson = allBlocks(JSON.parse(compiled.json)).length;
    assert.equal(compiled.pieces, inJson, "pieces vs JSON");
    assert.equal(estimateBlockCount(program), inJson, "estimateBlockCount vs JSON");
    assert.equal(countPieces(program), inJson, "countPieces vs JSON");
    assert.equal(lintProgram(program).blockEstimate, inJson, "lint estimate vs JSON");
    assert.equal(describeWorkspace(compiled.workspace).pieces, inJson, "describeWorkspace vs JSON");
    assert.equal(describeWorkspace(compiled.json).pieces, inJson, "describeWorkspace(json text) vs JSON");
  });
}

test("the count does not depend on the device", () => {
  const program = parseProgram('text = "a" + {p}\nbroadcast go', { lint: false });
  assert.equal(compileProgram(program, { device: "Text" }).pieces, compileProgram(program, { device: "Game Overlay" }).pieces);
  assert.equal(compileProgram(program, { device: "Text" }).pieces, estimateBlockCount(program));
});

test("the limit is 75 in the compiler, the parser and the catalog", () => {
  assert.equal(COMPILER_CAP, 75);
  assert.equal(BLOCK_CAP, 75);
  assert.equal(catalogBlockCap(), 75);
  assert.equal(catalog.limits.blocksPerCodeGrid, 75);
});

const times = (count, statement) => Array.from({ length: count }, () => statement).join("\n");

test("75 blocks compile without an error; 76 give an error that names both numbers", () => {
  const atLimit = compile(`${times(36, "set A = 1")}\nproperty p = 1`);
  assert.equal(atLimit.pieces, 75);
  assert.deepEqual(atLimit.errors, []);
  const over = compile(times(38, "set A = 1"));
  assert.equal(over.pieces, 76);
  assert.equal(over.errors.length, 1);
  assert.match(over.errors[0], /Program needs 76 blocks; Gimkit allows 75 per block code/);
  assert.match(over.errors[0], /split it across triggers/);
});

test("a program over the limit still reports its real size", () => {
  const over = compile(times(60, "set A = {a} % 3"));
  assert.equal(over.pieces, allBlocks(over.workspace).length);
  assert.ok(over.pieces > 75);
});

// ================================================================ soundness of curated programs
group("compiler: every emitted block is valid for the catalog");

const SOUND = [
  [null, "set A = {input1}\nset Z1 = {bias1} + A * {weight1-1}\nif Z1 < 0 then set Z1 = 0\nproperty output1 = Z1"],
  [null, "set H1 = {a}\nrelu H1\nset H2 = {b}\nproperty net = round(({H1}*{w31} + H2*{w32}) / 100 + {bias3})"],
  [null, 'property label = "hello"\nbroadcast "nn-done"'],
  [null, "var X\nX += 1\nX -= 2\nchange X by 3\nproperty score += 10"],
  [null, "set A = 1\nif A > 1 and A < 5 or not (A == 3) { broadcast go }"],
  [null, 'set A = 1\nif A > 1 { feed("big") } else if A < 0 { feed_player("neg") } else { feed_host("zero") }'],
  [null, "set R = random(1, 6)\nset E = R % 2\nif iseven(R) and divisible(R, 2) { property even += 1 }"],
  [null, 'set S = "abc"\nset N = len(S) + indexof(S, "b") + lastindexof(S, "c")\nset T = substr(S, 1, 2) + charat(S, 1) + firstchar(S) + lastchar(S) + randomchar(S)'],
  [null, 'set N = player.name + " (" + player.id + ") team " + player.team\nset V = player.score + player.health + player.shield'],
  [null, "set A = sin(1) + cos(1) + tan(1) + asin(1) + acos(1) + atan(1)\nset B = sqrt(abs(neg(ln(exp(log10(pow10(2)))))))"],
  [null, "set A = round(1.4) + floor(1.5) + ceil(1.6) + 2 ^ 3 - 6 / 2 * 4"],
  [null, 'set A = commas(1000000) + text(5) + number({p})\nset B = teamscore(1) + gametime()\nif islive() or isassignment() { broadcast ("live-" + B) }'],
  [null, "if {flag} { } else { broadcast off }\nif 5 { broadcast five }"],
  [null, 'objective("Win")\npercent(50)\naddpercent(5)'],
  ["Text", 'text = "XOR = " + {net_output}\ntextcolor("#00ff00")'],
  ["Text", "text = {score}\ntext = 5\ntext = player.name"],
  ["Game Overlay", 'text = "Score: " + commas(player.score)'],
  ["Item Granter", "grant()\ngrant(5)\nif player.score > 10 { grant(player.score / 10) }"],
  ["Notification", 'notify("Hello " + player.name, "You have " + {lives} + " lives")'],
  ["Popup", 'header("Round " + {round})\ncontent("Good luck")'],
  ["Countdown", 'set T = minutes() * 60 + seconds()\nfeed(timeleft())'],
  ["Knockout Manager", 'set K = other.name + " was knocked out by " + player.name\nfeed(K)\nother property deaths += 1\nproperty kills += 1'],
  ["Tag Zone", 'feed(player.name + " tagged " + other.name)'],
  ["Player Proximity", "if other.team == player.team { broadcast friend } else { broadcast enemy }"],
];

for (const [device, source] of SOUND) {
  test(`${device || "any device"}: ${source.split("\n")[0]}${source.includes("\n") ? " …" : ""}`, () => {
    assertSound(source, { device });
  });
}

test("the checker itself notices a broken workspace", () => {
  // Guards the guard: if problemsOf stopped finding faults, every test above would pass blindly.
  const good = compile("set A = 1\nif A > 1 { broadcast go } else { broadcast stop }");
  const broken = (edit) => {
    const copy = { ...good, workspace: JSON.parse(good.json) };
    edit(copy.workspace, copy);
    copy.json = JSON.stringify(copy.workspace);
    return problemsOf(copy);
  };
  assert.deepEqual(problemsOf(good), []);
  assert.ok(broken((w) => (w.blocks.blocks[0].type = "no_such_block")).some((x) => /not in the catalog/.test(x)));
  assert.ok(broken((w) => (w.blocks.blocks[0].type = "math_modulo")).length > 0);
  assert.ok(broken((w) => (w.variables = [])).some((x) => /not declared/.test(x)));
  assert.ok(broken((w) => (w.blocks.blocks[0].inputs.VALUE.block.fields.NUMBER = 1)).some((x) => /does not exist/.test(x)));
  assert.ok(broken((w) => delete w.blocks.blocks[0].next.block.extraState).some((x) => /hasElse/.test(x)));
  assert.ok(broken((w) => (w.blocks.blocks[0].next.block.inputs.IF0.block = { type: "math_number", id: "zz", fields: { NUM: 1 } })).some((x) => /is needed/.test(x)));
  assert.ok(broken((w, c) => (c.pieces += 1)).some((x) => /pieces/.test(x)));
  assert.ok(broken((w) => (w.blocks.blocks[0].next.block.id = w.blocks.blocks[0].id)).some((x) => /used twice/.test(x)));
});

// ================================================================ random programs
group("compiler: random programs");

/** A small repeatable random number generator, so a failing seed can be run again. */
function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Write a random block program from a small typed grammar: number, text and true/false
 * expressions are built separately so that every program is one the language accepts.
 */
function randomProgram(seed, device) {
  const random = randomSource(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const int = (low, high) => low + Math.floor(random() * (high - low + 1));
  const variables = [];
  const PROPERTIES = ["score", "lives", "weight1-1", "My Prop", "n"];

  const number = (depth) => {
    if (depth <= 0) {
      const kind = int(0, 5);
      if (kind === 0 && variables.length) return pick(variables);
      if (kind === 1) return `{${pick(PROPERTIES)}}`;
      if (kind === 2) return pick(["player.score", "player.health", "player.shield", "player.team", "gametime()"]);
      if (kind === 3) return String(int(0, 99) / pick([1, 1, 2, 4]));
      return String(int(0, 500));
    }
    // "(-5) ^ 2" is left out on purpose: formatProgram writes it back without its
    // parentheses (reported; lang.test.mjs has the test), and it would hide everything
    // else the write-back test below can find.
    const kind = int(0, 11);
    if (kind <= 3) return `(${number(depth - 1)} ${pick(["+", "-", "*", "/", "^"])} ${number(depth - 1)})`;
    if (kind === 4) return `(${number(0)} % ${int(1, 9)})`;
    if (kind === 5) return `${pick(["round", "floor", "ceil", "abs", "sqrt", "neg", "ln", "log10", "exp", "pow10", "sin", "cos", "tan", "asin", "acos", "atan"])}(${number(depth - 1)})`;
    if (kind === 6) return `random(${number(depth - 1)}, ${number(depth - 1)})`;
    if (kind === 7) return `len(${text(depth - 1)})`;
    if (kind === 8) return `${pick(["indexof", "lastindexof"])}(${text(depth - 1)}, ${text(depth - 1)})`;
    if (kind === 9) return `teamscore(${number(depth - 1)})`;
    if (kind === 10) return `-${number(depth - 1)}`;
    return `number({${pick(PROPERTIES)}})`;
  };
  const literal = () => JSON.stringify(pick(["", "a", "Hello world", "50%", "#1", "x // y", "it's", 'a"b', "{curly}", "été ✓"]));
  const text = (depth) => {
    if (depth <= 0) return pick([literal(), literal(), "player.name", "player.id"]);
    const kind = int(0, 7);
    if (kind === 0) return `(${text(depth - 1)} + ${number(depth - 1)})`;
    if (kind === 1) return `(${number(depth - 1)} + ${text(depth - 1)})`;
    if (kind === 2) return `(${text(depth - 1)} + ${text(depth - 1)})`;
    if (kind === 3) return `text(${number(depth - 1)})`;
    if (kind === 4) return `substr(${text(depth - 1)}, ${number(0)}, ${number(0)})`;
    if (kind === 5) return `charat(${text(depth - 1)}, ${number(0)})`;
    if (kind === 6) return `${pick(["firstchar", "lastchar", "randomchar"])}(${text(depth - 1)})`;
    return `commas(${number(depth - 1)})`;
  };
  const truth = (depth) => {
    if (depth <= 0) return pick(["true", "false", "islive()", "isassignment()"]);
    const kind = int(0, 7);
    if (kind <= 1) return `${number(depth - 1)} ${pick(["<", ">", "<=", ">=", "==", "!="])} ${number(depth - 1)}`;
    if (kind === 2) return `${text(depth - 1)} ${pick(["==", "!="])} ${text(depth - 1)}`;
    if (kind === 3) return `(${truth(depth - 1)} ${pick(["and", "or"])} ${truth(depth - 1)})`;
    if (kind === 4) return `not (${truth(depth - 1)})`;
    if (kind === 5) return `${pick(["iseven", "isodd", "isprime", "iswhole", "ispositive", "isnegative"])}(${number(depth - 1)})`;
    if (kind === 6) return `divisible(${number(depth - 1)}, ${number(depth - 1)})`;
    return `(${truth(depth - 1)}) == (${truth(depth - 1)})`;
  };
  // The value is written BEFORE the variable is registered, so a variable is never read in
  // the statement that first sets it.
  const assign = (value) => {
    const name = pick(["A", "B", "Count", "total_1", "Z9", "Hits"]);
    if (!variables.includes(name)) variables.push(name);
    return [name, value];
  };
  const statement = (depth) => {
    const kind = int(0, device === "Text" ? 13 : 12);
    if (kind === 0) {
      const [name, value] = assign(number(int(0, 2)));
      return `set ${name} = ${value}`;
    }
    if (kind === 1) {
      const [name, value] = assign(text(int(0, 2)));
      return `${name} = ${value}`;
    }
    if (kind === 2) return `var ${assign("")[0]}`;
    if (kind === 3) {
      const [name, value] = assign(number(int(0, 1)));
      return `${name} ${pick(["+=", "-="])} ${value}`;
    }
    if (kind === 4) {
      const [name, value] = assign(number(1));
      return `change ${name} by ${value}`;
    }
    if (kind === 5) return `property ${pick(["score", "{weight1-1}", '"My Prop"', "lives"])} = ${pick([number, text, truth])(int(0, 2))}`;
    if (kind === 6) return `property ${pick(["score", "{weight1-1}"])} ${pick(["+=", "-="])} ${number(1)}`;
    if (kind === 7) return `property score = round(${number(1)})`;
    if (kind === 8) return pick([`broadcast ${pick(["go", "nn-done", '"two words"'])}`, `broadcast (${text(1)})`]);
    if (kind === 9) return `${pick(["feed", "feed_player", "feed_host"])}(${text(int(0, 1))})`;
    if (kind === 10 && depth > 0) {
      let source = `if ${truth(int(0, 2))} {\n${body(depth - 1)}\n}`;
      const chain = int(0, 2);
      for (let i = 0; i < chain; i += 1) source += ` else if ${truth(1)} {\n${body(depth - 1)}\n}`;
      if (random() < 0.5) source += ` else {\n${body(depth - 1)}\n}`;
      return source;
    }
    if (kind === 11) {
      const [name, value] = assign(number(0));
      return `set ${name} = ${value}\nrelu ${name}`;
    }
    if (kind === 12) {
      const condition = truth(1); // written first: it must not read the variable set after it
      const [name, value] = assign(number(0));
      return `if ${condition} then set ${name} = ${value}${random() < 0.5 ? " else broadcast go" : ""}`;
    }
    if (kind === 13) return `text = ${pick([number, text])(int(0, 2))}`;
    const [name, value] = assign(number(0));
    return `set ${name} = ${value}`;
  };
  const body = (depth) => {
    const lines = [];
    const count = int(1, 3);
    for (let i = 0; i < count; i += 1) lines.push(statement(depth));
    return lines.join("\n");
  };
  return body(2);
}

const DEVICES_FOR_RANDOM = [null, "Trigger", "Text", "Game Overlay"];
const RANDOM_PROGRAMS = 1200;

/** The only errors a program from the grammar may legitimately get. */
const EXPECTED_ERROR = /^Program needs \d+ blocks|^"%" is built from blocks that read each side twice|^Division by zero|^Modulo by zero/;

/** Run `check(seed, device, source)` over many programs and report the first that fails, with its seed. */
function forRandomPrograms(devices, check) {
  for (const device of devices) {
    for (let seed = 1; seed <= RANDOM_PROGRAMS; seed += 1) {
      const usable = device === "Game Overlay" ? "Text" : device; // same grammar: both can set text
      const source = randomProgram(seed, usable);
      try {
        check(seed, device, source);
      } catch (err) {
        err.message = `seed ${seed}, device ${device || "none"}:\n${source}\n\n${err.message}`;
        throw err;
      }
    }
  }
}

test("the generator is repeatable and varied", () => {
  assert.equal(randomProgram(7, null), randomProgram(7, null));
  const distinct = new Set();
  for (let seed = 1; seed <= 200; seed += 1) distinct.add(randomProgram(seed, "Text"));
  assert.ok(distinct.size > 190, `only ${distinct.size} different programs out of 200`);
  const all = [...distinct].join("\n");
  for (const construct of ["if ", "else if", "else {", "relu ", "broadcast", "property", "feed", "text =", " % ", "random(", "substr(", "not (", "divisible(", "+= ", "change ", "var "]) {
    assert.ok(all.includes(construct), `the generator never writes "${construct}"`);
  }
});

test(`${RANDOM_PROGRAMS} random programs per device: every one parses`, () => {
  forRandomPrograms(DEVICES_FOR_RANDOM, (seed, device, source) => {
    parseProgram(source, { lint: false });
  });
});

test("random programs: the linter refuses only what it should", () => {
  forRandomPrograms(DEVICES_FOR_RANDOM, (seed, device, source) => {
    const { errors } = lintProgram(parseProgram(source, { lint: false }), { device });
    for (const error of errors) assert.match(error, EXPECTED_ERROR);
  });
});

test("random programs: the compiler and the linter agree on what is an error", () => {
  forRandomPrograms(DEVICES_FOR_RANDOM, (seed, device, source) => {
    const program = parseProgram(source, { lint: false });
    const compiled = compileProgram(program, { device });
    const linted = lintProgram(program, { device });
    for (const error of compiled.errors) assert.match(error, EXPECTED_ERROR);
    // "Division by zero" is a reading of the source that only the linter does.
    const serious = (list) => list.filter((e) => !/^Division by zero|^Modulo by zero/.test(e)).length > 0;
    assert.equal(serious(compiled.errors), serious(linted.errors), `compiler: ${JSON.stringify(compiled.errors)}\nlinter: ${JSON.stringify(linted.errors)}`);
  });
});

test("random programs: every emitted block is valid for the catalog and the device", () => {
  forRandomPrograms(DEVICES_FOR_RANDOM, (seed, device, source) => {
    const compiled = compileProgram(parseProgram(source, { lint: false }), { device });
    assert.deepEqual(problemsOf(compiled, device), []);
  });
});

test("random programs: the JSON is the same every time and reads back unchanged", () => {
  forRandomPrograms([null, "Text"], (seed, device, source) => {
    const first = compileProgram(parseProgram(source, { lint: false }), { device });
    const second = compileProgram(parseProgram(source, { lint: false }), { device });
    assert.equal(second.json, first.json);
    // Compared as text: a literal "-0" is negative zero in the object and 0 in the JSON.
    assert.equal(JSON.stringify(JSON.parse(first.json)), first.json);
    assert.equal(JSON.stringify(first.workspace), first.json);
  });
});

test("random programs: the estimate, the count and the JSON agree on the number of blocks", () => {
  forRandomPrograms(DEVICES_FOR_RANDOM, (seed, device, source) => {
    const program = parseProgram(source, { lint: false });
    const compiled = compileProgram(program, { device });
    const inJson = allBlocks(compiled.workspace).length;
    assert.equal(compiled.pieces, inJson, "pieces");
    assert.equal(estimateBlockCount(program), inJson, "estimateBlockCount");
    assert.equal(lintProgram(program, { device }).blockEstimate, inJson, "lint estimate");
    assert.equal(describeWorkspace(compiled.workspace).pieces, inJson, "describeWorkspace");
  });
});

test("random programs: the block types reported are exactly the block types emitted", () => {
  forRandomPrograms([null, "Text"], (seed, device, source) => {
    const compiled = compileProgram(parseProgram(source, { lint: false }), { device });
    const emitted = new Set(allBlocks(compiled.workspace).map((b) => b.type));
    assert.deepEqual([...compiled.blockTypes].sort(), [...emitted].sort());
    assert.deepEqual([...compiled.variables].sort(), (compiled.workspace.variables || []).map((variable) => variable.name).sort());
  });
});

test("random programs: nothing in them is a block Gimkit would not run", () => {
  forRandomPrograms([null, "Text"], (seed, device, source) => {
    const compiled = compileProgram(parseProgram(source, { lint: false }), { device });
    assert.equal(describeWorkspace(compiled.workspace).neverRuns, undefined);
  });
});

test("random programs: written back as text and parsed again, they compile to the same JSON", () => {
  forRandomPrograms([null, "Text"], (seed, device, source) => {
    const program = parseProgram(source, { lint: false });
    const again = parseProgram(formatProgram(program), { lint: false });
    assert.equal(compileProgram(again, { device }).json, compileProgram(program, { device }).json, `written back as:\n${formatProgram(program)}`);
  });
});

test("random programs: what the description says is read, written and sent is in the source", () => {
  forRandomPrograms([null], (seed, device, source) => {
    const compiled = compileProgram(parseProgram(source, { lint: false }), { device });
    const described = describeWorkspace(compiled.workspace);
    for (const name of [...described.propsRead, ...described.propsWritten]) assert.ok(source.includes(name), `property ${name} is not in the source`);
    for (const channel of described.channels) assert.ok(source.includes(channel), `channel ${channel} is not in the source`);
    assert.deepEqual([...described.variables].sort(), [...compiled.variables].sort());
  });
});

// ================================================================ reading saved code
group("compiler: reading saved block code");

test("describeWorkspace lists block types, properties, channels and variables", () => {
  const compiled = compileBlocks('set A = {score} + 1\nproperty lives = A\nbroadcast go\nbroadcast "room-" + {n}\nif A > 1 { property "My Prop" = 2 }');
  const described = describeWorkspace(compiled.workspace);
  assert.equal(described.pieces, compiled.pieces);
  assert.deepEqual(described.propsRead, ["score", "n"]);
  assert.deepEqual(described.propsWritten, ["lives", "My Prop"]);
  assert.deepEqual(described.channels, ["go"]);
  assert.deepEqual(described.variables, ["A"]);
  assert.equal(described.types.set_property, 2);
  assert.equal(described.types.message_broadcaster, 2);
  assert.equal(described.neverRuns, undefined);
  let total = 0;
  for (const count of Object.values(described.types)) total += count;
  assert.equal(total, described.pieces);
});

test("describeWorkspace reads JSON text as well as an object", () => {
  const compiled = compileBlocks("set B = 2");
  assert.deepEqual(describeWorkspace(compiled.json), describeWorkspace(compiled.workspace));
});

test("describeWorkspace of nothing is an empty description", () => {
  for (const nothing of [{}, null, undefined, "", { blocks: { blocks: [] } }]) {
    const described = describeWorkspace(nothing);
    assert.equal(described.pieces, 0);
    assert.deepEqual(described.types, {});
    assert.deepEqual(described.variables, []);
  }
});

test("describeWorkspace reports JSON it cannot read instead of throwing", () => {
  const described = describeWorkspace("{not json");
  assert.equal(described.pieces, 0);
  assert.match(described.error, /not valid block JSON/);
});

test("describeWorkspace names blocks that Gimkit never runs", () => {
  const handMade = { blocks: { languageVersion: 0, blocks: [{ type: "controls_repeat_ext", id: "a", x: 1, y: 1, inputs: { TIMES: { block: { type: "math_number", id: "b", fields: { NUM: 3 } } } } }] } };
  assert.deepEqual(describeWorkspace(handMade).neverRuns, ["controls_repeat_ext"]);
});

test("describeWorkspace counts shadow blocks of hand-made code", () => {
  const handMade = { blocks: { blocks: [{ type: "set_property", id: "a", inputs: { set_property: { shadow: { type: "text", id: "s", fields: { TEXT: "p" } } }, value: { block: { type: "math_number", id: "n", fields: { NUM: 1 } } } } }] } };
  assert.equal(describeWorkspace(handMade).pieces, 3);
});

test("walkWorkspace visits a block before its inputs and its inputs before the next block", () => {
  const compiled = compileBlocks("set A = 1 + 2\nif A > 1 { broadcast go } else { broadcast stop }");
  const seen = [];
  const depths = [];
  walkWorkspace(compiled.workspace, (block, depth) => {
    seen.push(block.type);
    depths.push(depth);
  });
  assert.deepEqual(seen, ["variables_set", "math_arithmetic", "math_number", "math_number", "controls_if", "logic_compare", "variables_get", "math_number", "message_broadcaster", "text", "message_broadcaster", "text"]);
  assert.equal(depths[0], 0);
  assert.equal(depths[4], 0, "the next statement is at the same depth as the first");
  assert.equal(depths[1], 1);
  assert.equal(depths[2], 2);
});

test("walkWorkspace returns the parsed workspace and accepts text, an object or nothing", () => {
  const compiled = compileBlocks("set A = 1");
  assert.deepEqual(walkWorkspace(compiled.json, () => {}), compiled.workspace);
  assert.equal(walkWorkspace(compiled.workspace, () => {}), compiled.workspace);
  assert.deepEqual(walkWorkspace(null, () => assert.fail("nothing to visit")), {});
  assert.deepEqual(walkWorkspace("", () => assert.fail("nothing to visit")), {});
});

// ================================================================ append
group("compiler: appending to existing block code");

/** A compiled-looking result for a merged workspace, so the soundness checks can run on it. */
function asCompiled(workspace) {
  return { workspace, json: JSON.stringify(workspace), pieces: allBlocks(workspace).length };
}

test("the added statements go after the last existing statement", () => {
  const first = compileBlocks("set A = 1\nbroadcast go");
  const second = compileBlocks("set B = 2\nset A = B");
  const merged = appendWorkspace(first.workspace, second.workspace);
  assert.equal(merged.blocks.blocks.length, 1);
  assert.equal(
    render(merged.blocks.blocks[0]),
    `${SET(NUM(1))} -> ${BROADCAST("go")} -> variables_set[VAR=@gkcVar_B]{VALUE:${NUM(2)}} -> variables_set[VAR=@gkcVar_A]{VALUE:variables_get[VAR=@gkcVar_B]}`
  );
  assert.deepEqual(merged.variables, [
    { name: "A", id: "gkcVar_A" },
    { name: "B", id: "gkcVar_B" },
  ]);
  assert.deepEqual(problemsOf(asCompiled(merged)), []);
});

test("the added blocks get new ids, so nothing collides", () => {
  const first = compileBlocks("set A = 1");
  const second = compileBlocks("set B = 2");
  // Both programs were compiled alone, so both use the ids gkc_1 and gkc_2.
  const once = appendWorkspace(first.workspace, second.workspace);
  const twice = appendWorkspace(once, second.workspace);
  const thrice = appendWorkspace(twice, second.workspace);
  const ids = allBlocks(thrice).map((b) => b.id);
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, ids.length, `ids repeat: ${ids.join(", ")}`);
  assert.deepEqual(problemsOf(asCompiled(thrice)), []);
});

test("appending does not change either input", () => {
  const first = compileBlocks("set A = 1");
  const second = compileBlocks("set B = A");
  appendWorkspace(first.workspace, second.workspace);
  assert.equal(JSON.stringify(first.workspace), first.json);
  assert.equal(JSON.stringify(second.workspace), second.json);
});

test("appending to no code at all gives the added code, placed at 20,20", () => {
  const added = compileBlocks("set B = 2");
  for (const nothing of [null, undefined, {}, ""]) {
    const merged = appendWorkspace(nothing, added.workspace);
    assert.equal(merged.blocks.languageVersion, 0);
    assert.equal(merged.blocks.blocks.length, 1);
    assert.equal(merged.blocks.blocks[0].x, 20);
    assert.equal(merged.blocks.blocks[0].y, 20);
    assert.deepEqual(merged.variables, [{ name: "B", id: "gkcVar_B" }]);
    assert.deepEqual(problemsOf(asCompiled(merged)), []);
  }
});

test("appending an empty program changes nothing", () => {
  const first = compileBlocks("set A = 1");
  assert.deepEqual(appendWorkspace(first.workspace, {}), first.workspace);
  assert.deepEqual(appendWorkspace(first.workspace, compileBlocks("# nothing").workspace), first.workspace);
});

test("appending nothing at all is the same as appending an empty program", () => {
  // The existing side may be null, undefined or "" (a device with no code yet). The added
  // side crashes on the same values instead of leaving the code as it is.
  const first = compileBlocks("set A = 1");
  for (const nothing of [null, undefined, ""]) {
    let merged;
    assert.doesNotThrow(() => {
      merged = appendWorkspace(first.workspace, nothing);
    }, `appendWorkspace(existing, ${JSON.stringify(nothing)})`);
    assert.deepEqual(merged, first.workspace);
  }
});

test("both sides may be JSON text", () => {
  const first = compileBlocks("set A = 1");
  const second = compileBlocks("set B = 2");
  assert.deepEqual(appendWorkspace(first.json, second.json), appendWorkspace(first.workspace, second.workspace));
});

test("a variable made by hand in the editor keeps its own id, and the added code uses it", () => {
  const handMade = {
    blocks: { languageVersion: 0, blocks: [{ type: "variables_set", id: "h1", x: 0, y: 0, fields: { VAR: { id: "handId" } }, inputs: { VALUE: { block: { type: "math_number", id: "h2", fields: { NUM: 1 } } } } }] },
    variables: [{ name: "B", id: "handId" }],
  };
  const merged = appendWorkspace(handMade, compileBlocks("set B = B + 1").workspace);
  assert.deepEqual(merged.variables, [{ name: "B", id: "handId" }]);
  for (const block of allBlocks(merged)) if (block.fields && block.fields.VAR) assert.equal(block.fields.VAR.id, "handId");
  assert.deepEqual(problemsOf(asCompiled(merged)), []);
});

test("a loose value block in the existing code does not take the added statements", () => {
  const handMade = { blocks: { languageVersion: 0, blocks: [{ type: "math_number", id: "zz", x: 5, y: 5, fields: { NUM: 1 } }] } };
  const merged = appendWorkspace(handMade, compileBlocks("set B = 2").workspace);
  assert.equal(merged.blocks.blocks.length, 2);
  assert.equal(merged.blocks.blocks[0].type, "math_number");
  assert.ok(!merged.blocks.blocks[0].next, "a value block cannot have a block after it");
  assert.equal(merged.blocks.blocks[1].type, "variables_set");
});

test("the size of merged code is what the cap check will see", () => {
  const first = compileBlocks(times(30, "set A = 1"));
  const second = compileBlocks(times(30, "set B = 1"));
  const merged = appendWorkspace(first.workspace, second.workspace);
  assert.equal(describeWorkspace(merged).pieces, 120);
  assert.ok(describeWorkspace(merged).pieces > catalogBlockCap());
});

test("variables that differ only by capitals are merged, as Gimkit treats them as one", () => {
  // The linter refuses "score" and "Score" in one program for exactly this reason. Appended
  // code can still bring in the second spelling; Blockly then finds two declarations of what
  // it considers one variable and rejects the workspace.
  const merged = appendWorkspace(compileBlocks("set score = 1").workspace, compileBlocks("set Score = 2").workspace);
  const names = merged.variables.map((variable) => variable.name.toLowerCase());
  assert.equal(new Set(names).size, names.length, `declared: ${JSON.stringify(merged.variables)}`);
});

test("two variables never end up with the same id", () => {
  // A variable renamed in the editor keeps its id: here "Other" owns the id that the
  // compiler would give to a variable called B.
  const handMade = {
    blocks: { languageVersion: 0, blocks: [{ type: "variables_set", id: "h1", x: 0, y: 0, fields: { VAR: { id: "gkcVar_B" } }, inputs: { VALUE: { block: { type: "math_number", id: "h2", fields: { NUM: 1 } } } } }] },
    variables: [{ name: "Other", id: "gkcVar_B" }],
  };
  const merged = appendWorkspace(handMade, compileBlocks("set B = 5").workspace);
  const ids = merged.variables.map((variable) => variable.id);
  assert.equal(new Set(ids).size, ids.length, `declared: ${JSON.stringify(merged.variables)}`);
});
