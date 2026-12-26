/**
 * The block-code language (src/blocks.mjs): what parses, what is refused and why, how a
 * program is printed back, and how many Gimkit blocks it becomes.
 *
 * Ported from the old single-file suite. Since then block programs are compiled offline
 * into the JSON Gimkit's block editor saves (src/blockjson.mjs), so block counts are exact
 * and block names are checked against the blocks Gimkit really has.
 */
import fs from "fs";
import { group, test, assert, fromRoot } from "./harness.mjs";
import { parseProgram, parseExpression, formatProgram, estimateBlockCount, lintProgram, retypeProgram, compileBlocks, BLOCK_CAP } from "../src/index.mjs";

/** The body of one `blocks "<name>" … { … }` command in the XOR example. */
function xorProgram(header) {
  const src = fs.readFileSync(fromRoot("examples/xor-nn.gkc"), "utf8");
  const at = src.indexOf(header);
  assert.ok(at >= 0, `examples/xor-nn.gkc has no ${header}`);
  return src.slice(at).match(/\{([\s\S]*?)\n\}/)[1];
}

/** How many blocks a saved workspace holds (every block has a type and an id). */
function countBlocks(node) {
  if (!node || typeof node !== "object") return 0;
  const own = typeof node.type === "string" && typeof node.id === "string" ? 1 : 0;
  return own + Object.values(node).reduce((sum, child) => sum + countBlocks(child), 0);
}

// ------------------------------------------------------------------ expressions
group("blocks: expressions");

test("parses arithmetic with props, vars, numbers", () => {
  const e = parseExpression("{bias1} + A * {weight1-1}");
  assert.deepEqual(e, ["+", ["prop", "bias1"], ["*", ["var", "A"], ["prop", "weight1-1"]]]);
});

test("precedence: * before +, parentheses, unary minus", () => {
  assert.deepEqual(parseExpression("1 + 2 * 3"), ["+", ["num", 1], ["*", ["num", 2], ["num", 3]]]);
  assert.deepEqual(parseExpression("(1 + 2) * 3"), ["*", ["+", ["num", 1], ["num", 2]], ["num", 3]]);
  assert.deepEqual(parseExpression("-5"), ["num", -5]);
});

test("round() and comparisons", () => {
  assert.deepEqual(parseExpression("round(A / 100)"), ["round", ["/", ["var", "A"], ["num", 100]]]);
  assert.deepEqual(parseExpression("H1 < 0"), ["cmp", "<", ["var", "H1"], ["num", 0]]);
});

test("prop() function form", () => {
  assert.deepEqual(parseExpression('prop("net_output")'), ["prop", "net_output"]);
});

test("prop() takes one property name: a quoted name, a bare word or {name} — never a calculation", () => {
  assert.deepEqual(parseExpression("prop(score)"), ["prop", "score"]);
  assert.deepEqual(parseExpression('prop("weight1-1")'), ["prop", "weight1-1"]);
  // weight1-1 without quotes is "weight1 minus 1". It used to become a property with a
  // garbage name; now it is refused and the message shows the quoted spelling.
  assert.throws(() => parseExpression("prop(weight1-1)"), /takes one property name.*prop\("weight1-1"\)/);
  assert.throws(() => parseProgram("set A = prop(1 + 2)"), /takes one property name/);
});

test("string escapes: \\\" and \\n inside literals", () => {
  assert.deepEqual(parseExpression('"say \\"hi\\""'), ["text", 'say "hi"']);
  assert.deepEqual(parseExpression("'a\\nb'"), ["text", "a\nb"]);
});

test("{prop} accepts any Gimkit property name: %, unicode, apostrophes, spaces", () => {
  assert.deepEqual(parseExpression("{Score ✓} + {Player's total} + {50% off}"), ["+", ["+", ["prop", "Score ✓"], ["prop", "Player's total"]], ["prop", "50% off"]]);
  assert.deepEqual(parseProgram("property {Score ✓} = 1").statements[0], { op: "setProp", prop: "Score ✓", expr: ["num", 1] });
});

