# Gimkit Creative SDK

Build Gimkit Creative maps from a text file instead of clicking every device into place.

> **Are you an AI assistant asked to write a map?** Read [AI-GUIDE.md](AI-GUIDE.md) first. It is one
> long file with the rules that prevent failed builds, scripts that work, the whole language and
> every device with every setting.

You write down what the map should contain —

```gkc
property clicks = 0 at r0c0
button "Click Me" transmits clicked at r0c1
trigger "Count" receives clicked at r0c2
blocks "Count": property clicks = {clicks} + 1
```

— and the SDK checks it, lets you try it without touching Gimkit, and then builds it in the
map you have open in Gimkit's own editor.

- [The language](docs/LANGUAGE.md) — every command, and the language for block code
- [The devices](docs/DEVICES.md) — every device with every option
- [How Gimkit works underneath](docs/PROTOCOL.md) — what was measured on the real server

**On this page:**
[What it is](#what-it-is-and-what-it-is-not) ·
[Setting up](#what-you-need-and-setting-up) ·
[Quick start](#quick-start-five-minutes-with-hellogkc) ·
[The two drivers](#the-two-drivers) ·
[Commands](#the-commands) ·
[The language](#the-language-on-one-page) ·
[JSON maps](#a-map-as-json) ·
[Simulator](#the-simulator) ·
[Test games](#test-games) ·
[Saving](#saving-and-editing-sessions) ·
[Staff-only, props, terrain](#what-an-ordinary-account-cannot-place-props-and-terrain) ·
[Limits](#limits) ·
[JavaScript](#using-it-from-javascript) ·
[Environment variables](#environment-variables) ·
[How results are checked](#how-results-are-checked) ·
[Troubleshooting](#troubleshooting) ·
[Tests](#running-the-tests)

## What it is, and what it is not

**It is**

- a small command language (`.gkc` files), and a JSON format, for describing a map: its
  devices and their options, wires, block code and terrain;
- a **check** that finds mistakes before anything is built, and says in plain words what is
  wrong, on which line, and what to write instead;
- a **rehearsal**: an offline stand-in for Gimkit's editor that follows Gimkit's rules
  (limits, memory, which block code the server accepts), so a script can be run for real
  without Gimkit;
- a **simulator** that plays a map offline the way a test game would, for the devices most
  maps are built from;
- a **builder** that puts the map into the Gimkit Creative editor open in a Chrome window,
  and makes sure every single change arrived;
- usable from the command line and from JavaScript.

**It is not**

- **made by Gimkit, or connected with Gimkit.** It works through the ordinary Creative editor,
  in your own browser, with your own account. Gimkit's terms apply to whatever you build.
- **a way around Gimkit's limits.** What your account cannot do in the editor (devices kept
  for Gimkit's staff, more than 75 blocks in a block code …) it cannot do here either. The
  SDK tells you so, where Gimkit would ignore it without a word.
- **something that acts on other people.** It never publishes a map, never changes who may
  edit it, and never does anything to other players.
- **a complete copy of Gimkit.** The simulator plays six kinds of device and block code;
  for anything else it says that it skipped it.
- **guaranteed to keep working.** It relies on how Gimkit's editor works inside, and Gimkit
  can change that with any update. What it relies on is written down in
  [docs/PROTOCOL.md](docs/PROTOCOL.md).

## What you need, and setting up

You need:

1. **Node.js 24** (the version this is written and tested with) — from nodejs.org.
2. **Google Chrome**, installed the usual way.
3. **A Gimkit account** that can open Gimkit Creative.

Get the project and install it:

```
git clone https://github.com/srwilliamson/gimkit-creative-sdk.git
cd gimkit-creative-sdk
npm install
```

`npm install` fetches Playwright, the library the SDK uses to talk to Chrome. The SDK uses
the Google Chrome you already have.

Every command is typed in the project folder and starts with `node src/cli.mjs`. This shows
that it works:

```
node src/cli.mjs help
```

### The Chrome window

Checking, rehearsing and simulating need no browser. The first command that needs the real
editor (for example `run`) starts Google Chrome in **a window of its own, with a profile of
its own** — a folder called `browser-profile` inside the project. It is separate from your
everyday Chrome: it has no bookmarks and no saved passwords, and is not signed in anywhere.

- **You sign in to Gimkit yourself, in that window, once.** The profile remembers it. The
  command waits while you do (up to 15 minutes) and then carries on by itself.
- **The SDK does not ask for your password and does not type it.** (The one exception is
  yours to choose: the two variables `GKC_EMAIL` and `GKC_PASSWORD`, described under
  [Environment variables](#environment-variables). You do not need them.)
- If Google refuses to sign you in in that window, go back and use Gimkit's own
  “Continue with email”.
- **Open your map in that window** (Creative → My Maps → click the map). Or let the SDK open
  it by its name: add `--map "My map"` to the command.
- **The window stays open** when a command ends, with the map still loaded; the next command
  finds it again. Leave it open while you work. When you are done, run
  `node src/cli.mjs leave` (why: [Saving and editing sessions](#saving-and-editing-sessions)).
- `browser-profile` holds your Gimkit sign-in. Do not share that folder.

**Use a map made for trying things out while you learn.** A run changes the open map and
saves it.

## Quick start: five minutes with hello.gkc

`examples/hello.gkc` is the smallest useful map: a button that adds 1 to a number.

```gkc
# Smallest useful map: a button that increments a counter property.
layout origin 120,120 gap 110,80

place property clicks at r0c0
place button "Click Me" at r0c1
place trigger "Count" at r0c2

property clicks = 0
button "Click Me" transmits clicked
trigger "Count" receives clicked
blocks "Count": property clicks = {clicks} + 1
```

**1. Check it.** Nothing is touched; this only reads the file.

```
node src/cli.mjs check examples/hello.gkc
```

```
8 actions, about 600 of 100,000 map memory, 0 error(s), 0 warning(s) — OK
```

**2. Rehearse it.** The script runs for real, against the offline stand-in editor.

```
node src/cli.mjs rehearse examples/hello.gkc
```

Each step gets a line (`✓ place ok`, `✓ blocks ok (6 blocks, When triggered)` …), and the
last line is the result:

```
=== Rehearsal summary: 8/8 ok in 0.0s ===
```

**3. Play it offline.** Press the button three times in the simulator:

```
node src/cli.mjs simulate examples/hello.gkc --press "Click Me" --press "Click Me" --press "Click Me"
```

```
Properties:
  clicks = 3
15 things happened in 0 s of game time, 0 warning(s)
```

Add `--trace` to see every step: which channel fired, which Trigger ran, what it stored.

**4. Build it in a real map.**

```
node src/cli.mjs run examples/hello.gkc
```

Chrome opens. Sign in if it asks, and open the map to build in — the run starts by itself as
soon as the editor is ready. Every line of the script is sent, confirmed and ticked off, and
the map is saved at the end. The three devices appear near the top left of whatever part of
the map the window was showing.

Running the same script again changes nothing, as long as the window still shows the same
part of the map: the SDK sees that everything is already there. (If the map view has moved,
the three devices are moved to where the positions point now — they are not doubled.)

**5. Try it in a test game.** Two things to know first: in a test game your player appears
in the middle of the map (when the map has no Spawn Pad), and Gimkit only counts a button
press while the player stands right next to the button. So move the button to the middle,
and add a sign that shows the count, so there is something to see:

```
node src/cli.mjs do "place button 'Click Me' at world 16000,16040"
node src/cli.mjs do "text 'Clicks: 0' at world 16000,15900" "blocks 'Clicks: 0' when 'On wire pulse' { text = 'Clicks: ' + {clicks} }" "wire 'Count' -> 'Clicks: 0' 'Run wire pulse block'"
```

(`do` runs command lines without a file. On a command line, put each command in double
quotes and use single quotes inside it. `world 16000,16000` is the middle of a new map.)

Now play:

```
node src/cli.mjs game start
node src/cli.mjs game press "Click Me"
node src/cli.mjs game show
node src/cli.mjs game end
```

`game start` starts a test game like the editor's own Start button. `game press` presses the
button as your player. `game show` prints what every Text shows — the sign should now read
“Clicks: 1”. `game end` ends the game and puts the map back the way it was before it.

**6. When you are done for the day:**

```
node src/cli.mjs leave
```

It saves the map and closes the editing session properly.

**If something fails**, the message says what is wrong and what to do. The ones you are most
likely to meet are under [Troubleshooting](#troubleshooting).

## The two drivers

There are two ways the SDK can change a map. You only ever choose with one flag.

**The direct driver (the default).** It sends the editor's own messages — exactly what the
editor sends to Gimkit when you click — and then waits until the editor itself shows the
change. It is fast (a device takes a fraction of a second), it knows every device and every
option, and it finds devices by their names, so it does not matter where the window is
looking once they are placed.

**The click driver (`--ui`).** It works the editor with the mouse and the keyboard, the way a
person would. It is slower — measured on the real editor, a small map of 13 steps took 68
seconds by clicks and about one second with the direct driver — and is there for the case
that an update of Gimkit stops the direct driver from working. It can:

- place a device, set up a Property, a Button, a Trigger and a Text, set an option, and build
  block code. An option that holds text gets the words as the script wrote them, as with the
  direct driver (`Button Message = Yes` stores the word “Yes”, `text "007"` shows “007”).

It cannot:

- draw or remove wires, remove a device, paint terrain, set the map's own options, or use
  `at world …` positions. For each of these it says that the direct driver is needed.
- find a device by its name. It finds a device by **where it is on the screen**. So in click
  mode **a device must be placed before it is set up**: by a `place` line earlier in the
  same script (its position is then remembered under its name), or because it is on the map
  already and the line that sets it up says where (`at r0c1`). A line such as
  `property score = 0 at r0c1` places the Property with the default driver; in click mode it
  places nothing — put `place property score at r0c1` before it. In click mode the check
  warns about every such line: `this script places nothing at (290,120) …`.
- reach the whole window: positions must be in the left half of the editor window (the
  check tells you the exact area). `layout fit 10x3` makes a grid fit.
- cope with the map being scrolled or zoomed during a run. It checks, and stops when the
  first device is no longer where it put it.
- `read` anything but a Property.
- set a colour. Gimkit sets colours with a colour picker, which cannot be worked by clicks: a
  line that sets a colour option (`color #ff0000`, `Text Color = …`) is refused by the check
  in click mode, with the note that the direct driver is needed. (Measured: clicking typed the
  colour into the box of another setting.)
- check a script against Gimkit's tables as strictly: a device type or an option label it
  does not know is only a warning in click mode, and fails later if the editor has no such
  thing. (A device kept for Gimkit's staff is refused in click mode too.)

Use it like this:

```
node src/cli.mjs plan examples/hello.gkc --ui
node src/cli.mjs run examples/hello.gkc --ui
```

`plan … --ui` prints every click it would make. A rehearsal always uses the direct driver.
The test-game commands, `status`, `save` and `leave` use the direct driver whatever you ask.

## The commands

From here on `gkc` is short for `node src/cli.mjs`. `gkc help` prints this list.

**Offline — these never touch Gimkit**

| Command | What it does |
|---|---|
| `gkc check <file>` | Reads a `.gkc` script or a `.json` map and lists every mistake and warning. `--strict` counts warnings as errors; `--json` prints the result as JSON. |
| `gkc plan <file>` | Prints what each command would do, step by step. Changes nothing. |
| `gkc rehearse <file>` | Runs the file against the offline stand-in editor, which follows Gimkit's rules. |
| `gkc simulate <file> …` | Plays the map offline like a test game. See [The simulator](#the-simulator). `gkc sim` is the same. |
| `gkc blocks "<program>"` | Checks a piece of block code and counts its blocks. `--device <type>` checks it for that device; `--json` prints the blocks as Gimkit stores them. |
| `gkc do --rehearse "<command>" …` | Runs single command lines in a rehearsal (`--dry-run`: only prints the plan). |
| `gkc repl --rehearse` | A prompt where you type commands one at a time; `report` shows the result so far, `exit` leaves. |

**Lists — offline as well**

| Command | What it does |
|---|---|
| `gkc devices [words]` | The devices you can place, with a line about each. `--all` adds the ones an ordinary account cannot place. `--json` gives the list as JSON, with `canPlace` for each device (and the `reason` when it is false). |
| `gkc device <type>` | One device: every option with what may be written for it and what it starts as (in the words the editor shows), when its block code runs, its wires, its own blocks. |
| `gkc catalog terrains\|items\|props\|skins [words]` | The names scripts can use, filtered by the words you give. `gkc props <words>` is short for the props list. |
| `gkc catalog` | How many devices, options and blocks the SDK knows, and when they were read from Gimkit. |
| `gkc help` | Every command and flag. |

**Live — these use the SDK's Chrome window, signed in, with a map open**

| Command | What it does |
|---|---|
| `gkc run <file>` | Builds the file in the open map and saves it. |
| `gkc do "<command>" …` | Runs single command lines in the open map. |
| `gkc repl` | The prompt, working on the open map. |
| `gkc status` | What is in the open map: how many devices of each kind, wires, memory. `--all` lists every name. |
| `gkc maps` | The names of your maps on the Creative dashboard. |
| `gkc save` | Saves the open map now. |
| `gkc leave` | Saves the map and closes its editing session properly. |
| `gkc game start` / `gkc game end` | Starts a test game / ends it and restores the map. |
| `gkc game press "Button" …` | Presses a button in the running test game. |
| `gkc game show ["Device" …]` | What devices show right now (with no names: every Text). |
| `gkc catalog --refresh` | Reads Gimkit's tables of devices and blocks again from the open editor (after a Gimkit update). |
| `gkc sniff` | Prints every message the editor sends while you click in it (for people who work on the SDK). |
| `gkc probe` | Click driver: writes down the editor's block list and panel labels (for people who work on the SDK). |

**Flags**

| Flag | Meaning |
|---|---|
| `--map "<name>"` | Open this map, by its name on the Creative dashboard. It is opened again by itself when Gimkit ends the editing session. |
| `--host <address>` | Use an editor address that is already open (it is good for one editing session only). |
| `--ui` | Use the click driver. `--mode ui` is the same; `--mode direct` asks for the default. |
| `--dry-run` | With `run`, `do`, `repl`: only print the plan (`--plan` is the same). |
| `--rehearse` | With `run`, `do`, `repl`: use the offline stand-in editor. |
| `--strict` | Warnings count as errors. |
| `--force` | Run although the check found errors. |
| `--stop-on-fail` | Stop after the first step that fails. |
| `--retries N` | How often a step that Gimkit did not confirm is tried again (2 unless told). |
| `--output <folder>` | Where reports and logs go. |
| `--quiet` | No progress lines; failures are still printed, and so is what a `read` command found (in a script or with `gkc do`). |
| `--no-save` | With `run`, `do` and `repl` (direct driver): the command does not save — neither when the run has built something nor when it ends. The changes are then in the open editor only; `gkc save` saves them. It is not a way to undo: Gimkit saves an editing session's last state by itself when the session ends (see [Saving and editing sessions](#saving-and-editing-sessions)). |
| `--json` | With `check`, `blocks`, `simulate`, `devices`, `device`, the `catalog` lists, `maps`, `status`, `game show` and `sniff`: print JSON and nothing else. A command that has no JSON to print refuses the flag and says what to do instead. |

A command ends with code 0 when everything worked, 1 when something failed (a mistake in a
script, a step that failed), and 2 when the command line itself was wrong.

Two things about the command line that are easy to get wrong:

- **One file for each command.** `check`, `plan`, `rehearse`, `simulate` and `run` read one
  file. A second file name is not skipped without a word: the command stops before it does
  anything and says `gkc check takes one file, but 2 were given (…) — run it once for each`.
- **Each command of `gkc do` goes in quotes of its own**, so that it arrives as one piece:
  `gkc do "wait 500" "read 'Gate'"`. Typed without the quotes, the answer is
  `Put the whole command in quotes, so it arrives as one piece:  gkc do "wait 500"   (each quoted piece is one command)`.

A script or a JSON map is a plain text file (UTF-8). A file written by Windows PowerShell's
`>`, which is UTF-16, is read as well.

## The language on one page

One command per line; `#` starts a comment. The whole language, with every form and every
message, is in **[docs/LANGUAGE.md](docs/LANGUAGE.md)**.

```gkc
# Positions: r1c2 is row 1, column 2 of the grid; 400,300 is a point of the editor window;
# world 16000,16000 is a point of the map. A position is the last thing on its line.
layout origin 100,120 gap 110,80

# Place any device. Options go in { } with the labels the editor shows.
place lifecycle "Game start" at r0c0 { When event occurs, transmit on = start }
place spawn pad "Start here" at world 16000,16000

# Four devices have a command of their own. With "at" it places the device too.
property score = 0 at r0c1
property best = "nobody yet" scope player at r0c2
button "Add" transmits add message "Add a point" at r1c0
trigger "Adder" receives add hidden delay 1 at r1c1
text "Score: 0" size 32 color #0000ff at r1c2

# Any option of any device, by its label. "map" means the map's own options.
option "Adder" "Max Triggers" = 50
options "Add" { Interaction Duration = Instant; Interaction Radius = 150 }
option map "Game Clock" = "Count Up"

# A wire: something one device does -> something another device can be made to do.
wire "Adder" "Triggered" -> "Score: 0" "Run wire pulse block"

# Block code, one for each event of a device. { } for several lines, ":" for one.
blocks "Adder" {
  property score = {score} + 1
  if {score} >= 10 then broadcast "won"
}
blocks "Score: 0" when "On wire pulse": text = "Score: " + {score}
blocks "Score: 0" on start: text = "Press the button"
trigger "Winner" receives won at r2c0
blocks "Winner": property best = player.name

# Terrain is painted in tiles, not pixels.
terrain "Grass" 245,245 to 255,255
terrain "Boardwalk" 245,244 to 255,244 wall
```

The other commands: `unwire "A" -> "B"`, `remove "Name"`, `read "Name"` (prints what that
device is set to), `wait 1.5s`, `note any words`, `terrain clear 245,245 to 255,255`.

Things worth knowing from the start:

- **A script is read from top to bottom.** A line that uses a device stands below the line
  that places it. When it does not, the check says which line to move it under.
- **Names.** A name with a space needs quotes. Two devices cannot share a name (the one
  exception: `text` lines that write the same words at two positions make two Texts, and a
  later command by that name means the first).
- **An apostrophe inside a word is just a letter**: `text Don't panic at r0c0` and
  `{ Text = Player's turn }` mean what they say. Quotes around a whole value are taken off.
- **Capital letters count in property names and channel names.** `score` and `Score` are two
  properties; a Button that transmits `GO` does not reach a Trigger that receives `go`.
- **`{score}` is a property, `score` alone is a variable.** Variables only live while one
  block code runs.
- **Grid and window positions depend on where the editor window is looking** when the run
  starts. `at world …` does not.
- **A Wire Repeater is wired without a connection name on its side**:
  `wire "Button" -> "Relay"`, `wire "Relay" -> "Sign" "Run wire pulse block"`,
  `wire "Relay" -> "Other Relay"`. A pulse passes straight through it (measured in a test
  game). Naming a connection on the repeater's side is an error.
- **A Property keeps whole numbers.** For 0.82, store 82 and divide by 100 in block code.
- **Block code has no loops**, because Gimkit does not run its loop blocks.

Block code in short:

```blocks
set A = {score} + 1
A += 2
if A > 10 and not (A == 12) { set A = 10 } else { broadcast "small" }
property score = round(A / 2)
property label = "Score: " + {score} + " at " + gametime() + " s"
feed(player.name + " scored")
```

## A map as JSON

The same map can be written as data, in a `.json` file. Every command takes either kind of
file (`gkc check map.json`, `gkc run map.json` …). `examples/counter.map.json` and
`examples/welcome.map.json` are two; `welcome.map.json` is the same map as
`examples/welcome.gkc`.

```json
{
  "name": "Counter",
  "layout": { "origin": [100, 120], "gap": [110, 80] },
  "devices": [
    { "type": "property", "name": "clicks", "at": "r0c0", "value": 0 },
    { "type": "button", "name": "Click Me", "at": "r0c1", "transmits": "clicked", "message": "Click me" },
    { "type": "trigger", "name": "Count", "at": "r0c2", "receives": "clicked", "hidden": true,
      "blocks": "property clicks = {clicks} + 1" },
    { "type": "text", "text": "Clicks: 0", "at": "r1c0", "size": 32,
      "when": "On wire pulse", "blocks": ["text = \"Clicks: \" + {clicks}"] },
    { "type": "spawn pad", "name": "Start here", "at": "world 16000,16000",
      "options": { "Visible In-Game": "No" } }
  ],
  "wires": [
    { "from": "Count", "out": "Triggered", "to": "Clicks: 0", "in": "Run wire pulse block" }
  ],
  "map": { "Game Clock": "Count Up" }
}
```

| Key | What it holds |
|---|---|
| `name` | A title for people. Not used. |
| `layout` | `{ "origin": [x, y], "gap": [x, y] }` or `{ "fit": [rows, columns] }`. |
| `devices` | The list of devices (below). |
| `wires` | `{ "from", "to" }`, with `"out"` and `"in"` to name the connections (none on the side of a Wire Repeater). |
| `unwire` | `{ "from", "to" }`: removes the wire between the two devices. |
| `map` | The map's own options: `{ "Game Clock": "Count Up" }`. |
| `remove` | Devices to take out first: names, or `{ "at": "r5c0" }`. |
| `then` | A list of `.gkc` command lines to run at the very end, for anything that has no key. |
| `place` | `false`: every device is already in the map; nothing is placed. |

Every device has a `"type"` (any device), a position and usually a `"name"`, and may have
`"options"` (the labels the editor shows, set when it is placed) and `"place": false` (it is
already in the map).

| For | Keys |
|---|---|
| a position | `"at": "r1c2"`, `"at": [400, 300]`, `"at": "world 16000,16000"` — or `"grid": [row, column]`, `"row"` + `"col"`, `"x"` + `"y"`, `"world": [x, y]` |
| a Property | `"value"`, `"propertyType"` (Number, Text, True/False), `"scope"` (global, player, team) |
| a Button | `"transmits"`, `"message"`, `"hidden": true` or `"visible": true` |
| a Trigger | `"receives"`, `"hidden": true` or `"visible": true`, `"delay"`, `"max"`, `"transmits"` |
| a Text | `"text"`, `"size"`, `"color"` |
| block code | `"blocks"`: the program as one text or as a list of lines; `"on": "<channel>"` or `"when": "triggered"` / `"when": "<event name>"`; `"append": true` keeps the blocks that are there |
| several block codes on one device | `"blocks": [ { "on": "a", "code": "…" }, { "when": "On wire pulse", "code": "…" } ]` |

Rules:

- **A key that is not in these tables is an error**, so a typing mistake cannot be skipped
  without a word. Keys called `comment` or `note`, or starting with `_` or `//`, are skipped:
  JSON has no comments of its own.
- **A setting is written once for a device**: as its own key (`"delay": 2`) or inside
  `"options"` (`"Trigger Delay": 2`), not both.
- **The order of the work is fixed**, whatever the order in the file: layout → remove → place
  every device → set up every device (in the order listed) → the map's options → unwire →
  wires → block code → `then`.
- Every mistake is reported with its place in the file, for example `devices[2].blocks`.

## The simulator

`gkc simulate` plays a script offline, the way a test game would play the map. Say what
happens, in the order it should happen:

| Flag | What happens |
|---|---|
| `--start` | The game starts. |
| `--press "Button"` | A player presses that Button. |
| `--trigger "Trigger"` | A player walks into that Trigger. |
| `--fire channel` | Something sends on that channel. |
| `--set name=value` | A property is set. The value is read the way the property's type takes it: a Text property keeps the characters as typed (`--set code=007` gives “007”), a Number property takes a number, a True/False property `true` or `false` (`yes` / `no`, `on` / `off` and `1` / `0` mean the same). |
| `--seconds N` | N seconds of game time pass (for Trigger Delay). |
| `--trace` | Also list every step. |
| `--json` | Print the result as JSON. |
| `--seed N` | Which random numbers the game draws (1 unless told). The same seed gives the same game. |

Each flag can be used as often as needed, and they are played in the order written. A name
with a space in it needs quotes (`--press "Click Me"`); without them the answer is
`"Me" was not understood — a name with a space in it needs quotes: --press "Click Me"`.

The report lists the properties, what every Text shows and — when there were any — the
notifications and the activity feed lines the players were shown.

```
node src/cli.mjs simulate examples/welcome.gkc --start --seconds 2 --press "Visit again" --seconds 1 --trace
```

```
Properties:
  visits = 2
Text devices:
  "Visits: 0" → "Visits: 2"
What happened:
     0 s  the game starts
     0 s    channel "game-started" from Lifecycle "Game start"
     0 s      Trigger "Count visit" is triggered by channel "game-started" — it acts in 1 s
     1 s  Trigger "Count visit" acts after its 1 s Trigger Delay
     1 s    Trigger "Count visit" runs its block code (When triggered)
     1 s      property visits = 1
     1 s    a wire from Trigger "Count visit" reaches Text "Visits: 0" (Run wire pulse block)
     1 s      Text "Visits: 0" runs its block code (On wire pulse)
     1 s        Text "Visits: 0" shows "Visits: 1"
     2 s  a player presses Button "Visit again"
     2 s    a wire from Button "Visit again" reaches Trigger "Count visit" (Trigger)
     2 s      Trigger "Count visit" is triggered by a wire from Button "Visit again" — it acts in 1 s
     3 s  Trigger "Count visit" acts after its 1 s Trigger Delay
     3 s    Trigger "Count visit" runs its block code (When triggered)
     3 s      property visits = 2
     3 s    a wire from Trigger "Count visit" reaches Text "Visits: 0" (Run wire pulse block)
     3 s      Text "Visits: 0" runs its block code (On wire pulse)
     3 s        Text "Visits: 0" shows "Visits: 2"
18 things happened in 3 s of game time, 0 warning(s)
```

**What it plays:**

- **Trigger** — the channel it receives, its delay, Max Triggers, Active On Game Start,
  activating and deactivating, the channel it sends on, its block code, its wires;
- **Lifecycle** — the event “Game Start” only;
- **Property** — its starting value, and its “when property value changes” channel;
- **Button** — a press, its channel, its wire;
- **Text** — what it shows, showing and hiding it;
- **Wire Repeater** — it passes a wire's pulse on to every wire that leaves it, after its
  Delay, and not at all when its Allowed Team is another team than the player's;
- **block code** — on a Trigger, and on any device when it runs on a channel or on a wire
  pulse.

**Everything else is not played.** When a script uses another device (a Counter, a Repeater,
a Zone, items …), the simulator skips what that device would do and says so once:

```
! Counter is not simulated — the simulator skips what a Counter device does by itself (it plays Trigger, Lifecycle, Property, Button, Text and Wire Repeater devices, and block code that runs on a channel or a wire pulse)
```

It does not guess. Player and team properties behave like one shared value, because games
with several players were not measured.

**What the simulator leaves to `gkc check`.** It plays a script command by command and does
not make the check of the whole script, so run `gkc check` first. Two things are on
purpose:

- A line that sets up a device the script never places (and gives no position) is taken to
  mean a device that is on the map already — so a part of a map can be played.
- Block code is played as it is written, also when `gkc run` would refuse it for that
  device (`notify(…)` on a Trigger, say). The simulator then warns:
  `gkc run refuses this block code, so the built map will not have it; the simulator plays it as written`.

Two more warnings worth knowing:

- `len(N) gets a number, but Gimkit's text blocks only work on text …` — a text function
  was given a number as it is, from a variable. Measured in a test game: `len` and
  `randomchar` then have no answer (a sign shows “undefined”), and `charat`, `firstchar`,
  `lastchar`, `indexof`, `substr` stop the block code at that point. The simulator does the
  same. Write `len(text(N))`. (A property declared as a Number is made text for you.)
- `Stopped at 10,000 steps: …` — messages kept setting each other off. The simulator plays
  10,000 steps for one event and then stops; the values shown are from that moment. Look for
  block code that broadcasts on a channel that leads back to itself.

**The rules it follows were measured in real test games**
([docs/PROTOCOL.md](docs/PROTOCOL.md), section 3). Some are not what you might expect:

- **A variable that was never set is undefined** — it has no value, not 0. Used in a sum it
  gives “not a number” (`NaN`); joined to a text it shows as the word “undefined”.
- **Variables start unset every time a block code runs.** Counting with a variable does not
  work; count in a property.
- **A property exists only where a Property device has exactly that name.** Reading any
  other name gives undefined; writing one does nothing.
- **A `broadcast` waits its turn**: the code that sends it runs to its end first.
- **Devices that receive the same channel act in the order they were placed** (measured
  with two Triggers).
- **A Trigger** that is triggered first waits its delay, then sends on its channel, then
  runs its own block code, then pulses its wire.
- **Channel names are case-sensitive.**
- A Property sends on its “value changes” channel only when the value really changes.

The simulator warns whenever one of these bites: for example
`reads property {ghost} that no Property device declares — Gimkit gives undefined`.

## Test games

`gkc game start`, `press`, `show` and `end` work in the map that is open in the SDK's Chrome
window — a real test game on Gimkit's server.

- **A button press needs the player next to the button.** Gimkit checks where the player
  stands and ignores a press from further away than the button's Interaction Radius (100
  unless you changed it). With no Spawn Pad the player appears in the middle of the map
  (16000,16000 on a new map). So put the button there, or put a Spawn Pad next to the
  button. When the player is too far away, the message gives both positions.
- **A step on a Trigger cannot be faked.** The game itself notices when the player's body
  touches a Trigger; a message that claims it is ignored by the server. To test a Trigger,
  let a Button send on the channel the Trigger receives — or put the Trigger where the
  player appears, and it fires as the game begins.
- **`gkc game show`** prints what devices show at this moment: with no names every Text,
  otherwise the devices you name. A press is not confirmed by Gimkit in any way, so reading
  a Text afterwards is how you see that it worked.
- **`gkc game end`** ends the game and puts the map back as it was before the game. The SDK
  waits until Gimkit has really restored the map before it lets you edit again.
- While a game runs the map cannot be edited or saved. `run`, `do`, `save` and `leave` say so
  and wait until the game has ended.

The simulator needs none of this, and a step on a Trigger is no problem there
(`--trigger "Name"`). Use the simulator to work out the logic, and a test game to see the
real thing.

## Saving and editing sessions

This is the part of Gimkit that surprises people, so it is worth five minutes.

**Gimkit keeps a change only once the map is saved.** `gkc run` saves when it has built
something, and `run`, `do` and `repl` save once more as they end. `gkc save` saves at any
time. (`--no-save` turns the saving of a command off. The changes then stay in the open
editor, unsaved, until `gkc save` — or until the session ends, see below.)

**Every time a map is opened from the dashboard, Gimkit starts a new editing session** with
its own copy of the map. What happens to a session at its end matters:

- **A session that is simply abandoned** — the tab is closed, or goes to another page —
  keeps running at Gimkit with nobody in it. Some minutes later it saves *its own, old* copy
  of the map, including changes that were never saved, **over whatever has been saved
  since**. This was measured: an abandoned session's changes turned up about four minutes
  after it was left. It is how devices that were removed and saved an hour ago can suddenly
  be back.
- **A session that is told goodbye** saves at once and stops for good.

So:

1. **Keep one editing session open while you work.** The SDK's Chrome window stays open
   between commands for exactly this reason; every command uses the session that is there.
2. **When you are done, run `gkc leave`.** It saves the map, tells Gimkit that the session
   is over, and puts the tab back on your list of maps.
3. **Do not open the same map a second time** (another tab, another browser, another
   computer) while a session is open.
4. **If an editor tab was closed by hand**, wait about five minutes before you build in that
   map again — or open the map and look at `gkc status` first, to see what is really in it.

The SDK does its part: before it opens another map in a tab that still has a live editor,
and before it closes a browser it started, it saves and says goodbye.

Two more things about sessions:

- **Gimkit ends an editing session after a few hours** (the editor shows “Server lifetime
  warning”). The page then looks alive, but nothing reaches Gimkit any more, and its address
  no longer works. The SDK notices, with either driver: before it starts it asks the page
  whether its connection is still alive. When it knows the map's name (`--map "<name>"`) it
  opens the map again from the dashboard by itself; otherwise it asks you to open it.
- **A map is not saved during a test game.** `gkc save` and `gkc leave` wait until the game
  has ended; end it first (`gkc game end`).

## What an ordinary account cannot place; props and terrain

**Staff-only.** Gimkit's tables hold 100 kinds of device. 58 can be placed with an ordinary
account. 40 are kept for Gimkit's own staff, and 2 (Dropped Item, Placed Sticker) are things
players create during a game. Some options of ordinary devices, some choices of options,
and some props are staff-only too.

If an ordinary account asks for one of these, Gimkit's server ignores it and says nothing.
The SDK therefore refuses it in the check, with the reason:

```
Gimkit does not let this account place Chest devices (they need role level 90, Gimkit's own staff; this account has 50)
```

- `gkc devices` lists the 58; `gkc devices --all` lists all 100.
- [docs/DEVICES.md](docs/DEVICES.md) marks every staff-only option and choice, and ends with
  the list of devices that cannot be placed.

**Map styles.** A few devices exist only in one kind of map: Ball, Ball Capture Zone, Flag
and Flag Capture Zone in top-down maps, Jump Crystal in platformer maps. `gkc check` works
without Gimkit and cannot know which kind your map is. `gkc run` (direct driver) can: it
refuses a device that does not belong in the open map before it builds anything. (The
stand-in editor of `gkc rehearse` is a top-down map.)

**Props.** A Prop device is one of Gimkit's 1,142 ready-made pieces of scenery (trees,
barrels, machines …). It has to be told which one:

```gkc
place prop "Oak" at r0c0 { Prop = Tree (Red) }
```

Find the names with `gkc props <words>`:

```
node src/cli.mjs props tree red
```

```
Tree (Red)                         Tree Red 2
Tree (Red)                         Tree Red 3
Tree (Red)                         Tree Red 1
3 of 1142 props matching "tree red". Place one with:  place prop "Name" at <position> { Prop = <name or id> }
```

The second column is the prop's id. Several props can share a name; write the id to pick
exactly one. Staff-only props are marked `[Gimkit staff only]`.

**Terrain.** The 88 terrain names are listed by `gkc catalog terrains`;
`gkc catalog terrains grass` shows the ones with “grass” in their name. Terrain is painted
with the `terrain` command, in tiles: `terrain "Grass" 240,240 to 249,243`.

`gkc catalog items` and `gkc catalog skins` list the names for options that take an item or
a skin.

## Limits

These are Gimkit's limits. The check counts them before anything is built. (A terrain tile
that the script paints over or clears again is counted once.)

| Limit | |
|---|---|
| Blocks in one block code | 75 — above that Gimkit throws the whole edit away without saying so, so the SDK refuses it. Every block counts: `property clicks = {clicks} + 1` is 6. `gkc blocks "<program>"` counts for you. Blocks added with `blocks … append` count together with the code they are added to. |
| Block codes on one device | 6 |
| Map memory | 100,000. Every device has its cost (a Property 10, a Trigger 40, a Button 50, a Text 60; see [docs/DEVICES.md](docs/DEVICES.md)). A block code costs 500, however small. A wire costs 10, a floor tile 2, a wall tile 3. A device's name costs nothing: the `50 memory` the editor shows under the name of a device you click is the cost of the device itself. |
| Wall tiles in a map | 2,500 |
| Devices of one kind | Each kind has its own most: 128 Properties, 300 Buttons, 400 Texts … (in DEVICES.md) |
| A device's name | 64 characters |
| A channel name | 100 characters |
| What a Text shows | 256 characters |
| Wires | One from a device to another device. A second one replaces the first. To reach a second input of the same device, lead the second wire through a Wire Repeater: `wire "A" -> "Relay"`, then `wire "Relay" -> "B" "<input>"`. Each of those wires costs 10 map memory like any other, the repeater 5. |
| One `terrain` command | 4,000 tiles (the SDK's own limit; paint in several boxes) |

`gkc check` ends with what a script adds up to: `about 600 of 100,000 map memory`.

## Using it from JavaScript

Everything the command line does is also there for a program. The entry point is
`src/index.mjs`.

```js
import { GkcMap } from "./src/index.mjs";

// A rehearsal: every step runs for real, but against the offline stand-in editor.
// To build in Gimkit instead, change this one line to:  const map = await GkcMap.open();
const map = GkcMap.rehearse();

await map.property("clicks", 0, { at: "r0c0" });
await map.button("Click Me", "clicked", "r0c1");
await map.trigger("Count", "clicked", "r0c2");
await map.blocks("Count", "property clicks = {clicks} + 1");
await map.text("Clicks: 0", "r1c0");
await map.blocks("Clicks: 0", 'text = "Clicks: " + {clicks}', { when: "On wire pulse" });
await map.wire("Count", "Clicks: 0", { out: "Triggered", in: "Run wire pulse block" });
await map.option("Click Me", "Button Message", "Count one");

const report = map.report();
console.log(`${report.ok} of ${report.total} steps worked, ${report.failed.length} failed`);
await map.close();

// The same map as a script, played offline: two presses of the button.
const sim = GkcMap.simulate(`
  property clicks = 0 at r0c0
  button "Click Me" transmits clicked at r0c1
  trigger "Count" receives clicked at r0c2
  blocks "Count": property clicks = {clicks} + 1
  text "Clicks: 0" at r1c0
  blocks "Clicks: 0" when "On wire pulse" { text = "Clicks: " + {clicks} }
  wire "Count" -> "Clicks: 0" "Run wire pulse block"
`, { press: ["Click Me", "Click Me"] });
console.log(sim.get("clicks"), sim.text("Clicks: 0"), sim.snapshot().warnings);
```

Save it as a `.mjs` file in the project folder and run it with `node`. It prints a line for
every step, then:

```
8 of 8 steps worked, 0 failed
2 Clicks: 2 []
```

**Three ways to get a map**

| | |
|---|---|
| `await GkcMap.open(options)` | The map open in the SDK's Chrome. Options: `map` (its name on the dashboard), `hostUrl`, `mode` (`"direct"` or `"ui"`), `save` (`save: false`: a run does not save the map at its end; save yourself with `map.editor.save()`, or let `map.close()` do it). |
| `GkcMap.rehearse(options)` | The offline stand-in editor: an empty map each time. |
| `GkcMap.dryRun(options)` | Nothing is done; every step only prints its plan. |

All three also take `retries`, `stopOnFail`, `strict` and `quiet`; `dryRun` takes `mode` as
well. A setting that is wrong — `retries` that is not a whole number from 0 up, a `mode`
that is neither `"direct"` nor `"ui"` (capitals do not matter) — is refused there and then,
with a sentence that says what it takes.

**The verbs** — each one is a command of the language:

| Verb | |
|---|---|
| `map.place(type, name, at, options)` | Place a device. `map.place("trigger", "r0c0")` places one without a name. |
| `map.property(name, value, { at, type, scope })` | Set up a Property. A position alone may be given as plain text: `map.property("score", 0, "r0c0")`. |
| `map.button(name, channel, at)`, `map.trigger(name, channel, at)` | Set up a Button, a Trigger. The channel is always the second thing. |
| `map.text(words, at)` | Set what a Text shows. A number is fine as the words: `map.text(42, "r0c0")`. |
| `map.option(name, label, value)`, `map.options(name, { label: value })` | Set options. The name `"map"` means the map's own options. |
| `map.wire(from, to, { out, in })`, `map.unwire(from, to, { out, in })` | Add, remove a wire. |
| `map.blocks(name, program, { on, when, append, at })` | Write block code. Here too a position alone may be plain text. |
| `map.terrain(name, { x, y, x2, y2, wall, layer })`, `map.clearTerrain({ x, y, x2, y2, layer })` | Paint, remove terrain. |
| `map.remove(name)` | Remove a device. |
| `map.read(name or position)` | What a device is set to: `map.read("Gate")`, `map.read("r0c0")` or `map.read({ row: 0, col: 0 })`. The result's `panel` has the device's type, options and block codes, and `lines` says the same in words (what the `read` command prints). |
| `map.run(script)`, `map.check(script)`, `map.do(line)` | Run a whole script, only check it, run one command line. `map.run(script, { save: false })` does not save at the end; `map.check` changes nothing. |
| `map.runSpec(spec)` | Run a JSON map (an object, or its text). |
| `map.startGame()`, `map.press(name)`, `map.shown(name)`, `map.endGame()` | A test game: start, press a Button, read a device, end. In a rehearsal these answer too, but the stand-in editor plays no game: `press` only tells whether the player stands near enough (the stand-in puts the player on the map's Spawn Pad, or in the middle of the map when there is none), and nothing reacts to it. |
| `map.report()` | The result so far: `ok`, `total`, `failed`, `warnings`, `results` (a `read` step carries what it found as `shows`). |
| `map.close()` | Save and finish. `map.close({ leave: true })` also closes the editing session properly; `map.close({ save: false })` does not save. |
| `GkcMap.simulate(script, options)` | Play a script offline: its text, or a JSON map as an object. Options: `set` (`{ name: value }`), `start`, `press`, `trigger`, `fire` (each a name or a list of names), `seconds` — they happen in that order — or `events` (a list, played in the order given: `[{ press: "Go" }, { seconds: 2 }]`). Gives back the game: `get(name)`, `text(device)`, `snapshot()`. Something that is not a script, or an option of the wrong shape, is refused with a sentence. |

Every verb that reads or changes the map gives back a promise, and never fails at the call
itself: a mistake is either a result with `ok: false` and a `detail` that says what is
wrong, or a rejected promise. So `await` them. (`map.report()` and `GkcMap.simulate()`
answer at once.)

A verb that is given the wrong thing — the channel left out, a number where a name belongs,
connection names that are not in braces, a position where the channel belongs — rejects
with a sentence that shows the call to write, for example
`trigger() needs the trigger's name and the channel it listens to, for example map.trigger("Gate", "start", "r0c1")`.
Nothing is sent and nothing on the map changes.

## In a browser extension: a build menu in the editor

The SDK can also run **inside the editor page**, with no terminal and no second browser.

```
npm run build:extension
```

writes two things (the bundler, esbuild, is fetched by `npx`):

- `extension/dist/unpacked/` — **a whole extension, ready to load**: in Chrome open
  `chrome://extensions`, turn on *Developer mode*, *Load unpacked*, pick that folder.
  `node scripts/build-extension.mjs --unpacked <folder>` writes the same extension to a folder
  of your choice (a new folder, or one that already holds this extension — a folder with
  another extension's `manifest.json` is refused; use `--out` for that).
- `extension/dist/gkc-builder.js` — the script alone: the parser, the check, the direct driver
  and a small menu as one plain file (about 1 MB). An extension of your own loads it as a
  content script in the page's own world;
  `node scripts/build-extension.mjs --out <folder>` copies it into that extension's folder:

```json
"content_scripts": [
  { "matches": ["*://*.gimkit.com/*"], "js": ["gkc-builder.js"], "run_at": "document_idle", "world": "MAIN" }
]
```

After that:

1. Open one of your maps in the Creative editor. Beside Gimkit's own **+** button (top right)
   there is a second button that looks the same, with a `>_` on it. It is only there on a map
   you can edit.
2. Click it: a panel slides in from the right, the way the editor's own **+** panel does (the
   same width, colour and close cross). Paste a `.gkc` script — or a JSON map — into the box.
   The cross, Escape, or a click beside the panel closes it.
3. **Check** lists mistakes with their line and adds up the map memory, without changing
   anything. **Build** (or Ctrl+Enter anywhere in the panel) checks, builds, and saves the map;
   the log shows each step, as `gkc run` does, and ends by saying whether the map was saved.

What to know:

- It is the same check and the same driver as `gkc run`, so running a script again changes
  nothing (except `blocks … append`, which adds its blocks again), and everything in
  [Limits](#limits) holds here too.
- Keep the editor's tab in front while a build runs: a browser slows a hidden tab's timers
  down, and each step then takes about a second.
- A game must not be running; the status line of the menu says when one is.
- The button is a copy of the page's own **+** button, made from that element when the page
  is open: the same classes, so the same colours, size, hover and press, also after Gimkit
  restyles its buttons. Its icon is the terminal icon of the icon font the page already uses.
  It is exactly as large as the **+**, stands one gap to its left, follows it when the window
  changes, and goes away and comes back in the same instant as the editor's own buttons (while
  Gimkit's Add panel is open, and while the menu's own panel is open). On a page where no such button is found, a plain
  **🧱 Build** button appears bottom-left instead; that one can be dragged.
- What is typed in the box stays in the box: the editor's hotkeys do not see it. With the
  panel closed, or the caret outside it, keys go to the editor as always.
- The box and the open/closed state are kept in the browser (`localStorage`) across reloads.
- Not in the menu: the click driver, the simulator, test games, and the three commands that
  drive a browser window from outside — `click`, `press`, `screenshot`. Check and Build say
  so for a script that holds one, and nothing is built.
- The menu's helper in the page is `window.__gkcMenu`; a `gkc run` working in the same tab keeps
  its own (`window.__gkc`), so the two do not disturb each other.
- For other scripts on the page there is `window.__gkcBuilder`:
  `await __gkcBuilder.check(text)`, `await __gkcBuilder.build(text)`, `await __gkcBuilder.status()`.

`npm run test:extension` tries the menu in a real (headless) browser against the stand-in
editor: paste, Check, Build, Build again, mistakes, a JSON map, typing, and the button beside a
`+` built like Gimkit's. It was also tried on the real editor: Check and Build of
`examples/demo.gkc`, a new Trigger with block code and a Property built in half a second,
typing in the box left the editor alone, and the button measured the same height and position
as the page's `+`, eight pixels to its left.

## Environment variables

None of these is needed. They change where the SDK looks and how long it waits. Flags on the
command line (`--map`, `--host`, `--output`, `--ui`) do the same for one command.

| Variable | What it does | If not set |
|---|---|---|
| `GKC_OUTPUT_DIR` | The folder for reports and logs (`run-report.json`, `plan-report.json`, `build.log`, screenshots). | `build-output` in the project |
| `GKC_PROFILE_DIR` | The folder of the SDK's Chrome profile. It holds the Gimkit sign-in. | `browser-profile` in the project |
| `GKC_MAP` | The map to open, by its name on the dashboard (as `--map`). | the map that is open |
| `GKC_HOST_URL` | An editor address to use (as `--host`). Good for one editing session only. | none |
| `GKC_MODE` | `ui` makes the click driver the default. | the direct driver |
| `GKC_LOGIN_TIMEOUT_MS` | How long a command waits for you to sign in, in milliseconds. | 15 minutes |
| `GKC_EDITOR_TIMEOUT_MS` | How long a command waits for a map to be open and ready, in milliseconds. | 10 minutes |
| `GKC_CHROME_PATH` | Where Chrome's program file is, when Chrome is not installed in the usual place. | found by itself |
| `GKC_CDP_PORT`, `GKC_CDP_URL` | Use a Chrome you started yourself with `--remote-debugging-port=9222`: the port, or its full address. If nothing answers there, the SDK uses its own Chrome. | the SDK's own Chrome |
| `GKC_LAUNCHER` | `playwright` starts Chrome through Playwright instead. That Chrome closes when the command ends, and Google refuses sign-in in it. | the SDK's own Chrome |
| `GKC_HEADLESS` | `1` starts the SDK's Chrome without a visible window. You cannot sign in in a window you cannot see. | a normal window |
| `GKC_CREATIVE_URL` | The address of the Creative dashboard. | `https://www.gimkit.com/creative` |
| `GKC_ROLE_LEVEL` | The account level the offline checks and lists assume. An ordinary account has 50. A live run reads the real level from the editor. | 50 |
| `GKC_MIN_GAP_X`, `GKC_MIN_GAP_Y` | The distance between grid columns and rows when a script has no `layout` line, in window pixels. | 95 and 68 |
| `GKC_EMAIL`, `GKC_PASSWORD` | Only when **both** are set, and the Chrome window is signed out: the SDK types them into Gimkit's email sign-in. This is the only case in which the SDK types a password. | you sign in yourself |

About `GKC_EMAIL` and `GKC_PASSWORD`: you do not need them, and it is safer to leave them
unset. A password kept in a variable can be read by every program you start from that
terminal. Signing in once in the Chrome window does the same job, because the profile
remembers it.

For the click driver only:

| Variable | What it does | If not set |
|---|---|---|
| `GKC_PLACE_DELAY_MS` | The pause after the click that places a device. | 900 |
| `GKC_CLICK_TIMEOUT_MS` | How long one click may take. | 2500 |
| `GKC_TRY_EDIT_URL` | `1`: when the page is not in build mode, try the map's edit address. | off |
| `GKC_CFG_VERBOSE` | `1`: print the detail lines that otherwise only go to `configure.log`. | off |

## How results are checked

**Before anything is built**, the whole script is checked: every device type, option label
and value, wire connection and block program, the names, the positions, the order of the
lines, and Gimkit's limits. With an error nothing is built at all (`--force` builds anyway;
`--strict` also stops on warnings). `gkc run` and `gkc rehearse` make the same check with
the map in front of them, so they also find what only the map can tell: a grid position
that falls outside the map, a device that does not exist in this kind of map.

**While building (direct driver)**, every step is sent and then confirmed: the SDK waits
until the editor's own state shows the new device, option, wire or block code — for block
code, until Gimkit holds exactly the blocks that were sent.

- A step Gimkit does not confirm within 6 seconds is tried again (2 more times unless
  `--retries` says otherwise). A retry repeats exactly what was sent before, so nothing can
  end up on the map twice.
- A step Gimkit refuses fails with the reason, and is not repeated.
- When placing a device fails, the later lines for that device are skipped and reported as
  skipped, instead of being tried on something else.
- **Running a script a second time changes nothing.** A device that is there is kept; an
  option or a block code that is already right is not sent again. (One thing can differ:
  grid and window positions are counted from what the window shows. After the map view has
  moved, a `place` line with a name moves its device there, and a `place` line *without* a
  name places a second device, because nothing but the position says which device it
  means. The same goes for a `text "…" at …` line: it means the Text on that spot, and
  places one when the spot is empty. `at world …` positions never shift.)
- A `place` line does not put a second device on a spot: when a device of that type with
  another name already stands exactly there, the step fails and names it
  (`Trigger "Gate" is already at (100,120) — "Door" needs a position of its own …`).
- At the end the map is saved, if anything changed (not with `--no-save`).

**While building (click driver)**, a value that is already right when the device is first
opened is kept without typing. Otherwise the value is typed, the device is closed, opened
again and read back. If the device cannot be opened again the step fails — it is not counted
as done. Names and channels are compared exactly, capitals included. When a block code is
replaced, the new blocks are built first and the old ones taken away afterwards, so a build
that fails leaves the old code in place. (Only when old and new together would pass the
75-block limit do the old blocks have to go first; should the build then fail, the message
says that the block code is now empty.)

**Afterwards** there is a report:

| File (in `build-output`) | What it is |
|---|---|
| `run-report.json` | The last real run: every step with `ok`, its detail, how long it took (and, for a `read`, what it found); the failed steps; the warnings. |
| `plan-report.json` | The same for the last plan or rehearsal. |
| `build.log` | Every progress line of every command, with the time. |

The last line on the screen is the summary, for example `=== Run summary: 8/8 ok … ===`,
followed by one line for each step that failed.

## Troubleshooting

Messages you are likely to meet, and what to do.

**Getting started**

| The message | What to do |
|---|---|
| `Waiting for you to log in to Gimkit in the Chrome window …` | Sign in to Gimkit in the window the SDK opened. The command carries on by itself. |
| `Google blocked sign-in in this Chrome …` | Go back and choose Gimkit's “Continue with email”. |
| `No map is open: open the map to build in the Chrome window, or run with --map "<name>" (your maps: …)` | Click your map under My Maps in that window, or add `--map "<name>"` to the command. |
| `No map named "X" under My Maps — did you mean …?` | The name after `--map` must be the map's name on the dashboard. `gkc maps` lists them. |
| `Google Chrome was not found — install it or set GKC_CHROME_PATH …` | Install Google Chrome, or set `GKC_CHROME_PATH` to where it is. |
| `Chrome started but its DevTools port … never answered. A Chrome window using the profile … is probably already open …` | A Chrome window on the SDK's profile is open that the SDK cannot talk to. Close that window and run the command again. |
| `Timed out after … waiting for a Gimkit Creative map to be open and editable` | No map was opened in time. Open the map and run the command again. |
| `Unknown command: "Gate at r0c0"` after typing a command with `"` inside | Your terminal took the inner quotes away. Use double quotes around the whole command and single quotes inside: `gkc do "place trigger 'My Gate' at r0c0"`. |
| `Put the whole command in quotes, so it arrives as one piece:  gkc do "…"   (each quoted piece is one command)` | A command for `gkc do` was typed without quotes around it. Type it the way the message shows. |
| `gkc check takes one file, but 2 were given (…) — run it once for each` | Each command reads one file. Run the command once for each file. |

**Checking a script**

| The message | What to do |
|---|---|
| `Line 3: Cannot parse …` followed by `Nothing was changed — correct <file> and run the command again.` | The line is not written the way the command is written. The message shows the form; [docs/LANGUAGE.md](docs/LANGUAGE.md) has every form. |
| `Validation failed with N problem(s) — nothing was executed.` | The lines marked `✗` above it say what is wrong. Nothing was built. |
| `… is not a Gimkit Creative device — did you mean …?` | `gkc devices` lists the names. |
| `Trigger has no option "Cooldown" ("gkc device trigger" lists its options)` | Use the label as the editor shows it; `gkc device <type>` and [docs/DEVICES.md](docs/DEVICES.md) list them. |
| `Variable "score" is read before it is set … did you mean the property {score}?` | A property is written with braces: `{score}`. |
| `Program needs N blocks; Gimkit allows 75 per block code …` or `appending makes N blocks …` | Split the code over two Triggers: the first ends with `broadcast "next"`, the second receives `next`. |
| `world 40000,40000 is outside the map …` or `r99c99 is outside the map …` | The position is not on the map. Map positions go from 0 to 32000 on a default map; where a grid cell lands depends on what the editor window is showing. |
| `… was not placed by this script — assuming it already exists in the map` | A warning. Fine when the device is on the map already; otherwise place it, or add `at <position>`. |
| `"Gate" is only placed further down (line 5) — move this command below the line that places it` | A script is read from top to bottom: the line uses a device before the line that places it. Move it below that line. |
| `the colour option "Text Color" needs the direct driver …` | In click mode (`--ui`) a colour cannot be set. Run the script without `--ui`. |
| `… transmits "x" but nothing in this script receives it` | A warning. Check the spelling of the channel on both sides — capitals count. |
| `Gimkit does not let this account place … devices` | That device is kept for Gimkit's staff. |

**Building**

| The message | What to do |
|---|---|
| `No Trigger named "Gate" on the map — add "at <position>" to place it, or place it first` | The script uses a device that is not on the map. Place it earlier in the script. |
| `Trigger "Gate" is already at (…) — "Door" needs a position of its own (to use that spot, remove "Gate" first)` | The script gives a device a new name, but the device with the old name still stands on that spot. Write `remove "Gate"` above the `place` line, or choose another spot. |
| `…: the editor did not confirm it within 6000 ms — Gimkit said: …` | Gimkit did not accept the change; what it said follows. If nothing follows, run the command again — the connection may have been slow. |
| `The map is in "game" mode — end the game …` | A test game is running. End it: `gkc game end` (in a second terminal, if the command is waiting). |
| `Gimkit closed this editing session …` or `The map page lost its connection to Gimkit …` | Gimkit ends a session after a few hours. Run the command again with `--map "<name>"`, or open the map again in the window. |
| `not enough map memory (… used + … needed > …)` | The map is full. Block codes cost the most (500 each). |
| `Jump Crystal only exists in platformer maps (this map is topDown)` | That device does not exist in this kind of map. (The stand-in editor of a rehearsal is a top-down map.) |
| The devices landed somewhere unexpected | Grid and window positions are counted from what the editor window showed when the run began. Move the map view first, or use `at world …`. |
| Devices that were removed are back, or changes are gone | An abandoned editing session saved its old copy over yours. See [Saving and editing sessions](#saving-and-editing-sessions). |
| `FATAL: …` | The tool itself failed — no browser, a lost connection, a fault in the SDK. Everything else is a message about your script or command. |

**Test games**

| The message | What to do |
|---|---|
| `The player stands at (…), N away from the button … a press only counts within its Radius (100).` | Put the button where the player appears: `gkc do "place button 'Name' at world X,Y"` with the player's numbers from the message — or place a Spawn Pad next to the button. |
| `Cannot press anything: no game is running …` | `gkc game start` first. |
| `No Button named "X" on the map` | The name must be the button's name. `gkc status --all` lists the names in the map. |
| `Cannot start: the map is in "game" mode` | A game is already running. |

**The simulator**

| The message | What to do |
|---|---|
| `Nothing was asked to happen, so this is the map before the game starts …` | Add `--start`, `--press "Button"`, `--trigger "Trigger"` or `--fire channel`. |
| `… still waiting at 0 s: Trigger "X" acts after its 1 s Trigger Delay …` | Add `--seconds N` to let the time pass. |
| `X is not simulated …` | The simulator does not play that device. Try that part in a test game. |
| `channel "x" is received by nothing` | No device listens on that channel — often a difference in capitals. |
| `"Me" was not understood — a name with a space in it needs quotes: --press "Click Me"` | Put the name in quotes, as the message shows. |
| `the True/False property "open" cannot hold "banana" …` | `--set` gave a True/False property something that is neither yes nor no. Write `true` or `false`. |
| `… gkc run refuses this block code, so the built map will not have it; the simulator plays it as written` | The block code uses a block its device does not have. `gkc check` says which; move the code to a device that has the block. |
| `Stopped at 10,000 steps: …` | Messages kept setting each other off. Look for block code that broadcasts on a channel that leads back to itself. |

## Running the tests

```
npm test
```

runs every test — about 2,400 of them — without a browser and without touching Gimkit. It
takes one to three minutes. It is the same as `node test/run-tests.mjs`. To run a part:

```
node test/run-tests.mjs sim lang
node test/run-tests.mjs --grep wire
```

The first runs only `test/sim.test.mjs` and `test/lang.test.mjs`; the second runs only the
tests with “wire” in their name.

`docs/DEVICES.md` is written by a script from the SDK's tables. After `gkc catalog --refresh`
write it again with:

```
npm run docs:devices
```

## Where things are

| | |
|---|---|
| `examples/` | `hello.gkc`, `welcome.gkc` and `welcome.map.json` (the same map twice), `counter.map.json`, `xor-nn.gkc` (a small neural network built from Properties and Triggers) |
| [AI-GUIDE.md](AI-GUIDE.md) | everything in one file, for an AI assistant that is asked to write a map: rules, working scripts, the language, every device. Made by `npm run docs:ai` from `docs/ai/`, `docs/LANGUAGE.md` and the SDK's tables; its scripts are checked when it is made |
| `docs/` | [LANGUAGE.md](docs/LANGUAGE.md), [DEVICES.md](docs/DEVICES.md), [PROTOCOL.md](docs/PROTOCOL.md) |
| `src/cli.mjs`, `src/index.mjs` | the command line, and the entry point for JavaScript |
| `src/commands.mjs`, `src/blocks.mjs`, `src/blockjson.mjs`, `src/spec.mjs` | the command language, the block-code language and its compiler, the JSON format |
| `src/catalog.mjs`, `src/data/catalog.json` | Gimkit's tables of devices, options and blocks |
| `src/runner.mjs`, `src/direct/`, `src/actions.mjs`, `src/editor/` | the check and the run; the direct driver and the stand-in editor; the click driver |
| `src/simulate.mjs` | the simulator |
| `extension/`, `scripts/build-extension.mjs`, `scripts/test-extension.mjs` | the build menu for a browser extension: its logic, its menu, the stand-ins for Node's modules, the build and its browser test |
| `test/` | the tests |

## License

[MIT](LICENSE) — free to use, change and pass on. Not affiliated with Gimkit: the SDK works
through the regular Creative editor in your own signed-in browser, so Gimkit's terms of
service apply to whatever you build with it.
