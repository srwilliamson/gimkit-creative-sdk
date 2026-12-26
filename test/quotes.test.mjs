/**
 * Quoted values in { } bodies, over one line and over several.
 *
 * The rule (docs/LANGUAGE.md, "Quotes"): a value in double quotes right after = or : may run
 * over several lines; nothing inside it is a comment and no brace in it counts; it ends at the
 * first " that is the last thing of its entry (before a line end, a ";", a comment, the end of
 * the body). A forgotten closing quote is an error on the line where the value opens — it must
 * never swallow the next option. Single quotes never span lines.
 *
 * Found by an independent review after the quote fixes: text silently lost after " # " or
 * " // " in a multi-line value, and valid multi-line values refused.
 */
import { group, test, assert } from "./harness.mjs";
import { parseScript } from "../src/index.mjs";

const L = (...lines) => lines.join("\n");
const popup = (...body) => L('place popup "P" at r0c0 {', ...body, "}");
/** The options of the script's first command, or the error's first line. */
const read = (src) => {
  try {
    const [a] = parseScript(src);
    return { ...(a.options || a.changes) };
  } catch (err) {
    return `ERROR ${err.message.split("\n")[0]}`;
  }
};

// [what it shows, the script, the options it must give — or the pattern its error must match]
const CASES = [
  // ---- over several lines: everything in the text is kept
  ["' # ' on the first line is text, not a comment", popup('  Header Text = "Tip # 1', 'is this"'), { "Header Text": "Tip # 1\nis this" }],
  ["' // ' on the first line is text", popup('  Content Text = "Red // Blue', 'teams"'), { "Content Text": "Red // Blue\nteams" }],
  ["both, in two options", popup('  Header Text = "Tip # 1', 'is this"', '  Content Text = "Red // Blue', 'teams"'), { "Header Text": "Tip # 1\nis this", "Content Text": "Red // Blue\nteams" }],
  ["a line of the text that starts with #", popup('  Header Text = "Teams', '# 1 and # 2"'), { "Header Text": "Teams\n# 1 and # 2" }],
  ["a middle line that starts with # is kept", popup('  Header Text = "Teams', "# 1 and # 2", 'last line"'), { "Header Text": "Teams\n# 1 and # 2\nlast line" }],
  ["' # ' on the last line, before the closing mark", popup('  Header Text = "Tip', 'number # 1"', "  Content Text = x"), { "Header Text": "Tip\nnumber # 1", "Content Text": "x" }],
  ["a } on the first line", popup('  Header Text = "Press } now', 'please"'), { "Header Text": "Press } now\nplease" }],
  ["a { on the first line", popup('  Header Text = "Press { now', 'please"'), { "Header Text": "Press { now\nplease" }],
  ["a ; inside", popup('  Header Text = "one; two', 'three"'), { "Header Text": "one; two\nthree" }],
  ["quote marks in the last line", popup('  Header Text = "Line one', 'She said "hi""'), { "Header Text": 'Line one\nShe said "hi"' }],
  ["quote marks in the first line", popup('  Header Text = "She said "hi" and', 'left"'), { "Header Text": 'She said "hi" and\nleft' }],
  ["three lines, a blank one among them", popup('  Header Text = "one', "", 'three"'), { "Header Text": "one\n\nthree" }],
  ["a comment AFTER the closing mark is a comment", popup('  Header Text = "one', 'two"   # the title', "  Content Text = x"), { "Header Text": "one\ntwo", "Content Text": "x" }],
  ["a // comment after the closing mark", popup('  Header Text = "one', 'two" // the title'), { "Header Text": "one\ntwo" }],
  ["a ; after the closing mark, then another option on that line", popup('  Header Text = "one', 'two"; Content Text = x'), { "Header Text": "one\ntwo", "Content Text": "x" }],
  ["the body closes on the line of the closing mark", L('place popup "P" at r0c0 {', '  Header Text = "one', 'two" }'), { "Header Text": "one\ntwo" }],
  ["an option after the value is read as an option", popup('  Header Text = "one', 'two"', "  Content Text = three"), { "Header Text": "one\ntwo", "Content Text": "three" }],
  ["a colon instead of =", popup('  Header Text: "one', 'two"'), { "Header Text": "one\ntwo" }],
  ["CRLF line ends", popup('  Header Text = "Tip # 1', 'is this"').replace(/\n/g, "\r\n"), { "Header Text": "Tip # 1\nis this" }],
  ["an apostrophe and an inch mark inside", popup('  Header Text = "Don\'t be 5\' 10" tall', 'ok"'), { "Header Text": "Don't be 5' 10\" tall\nok" }],
  // ---- on one line: as it always was
  ["' # ' in a one-line quoted value", popup('  Header Text = "Room # 5"'), { "Header Text": "Room # 5" }],
  ["a comment after a one-line quoted value", popup('  Header Text = "Room"  # which room'), { "Header Text": "Room" }],
  ["a comment after a plain value", popup("  Header Text = Room  # which room", "  Content Text = x // more"), { "Header Text": "Room", "Content Text": "x" }],
  ["a line that is only a comment", popup("  # the title", "  Header Text = Room", "  #and no space"), { "Header Text": "Room" }],
  ["a colour is not a comment", L('place text "S" at r0c0 { Text = Hi; Text Color = #ff0000 }'), { Text: "Hi", "Text Color": "#ff0000" }],
  ["a quoted ;", L('options "P" { Header Text = "a; b"; Content Text = "Meet at noon" }'), { "Header Text": "a; b", "Content Text": "Meet at noon" }],
  ["quotes in quotes", L('options "P" { Header Text = "He said "hi""; Content Text = x }'), { "Header Text": 'He said "hi"', "Content Text": "x" }],
  ["quotes that end before the value does stay as written", L('options "P" { Header Text = "a" b; Content Text = x }'), { "Header Text": '"a" b', "Content Text": "x" }],
  ["…also when a comment follows on the next line", popup('  Header Text = "a" b', "  Content Text = x  # note"), { "Header Text": '"a" b', "Content Text": "x" }],
  ["an apostrophe in a word", popup("  Header Text = Don't panic", "  Content Text = Player's turn"), { "Header Text": "Don't panic", "Content Text": "Player's turn" }],
  ["an inch mark ends a plain value", popup("  Header Text = 5' 10\""), { "Header Text": "5' 10\"" }],
  ["single quotes around a whole value", popup("  Header Text = 'hello there'"), { "Header Text": "hello there" }],
  ["a value that starts with an apostrophe", popup("  Header Text = 'Tis the season"), { "Header Text": "'Tis the season" }],
  ["a brace in a one-line quoted value", L('options "P" { Header Text = "Press } now" }'), { "Header Text": "Press } now" }],
  ["a {property} name is not a body", popup("  Header Text = {score} points"), { "Header Text": "{score} points" }],
  // ---- a forgotten closing quote is an error where the value opens, and swallows nothing
  ["never closed, the next option is quoted (one line)", L('place popup "P" at r0c0 { Header Text = "Welcome; Content Text = "Find the three keys" }'), /^ERROR Line 1: Cannot parse option "Header Text = "Welcome".*the quote that opens the value is never closed/],
  ["never closed, the next option is quoted (two lines)", popup('  Header Text = "Welcome', '  Content Text = "Find the three keys"'), /^ERROR Line 2: Cannot parse option "Header Text = "Welcome" — the quote that opens the value is never closed/],
  ["never closed, the next option is plain", popup('  Header Text = "Welcome', "  Content Text = Find the keys"), /^ERROR Line 2: Cannot parse option "Header Text = "Welcome" — the quote that opens the value is never closed/],
  ["never closed on the last option", popup("  Header Text = Welcome", '  Content Text = "Find the three keys'), /^ERROR Line 3: Cannot parse option "Content Text = "Find the three keys" — the quote that opens the value is never closed/],
  ["never closed, and the body's } stands on the last option's line", L('place popup "P" at r0c0 {', '  Header Text = "Welcome', "  Content Text = Find }", 'place trigger "T" at r0c1'), /^ERROR Line 2: the quote that opens the value on this line is never closed/],
  ["never closed, the next option's value holds quote marks", popup('  Header Text = "Welcome', '  Content Text = He said "hi"'), /^ERROR Line 2: .*the quote that opens the value is never closed/],
  // ---- single quotes never span lines
  ["single quotes over two lines", popup("  Header Text = 'Line one", "Line two'"), /^ERROR Line 2: Cannot parse option "Header Text = 'Line one" — a text that goes over several lines is written in double quotes: Header Text = "Line one … Line two"/],
  ["single quotes over three lines: the same sentence, on the line where it opens", popup("  Header Text = 'One", "Two", "Three'"), /^ERROR Line 2: Cannot parse option "Header Text = 'One" — a text that goes over several lines is written in double quotes: Header Text = "One … Three"/],
  ["a line that is no option, after an apostrophe value, keeps its own message", popup("  Header Text = 'Tis the season", "  nonsense here"), /^ERROR Line 3: Cannot parse option "nonsense here" — expected: Label = value/],
];

group("quotes: values in { } bodies");

for (const [what, src, want] of CASES) {
  test(what, () => {
    const got = read(src);
    if (want instanceof RegExp) assert.match(String(typeof got === "string" ? got : JSON.stringify(got)), want);
    else assert.deepEqual(got, want);
  });
}

test("the commands after a multi-line value are read as commands, with their own line numbers", () => {
  const actions = parseScript(L('place popup "P" at r0c0 {', '  Header Text = "Tip # 1', "{ not a body }", 'is this"', "}", "", 'place trigger "T" at r0c1  # after', 'trigger "T" receives go'));
  assert.deepEqual(actions.map((a) => [a.kind, a.line]), [["place", 1], ["place", 7], ["trigger", 8]]);
  assert.equal(actions[0].options["Header Text"], "Tip # 1\n{ not a body }\nis this");
});

test("block code keeps its own rules: a # after a space starts a comment there, quotes or not", () => {
  const [a] = parseScript(L('blocks "T" {', '  set A = 1 # one', '  text = "a # b"', "}"));
  assert.equal(a.kind, "blocks");
});

group("quotes: a name whose quote is never closed");

test("a place line says which quote is open, with a line that works", () => {
  assert.match(read('place trigger "Gate at r0c0'), /^ERROR Line 1: Cannot parse place command: "place trigger "Gate at r0c0" — the quote that opens the name is never closed; end it with another ", for example: place trigger "Gate" at r0c0$/);
  assert.match(read("place trigger 'Gate at r0c0"), /the quote that opens the name is never closed; end it with another ', for example: place trigger 'Gate' at r0c0$/);
  assert.match(read('place trigger "My Gate'), /for example: place trigger "My Gate" at r0c0$/);
  // unquoted words are still told to use quotes
  assert.match(read("place trigger My Gate at r0c0"), /Cannot parse place command/);
});