test("% is modulo (term precedence), true/false are literals, not variables", () => {
  assert.deepEqual(parseExpression("A + B % 2"), ["+", ["var", "A"], ["%", ["var", "B"], ["num", 2]]]);
  assert.deepEqual(parseExpression("true"), ["bool", true]);
  const p = parseProgram("set Done = false\nif Done == true { set X = 1 }");
  assert.equal(p.statements.length, 2);
  assert.throws(() => parseProgram("set A = 1 % 0"), /Modulo by zero/);
});

test("chained comparison suggests 'and'", () => {
  assert.throws(() => parseExpression("0 < A < 5"), /Chained comparisons.*a < b and b < c/);
});

test("and / or / not precedence and symbols", () => {
  assert.deepEqual(parseExpression("not A > 1 and B == 2 or false"), ["or", ["and", ["not", ["cmp", ">", ["var", "A"], ["num", 1]]], ["cmp", "==", ["var", "B"], ["num", 2]]], ["bool", false]]);
  assert.deepEqual(parseExpression("A > 1 && !(B < 2) || C == 3"), ["or", ["and", ["cmp", ">", ["var", "A"], ["num", 1]], ["not", ["cmp", "<", ["var", "B"], ["num", 2]]]], ["cmp", "==", ["var", "C"], ["num", 3]]]);
});

test("math/text/player vocabulary parses to dedicated nodes", () => {
  assert.deepEqual(parseExpression("random(1, 6)"), ["random", ["num", 1], ["num", 6]]);
  assert.deepEqual(parseExpression("floor(A / 2) + ceil(B) + abs(C) + sqrt(D)"), ["+", ["+", ["+", ["floor", ["/", ["var", "A"], ["num", 2]]], ["ceil", ["var", "B"]]], ["abs", ["var", "C"]]], ["sqrt", ["var", "D"]]]);
  assert.deepEqual(parseExpression("text(5)"), ["tostr", ["num", 5]]);
  assert.deepEqual(parseExpression('number("12")'), ["tonum", ["text", "12"]]);
  assert.deepEqual(parseExpression('len("abc")'), ["len", ["text", "abc"]]);
  assert.deepEqual(parseExpression("player.name"), ["player", "name"]);
  assert.deepEqual(parseExpression("player.team + player.score"), ["+", ["player", "team"], ["player", "score"]]);
  assert.throws(() => parseExpression("player.hat"), /Unknown player field/);
  assert.throws(() => parseExpression("random(1)"), /exactly 2 arguments/);
});

test("string literals are text blocks, never property lookups", () => {
  assert.deepEqual(parseExpression('"hello"'), ["text", "hello"]);
  // `+` with a text operand is a text join; every other arithmetic op on text is an error
  assert.deepEqual(parseExpression('"x" + 1'), ["join", ["text", "x"], ["num", 1]]);
  assert.throws(() => parseProgram('set A = "x" * 2'), /Text "x" used in arithmetic/);
  assert.throws(() => parseProgram('set A = "x" - 2'), /Text "x" used in arithmetic/);
});

test("`+` becomes a text join whenever an operand is text; stays arithmetic otherwise", () => {
  assert.deepEqual(parseExpression('"XOR = " + {net}'), ["join", ["text", "XOR = "], ["prop", "net"]]);
  assert.deepEqual(parseExpression('"a" + (1 + 2)'), ["join", ["text", "a"], ["+", ["num", 1], ["num", 2]]]);
  assert.deepEqual(parseExpression("text(1) + 2"), ["join", ["tostr", ["num", 1]], ["num", 2]]);
  assert.deepEqual(parseExpression("player.name + 1"), ["join", ["player", "name"], ["num", 1]]);
  assert.deepEqual(parseExpression("{a} + {b}"), ["+", ["prop", "a"], ["prop", "b"]]);
});

test("max()/min() are rejected with an if-based suggestion", () => {
  assert.throws(() => parseExpression("max(A, 0)"), /has no Gimkit block.*relu/);
});

// ------------------------------------------------------------------ statements
group("blocks: statements");

test("statements: set / property / relu / if-then / if-block / broadcast", () => {
  const p = parseProgram(`
    set A = {input1}
    property output1 = A
    set H1 = {h1} - 3
    relu H1
    if A < 0 then set A = 0
    if A > 1 { set A = 1; property flag = 1 }
    broadcast "done"
  `);
  assert.equal(p.statements.length, 7);
  assert.equal(p.statements[0].op, "setVar");
  assert.equal(p.statements[1].op, "setProp");
  assert.equal(p.statements[3].op, "if");
  assert.deepEqual(p.statements[3].cond, ["cmp", "<", ["var", "H1"], ["num", 0]]);
  assert.equal(p.statements[5].then.length, 2);
  assert.equal(p.statements[6].op, "broadcast");
});

test("property = round(...) becomes setPropRound; round(...) + 1 does NOT", () => {
  const p = parseProgram("set H1 = 1\nproperty net = round({bias3} + H1 / 100)");
  assert.equal(p.statements[1].op, "setPropRound");
  const q = parseProgram("set A = 1\nproperty x = round(A) + 1");
  assert.equal(q.statements[1].op, "setProp");
  assert.deepEqual(q.statements[1].expr, ["+", ["round", ["var", "A"]], ["num", 1]]);
});

test("if-then with a {prop} on the right-hand side", () => {
  const p = parseProgram("set A = {a}\nif A > 1 then set B = {a}");
  assert.equal(p.statements[1].op, "if");
  assert.deepEqual(p.statements[1].then[0].expr, ["prop", "a"]);
});

test("if {prop} in the condition, block body, else / else-if chains, else on next line", () => {
  const p = parseProgram(`
    if {score} > 10 {
      property tier = 3
    } else if {score} > 5 {
      property tier = 2
    }
    else {
      property tier = 1
    }
  `);
  assert.equal(p.statements.length, 1);
  const s = p.statements[0];
  assert.deepEqual(s.cond, ["cmp", ">", ["prop", "score"], ["num", 10]]);
  assert.equal(s.else[0].op, "if");
  assert.equal(s.else[0].else[0].op, "setProp");
});

test("if-then ... else <stmt>, nested then, empty else body", () => {
  const p = parseProgram("set A = 1\nset B = 1\nif A > 1 then set B = 2 else set B = 3\nif A > 1 then if B > 1 then set B = 4\nif A > 0 { set B = 1 } else { }");
  assert.equal(p.statements[2].else[0].expr[1], 3);
  assert.equal(p.statements[3].then[0].op, "if");
  assert.deepEqual(p.statements[4].else, []);
});

test("an unquoted broadcast channel stops at else, so the else branch is kept", () => {
  // The channel used to swallow the rest of the line ("go else broadcast stop").
  const p = parseProgram("set A = 1\nif A > 0 then broadcast go else broadcast stop");
  assert.deepEqual(p.statements[1].then, [{ op: "broadcast", channel: "go" }]);
  assert.deepEqual(p.statements[1].else, [{ op: "broadcast", channel: "stop" }]);
  // A channel with a dash still reads as one name.
  assert.deepEqual(parseProgram("broadcast nn-done").statements[0], { op: "broadcast", channel: "nn-done" });
  // The same rule for a block written by name.
  const q = parseProgram('set A = 1\nif A > 0 then block "Add Activity Feed Item For Everyone" "yes" else broadcast no');
  assert.equal(q.statements[1].then[0].op, "block");
  assert.deepEqual(q.statements[1].else, [{ op: "broadcast", channel: "no" }]);
});

test("{relu H1} body reinterpreted as a statement block, not a property reference", () => {
  const p = parseProgram("set H1 = -2\nif H1 < 0 {relu H1}");
  assert.equal(p.statements[1].then[0].op, "if");
});

test("# comments, // comments and blank lines inside programs", () => {
  const p = parseProgram("set A = 1\n# full line\nset B = 2 // trailing\n\n  // indented\nset C = 3");
  assert.equal(p.statements.length, 3);
});

test("# and // inside quotes or a {property} name are not comments", () => {
  const p = parseProgram('property {a#b} = "x # y" # a real comment\nproperty url = "https://x.y/z" // another');
  assert.deepEqual(p.statements, [
    { op: "setProp", prop: "a#b", expr: ["text", "x # y"] },
    { op: "setProp", prop: "url", expr: ["text", "https://x.y/z"] },
  ]);
});

test("property names with dashes/spaces in Set Property statements", () => {
  const p = parseProgram("set A = 1\nproperty weight1-1 = A\nproperty {net output} = A\nproperty \"Some Prop\" = A");
  assert.deepEqual(p.statements.slice(1).map((s) => s.prop), ["weight1-1", "net output", "Some Prop"]);
  assert.match(formatProgram(p), /property \{weight1-1\} = A/);
});

test("text = ... (Set Text) statement, set text = ..., settext", () => {
  const p = parseProgram('text = "XOR = " + {net}\nset text = 5\nsettext "hi"');
  assert.deepEqual(p.statements[0], { op: "setText", expr: ["join", ["text", "XOR = "], ["prop", "net"]] });
  assert.deepEqual(p.statements[1], { op: "setText", expr: ["num", 5] });
  assert.deepEqual(p.statements[2], { op: "setText", expr: ["text", "hi"] });
  assert.equal(lintProgram(p).setsText, true);
  assert.match(formatProgram(p), /^text = \("XOR = " \+ \{net\}\)/);
});

test('generic block "<name on the block>" statement with positional and keyed args', () => {
  // The names are checked against Gimkit's real blocks now, so this uses real ones
  // (the old test's "Add Activity Feed Item For All Players" and "End Game" do not exist).
  const p = parseProgram('block "Add Activity Feed Item For Everyone" "Hello"\nblock "Send Notification" "Score", content = "n = " + {n}\nblock "Grant Player Selected Item"');
  assert.deepEqual(p.statements[0], { op: "block", name: "Add Activity Feed Item For Everyone", args: [{ key: undefined, expr: ["text", "Hello"] }] });
  assert.deepEqual(p.statements[1], {
    op: "block",
    name: "Send Notification",
    args: [{ key: undefined, expr: ["text", "Score"] }, { key: "content", expr: ["join", ["text", "n = "], ["prop", "n"]] }],
  });
  assert.deepEqual(p.statements[2], { op: "block", name: "Grant Player Selected Item", args: [] });
  assert.deepEqual(parseProgram(formatProgram(p)), p);
});

test("a block Gimkit does not have, or one given the wrong values, is refused before anything is built", () => {
  assert.throws(() => parseProgram('block "Summon Dragon"'), /No Gimkit block is called "Summon Dragon"/);
  assert.throws(() => parseProgram('block "Add Activity Feed Item For Everyone" "a", "b"'), /takes 1 value, got 2/);
  assert.throws(() => parseProgram('block "Send Notification" "only a title"'), /Send Notification.*missing/);
  assert.throws(() => parseProgram('block "Get Property" "x"'), /is a value block, not a statement/);
});

test("block without a quoted name says to put the block's name in quotes", () => {
  assert.throws(() => parseProgram("block EndGame"), /name in quotes/);
});

// ------------------------------------------------------------------ refused programs
group("blocks: what is refused, and the message");

test("bad numbers, unknown functions, unclosed strings and braces fail loudly", () => {
  assert.throws(() => parseExpression("1.2.3"), /Bad number/);
  assert.throws(() => parseExpression("frob(1)"), /Unknown function/);
  assert.throws(() => parseProgram('set A = "oops'), /Unclosed string/);
  assert.throws(() => parseProgram("set A = 1\nif A > 1 {\n set B = 2"), /Missing closing "}"/);
  assert.throws(() => parseProgram("set A = 1 }"), /no matching "{"/);
});

test("lint: a variable read before it is set points at the {property} spelling", () => {
  assert.throws(() => parseProgram("set Z = bias1 + 2"), /did you mean the property \{bias1\}/);
  assert.throws(() => parseProgram("set Z = {bias1} + A * weight1-1"), /weight1/);
  // declaring the variable silences it
  assert.equal(parseProgram("var X\nset Y = X + 1").statements.length, 2);
});

test("lint: division by zero, statements glued together, keyword misuse", () => {
  assert.throws(() => parseProgram("set A = 1 / 0"), /Division by zero/);
  assert.throws(() => parseProgram("set A = 1 set B = 2"), /Unexpected "set" after statement/);
  assert.throws(() => parseProgram("else { set A = 1 }"), /"else" without/);
  assert.throws(() => parseProgram("set if = 1"), /keyword/);
});

test("lint: type errors across text/number/bool", () => {
  assert.throws(() => parseProgram('if 1 == "1" { set B = 2 }'), /Comparing number with text/);
  assert.throws(() => parseProgram('set A = 1\nif A + 1 == "1" { set B = 2 }'), /Comparing number with text/);
  assert.throws(() => parseProgram('set A = "x" < 2'), /Comparing text with number|Ordering comparison on text/);
  assert.throws(() => parseProgram("set A = 1 < 2 and 3"), /and needs true\/false operands/);
  assert.throws(() => parseProgram("set A = not 5"), /not needs a true\/false operand/);
  assert.throws(() => parseProgram("set A = true + 1"), /true\/false value is used in arithmetic/);
  assert.throws(() => parseProgram("property p = round(\"x\")"), /Text "x" used in arithmetic|round\(\) needs a number/);
});

test("lint with property types: wrong-type assignment, Text property in arithmetic, `+` on Text property → join", () => {
  const propTypes = new Map([["label", "Text"], ["count", "Number"]]);
  const bad = parseProgram('property label = 5', { lint: false });
  assert.match(lintProgram(bad, { propTypes }).errors.join("\n"), /Property "label" is Text but .* assigns a number/);
  const bad2 = parseProgram("set A = {label} * 2", { lint: false });
  assert.match(lintProgram(bad2, { propTypes }).errors.join("\n"), /Text \{label\} used in arithmetic/);
  const typed = retypeProgram(parseProgram("set A = {label} + {count}", { lint: false }), propTypes);
  assert.deepEqual(typed.statements[0].expr, ["join", ["prop", "label"], ["prop", "count"]]);
  const cmp = parseProgram('set A = {count} == "x"', { lint: false });
  assert.match(lintProgram(cmp, { propTypes }).errors.join("\n"), /Comparing number with text/);
  assert.deepEqual(lintProgram(parseProgram("property count = 1\nproperty label = \"x\""), { propTypes }).errors, []);
});

test("lint warns on integers beyond 2^53", () => {
  const { warnings } = lintProgram(parseProgram("property p = 9007199254740993"));
  assert.ok(warnings.some((w) => /beyond Gimkit's exact integer range/.test(w)));
});

test("% with a random number or the game time on either side is an error that names the fix", () => {
  // Gimkit has no remainder block: a % b is built as a - b * floor(a / b), which reads each
  // side twice. A random number would be rolled twice and the result would not be a remainder.
  assert.throws(() => parseProgram("set A = random(1, 6) % 2"), /reads? each side twice.*set R = random\(1, 6\)/);
  assert.throws(() => parseProgram("set A = 10 % random(2, 3)"), /each side twice/);
  assert.throws(() => parseProgram("set A = gametime() % 60"), /each side twice/);
  // Stored in a variable first, the same calculation is fine.
  assert.equal(parseProgram("set R = random(1, 6)\nset A = R % 2").statements.length, 2);
});

test("two variables that differ only by capital letters are an error", () => {
  // Gimkit's block editor treats h1 and H1 as one variable.
  assert.throws(() => parseProgram("set h1 = 1\nset H1 = 2"), /"h1" and "H1" differ only by capital letters/);
  assert.equal(parseProgram("set h1 = 1\nset h2 = h1 + 1").statements.length, 2);
});

test("lint errors when a program would exceed the block cap (Gimkit discards it)", () => {
  const big = ["set A = 1", ...Array.from({ length: 40 }, (_, i) => `property p${i} = A + ${i}`)].join("\n");
  assert.throws(() => parseProgram(big), /blocks; Gimkit allows 75 per block code and silently discards/);
  // exactly 75 pieces: live-verified "75/75 pieces placed", saved and kept
  const ok = Array.from({ length: 25 }, (_, i) => `property t = "x${i}"`).join("\n");
  assert.equal(estimateBlockCount(parseProgram(ok)), 75);
  assert.ok(!lintProgram(parseProgram(ok)).errors.some((w) => /per block code/.test(w)));
});

// ------------------------------------------------------------------ formatting
group("blocks: printing a program back");

test("formatProgram round-trips", () => {
  const src = "set A = {input1}\nproperty output1 = A";
  const p = parseProgram(src);
  const again = parseProgram(formatProgram(p));
  assert.deepEqual(again, p);
});

test("expression round-trip fuzz: generate → format → parse → deep-equal", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const genNum = (depth) => {
    if (depth <= 0 || rnd() < 0.3) return pick([["num", Math.floor(rnd() * 200) - 100], ["var", pick(["A", "B"])], ["prop", pick(["input1", "weight1-1", "Score ✓"])]]);
    const r = rnd();
    if (r < 0.55) return [pick(["+", "-", "*", "/", "%"]), genNum(depth - 1), genNum(depth - 1)];
    if (r < 0.75) return [pick(["round", "floor", "ceil", "abs", "sqrt"]), genNum(depth - 1)];
    if (r < 0.85) return ["random", genNum(depth - 1), genNum(depth - 1)];
    if (r < 0.92) return ["len", ["text", pick(["a", "b c", 'q"uote'])]];
    return ["player", pick(["team", "score"])];
  };
  const genBool = (depth) => {
    if (depth <= 0 || rnd() < 0.4) return ["cmp", pick(["<", ">", "<=", ">=", "==", "!="]), genNum(1), genNum(1)];
    const r = rnd();
    if (r < 0.4) return ["and", genBool(depth - 1), genBool(depth - 1)];
    if (r < 0.8) return ["or", genBool(depth - 1), genBool(depth - 1)];
    return ["not", genBool(depth - 1)];
  };
  const noDivZero = (e) => {
    if (!Array.isArray(e)) return e;
    if ((e[0] === "/" || e[0] === "%") && Array.isArray(e[2]) && e[2][0] === "num" && e[2][1] === 0) return [e[0], noDivZero(e[1]), ["num", 7]];
    if (e[0] === "num" || e[0] === "var" || e[0] === "prop" || e[0] === "player" || e[0] === "text") return e;
    return [e[0], ...e.slice(1).map((c) => (Array.isArray(c) ? noDivZero(c) : c))];
  };
  // The generator is the old one, so it also writes random numbers inside "%" and deeply
  // nested "%". Both are refused on purpose now, so the text is parsed without the checks
  // (the round trip is what this test is about) and the checks are run separately: nothing
  // else may be wrong with a generated program.
  const expected = /"%" is built from blocks that read each side twice|Program needs \d+ blocks/;
  let clean = 0;
  for (let i = 0; i < 300; i += 1) {
    const expr = noDivZero(i % 3 === 0 ? genBool(3) : genNum(4));
    const prog = { statements: [{ op: "declare", name: "A" }, { op: "declare", name: "B" }, { op: "setVar", name: "X", expr }] };
    const text = formatProgram(prog);
    let again;
    try {
      again = parseProgram(text, { lint: false });
    } catch (err) {
      throw new Error(`${err.message}\n  from: ${text}`);
    }
    assert.deepEqual(again.statements[2].expr, expr, `round-trip mismatch for: ${text}`);
    const errors = lintProgram(again).errors;
    for (const e of errors) assert.match(e, expected, `unexpected problem with: ${text}`);
    if (!errors.length) clean += 1;
  }
  assert.ok(clean > 250, `only ${clean} of 300 generated programs passed the checks`);
});

// ------------------------------------------------------------------ block counts
group("blocks: how many Gimkit blocks a program becomes");

test("estimateBlockCount stays under Gimkit cap for XOR forward pass", () => {
  const n = estimateBlockCount(parseProgram(xorProgram('blocks "Forward Pass"')));
  assert.ok(n > 30 && n < 75, `expected 30<n<75, got ${n}`);
});

test("estimateBlockCount is exact for every kind of statement and value", () => {
  const n = (src) => estimateBlockCount(parseProgram(src));
  assert.equal(n('text = "a" + {b}'), 5); // set text + join + text + get property + its name Text block
  // Live Gimkit counts (2026-12-07): Count's "property clicks = {clicks} + 1" showed 6/75 pieces.
  assert.equal(n("property clicks = {clicks} + 1"), 6);
  assert.equal(n('broadcast "go"'), 2);
  // Gimkit has no remainder block: % = a - b*floor(a/b) → set + (minus, R, times, 2, round down, divide, R, 2),
  // after "set R = random(1, 6)" (4 blocks). The old test wrote random(1, 6) % 2 directly, which is an error now.
  assert.equal(n("set R = random(1, 6)\nset A = R % 2"), 13);
  assert.equal(n("set A = not true"), 4); // set + compare(== false) + true + false
  assert.equal(n("set A = player.name"), 2);
  assert.equal(n('block "Grant Player Selected Item"'), 1);
  assert.equal(n('block "Send Notification" "hi", "there"'), 3);
  // Set Text needs text, so a number is wrapped in a one-item "create text with".
  assert.equal(n("text = 5"), 3);
  // "var X" is a real block: it sets the variable to 0 so it is not undefined.
  assert.equal(n("var X"), 2);
});

test("the count is the number of blocks in the JSON the program compiles to", () => {
  const src = "set A = {x}\nif A > 0 { property p = 1 } else { property p = 2 }";
  const compiled = compileBlocks(src);
  assert.deepEqual(compiled.errors, []);
  const workspace = JSON.parse(compiled.json);
  assert.equal(workspace.blocks.blocks.length, 1, "the program is one chain of blocks");
  assert.equal(workspace.blocks.blocks[0].type, "variables_set");
  assert.deepEqual(workspace.variables.map((v) => v.name), ["A"]);
  assert.equal(countBlocks(workspace.blocks), compiled.pieces);
  assert.equal(estimateBlockCount(parseProgram(src)), compiled.pieces);
  // Compiling the same text again gives the same JSON, so unchanged code is not saved again.
  assert.equal(compileBlocks(src).json, compiled.json);
});

test("both block codes of the XOR example compile for their device, under the cap", () => {
  const forward = compileBlocks(xorProgram('blocks "Forward Pass"'), { device: "trigger" });
  assert.deepEqual(forward.errors, []);
  assert.ok(forward.pieces <= BLOCK_CAP, `forward pass is ${forward.pieces} blocks`);
  const display = compileBlocks(xorProgram('blocks "XOR = ?" on nn-done'), { device: "text" });
  assert.deepEqual(display.errors, []);
  assert.ok(display.pieces <= BLOCK_CAP, `display is ${display.pieces} blocks`);
});
