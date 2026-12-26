# Building Gimkit Creative maps from a script — everything an AI needs

**Who this is for.** You are an AI assistant, and someone has asked you to make a Gimkit
Creative map (a small game) for them. They have the *gimkit-creative-sdk* browser extension:
in the Gimkit Creative editor it adds a `>_` button that opens a box. They paste a script
into the box, press **Check**, then **Build**, and the map is built for them.

**Your job** is to write that script, in the `.gkc` language described here. This file is
all you need: the rules first, then examples that work, then the complete language, then every
device with every setting. It is long on purpose. Read Part 1 before you write anything.

> This file is generated (`npm run docs:ai`) from the SDK's own tables and reference, which
> were checked against the real Gimkit editor. Where something here says a thing was
> *measured*, it was seen in a real game. Do not rely on what you remember about Gimkit from
> elsewhere: use the names and settings written in this file, exactly.

## Contents

- Part 1 — What to hand back, and the rules that prevent failed builds
- Part 2 — Scripts that work (copy their shape)
- Part 3 — The complete language reference
- Part 4 — Every device you can place: settings, wires, block code
- Part 5 — Names to copy: terrains, items, props, skins — and what cannot be placed

---

# Part 1 — The rules

## 1.1 What to hand back

1. **One script, in one code block.** Nothing but `.gkc` commands and `#` comments inside it.
2. Below it, two or three lines for the person: what the map does and how to try it
   (press ▶ in the editor to start a test game).
3. Tell them once: *paste it into the `>_` box, press Check, and if Check lists problems,
   paste them back to me.* The Check names the line of every mistake. When they paste a
   message back, change exactly what it says — the messages are precise.

Do **not** hand back JavaScript, JSON you invented, Gimkit "block" pictures, or steps to
click through. The script is the whole answer. (The SDK also reads maps written as JSON; that
form is not described in this file. Write the script form.)

## 1.2 How a Gimkit Creative map works (the model to think in)

- A map is a flat world. You put **devices** on it: a Button, a Trigger, a Text (a sign), a
  Property (a stored value), a Spawn Pad, a Zone, an Item Granter and so on. Part 4 lists all
  of them. There is nothing else: no scripts outside devices, no custom art.
- Devices talk to each other in two ways:
  - **Channels.** One device *transmits on* a channel (a name, like `door-open`), every device
    that *receives on* that channel reacts. This is the normal way. Channel names are plain
    text and **capital letters count** (`Go` and `go` are two channels).
  - **Wires.** A wire leads from one device's output to another device's input. At most one
    wire from one device to another. Use channels unless you have a reason.
- **Properties** hold the game's state (a score, a flag, a name). A Property is a device too.
  Its value lives for the whole game. Property names are exact: **capital letters count**.
- **Block code** is a small program attached to a device for one event ("when triggered",
  "when a message arrives on channel X"). It can read and write properties, send on
  channels and, on a Text, change the words shown. **Only some devices can hold block
  code.** A Button, a Property, a Zone and many others cannot: let them trigger a
  **Trigger**, and put the code on the Trigger.
- A player starts on a **Spawn Pad**. Put one in every map.

## 1.3 The rules, in the order mistakes are usually made

**Positions**

1. Give every device a position in map pixels: `at world x,y`. An empty map's player starts
   near **world 16000,16000**; build around that point (for example x from 15400 to 16600,
   y from 15400 to 16600). Bigger x is further right, bigger y is further down.
2. Keep devices **at least 100 pixels apart**. Two devices on the same spot is an error.
3. Do **not** use the grid positions (`r0c0`) or plain `x,y`: they depend on what the
   person's window happens to show. `at world …` always lands in the same place.
4. A device players must reach (a Button, a Zone) goes near the Spawn Pad. Devices that only
   compute (a Trigger, a Property) can sit out of the way; make them invisible with
   `Visible In-Game = No` where they have that setting (Part 4 says which do).

**Names**

5. Give every device a **name in double quotes** and use that name afterwards:
   `place trigger "Gate" at world 15800,16000`. Names must be unique (capital letters do
   **not** count for device names: `"Gate"` and `"gate"` are the same), at most 64 characters.
   **A property's name is a device name too**: `property score = 0 …` and a sign called
   `"Score"` collide. Call the sign `"Score Sign"`.
6. A script is read **top to bottom**. The line that places a device comes before every line
   that uses it. Declare a property before the block code that reads it.
7. **A second version is built on top of the first.** When the person comes back for a change,
   the map still holds what the earlier script built: a device the new script no longer
   names stays there and keeps working, and so does block code on a channel the new script
   no longer uses. So keep every name, kind and position you do not mean to change, and for
   each device of the earlier version that you renamed, dropped, or whose
   `blocks … on <channel>` now uses another channel, write `remove "Old Name"` at the top of
   the new script (removing a device that is not there is not a mistake) and place it again
   below. Or tell the person to build the new version on an empty map.

**Devices and their settings**

8. Use only device kinds from Part 4 and only the settings listed for that device, spelled as
   written there. `place <device kind> "Name" at world x,y { Setting = value; Setting = value }`.
   A setting marked *only when …* in Part 4 has an effect only while that other setting has
   that value: write both. The name of an item, a prop, a skin or a terrain comes from
   Part 5, spelled exactly (`Tree (Red)`, not `Tree`).
9. A setting's value is a number, `yes`/`no`, one of the choices listed, or text.
   **Text always goes in double quotes**: `Text = "Level # 1"`, `Button Message = "Press me"`.
   Without them a `#`, a `;` or a comma cuts the text short. A number must be inside the
   range shown. A setting with choices takes exactly one of the choices printed for it:
   `Max Health = 35` is refused when 35 is not in the list.
10. Some devices and settings are for Gimkit's own staff. Gimkit ignores them silently, so
    the SDK refuses them. Staff-only devices are listed in Part 5; staff-only settings are
    simply not printed in Part 4. Do not use either.
11. The four most used devices have short commands. Prefer them. Each of them needs
    `at world x,y` unless a `place` line above already placed the device:
    - `button "Name" transmits <channel> at world x,y` — the channel a press sends on
    - `trigger "Name" receives <channel> at world x,y` — the channel that sets the Trigger off
      (add `delay N` for N seconds, `hidden` to hide it; both go before `at`)
    - `place text "Name" at world x,y { Text = "words" }` — a sign with a name of its own,
      which block code needs (`text "words" at world x,y` is the short form: a sign named
      after its words)
    - `property name = value at world x,y` — a stored value; the value decides its type:
      `0` a Number, `"word"` a Text, `true` a True/False. **Whole numbers only.**

**Block code**

12. `blocks "Device" { … }` runs on the device's own event (for a Trigger: when it is
    triggered). `blocks "Sign" on <channel> { … }` runs when the channel fires — that form
    is for a Text, a Game Overlay, a Notification, a Popup and a few more (Part 4 says
    "block code runs … on a channel" for those).
13. **A Trigger has one block code and one channel.** Do not write `blocks "T" on other`
    for a Trigger that already receives a different channel. And two `blocks "T" { … }`
    commands for the same Trigger do not add up: **the second replaces the first** (the
    Check warns). Write all of it in one `blocks`, or continue in a second Trigger.
14. **At most 75 blocks in one block code**, and every piece counts: `set A = 1` is 2 blocks,
    `broadcast go` is 2, `property score = {score} + 1` is 6. Stay well under: about
    **10 short statements** per block code. Need more? Let the first Trigger `broadcast` a
    channel that a second Trigger receives, and continue there.
15. At most **6 block codes on one device**, and each block code costs 500 of the map's
    100,000 memory: a Trigger with block code costs 540, so a map holds about 180 of them
    at most, and fewer with anything else on it.
16. **There are no loops** (`while`, `for`, `repeat` do not exist) and no lists. To repeat
    something over time, let a Trigger with a `delay` send on the channel that triggers it
    (Part 2 has a clock built that way).
17. **Variables forget.** A variable (`set A = …`) lasts for one run of one block code. What
    must be remembered goes into a property (`property score = …`), read back as `{score}`.
18. `text = …` works **only on a Text or a Game Overlay**. To change a sign from a Trigger,
    `broadcast` a channel and give the sign `blocks "Sign" on <that channel> { text = … }`.
19. `+` adds numbers and joins text: `"Score: " + {score}`. Do not do arithmetic on text.
    Compare like with like. `and` / `or` need comparisons on both sides
    (`{a} > 0 and {b} > 0`). No chained comparisons (`0 < A < 5`).
20. Only the functions in Part 3 ("Functions") exist: `random(a, b)`, `round`, `floor`, `ceil`,
    `abs`, `sqrt`, the other number functions listed there, `text(x)`, `number(x)`, `len` and
    the text functions. There is no `max`, no `min`, no string formatting, no time of day.
    Operators: `+ - * / ^ %`, the comparisons, `and`, `or`, `not`. A few devices add blocks
    of their own (Part 4 lists them under "Its own blocks", with how to write each).
21. A text function (`len`, `charat`, …) needs text. On a property declared as a Number it
    works. On a number held in a **variable** it does not (measured: no answer, or the block
    code stops): write `len(text(N))`.
22. Do not use `append`. Write each block code whole.

**Channels and wires**

23. Every channel that is transmitted should be received somewhere, and the other way round.
    The Check warns about a channel with only one end; treat that warning as a mistake unless
    you meant it. (A channel whose name block code puts together — `broadcast "room-" + {n}` —
    is matched by the fixed part of its name: a Trigger that receives `room-1` fits it.)
    A setting that names a property (a leaderboard's `Score Property`, a Counter's
    `Property To Update`) needs that property declared, with the same capitals.
24. Prefer channels. If you wire, name both ends with the names Part 4 gives under "Wires out"
    and "Wires in": `wire "Open" "Button pressed" -> "Sign" "Show text"`. Only one wire from
    one device to another; a second input of the same device is reached through a Wire
    Repeater (Part 3, "wire").

**Size**

25. The map has **100,000 memory**. Rough costs: a Property 10, a Trigger 40, a Button 50, a
    Text 60, a block code 500, a wire 10, a floor tile 2, a wall tile 3. The Check prints the
    total. At most 128 Properties; Part 4 gives the most of each device kind. Above 80,000
    memory, or with more than 102 Properties, the Check adds a remark that the map is
    getting full: that one is a notice, not a mistake.
26. A sign shows at most 256 characters; a channel name is at most 100 characters.

**Terrain**

27. `terrain "Name" x1,y1 to x2,y2` paints a rectangle of floor, in **tile numbers**, not
    pixels: one tile is 64 pixels, so world 16000 is tile 250. Use a terrain name from
    Part 5, spelled exactly. At most 4,000 tiles in one command; walls (Part 3, "terrain")
    at most 2,500 in a map. Terrain is decoration and walls; a map works without any.

**Leave these alone**

28. Do not write `layout`, `click`, `press`, `screenshot`, `prepare`, `wait`, `note` or
    `read`. They are for people driving the editor by hand; a map script does not need them,
    and `click`, `press` and `screenshot` do not work in the extension at all (its Check
    refuses a script that holds one).

## 1.4 What cannot be done — say so instead of inventing

Tell the person plainly when they ask for one of these; do not fake it with made-up
commands.

- **Anything that is not a device in Part 4.** No custom images or sounds, no new kinds of
  item or weapon, no drawing on the map, no custom player models.
- **Loops, lists, and long programs.** No loop blocks; 75 blocks per block code. Long logic
  has to be split over several Triggers.
- **Remembering between games.** Properties start again at their first value every game.
- **Reading the map or the game from a script.** A script builds; it does not look. It cannot
  ask where a player is standing except through devices that detect that (a Zone, a Trigger
  a player walks into, or the Player Coordinates device, which gives x and y to block code).
- **Staff-only devices and settings** (Part 5): an ordinary account cannot place them.
- **Platformer devices and Season Ticket devices** (both marked in Part 4). The first exist
  only in a platformer map, not in the ordinary top-down one a script is usually built on;
  the second need a paid Gimkit account, which the SDK cannot check. Ask the person before
  using either.
- **Publishing, inviting players, changing who may edit.** The SDK never does these.
- **More than the limits** in rule 25, whatever the person asks.
- **Testing.** Nobody has played your script when you hand it over. Say what you expect, and
  ask the person to press Check, Build, then ▶ and tell you what happened.

## 1.5 Before you hand it over — read your script once more for these

- [ ] Every device has a quoted name, a kind from Part 4, and `at world x,y`.
- [ ] There is a Spawn Pad, near the things a player must touch.
- [ ] No two devices closer than 100 pixels.
- [ ] Every setting name is copied from that device's entry in Part 4, every choice is one printed there, and every text is in double quotes.
- [ ] Every item, prop, skin and terrain name is copied from Part 5.
- [ ] No sign, Button or Trigger has the name of a property.
- [ ] Every channel has a sender and a receiver, spelled the same, same capitals.
- [ ] Every `{property}` in block code is declared by a `property` line above it, same capitals.
- [ ] Block code is only on devices that can hold it; `text =` only on a Text or Game Overlay.
- [ ] No block code is long (about 10 statements at most); no loops; no `append`.
- [ ] If this is a changed version of an earlier script: a `remove "…"` line at the top for every device that was renamed or dropped (or the person builds on an empty map).
- [ ] Nothing in the script was invented: every command is in Part 3.

---

# Part 2 — Scripts that work

Each script below is complete: pasted into the box on an empty map it passes the Check with
no errors and no warnings, and builds. (They are checked every time this file is made.) Copy
their shape — the order of lines, how names and channels are used, how little is in each
block code.

## 2.1 A button that counts its presses on a sign

The smallest map with everything in it: a place to start, something to press, a stored
value, block code that changes it, and a sign that shows it.

```gkc
# Where the player starts.
place spawn pad "Start" at world 16000,16000

# Something to press. It sends on the channel "pressed".
place button "Press Me" at world 16000,16100 { Button Message = "Press me"; Interaction Radius = 150 }
button "Press Me" transmits pressed

# The stored value. 0 makes it a Number.
property presses = 0 at world 16250,16200

# A Button cannot hold block code, so a hidden Trigger does the work.
place trigger "Adder" at world 15750,16200 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Adder" receives pressed
blocks "Adder" {
  property presses = {presses} + 1
  broadcast show-count
}

# The sign. Only a Text (or a Game Overlay) can do "text = …".
place text "Counter Sign" at world 16000,15860 { Text = "Press the button!"; Text Size = 40 }
blocks "Counter Sign" on show-count {
  text = "Presses: " + {presses}
}
```

Why it is built this way:
- The Button only sends on a channel. The Trigger receives it and runs the code.
- The Trigger changes the property, then sends on a second channel, `show-count`.
- The sign listens on `show-count` and writes the new number. A sign is changed by its **own**
  block code.

## 2.2 A clock: doing something every second, without a loop

There are no loops. A Trigger with a delay that sends on the channel that triggers it keeps
going by itself.

```gkc
place spawn pad "Start" at world 16000,16000

# A Lifecycle sends once, when the game starts (measured with one player).
place lifecycle "Game Start" at world 15700,15800 { Event = Game Start; When event occurs, transmit on = tick }

property seconds = 0 at world 15800,15800

# Triggered by "tick", waits 1 second, adds one, and sends "tick" again.
place trigger "Tick" at world 15900,15800 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Tick" receives tick delay 1
blocks "Tick" {
  property seconds = {seconds} + 1
  broadcast tick
  broadcast show-clock
}

place text "Clock" at world 16000,15860 { Text = "0 s"; Text Size = 40 }
blocks "Clock" on show-clock {
  text = {seconds} + " s"
}
```

## 2.3 A goal: count up, and end the game at 5

An `if` in block code, a second sign, and the End Game device.

```gkc
place spawn pad "Start" at world 16000,16000

place button "Collect" at world 16000,16100 { Button Message = "Collect a point"; Interaction Radius = 150 }
button "Collect" transmits point

property score = 0 at world 16250,16200

place trigger "Scorer" at world 15750,16200 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Scorer" receives point
blocks "Scorer" {
  property score = {score} + 1
  broadcast show-score
  if {score} >= 5 then broadcast game-over
}

place text "Score Sign" at world 16000,15860 { Text = "Score: 0"; Text Size = 40 }
blocks "Score Sign" on show-score {
  text = "Score: " + {score}
}

# The End Game device ends the game when its channel fires.
place end game "Finish" at world 16250,15800 { End the game when receiving on = game-over }
```

## 2.4 A zone: something happens when a player walks in

A Zone has no block code. It sends on a channel when a player enters; a Trigger does the rest.

```gkc
place spawn pad "Start" at world 16000,16000

place zone "Secret Room" at world 16400,16000 { When player enters zone, transmit on = entered; When player leaves zone, transmit on = left }

property visits = 0 at world 16250,16300

place trigger "Greeter" at world 15750,16300 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Greeter" receives entered
blocks "Greeter" {
  property visits = {visits} + 1
  broadcast show-visits
}

place text "Room Sign" at world 16400,15800 { Text = "Nobody has been in here"; Text Size = 30 }
blocks "Room Sign" on show-visits {
  text = "Visits: " + {visits}
}
blocks "Room Sign" on left {
  text = "Come back soon"
}
```

## 2.5 More than fits in one block code: pass it on

75 blocks is about ten short statements. Longer logic is split: the first Trigger does its
part and sends on a channel that the second Trigger receives.

```gkc
place spawn pad "Start" at world 16000,16000

place button "Roll" at world 16000,16100 { Button Message = "Roll the dice" }
button "Roll" transmits roll

property die = 0 at world 16250,16200
property total = 0 at world 16350,16200
property best = 0 at world 16450,16200

# Step 1: roll, add up, pass on.
place trigger "Roller" at world 15750,16200 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Roller" receives roll
blocks "Roller" {
  property die = random(1, 6)
  property total = {total} + {die}
  broadcast judge
}

# Step 2: a second Trigger carries on with the values step 1 stored in properties.
place trigger "Judge" at world 15650,16200 { Trigger By Player Collision = No; Visible In-Game = No }
trigger "Judge" receives judge
blocks "Judge" {
  if {die} > {best} then property best = {die}
  broadcast show-dice
}

place text "Dice Sign" at world 16000,15860 { Text = "Roll!"; Text Size = 30 }
blocks "Dice Sign" on show-dice {
  text = "Rolled " + {die} + " - total " + {total} + " - best " + {best}
}
```

Variables do not survive from one block code to the next: what step 2 needs, step 1 stores in
properties.

---

# Part 3 — The complete language reference

This is the SDK's own reference for the `.gkc` language, whole. Where it says DEVICES.md, Part 4 of this file has the same facts. Where it shows `gkc …` commands typed in a terminal, the person using the extension does the same with the Check and Build buttons; where it says `gkc devices`, `gkc device <name>`, `gkc props <words>` or `gkc catalog terrains` lists something, that list is in Part 4 or Part 5 of this file. JSON maps are mentioned in places; they are not described here.

A `.gkc` file is a plain text file that describes a Gimkit Creative map. Each line is one
command: it places a device, sets it up, connects it to another device, or writes its block
code. This page lists every command, and then the language for block code that goes inside a
`blocks` command.

- New here? Start with the README.
- Every device and every one of its options is in DEVICES.md (Part 4 of this file).

Everything on this page can be tried without touching Gimkit. (`gkc` is short for
`node src/cli.mjs`, typed in the project folder.)

```
gkc check my.gkc                      is it written correctly?
gkc rehearse my.gkc                   build it in an offline stand-in editor
gkc simulate my.gkc --press "Go"      play it offline
gkc blocks "set A = {score} + 1"      try a piece of block code
```

## Contents

1. [A complete small script](#a-complete-small-script)
2. [How a script is read](#how-a-script-is-read) — names, positions, comments, values
3. [The commands](#the-commands) —
   [layout](#layout), [place](#place), [property](#property), [button](#button),
   [trigger](#trigger), [text](#text), [option and options](#option-and-options),
   [map options](#map-options), [wire and unwire](#wire-and-unwire), [remove](#remove),
   [read](#read), [blocks](#blocks), [terrain](#terrain), [wait](#wait), [note](#note),
   [prepare, click, press, screenshot](#prepare-click-press-screenshot),
   [other spellings](#other-spellings)
4. [What the check says about a whole script](#what-the-check-says-about-a-whole-script)
5. [The block-code language](#the-block-code-language)

## A complete small script

A button that counts, and a sign that shows the count:

```gkc
# A button that counts, and a sign that shows the count.
layout origin 100,120 gap 110,80

property clicks = 0 at r0c0
button "Click Me" transmits clicked message "Click me" at r0c1
trigger "Count" receives clicked hidden at r0c2
text "Clicks: 0" size 32 at r1c0
wire "Count" "Triggered" -> "Clicks: 0" "Run wire pulse block"

blocks "Count" {
  property clicks = {clicks} + 1
}
blocks "Clicks: 0" when "On wire pulse" {
  text = "Clicks: " + {clicks}
}
```

Read it line by line:

- `layout` sets up a grid, so that the lines after it can say `r0c1` (row 0, column 1)
  instead of counting pixels.
- `property`, `button`, `trigger` and `text` each place one device and set it up.
- The Button sends on the channel `clicked` when a player presses it. The Trigger listens on
  that channel.
- `wire` connects the Trigger to the Text: each time the Trigger has been triggered and has
  run its block code, the wire makes the Text run its own.
- The two `blocks` commands write that block code: the Trigger adds 1 to the property
  `clicks`, the Text then shows it.

## How a script is read

- **One command per line.** A `{ … }` body may go over several lines; the command ends at
  the closing `}`.
- **Top to bottom.** A device has to be on the map before a line can set it up, wire it or
  give it block code. A line that stands above the line that places its device is an error;
  the check names the line to move it under
  (`"Gate" is only placed further down (line 5) — move this command below the line that places it`).
- **Checked as a whole first.** `gkc check` reads the whole file and lists every problem with
  its line number. `gkc run` and `gkc rehearse` do the same check first, and build nothing
  when it finds an error.
- **Command words can be written in capitals or not** (`place`, `Place`, `PLACE`).
- **A plain text file.** Save the script as ordinary text (UTF-8). A file that Windows
  PowerShell wrote with `>` (UTF-16) is read as well.

### Names

- A name is what *you* call one device: `"Forward Pass"`. Later lines find the device by it.
- A name made only of letters, digits and the signs `_ - . =` needs no quotes: `input1`,
  `weight1-1`. Every other name goes in quotes — double (`"My Gate"`) or single
  (`'My Gate'`). A name with a space in it **must** be quoted.
- A name can have up to 64 characters (Gimkit's limit). A channel name can have up to 100,
  and a Text can show up to 256 characters. The check refuses anything longer, with both
  numbers: `Text option "Text": 298 characters, the limit is 256`.
- Two devices cannot share a name (one exception, under [text](#text): the same words
  written at two positions). For device names capital letters make no difference:
  `"Gate"` and `"gate"` are the same name.
- **Property names and channel names are different: there capital letters count.** `score`
  and `Score` are two properties; a Button that transmits `GO` does not reach a Trigger that
  receives `go`. The check tells you when two spellings differ only by capitals.
- A Text made with the `text` command is named after the words it shows.

### Positions

A position is written after the word `at`. It is always **the last thing on its line**
(only a `{ … }` body may follow it).

| You write | It means |
|---|---|
| `at r2c1` | A cell of the grid: row 2, column 1. Rows and columns count from 0. The grid is set by [`layout`](#layout). |
| `at 400,300` | A point of the editor window: 400 pixels from its left edge, 300 from its top. |
| `at world 16000,16000` | A point of the map itself, in map pixels. One terrain tile is 64 map pixels; a default map is 500 × 500 tiles, so its middle is 16000,16000. |
| `at "Gate"` | The spot where the device called Gate was placed by this script. |
| *(nothing)* | The device is found by its name. |

Grid cells and window points depend on **what the editor window is showing when the run
starts**: `r0c0` is a point near the top left of the window, wherever on the map that
happens to be. So before a run, move the map view to the empty area where the devices should
go — or use `at world …`, which is the same place whatever the window shows. (A rehearsal
uses a stand-in editor whose view is fixed.)

**A position has to be on the map.** A default map is 32000 map pixels wide and high.
`at world 40000,40000` is refused by the check:
`world 40000,40000 is outside the map — map positions go from 0 to 32000 across and 0 to 32000 down`.
Whether a grid cell or a window point is on the map depends on the map view, so `gkc check`
cannot tell; `gkc run` and `gkc rehearse` look before they build anything and say
`r99c99 is outside the map — with the map view as it is now that spot is beyond the map's edge`.

**Running a script again.** A device with a name is found by that name, so nothing is
doubled: `place` keeps the device (and moves it to where the script's position points now),
and the other commands set it up where it stands. A `place` line without a name, and a
`text "…" at …` line, go by position alone: when the window shows another part of the map
than last time, they place a *second* device. For such a line use `at world …`, or give the device
a name (`place item granter "Granter" at r0c0`).

`at world …` works with the default driver only (not with `--ui`).

### Comments

```gkc
# A comment on a line of its own.
// This is a comment too.
text "Hello" color #ff0000 at r0c0   # a comment after a command
```

- A comment starts with `#` followed by a space, or with `//`.
- `#ff0000` is a colour, not a comment: there is no space after the `#`.
- Inside a `blocks { … }` body every `#` that follows a space starts a comment. Write a
  colour there in quotes: `"#ff0000"`.

### Values

- **Numbers** are written with digits: `5`, `-80`, `1.5`. Not `1e5` and not `1,000`.
- **Yes or no** can be written `yes` / `no`, `true` / `false` or `on` / `off`.
- **Text** goes in quotes when it has spaces or signs in it: `"Visit again"`. An option that
  holds text keeps the words exactly as you wrote them (`No` stays the word “No”, `007`
  stays “007”).
- **Quote marks inside words are just letters.** An apostrophe in or after a word never starts
  a quoted text: `Text = Don't touch`, `Event = Player's Health Changes` and
  `text 5' 10" at r0c0` mean what they say. Quotes are only taken off when they stand
  around the whole value: `"He said "hi""` is the text `He said "hi"`.
- **A line break in a text:** in a `{ … }` body, a value in double quotes may go on over
  several lines — `Text = "Line one` on one line and `Line two"` on the next is a text
  of two lines. Nothing inside such a text is a comment or a brace (`"Tip # 1` keeps its
  `# 1`). The text ends at the first `"` that is the last thing on its line (or before a `;`
  or a comment); a pair of quote marks inside a line belongs to the text:
  `"Line one` / `She said "hi""` is `Line one` and `She said "hi"`. Two limits keep a
  forgotten quote from swallowing the lines after it: a value that already has its closing
  mark on its first line (`Header Text = "Mini" golf`) only goes on in the next line when
  that line is not itself an option (`Label = value`), and a text does not go on past a line that
  ends with `}` (its first line, or a later one whose `}` has no `{` before it on the line).
  A value in a body that opens with `"` and never closes it is reported on its own line
  (`the quote that opens the value is never closed`). Single quotes do not go over lines.
- **Colours** are `#rrggbb` (`#ff0000`) or one of the names black, white, red, green, blue,
  yellow, orange, purple, pink, gray, cyan, magenta, brown.
- **`none`** empties an option that may be empty (for example a Trigger's Max Triggers).

## The commands

### layout

```
layout origin X,Y
layout gap X,Y
layout origin X,Y gap X,Y
layout fit ROWSxCOLUMNS
```

Sets the grid that `r#c#` positions use. `origin` is the window point of `r0c0`; `gap` is
the distance from one column to the next and from one row to the next, in window pixels.
Without a `layout` line the origin is 100,120 and the gap is 95,68. `layout fit 10x3` works
the origin and the gap out by itself, so that a grid of 10 rows and 3 columns fits the part
of the window where the map can be clicked. A script may have several `layout` lines; each
one counts for the lines after it.

```gkc
layout origin 100,120 gap 110,80
place trigger "First" at r0c0
place trigger "Below" at r1c0 { Trigger Delay = 1 }
trigger "First" receives start
trigger "Below" receives start transmits start
```

Mistakes it reports:

- `layout banana` → `did not understand "banana"; use "layout origin X,Y gap X,Y" or "layout fit ROWSxCOLS"`
- `layout origin 100,120 fit 3x3` → `"fit" works out the origin and gap itself; use it on its own`
- `layout gap 0,5` → `gaps must be at least 1`

### place

```
place <device type> "Name" at <position>
place <device type> at <position>
place <device type> "Name" at <position> { Label = value; Label = value }
place <device type> "Name" at <position> {
  Label = value
  Label = value
}
```

Puts a device on the map.

- **The device type** is any device from `gkc devices` (they are all in
  DEVICES.md (Part 4 of this file)). Capitals and spaces do not matter: `item granter`,
  `Item Granter` and `itemgranter` are the same. A few short names work too, for example
  `overlay` (Game Overlay), `sign` (Text) and `spawn` (Spawn Pad). The type may also be put
  in quotes: `place "Damage Boost" "DB" at r4c4`.
- **The name** is yours to choose. A device placed without a name can only be found by its
  position afterwards, so give every device you want to use again a name.
- **The `{ … }` body** sets options while placing. Each entry is `Label = value`, with the
  label the editor shows (the tables in DEVICES.md (Part 4 of this file) list them). Put one entry
  on a line, or separate entries with `;`. A comma does not separate entries.
- **Running the script again** does not place a second device: a device of that type with
  that name is kept (and moved to the position the script gives, if it stands somewhere
  else), and the options in the body are set again.
- **A new name in the script does not rename the device on the map.** A device of that type
  without a name on that spot is given the name. One that has another name stays, and the
  run stops at the `place` line:
  `Trigger "Gate" is already at (100,120) — "Door" needs a position of its own (to use that spot, remove "Gate" first)`.
  Write `remove "Gate"` above the `place` line, or choose another spot.
- A Property placed this way takes its name as its property name.
- A Prop must be told which prop it shows: `{ Prop = <name> }`. `gkc props <words>` searches
  the names.

```gkc
place lifecycle "Game start" at r0c0 {
  Event = Game Start
  When event occurs, transmit on = game-started
}
place trigger "Gate" at r0c1 { Trigger Delay = 2; Max Triggers = 3 }
place item granter at r0c2
trigger "Gate" receives game-started
```

Mistakes it reports:

- `place trigger Forward Pass at r0c0` → `a device name with spaces must be quoted, e.g. place trigger "Forward Pass" at r0c0`
- `place trigger "T" r0c0` → `missing "at" before the position r0c0: write place trigger "T" at r0c0`
- `place trigger "T"` → `no position — add "at r#c#" / "at x,y", or place a device with that name first`
- `place lazer "L" at r0c0` → `"Lazer" is not a Gimkit Creative device — did you mean "Laser Beam", "Laser Beam Manager"?`
- `place trigger "T" at r0c0 { Cooldown = 2 }` → `Trigger has no option "Cooldown" ("gkc device trigger" lists its options)`
- `place trigger "T" at r0c0 { Trigger Delay = 500 }` → `Trigger option "Trigger Delay": 500 is above the maximum 120`
- `place trigger "T" at r0c0 { Trigger Delay = 2, Max Triggers = 3 }` → `it looks like two options on one line. Separate them with ";" or put each on its own line`
- `place trigger "T" at r0c0 { Trigger Delay = 2; Delay = 5 }` → `"Trigger Delay" and "Delay" both set the Trigger option "Trigger Delay" — keep one`
- `place trigger "T" at world 40000,40000` → `world 40000,40000 is outside the map — map positions go from 0 to 32000 across and 0 to 32000 down`
- `place trigger "A" at r0c0 extra` → `did not understand "extra" after the position r0c0. The position is written last`
- `place chest "C" at r0c0` → `Gimkit does not let this account place Chest devices`
- `place prop "Tree" at r0c0` → `a Prop needs to know which prop — add { Prop = <prop name> }`

Two devices with one name, or two devices on one spot:

```gkc fails
place trigger "T" at r0c0
place trigger "T" at r0c1
place button "B" at r0c0
```

```text
[line 2] duplicate device name "T" — the Trigger "T" on line 1 already has it; later commands by name would hit the wrong device
[line 3] place Button "B" at (100,120): another device ("T") is already placed at (100,120)
```

### property

```
property <name> = <value>
property <name> = <value> type Number|Text|True/False
property <name> = <value> scope global|player|team
property <name> = <value> … at <position>
```

Sets up a Property device: the place where a map keeps a number, a text or a true/false
value. Block code reads it as `{name}` and writes it with `property name = …`.

- **The value** is what the property starts as: a whole number (`0`, `-80`), text in quotes
  (`"hello"`), or `true` / `false`. The type follows from the value; `type` is only needed
  to say it out loud, and must agree with the value.
- **Gimkit keeps whole numbers only.** For 0.82, store 82 and divide by 100 in block code.
- **`scope`** says who shares the value: `global` (everyone; this is what you get without
  the word), `player` (each player has their own) or `team`.
- **With `at <position>`** the Property is placed there when it is not on the map yet.
  Without it, the Property with that name must already be on the map (placed by an earlier
  `place property <name> at …` line, or by hand).
- A map can hold 128 Property devices.

```gkc
property score = 0 at r0c0
property title = "Welcome" at r0c1
property finished = false at r0c2
property lives = 3 scope player at r0c3
property "team total" = 0 type Number scope team at r0c4
```

Mistakes it reports:

- `property w = 0.82 at r0c0` → `Property default 0.82 is not an integer`
- `property w = {a} + 1 at r0c0` → `the default must be a literal (number, "text", true/false). To compute a value at runtime use blocks`
- `property w = 5 type Text at r0c0` → `Property default 5 is Number but type Text was requested`
- `property w = 5 type Decimal at r0c0` → `Unknown property type "Decimal"`
- `property w = 5 scope everyone at r0c0` → `Unknown property scope "everyone"`
- `property my score = 5 at r0c0` → `a property name with spaces must be quoted: property "my score" = ...`
- `property w = 1e5 at r0c0` → `a number is written out in full: write 100000, not 1e5`

Two property names that differ only by capitals:

```gkc fails
property score = 5 at r0c0
property Score = 6 at r0c1
```

```text
property "score" and "Score" differ only by case — Gimkit names are case-sensitive, pick one spelling
```

### button

```
button "Name" transmits <channel>
button "Name" transmits <channel> message "words on the button" hidden|visible at <position>
```

Sets up a Button: when a player presses it, it sends on the channel. `message` is what the
button says (Button Message); `hidden` and `visible` set Visible In-Game. With
`at <position>` the Button is placed there when it is not on the map yet. Every other option
of a Button is set with [`option`](#option-and-options).

```gkc
button "Start" transmits start-game message "Start the game" at r0c0
trigger "Starter" receives start-game at r0c1
```

Mistakes it reports:

- `button "Run" at r0c0` → `expected: button "Name" transmits <channel> [message "..."] [at <pos>]`
- `button "Run" transmits go at r0c0 message "x"` → `The position is written last: put "message "x"" before "at r0c0"`
- `button "Run" transmits go size 3 at r0c0` → `Unknown button option "size"`
- `button "Run" transmits go visible hidden at r0c0` → `"visible" and "hidden" are both given`

### trigger

```
trigger "Name" receives <channel>
trigger "Name" receives <channel> hidden|visible delay N max N transmits <channel> at <position>
```

Sets up a Trigger: the device that runs block code. It is triggered when something sends on
the channel it receives.

| Word | Sets the option | Meaning |
|---|---|---|
| `receives <channel>` | Trigger when receiving on | the channel that triggers it |
| `hidden` (or `invisible`), `visible` | Visible In-Game | whether players see it |
| `delay N` | Trigger Delay | seconds it waits before it acts (0 to 120; `1.5` is fine) |
| `max N` | Max Triggers | how many times it can be triggered (1 to 100) |
| `transmits <channel>` | When triggered, transmit on | a channel it sends on when it is triggered |

With `at <position>` the Trigger is placed there when it is not on the map yet. A Trigger
with no channel at all is placed with `place trigger "Name" at <position>`.

When a Trigger is triggered in a game it first waits its delay, then sends on its
“transmits” channel, then runs its own block code, then pulses its wire.

```gkc
button "Open" transmits open at r0c0
trigger "Gate" receives open hidden delay 2 max 1 transmits opened at r0c1
trigger "After" receives opened at r0c2
```

Mistakes it reports:

- `trigger "Gate" at r0c0` → `expected: trigger "Name" receives <channel> [hidden] [delay N] [max N] [at <pos>]`
- `trigger "Gate" receives go delay abc at r0c0` → `Option "delay" needs a number`
- `trigger "Gate" receives go delay 500 at r0c0` → `Trigger option "Trigger Delay": 500 is above the maximum 120`
- `trigger "Gate" receives go max 0 at r0c0` → `Trigger option "Max Triggers": 0 is below the minimum 1`
- `trigger "T" at r0c1 receives go` → `did not understand "receives go" after the position r0c1`

### text

```
text "words to show"
text "words to show" size N color <colour> at <position>
```

Sets what a Text device shows. `size` is the Text Size (6 to 144), `color` the Text Color.

- With `at <position>`: the Text at that spot gets these words. (When a script writes two
  `text` lines for one spot, the check remarks that the Text there "now shows these words":
  a second sign needs a position of its own.) When no Text stands there,
  one is placed — also when another Text somewhere else shows the same words or has them as
  its name. So the same words at two positions are two Texts. A later command by that name
  (`blocks "Hello" …`, `option "Hello" …`, `wire … -> "Hello"`) means the first of them, also
  when it gives a position: those commands find a device by its name. Only `text … at`,
  `read at` and `remove at` reach the second one by where it is. A second sign that needs
  block code or options of its own gets a name of its own:
  `place text "Second" at r1c0 { Text = Hello }`, then `blocks "Second" …`.
- To run a script again after the map view has moved without getting a second sign, give
  the position as `at world …`, or place the Text with a name
  (`place text "Title" at … { Text = Welcome }`) and leave the position out afterwards.
- Without a position: the Text is found by its name, or by the words it shows now.
- The words can be up to 256 characters long.
- The Text is named after its words, so `blocks "Hello" …` and `wire … -> "Hello"` find it.
- To give a Text a name that is not its words, place it:
  `place text "Sign" at r0c0 { Text = Hello there }`.

```gkc
text "Welcome!" size 48 color #ff0000 at r0c0
text "Find the three keys" color blue at r1c0
place text "Sign" at r2c0 { Text = Hello there; Text Size = 40 }
```

Mistakes it reports:

- `text at r0c0` → `missing content: write the words to show in quotes, like text "Hello" at r0c0`
- `text Meet at noon` → `cannot tell whether "at noon" belongs to the words to show or is a position. Put the words in quotes: text "Meet at noon"`
- `text "Hi" size big at r0c0` → `Option "size" needs a number`
- `text "Hi" size 500 at r0c0` → `Text option "Text Size": 500 is above the maximum 144`
- `text "Hi" color notacolor at r0c0` → `"notacolor" is not a color — use #rrggbb or a name`
- `text "Hi" font Roboto at r0c0` → `Unknown text option "font"`

### option and options

```
option "Device" "Label" = value
options "Device" { Label = value; Label = value }
options "Device" {
  Label = value
  Label = value
}
```

Sets any option of any device that is on the map, by the label the editor shows.
DEVICES.md (Part 4 of this file) lists every label of every device with what may be written for it;
`gkc device <type>` prints the same list.

- In `option`, the label is in quotes. In an `options { … }` body it needs no quotes.
- Capitals and spaces in a label do not matter. A label may be shortened while it still
  means one option only: `"Delay"` is enough for a Trigger's “Trigger Delay”, but `"Active"`
  is not, because a Trigger has “Active On Game Start” and “Active Scope”.
- For an option with a list of choices, write the choice as the editor shows it:
  `"Allowed Team" = "Team 2"`.

```gkc
place trigger "Gate" at r0c0
option "Gate" "Trigger Delay" = 2
options "Gate" { Max Triggers = 1; Visible In-Game = No }
options "Gate" {
  Trigger when receiving on = open
  When triggered, transmit on = opened
  Active On Game Start = Yes
}
button "Open" transmits open at r0c1
trigger "After" receives opened at r0c2
```

Mistakes it reports:

- `option "Gate" Trigger Delay = 2` → `expected: option "Device Name" "Sidebar Label" = value [at <pos>]`
- `options "Gate" { }` → `options "Gate" sets nothing`
- `options "Gate" { Trigger Delay = 2; Trigger Delay = 3 }` → `Option "Trigger Delay" is set twice`
- `options "Gate" { Trigger Delay = 2; trigger delay = 3 }` → `"trigger delay" is the same option — keep one`

An option counts as set twice however it is spelled the second time: with other capitals,
or — for a device the script placed — with a shortened label
(`"Trigger Delay" and "Delay" both set the Trigger option "Trigger Delay" — keep one`).

And, for a Trigger called Gate that the script has placed:

```gkc fails
place trigger "Gate" at r0c0
option "Gate" "Visible In-Game" = Maybe
option "Gate" "Active" = No
option "Gate" "Allowed Mode Type" = "Live Game"
```

```text
Trigger option "Visible In-Game": "Maybe" is not one of its choices (choices: Yes, No)
"Active" matches several Trigger options: "Active On Game Start", "Active Scope" — use the full label
Trigger option "Allowed Mode Type" can only be changed by Gimkit's own staff
```

### map options

```
option map "Label" = value
options map { Label = value; Label = value }
```

The map's own options (the game clock, teams, health …) are set like a device's, with the
word `map` in place of a device name. They are listed under
Map Options in DEVICES.md (Part 4 of this file). This needs the default driver.

```gkc
option map "Game Clock" = "Count Up"
options map { Teams = Cooperative; Allow Solo Play = Yes }
```

### wire and unwire

```
wire "From" -> "To"
wire "From" "output name" -> "To" "input name"
unwire "From" -> "To"
unwire "From" "output name" -> "To" "input name"
```

A wire connects something one device does (an output) to something another device can be
made to do (an input). The names of a device's outputs and inputs are in its section of
DEVICES.md (Part 4 of this file) (“Wires out”, “Wires in”) and in `gkc device <type>`.

- A side that is not named uses the device's first connection. When the device has more than
  one, the check tells you which one it took.
- **Gimkit keeps one wire from one device to another.** A second wire from the same device
  to the same device replaces the first. To reach two inputs of a device, go through a Wire
  Repeater (below), or use a channel.
- `unwire` removes the wire between the two devices. When it names connections, it only
  removes a wire that has exactly those.
- A wire costs 10 map memory.
- Wires need the default driver (not `--ui`).

```gkc
button "Visit again" transmits visited at r0c0
trigger "Count visit" receives start at r0c1
text "Visits: 0" at r0c2
place lifecycle "Game start" at r0c3 { When event occurs, transmit on = start }
wire "Visit again" "Button pressed" -> "Count visit" "Trigger"
wire "Count visit" "Triggered" -> "Visits: 0" "Run wire pulse block"
trigger "Listener" receives visited at r1c0
```

**Wire Repeaters.** A Wire Repeater is a device that does nothing but pass a wire's pulse
on. It is the one device a wire touches *without* a connection name: a wire simply starts
or ends at it.

```
wire "Button" -> "Repeater"
wire "Repeater" -> "Sign" "Run wire pulse block"
wire "Repeater" -> "Other Repeater"
```

- On the repeater's side nothing is named; naming a connection there is an error. The other
  device's side is written as always.
- A pulse that reaches a repeater passes straight through. This was measured in a test
  game: a Button press went Button → Repeater → Repeater → Text, and the Text ran its “On
  wire pulse” block code.
- Its two options were measured in a test game as well. **Delay** holds the pulse back for
  that many seconds (with `Delay = 3` the sign changed 3 seconds after the press).
  **Allowed Team** lets only that team's pulses through: the one player of a test game is on
  Team 1, so a repeater set to `Team 2` passed nothing.
- Every wire to or from a repeater costs 10 map memory like any other wire; the repeater
  itself costs 5.
- **A second input of the same device:** because Gimkit keeps one wire from a device to
  another, the second wire goes through a repeater.
- `gkc simulate` plays Wire Repeaters the same way: the pulse goes on at once, or after the
  Delay, and stops at a repeater whose Allowed Team is not the player's team (Team 1 unless
  the simulation is given another).

```gkc
button "Reveal" transmits reveal at r0c0
text "Secret" at r0c1
place wire repeater "Relay" at r0c2
trigger "Listener" receives reveal at r1c0
blocks "Secret" when "On wire pulse" { text = "The code is 4711" }

# One press does two things to the same Text: it shows it, and it runs its block code.
wire "Reveal" -> "Secret" "Show text"
wire "Reveal" -> "Relay"
wire "Relay" -> "Secret" "Run wire pulse block"
```

Mistakes it reports:

- `wire "Run" "Gate"` → `expected: wire "From Device" ["output name"] -> "To Device" ["input name"]`

And between a Button called Run, a Trigger called Gate, a Property called p and a Wire
Repeater called Relay:

```gkc fails
place button "Run" at r0c0
place trigger "Gate" at r0c1
place property p at r0c2
wire "Run" "Pressed twice" -> "Gate"
wire "Run" -> "p"
wire "Run" -> "Gate"
wire "Run" -> "Gate" "Deactivate trigger"
place wire repeater "Relay" at r0c3
wire "Run" -> "Relay" "Trigger"
```

```text
Button has no output "Pressed twice" — its outputs: "Button pressed" (pressed)
a Property cannot receive a wire (it has no inputs)
Gimkit keeps only one wire from "Run" to "Gate" — this one would replace the wire on line 6 (Button pressed → Trigger)
a Wire Repeater has no named inputs — leave "Trigger" out (a wire simply starts or ends at the repeater)
```

### remove

```
remove "Name"
remove at <position>
```

Takes a device off the map, together with its block code and its wires. Removing a device
that is not on the map is not a mistake. After a `remove` the name is free again; a later
line that still uses it is reported. Removing needs the default driver.

```gkc
place trigger "Old" at r0c0
remove "Old"
place trigger "New" at r0c0
trigger "New" receives go
button "Go" transmits go at r0c1
```

Mistakes it reports:

- `remove` → `expected: remove "Device Name"  or  remove at <pos>`

```gkc fails
place trigger "Gate" at r0c1
remove "Gate"
option "Gate" "Trigger Delay" = 1
```

```text
"Gate" was removed on line 2 — place it again before this command
```

### read

```
read "Name"
read at <position>
```

Shows what a device is set to: the device and where it is, every setting that is not as
Gimkit starts it, and its block codes. The step fails with
`No device named "…" on the map — place it first` when the device is not there. A JavaScript
program gets the same as data (`await map.read("Name")`, see the README). To see everything
on a map, use `gkc status`.

```gkc
place trigger "Gate" at r0c0 { Trigger Delay = 2 }
read "Gate"
```

When the script runs (or is rehearsed), the read step prints what it found — the position is
where the device stands on the map:

```text
Trigger "Gate" at world (14009, 14920)
  Trigger Delay = 2
  (11 other settings are as Gimkit starts them — "gkc device trigger" lists them)
  no block code
```

The same lines go into the report file, with the read step. `--quiet` leaves out the
progress lines but still prints what a read line found, in a script as with
`gkc do --quiet "read 'Gate'"`. With the click driver (`--ui`) only a Property can be read.

### blocks

```
blocks "Device": <one statement>
blocks "Device" { <statements> }
blocks "Device" on <channel> { <statements> }
blocks "Device" when triggered { <statements> }
blocks "Device" when "<event name>" { <statements> }
blocks "Device" … append { <statements> }
```

Writes block code on a device. What goes between the braces is the
[block-code language](#the-block-code-language) below.

- **A block code belongs to one event** — the moment it runs. A device can have up to 6
  block codes, one for each event. Each block code costs 500 map memory, however small it
  is, and holds at most 75 blocks.
- **Which events a device has** is in its section of DEVICES.md (Part 4 of this file) (“Block code
  runs”). Many devices have no block code at all (a Button, a Property, a Zone …): put the
  code on a Trigger and let the device trigger it.
- **No event named:** the device's own event is used when it has one that is clearly its
  main one (its section in DEVICES.md says which). For a Trigger that is `when triggered`.
  This holds whatever other block codes the device has: an Item Granter that has code
  `on give` and then gets `blocks "Granter" { … }` ends up with two block codes, one for the
  channel and one for “When item granted to player”.
- **`on <channel>`** is for devices that can run code when a channel fires — a Text, a Game
  Overlay, a Notification, a Popup and a few more. On a Trigger, `on <channel>` means “the
  channel that triggers it”: a Trigger that receives nothing yet is made to receive that
  channel, and one that receives another channel is an error — a Trigger has one block code
  and one channel. The check finds this wherever the first channel came from (a `trigger`
  line, an option, or an earlier `blocks … on` line).
- **`when "<event name>"`** picks an event by its name, for example
  `when "On wire pulse"`. The name may be shortened while it still means one event.
- **The new code replaces** the code that event had. With the word `append` the new blocks
  are added after the ones that are there; they share their variables. Running an
  `append` line twice adds the blocks twice, so the check warns about it.
- **75 blocks is the most for the code and everything appended to it together.** When both
  parts are in the script, the check adds them up:
  `appending makes 80 blocks (40 from the code above plus 40); Gimkit allows 75 per block code — split it across triggers`.
  Appending to code that is already on the map can only be counted when the script runs.
- **One block code for each event.** In Gimkit's own editor a device can be given two block
  codes for the same event; in a game both run, in the order they were made. The SDK never
  makes a second one: it writes into the first block code the event has.
- A mistake inside the braces is reported with the number of the line it is on.

```gkc
property score = 0 at r0c0
button "Add" transmits add at r0c1
trigger "Adder" receives add at r0c2
text "Score: 0" at r0c3
text "Last" at r0c4

blocks "Adder" {
  property score = {score} + 1
  broadcast "score-changed"
}
blocks "Adder" append {
  if {score} >= 10 then broadcast "won"
}
blocks "Score: 0" on score-changed {
  text = "Score: " + {score}
}
blocks "Last" when "On wire pulse" {
  text = "Wire pulse at " + gametime() + " s"
}
wire "Adder" "Triggered" -> "Last" "Run wire pulse block"
trigger "Winner" receives won at r1c0
blocks "Winner": feed(player.name + " wins")
```

(The Text listens on `score-changed`, which the Trigger's code sends *after* it has written
the property. A `broadcast` from block code is delivered when that code has finished, so the
Text always reads the new score.)

Mistakes it reports:

```gkc fails
property score = 0 at r0c0
trigger "Gate" receives go at r0c1
button "Run" transmits go at r0c2
text "Sign" at r0c3
place tag zone "Zone" at r1c0
blocks "Run" { property score = 1 }
blocks "Gate" on other { property score = 1 }
blocks "Sign" { text = "Score: " + {score} }
blocks "Sign" when "Player Enters" { text = "x" }
blocks "Zone": property score = 1
blocks "Gate" { text = "x" }
blocks "Gate" { property score = "hello" }
blocks "Gate" { property Score = 1 }
```

```text
blocks "Run": a Button has no block code in Gimkit Creative — put the code on a Trigger that receives the channel instead
blocks "Gate" runs on channel "other" but the Trigger receives "go"
blocks "Sign" sets text but has no event — add "on <channel>" so the Text runs it when the channel fires
blocks "Sign": Text has no block event "Player Enters" — it has: when "On wire pulse", on <channel>
blocks "Zone": Tag Zone block code needs an event — one of: when "On player tags someone", when "On player tagged by someone else"
blocks "Gate": "text = …" needs a Text or Game Overlay device, not Trigger
blocks "Gate": Property "score" is Number but "property score = "hello"" assigns a text value
blocks "Gate": property {Score} does not match "score" — Gimkit property names are case-sensitive
```

- `blocks "Gate" on go when triggered { property score = 1 }` → `two events are given (on go and when triggered)`
- `blocks "Gate" { }` → `blocks "Gate" has an empty program`

### terrain

```
terrain "Grass" X,Y
terrain "Grass" X,Y to X2,Y2
terrain "Grass" X,Y to X2,Y2 wall
terrain "Grass" X,Y to X2,Y2 layer N
terrain clear X,Y
terrain clear X,Y to X2,Y2 layer N
```

Paints the ground. `X,Y` is one tile; `X,Y to X2,Y2` is the whole box between two corner
tiles.

- **Positions are tile numbers, not pixels.** A default map is 500 tiles wide and 500 tiles
  high, numbered 0 to 499; the middle is around 250,250. Tile 250,250 covers the map pixels
  from 16000,16000.
- **The terrain name** is one of the names `gkc catalog terrains` lists
  (`gkc catalog terrains grass` searches them).
- **`wall`** makes the tiles walls: players cannot walk through them. Without it they are
  floor (the word `floor` may be written out).
- **`layer N`**: terrain has 5 layers, 1 at the bottom and 5 on top; a cell can hold one
  tile on each. Without the word the tiles go on layer 3.
- Painting a cell that already has a tile on that layer replaces it.
- **`terrain clear`** removes the tiles there — on one layer when `layer N` is written, on
  every layer when not.
- A floor tile costs 2 map memory, a wall tile 3. A map can have 2,500 wall tiles. One
  command can paint up to 4,000 tiles.
- The check counts every cell once: a tile the script paints over, or clears again further
  down, is not counted twice — neither for memory nor for the 2,500 walls.
- Terrain needs the default driver (not `--ui`).

```gkc
terrain "Grass" 240,240 to 259,259
terrain "Boardwalk" 245,245 to 254,245 layer 4
terrain "Brick & Concrete" 240,239 to 259,239 wall
terrain clear 250,250
```

Mistakes it reports:

- `terrain "Grass"` → `expected: terrain "Grass" 240,240 [to 249,243] [wall] [layer 1-5]  or  terrain clear 240,240 [to 249,243] [layer 1-5]  (positions are tile numbers)`
- `terrain "Lava Rock" 240,240` → `"Lava Rock" is not a Gimkit terrain`
- `terrain "Grass" 240,240 layer 9` → `layer 9 does not exist — terrain layers are 1 (bottom) to 5 (top)`
- `terrain "Grass" 600,600` → `that is outside the map — its tiles go from 0 to 499 across and 0 to 499 down`
- `terrain "Grass" 240.5,240` → `terrain positions are whole tile numbers (a tile is 64 pixels of the map), not 240.5`
- `terrain "Grass" 0,0 to 499,499` → `that is 250000 tiles in one command — the limit is 4000; paint it in smaller boxes`
- `terrain "Grass" 0,0 to 60,60 wall` → `this brings the script to 3721 wall tiles; Gimkit allows 2500 per map`
- `terrain clear 240,240 wall` → `terrain clear takes no "wall" — it removes whatever is there`
- `terrain "Grass" 240,240 layer 2 layer 4` → `"layer" is given twice (2 and 4) — keep one`
- `terrain "Grass" 240,240 wall floor` → `"wall" and "floor" are both given — keep one`

### wait

```
wait 500
wait 500ms
wait 1.5s
wait 2 seconds
```

Pauses the build for that long. A number alone is milliseconds. The default driver waits for
Gimkit to confirm every step by itself, so a script rarely needs this.

```gkc
place trigger "Gate" at r0c0 { Trigger Delay = 1 }
wait 1.5s
```

Mistakes it reports:

- `wait 1.5` → `milliseconds must be whole (or use seconds: wait 1.5s)`
- `wait soon` → `use "wait 500", "wait 500ms" or "wait 1.5s"`

### note

```
note <any words>
```

Changes nothing on the map. The words appear among the progress lines of the run (as
`# any words`), which helps to find your way in a long build. `say` is the same command, and
so is a line that starts with `#` directly followed by a word (`#like this`).

```gkc
note Building the scoreboard
text "Scoreboard" size 40 at r0c0
```

### prepare, click, press, screenshot

Four commands for special cases. None of them changes the map by itself.

```
prepare
click X,Y
press <key>
screenshot <name>
```

- `prepare` checks that the editor is connected and can be edited right now.
- `click 100,200` clicks the editor window at that window point.
- `press e` presses a key in the editor window. Combinations are written with `+`:
  `press ctrl+z`. The plus key itself is written `plus`: `press ctrl+plus`.
- `screenshot built` saves a picture of the editor window as `built.png` in the folder for
  reports (`screenshot` alone saves `screenshot.png`).

`click`, `press` and `screenshot` need a real editor window. A rehearsal answers each of
them with “not done in a rehearsal”.

```gkc
prepare
place trigger "Gate" at r0c0 { Trigger Delay = 1 }
screenshot after-gate
```

Mistakes it reports:

- `press ctrl++` → `write the keys with + between them, for example press ctrl+z (the plus key itself is written: plus, as in press ctrl+plus)`

### Other spellings

Each command has one spelling on this page. These others are read as the same command:

| Also accepted | Same as |
|---|---|
| `add`, `put` | `place` |
| `prop`, `set property` | `property` |
| `setting`, `set option` | `option` |
| `configure`, `settings` | `options` |
| `connect`; `disconnect` | `wire`; `unwire` |
| `delete` | `remove` |
| `block` | `blocks` |
| `say` | `note` |
| `sends`, `broadcasts` (in a `button` line) | `transmits` |
| `listens to` (in a `trigger` line) | `receives` |
| `→`, or the word `to` with a space on each side (in a `wire` line: `wire A to B`) | `->` |

## What the check says about a whole script

`gkc check` looks at the script as a whole, not only line by line. Lines that start with `✗`
are errors: nothing is built until they are gone. Lines that start with `!` are warnings:
the script is built, but something is probably not what you meant. (`--strict` treats
warnings as errors.)

A script with several of the usual slips:

```gkc
place trigger "Gate" at r0c0
place button "Run" at r0c1
button "Run" transmits GO
trigger "Other" receives go at r0c2
blocks "Other": property points = {points} + 1
```

```text
! [line 5] blocks "Other" uses property {points} but no "property points = ..." exists in this script — Gimkit needs a Property device with exactly that name
! [line 3] button "Run" transmits "GO" but the receiver spells it "go" — Gimkit channels are case-sensitive
! [line 4] trigger "Other" receives "go" but the transmitter spells it "GO" — Gimkit channels are case-sensitive
! [line 1] Trigger "Gate" is placed but never configured — add: trigger "Gate" receives <channel>
```

A line above the line that places its device is an error, because a script is read from top
to bottom:

```gkc fails
wire "Run" -> "Gate"
place button "Run" at r0c0
button "Run" transmits go
place trigger "Gate" at r0c1
trigger "Gate" receives go
```

```text
[line 1] wire "Run" → "Gate": "Run" is only placed further down (line 2) — move this command below the line that places it
[line 1] wire "Run" → "Gate": "Gate" is only placed further down (line 4) — move this command below the line that places it
```

Other things it tells you:

- `… transmits "x" but nothing in this script receives it`, and the other way round — a
  channel that leads nowhere. (This is fine when a device that is already on the map uses
  the channel.)
- `"Name" was not placed by this script — assuming it already exists in the map` — a line
  uses a device the script never places. Fine when it is on the map already; otherwise the
  run will stop at that line.
- `world 40000,40000 is outside the map …` — a position that is not on the map.
- `wire "A" → "B": uses Trigger input "Trigger" — name the connection to choose another` —
  which connection a wire took when you did not name it.
- `blocks "X" uses append — re-running the script will duplicate these blocks`.
- `this is Trigger number N; Gimkit allows M per map`, `this is block code number 7 on one
  device; Gimkit allows 6`, `appending makes N blocks … Gimkit allows 75 per block code`,
  `N characters, the limit is 256` and
  `This script needs about N map memory; a map has 100,000` — Gimkit's limits, counted
  before anything is built.

The last line is the summary. `about 600 of 100,000 map memory` is what the script adds up
to: every device, 500 for every block code, 10 for every wire, 2 or 3 for every terrain
tile (a tile that is painted over or cleared again counts once).

## The block-code language

Block code is what a device *does* when something happens. In Gimkit's editor it is built
from coloured blocks; here it is written as text, and the SDK turns the text into exactly the
blocks Gimkit's own block editor would save.

Try any piece with `gkc blocks`. It prints the program as it was understood, how many
blocks it needs, and anything that is wrong with it:

```
gkc blocks "set A = {score} + 1; property score = A"
gkc blocks "text = 'Score: ' + {score}" --device text
```

`--device <type>` says which device the code is for, so that blocks only some devices have
are checked. (On a command line, single quotes for a text inside double quotes save trouble.
In a `.gkc` file use whichever you like.)

### A first program

```blocks
set A = {score}
if A < 0 { set A = 0 }
property score = A + 1
broadcast "score-changed"
```

- `{score}` reads the property called score. `property score = …` writes it.
- `A` is a variable: a name for a value while this code runs.
- `broadcast` sends on a channel.

Statements are written one on a line, or on one line with `;` between them. Comments are
`# …` and `// …`.

### Values

| You write | It is |
|---|---|
| `5`, `-3`, `2.5` | a number — written with digits only (not `1e5`, not `2x`) |
| `"hello"`, `'hello'` | a text. Inside it `\"` is a quote mark and `\n` a new line. |
| `true`, `false` | true or false |
| `A`, `total_2` | a variable: letters, digits and `_`, not starting with a digit |
| `{score}`, `{weight1-1}`, `{my score}` | the value of a property; anything may stand between the braces |
| `prop("my score")` | the same, written as a function |

A bare word is always a variable and `{…}` is always a property. Writing `score` where
`{score}` is meant is the most common slip; the answer names it:
`Variable "score" is read before it is set … did you mean the property {score}?`

### Statements

| You write | What it does |
|---|---|
| `set A = <value>` | Gives the variable A a value. `A = <value>` is the same. |
| `var A` | Starts the variable A at 0. |
| `A += 5`, `A -= 2` | Adds to A, takes away from A. `change A by 5` is the same. |
| `property score = <value>` | Writes a property. |
| `property score += 1`, `property score -= 1` | Adds to a property, takes away from it. |
| `broadcast go`, `broadcast "my channel"` | Sends on a channel. |
| `broadcast "room-" + {n}` | Sends on a channel whose name is worked out. `broadcast {n}` sends on the channel named by the *value* of the property n. |
| `if <condition> then <statement>` | Does the statement when the condition holds. `… else <statement>` may follow. |
| `if <condition> { … } else if <condition> { … } else { … }` | The same with several statements in each part. |
| `text = <value>` | Changes what the device shows. Only in block code on a Text or a Game Overlay. |
| `feed("Hello everyone")` | Adds a line to the activity feed for everyone. `feed_player(…)` shows it to the player who set the code off, `feed_host(…)` to the game's host. |
| `block "<name of a block>" <values>` | Any block that does something, by the words on it. See [Blocks by name](#blocks-by-name). |

```blocks
var Total
Total += 5
Total -= 2
set Bonus = 10
if Total > 2 then set Bonus = 20 else set Bonus = 0
if Bonus >= 20 {
  feed("Big bonus!")
  broadcast "bonus"
} else if Bonus > 0 {
  feed_player("Small bonus")
} else {
  feed_host("No bonus this time")
}
property score += Bonus
property "high score" = Total
```

**There are no loops.** `while`, `repeat` and `for` are not part of the language, because
Gimkit does not run its loop blocks. To do something several times, write the statements out
or let a device do the repeating (a Repeater, or a Trigger that is triggered again).

**An `else` follows the closing brace of its `if`** (`} else {`), or `then <statement>`.

**Variables last for one run only.** Every time a block code runs, all its variables start
without a value. What has to be kept goes into a property.

### Calculating and comparing

| You write | Meaning |
|---|---|
| `a + b`, `a - b`, `a * b`, `a / b` | plus, minus, times, divided by. Dividing keeps the decimals: `7 / 2` is 3.5. |
| `a ^ b` | a to the power b |
| `a % b` | what is left over when a is divided by b |
| `-a` | minus a |
| `a < b`, `a > b`, `a <= b`, `a >= b` | less than, more than, at most, at least |
| `a == b`, `a != b` | equal, not equal (`a = b` and `a <> b` are read the same way) |
| `x and y`, `x or y`, `not x` | both, at least one, the opposite (`&&`, `\|\|` and `!` are read the same way) |
| `( … )` | first work out what is inside |

What is worked out first: `^`, then a minus sign in front, then `* / %`, then `+ -`, then the
comparisons, then `not`, then `and`, then `or`. So `1 + 2 * 3` is 7 and `-2 ^ 2` is −4. When
in doubt, use brackets.

**`+` adds numbers and joins texts.** As soon as one side is a text, `+` joins:
`"Score: " + 5` is “Score: 5”. The SDK decides this from what it can see — a text in quotes,
a function that gives text, or a property the script declared as Text.

```blocks
set A = 7
set B = (A + 1) * 2 - A / 2
set C = A ^ 2
set D = A % 3
set E = "A is " + A + " and B is " + B
set F = A > 5 and not (B == 16) or C <= 49
if A >= 1 and A <= 10 then set A = 0
```

A comparison has two sides. For “between 1 and 10” write `A >= 1 and A <= 10`.

### Functions

Each function is one of Gimkit's blocks.

**Numbers**

| You write | Gives |
|---|---|
| `round(x)`, `floor(x)`, `ceil(x)` | x rounded to the nearest whole number, rounded down, rounded up |
| `abs(x)` | x without its minus sign |
| `sqrt(x)` | the square root of x |
| `neg(x)` | minus x |
| `ln(x)`, `log10(x)`, `exp(x)`, `pow10(x)` | natural logarithm, logarithm to base 10, e to the power x, 10 to the power x |
| `sin(x)`, `cos(x)`, `tan(x)`, `asin(x)`, `acos(x)`, `atan(x)` | the trigonometry functions, **in degrees** |
| `random(a, b)` | a random whole number from a to b |
| `iseven(x)`, `isodd(x)`, `isprime(x)`, `iswhole(x)`, `ispositive(x)`, `isnegative(x)` | true or false |
| `divisible(a, b)` | true when a can be divided by b with nothing left over |

**Text**

| You write | Gives |
|---|---|
| `text(x)` | x as a text |
| `number(x)` | x as a number — x must be a property or a variable |
| `len(s)` | how many characters s has |
| `commas(n)` | the number as text with commas: 1234567 → “1,234,567” |
| `substr(s, from, to)` | the part of s from position `from` to position `to` |
| `charat(s, i)` | the character at position i |
| `firstchar(s)`, `lastchar(s)`, `randomchar(s)` | the first, the last, a random character of s |
| `indexof(s, x)`, `lastindexof(s, x)` | the position where x first (last) appears in s |

Positions in a text count from 1: `charat("hello", 1)` is “h”.

`len`, `substr`, `charat`, `firstchar`, `lastchar`, `randomchar`, `indexof` and
`lastindexof` are made for text. What Gimkit does when one of them gets something else was
measured in a test game:

- **A property declared as a Number or True/False works.** `len({score})` is the number of
  digits: the SDK puts Gimkit's “create text with” block around the property (one block
  more), because without it the game has no answer.
- **A number in a variable does not.** `set N = 4711`, then `len(N)` or `randomchar(N)`
  has no answer (a sign shows “undefined”), and `charat(N, 1)`, `firstchar(N)`,
  `lastchar(N)`, `indexof(N, "7")`, `substr(N, 1, 2)` stop the block code right there: the
  statements after it do not run. Write `len(text(N))`.
- **A random letter of an empty text is no letter at all.** Joined to one other text it reads
  “undefined”; a text of three or more pieces leaves it out; a text function that gets it
  (`len(randomchar({empty}))`) stops the block code. `text(…)` around it changes nothing.
  Check that the text is not empty first.

`gkc simulate` does the same in each of these cases and says so in a warning.

**The player and the game**

| You write | Gives |
|---|---|
| `player.name`, `player.id` | the name and the id of the player who set this code off (texts) |
| `player.team`, `player.score`, `player.health`, `player.shield` | that player's team number, score, health and shield (numbers) |
| `teamscore(n)` | the score of team n |
| `islive()`, `isassignment()` | true when the game is a live game / an assignment |
| `gametime()` | seconds since the game began |

```blocks
set Roll = random(1, 6)
set Half = round(Roll / 2)
set Name = player.name
set Short = substr(Name, 1, 3)
set Line = Short + " rolled " + text(Roll) + " after " + commas(gametime()) + " s"
if iseven(Roll) and len(Name) > 3 then feed(Line)
if divisible(Roll, 3) then property score = {score} + teamscore(player.team)
```

There is no `max` and no `min` (Gimkit has no such blocks). Use an `if`:
`set X = A` and then `if X < B then set X = B`. For “not below 0” there is a short form:
`relu X` means `if X < 0 then set X = 0`.

### Blocks by name

Some devices bring blocks of their own (they are listed per device in
DEVICES.md (Part 4 of this file), “Its own blocks”). The ones used most have short forms:

| You write | Block | Only in block code on |
|---|---|---|
| `text = "Hello"` | Set Text | Text, Game Overlay |
| `textcolor("#ff0000")` | Set Text Color To | Text |
| `notify("Title", "Content")` | Send Notification | Notification |
| `header("Hello")`, `content("Hello")` | Set Header, Set Content | Popup |
| `grant()`, `grant(5)` | Grant Player Selected Item (the second with an amount) | Item Granter |
| `damage(10)` | Damage Player (Custom Amount) | Damager |
| `heal(10)` | Grant Player Health (Custom Amount) | Health Granter |
| `amount()` | Get Amount Of Current Item | Inventory Item Manager |
| `playerx()`, `playery()` | Player's X Position, Player's Y Position | Player Coordinates |
| `prophealth()`, `prophealthpercent()`, `propmaxhealth()` | Prop's Current Health, the same in percent, Prop's Max Health | Prop |

Every block can also be written by the words the editor shows on it:

```
block "<words on the block>" <value>, <value>
block "<words on the block>" <name> = <value>, <name> = <value>
```

```blocks notification
block "Send Notification" "Well done", "You found the key"
block "Send Notification" title = "Hurry", content = "One minute left"
notify("Score", "You have " + {score} + " points")
```

A block that gives a value is written as a function, with `_` where the words have a space:
`get_amount_of_current_item()`.

Where two devices each have a block with the same words on it (a Text and a Game Overlay
both have “Set Text”), the block of the device the code is for is the one used.

### The other player

Some events involve two players: the one who knocked out and the one who was knocked out,
the one who tagged and the one who was tagged. `player.…` is the player who set the code
off; `other.…` is the second one.

| You write | Meaning | Works in block code on |
|---|---|---|
| `other.name`, `other.team` | the other player's name and team number | Knockout Manager, Tag Zone |
| `other.id` | the other player's id | Knockout Manager |
| `other.prop("score")` | a property as the other player has it | Knockout Manager |
| `other property score = 0` | writes a property for the other player | Knockout Manager |
| `other broadcast "out"` | sends on a channel as the other player | Knockout Manager |

```blocks knockout manager
feed(player.name + " knocked out " + other.name)
other property lives = other.prop("lives") - 1
other broadcast "knocked-out"
```

### What the compiler refuses, and why

The SDK builds the blocks before it sends anything. What Gimkit would not run, or would
quietly get wrong, is refused with a reason.

**More than 75 blocks in one block code.** Gimkit's limit is 75 blocks, and its editor
throws away the whole edit above that without a word. Every block counts — also the small
text block that holds the name of a property or a channel:

| Statement | Blocks |
|---|---|
| `set A = 1` | 2 |
| `broadcast go` | 2 |
| `set A = {score}` | 3 |
| `property clicks = {clicks} + 1` | 6 |
| `set A = 7 % 3` | 9 |

`gkc blocks` prints the count of any program. Too long a program is answered with
`Program needs 130 blocks; Gimkit allows 75 per block code … split it across triggers`: let
one Trigger do the first part and `broadcast` to a second Trigger that does the rest.

**A block that is not in Gimkit's toolbox.** Gimkit's block editor offers fewer blocks than
it knows, and a block code that contains one of the others never runs at all — no loops, no
lists, no “remainder of”, no “not”, no “print”. The SDK never uses them: `%` and `not` are
built from blocks that do run, and asking for one of the others by name is refused:
`"print" (text_print) is not in Gimkit's block toolbox — a block code containing it never runs`.

**A block this device does not have.** For example on a Trigger:

- on a Trigger, `text = "x"` → `"text = …" needs a Text or Game Overlay device, not Trigger`
- on a Trigger, `notify("Title", "Body")` → `is only available in block code on Notification, not on Trigger`
- on a Tag Zone, `set I = other.id` → `"other.id" (the other player) is only available in block code on Knockout Manager, not on Tag Zone`

**A value of the wrong kind.**

- `set A = "x" * 2` → `Text "x" used in arithmetic`
- `set A = true + 1` → `A true/false value is used in arithmetic`
- `set A = 1; if A and 3 then set A = 2` → `and needs true/false operands`
- `set N = number("5")` → `text can only become a number when it comes from a property or a variable`
- `set A = 1; if 0 < A < 5 then set A = 2` → `Chained comparisons are not supported`

**Something that cannot give a sensible result.**

- `set A = B + 1` → `Variable "B" is read before it is set`
- `set A = 1 / 0` → `Division by zero`
- `set A = 5 % 0` → `Modulo by zero`
- `set A = 1; set a = 2` → `Variables "A" and "a" differ only by capital letters — Gimkit treats them as one variable; pick one spelling`
- `set R = random(1,6) % 2` → `store it in a variable first: set R = random(1, 6), then use R % 2`
- `set A = max(1, 2)` → `max() has no Gimkit block. Use an if instead`
- `set A = 5; while A > 0 { A -= 1 }` → `Cannot parse block statement starting with "while"`

**Something that is not written correctly.**

- `set A = 1e5` → `A number is written out in full: write 100000, not 1e5`
- `set A = 2x` → `"2x" is not a number`
- `{score} = 5` → `Cannot assign to {score} like that — write "property score = <expr>"`
- `set if = 3` → `"if" is a keyword and cannot be a variable name`
- `set A = "abc` → `Unclosed string starting at column 9`
- `set A = frobnicate(1)` → `Unknown function frobnicate()`

In a script, a property's type is known from its `property` line, and block code is checked
against it:

```gkc fails
property label = "start" at r0c0
property score = 0 at r0c1
trigger "Gate" receives go at r0c2
button "Go" transmits go at r0c3
blocks "Gate" {
  property score = {label} * 2
  property label = 5
}
```

```text
[line 6] blocks "Gate": Text {label} used in arithmetic in "property score = {label} * 2" — use number(x) to convert
[line 7] blocks "Gate": Property "label" is Text but "property label = 5" assigns a number value
```

### What happens when the code runs

These rules were measured in real Gimkit test games (PROTOCOL.md (the SDK's notes of what was measured on the real editor; they are not part of this file), section 3).
The offline simulator follows them.

- **A variable that was never set has no value** (Gimkit calls it `undefined`). Used as a
  number it gives “not a number”; joined to a text it shows as the word “undefined”. The one
  exception: `X += 1` on a variable that was never set gives 1. `var X` starts X at 0.
- **Variables do not survive.** Each run of a block code starts with every variable unset.
- **A property exists only if a Property device with exactly that name is on the map.**
  Reading another name gives no value; writing one does nothing, without any message.
- **Property writes take effect at once**: a later line of the same code reads the new value.
- **`"5" + 1` is “51”** (joined), `1 / 0` is infinity, and `==` compares loosely (the number
  5 equals the text “5”).
- **A `broadcast` waits its turn.** The code that sends it runs to its end first; then the
  receivers run.
- **Receivers of one channel run in the order their devices were placed** (measured for one
  pair of Triggers).
- **Channel names are case-sensitive.**
- A Property with “When property value changes, transmit on” sends only when the value
  really changes; writing the same value again sends nothing.

### How the same program reads in Gimkit's block editor

Open the device in Gimkit, go to its Blocks tab and open the block code: you will see one
stack of blocks, top to bottom, one for each statement. There is no block for the event on
top — the event was chosen when the block code was made.

| You wrote | The block you see |
|---|---|
| `set A = 5` | set A to 5 |
| `var A` | set A to 0 |
| `A += 1` | change A by 1 |
| `{score}` | Get Property “score” |
| `property score = A` | Set Property “score” Value A |
| `broadcast go` | Broadcast Message On Channel “go” |
| `if … { } else if … { } else { }` | one if / do / else if / do / else block |
| `a + b`, `a - b`, `a * b`, `a / b`, `a ^ b` | the arithmetic block (a + b) with its sign chosen |
| `a % b` | a − b × round down (a ÷ b), built from arithmetic blocks |
| `a == b`, `a < b` … | the comparison block (a = b) with its sign chosen |
| `x and y`, `x or y` | the “and” / “or” block |
| `not x` | x = false |
| `"a" + b` | create text with a b |
| `text(x)` | create text with x |
| `number(x)` | x × 1 (nothing at all when x is a Number property of the script) |
| `round(x)`, `floor(x)`, `ceil(x)` | round x, round down x, round up x |
| `abs`, `sqrt`, `neg`, `ln`, `log10`, `exp`, `pow10` | the “square root” block with another entry of its menu |
| `sin` … `atan` | the “sin” block with another entry of its menu |
| `iseven(x)` … `divisible(a, b)` | the “is even” block with another entry of its menu |
| `random(a, b)` | random integer from a to b |
| `len(s)` | length of s |
| `commas(n)` | Convert Number To Text (With Commas) |
| `substr(s, a, b)` | in text s get substring from letter # a to letter # b |
| `charat(s, i)`, `firstchar(s)` … | in text s get letter # i (or first, last, random) |
| `indexof(s, x)`, `lastindexof(s, x)` | in text s find first (last) occurrence of text x |
| `player.name`, `.id`, `.team`, `.score`, `.health`, `.shield` | Triggering Player's Name, ID, Team Number, Score, Health, Shield |
| `teamscore(n)` | Get Score Of Team n |
| `islive()`, `isassignment()`, `gametime()` | Is A Live Game, Is An Assignment, Seconds Into Game |
| `feed(x)`, `feed_player(x)`, `feed_host(x)` | Add Activity Feed Item For Everyone / For Triggering Player / For Game Host |
| `text = x` | Set Text x |

Variables keep the names you gave them. Running the same script again does not change a
block code that is already exactly like this: nothing is sent for it.

---

# Part 4 — Every device you can place

These are the 57 kinds of device an ordinary account can place, in alphabetical order, with every setting it can change. Names of settings are written exactly as Gimkit shows them; copy them. A setting that is not listed for a device does not exist for it.

How to read a setting: `Label`: what it takes — a number with its range (and its step, when it has one), yes/no, text, a channel name, or its choices, separated by · (write one of them, exactly as printed; every choice is listed). “Starts as” is the value a new device has, so a setting you do not write keeps that value. Then what the setting does, in Gimkit's own words.

*Only when …* — Gimkit's editor shows the setting only while another setting has that value, and it has an effect only then. Write both settings (the build warns about one that has no effect).

A setting that takes a **channel name** says which way it goes: *(the device sends on it)* or *(the device listens on it)*.

### Ball

A physics ball that can be moved by firing at it with a gadget.

- Place it: `place ball "Name" at world x,y`
- Memory: 1,000 each; at most 12 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate ball", "Deactivate ball".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Ball Appearance`: Blastball · Inverted Blastball · Blue · Green · Purple · Red · Solid · Teal · Yellow. Starts as Blastball. Select the look of the ball.
  - `Respawn Duration (Seconds)`: 1 to 5. Starts as 3. When the ball respawns, how long (in seconds) does it take?
  - `Top Speed`: Very Slow · Slow · Normal · Fast · Very Fast. Starts as Normal. Set how fast the ball can travel.
  - `Hit Impact`: Very Low · Low · Normal · High · Very High. Starts as Normal. How much do projectiles impact the velocity of the ball?
  - `Bounce`: 0 to 100. Starts as 70. Set the bounciness of the ball (0 is no bounce, 100 is maximum bounce).
  - `Friction`: 0 to 100. Starts as 10. Set how quickly the ball slows down. (0 is no friction, 100 is maximum friction).
  - `Mass`: Very Light · Light · Normal · Heavy · Very Heavy. Starts as Normal. Increasing the mass will make the ball harder to move. The size of the ball is also factored into the mass.
  - `Radius`: 45 to 200. Starts as 75.
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the ball spawned in when the game starts?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the ball when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the ball when the device receives a signal from the selected channel.
  - `Identifier`: text. Set a unique identifier for this ball, so it can be tracked by the Waypoint Device.

### Ball Capture Zone

Detect when a ball enters an area.

- Place it: `place ball capture zone "Name" at world x,y`
- Memory: 300 for the first, 200 for each more; at most 16 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Ball enters zone". Wires in: "Activate zone", "Deactivate zone".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Respawn Ball`: Yes · No. Starts as Yes. Should the ball respawn upon entering the zone?
  - `Visible In-Game`: Yes · No. Starts as Yes. Is the zone visible to players during the game?
  - `Zone Style`: None · Blastball Goal. Starts as None. The style of the zone.
  - `Goal Side`: Right · Left. Starts as Right. Which side the goal faces. *Only when `Zone Style` is Blastball Goal.*
  - `Background Color`: color (#rrggbb). Starts as #FFFFFF.
  - `Background Alpha`: 0 to 1, in steps of 0.01. Starts as 0.2. Set the transparency of the barrier. 0 is completely transparent, 1 is completely visible.
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the zone active when the game starts?
  - `When ball enters the zone, transmit on`: channel name (max 100) (the device sends on it). When ball enters the zone, the device sends a signal on the selected channel.
  - `Activate zone when receiving on`: channel name (max 100) (the device listens on it). Activate the zone when the device receives a signal from the selected channel.
  - `Deactivate zone when receiving on`: channel name (max 100) (the device listens on it). Deactivate the zone when the device receives a signal from the selected channel.
  - `Width`: 250 to 2500. Starts as 250.
  - `Height`: 250 to 2500. Starts as 250.

### Barrier

Block off areas with precision.

- Place it: `place barrier "Name" at world x,y`
- Memory: 20 each; at most 500 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate barrier", "Deactivate barrier".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Barrier Shape`: Rectangle · Circle. Starts as Rectangle. Set the shape of the barrier.
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the barrier active when the game starts?
  - `Barrier Color`: color (#rrggbb). Starts as #ffb300. Set the color of the barrier.
  - `Active Scope`: global · player · team. Starts as global. When the barrier is activated/deactivated, who does that apply to?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the barrier when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the barrier when the device receives a signal from the selected channel.
  - `Alpha`: 0.01 to 1, in steps of 0.01. Starts as 0.8. Set the transparency of the barrier. 0 is completely transparent, 1 is completely visible.
  - `Show Border`: Yes · No. Starts as Yes. Show a border around the barrier.
  - `Visible In-Game`: Yes · No. Starts as Yes. If off, the barrier will be invisible.
  - `Collision Enabled`: Yes · No. Starts as Yes. Does the barrier block players and projectiles?
  - `Height`: 30 to 25000. Starts as 200.
  - `Width`: 30 to 25000. Starts as 200.
  - `Angle`: -360 to 360. Starts as 0.
  - `Radius`: 15 to 12500. Starts as 100.

### Button

Run actions when interacted with.

- Place it: `place button "Name" at world x,y`
- Memory: 50 each; at most 300 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Button pressed". Wires in: "Activate button", "Deactivate button".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Button Message`: text (max 128). Starts as Interact. The message shown to player when they become within interaction distance of the button.
  - `When button pressed, transmit on`: channel name (max 100) (the device sends on it). When the button is pressed, the device sends a signal on the selected channel.
  - `Visible In-Game`: Yes · No. Starts as Yes. Is the button visible to players in-game?
  - `Interaction Duration`: Instant · 1 Second · 3 Seconds · 5 Seconds. Starts as 1 Second. How long does the player have to interact to press the button?
  - `Active On Game Start`: Yes · No. Starts as Yes. Can the button be pressed when the game starts?
  - `Activate button when receiving on`: channel name (max 100) (the device listens on it). Activate the button when the device receives a signal from the selected channel.
  - `Deactivate button when receiving on`: channel name (max 100) (the device listens on it). Deactivate the button when the device receives a signal from the selected channel.
  - `Active Scope`: global · player · team. Starts as global. When the button is activated/deactivated, who does it apply to?
  - `Interaction Radius`: 75 to 300. Starts as 100.
  - `Size`: 20 to 100. Starts as 26.

### Camera Point

Move the camera to a specific location.

- Place it: `place camera point "Name" at world x,y`
- Memory: 100 each; at most 5,000 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate camera point", "Deactivate camera point".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Activate point when receiving on`: channel name (max 100) (the device listens on it). Activate the camera point when the device receives a signal from the selected channel.
  - `Deactivate point when receiving on`: channel name (max 100) (the device listens on it). Deactivate the camera point when the device receives a signal from the selected channel.

### Camera View

Set the bounds that players are allowed to see within.

- Place it: `place camera view "Name" at world x,y`
- Memory: 150 each; at most 128 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Width`: 500 to 50000. Starts as 1000.
  - `Height`: 500 to 50000. Starts as 1000.

### Character

Place a Gim on your map to be used for decoration or as an NPC.

- Place it: `place character "Name" at world x,y`
- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.
- Memory: 200 each; at most 300 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Interacted with character". Wires in: "Activate character", "Deactivate character".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Gim`: skin name. Starts as character_hamster. Set the Gim for this character.
  - `Interaction Enabled`: Yes · No. Starts as Yes. Can the player interact with the character?
  - `Character Message`: text (max 128). Starts as Talk. The message shown to player when they become within interaction distance of the character. *Only when `Interaction Enabled` is Yes.*
  - `Direction`: Right · Left. Starts as Right. Which way is the character facing?
  - `Use Natural Depth`: Yes · No. Starts as Yes. Automatically set the the depth of the character based on their position. Disable to customize the depth via the layers panel.
  - `When interact with character, transmit on`: channel name (max 100) (the device sends on it). When interact with character, the device sends a signal on the selected channel. *Only when `Interaction Enabled` is Yes.*
  - `Interaction Duration`: Instant · 1 Second · 3 Seconds · 5 Seconds. Starts as 1 Second. How long does it takes to trigger the interaction? *Only when `Interaction Enabled` is Yes.*
  - `Active On Game Start`: Yes · No. Starts as Yes. Can the player interact with character when the game starts?
  - `Activate character when receiving on`: channel name (max 100) (the device listens on it). Activate the character when the device receives a signal from the selected channel.
  - `Deactivate character when receiving on`: channel name (max 100) (the device listens on it). Deactivate the character when the device receives a signal from the selected channel.
  - `Active Scope`: global · player · team. Starts as global. When the character is activated/deactivated, who does it apply to?
  - `Interaction Radius`: 75 to 300. Starts as 100.

### Checker

Trigger actions depending on certain conditions.

- Place it: `place checker "Name" at world x,y`
- Memory: 35 each; at most 5,000 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Check passes", "Check fails". Wires in: "Run check".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Check when receiving on`: channel name (max 100) (the device listens on it). Run the check when the device receives a signal from the selected channel.
  - `When the check passes, transmit on`: channel name (max 100) (the device sends on it). When the check passes, the device sends a signal on the selected channel.
  - `When the check fails, transmit on`: channel name (max 100) (the device sends on it). When the check fails, the device sends a signal on the selected channel.
  - `Check Type` (written as the key `check1Type` when the label alone is not enough): None · Item Amount · Value Of Property · Score Amount. Starts as Item Amount. Select what you want to check for. *Only when `Number Of Checks` is 1 or more.*
  - `Comparison` (written as the key `check1ScoreComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the score. *Only when `Check Type` (`check1Type`) is Score Amount and `Number Of Checks` is 1 or more.*
  - `Value` (written as the key `check1ScoreValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check1Type`) is Score Amount and `Number Of Checks` is 1 or more.*
  - `Property` (written as the key `check1PropertyName` when the label alone is not enough): property name (max 64). The name of the property to check for. The corresponding property must be a number to work properly. *Only when `Check Type` (`check1Type`) is Value Of Property and `Number Of Checks` is 1 or more.*
  - `Comparison` (written as the key `check1PropertyComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the property. *Only when `Check Type` (`check1Type`) is Value Of Property and `Number Of Checks` is 1 or more.*
  - `Value` (written as the key `check1PropertyValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check1Type`) is Value Of Property and `Number Of Checks` is 1 or more.*
  - `Item` (written as the key `check1ItemId` when the label alone is not enough): item name. The item whose amount to check for. *Only when `Check Type` (`check1Type`) is Item Amount and `Number Of Checks` is 1 or more.*
  - `Comparison` (written as the key `check1ItemComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the item amount. *Only when `Check Type` (`check1Type`) is Item Amount and `Number Of Checks` is 1 or more.*
  - `Value` (written as the key `check1ItemValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check1Type`) is Item Amount and `Number Of Checks` is 1 or more.*
  - `Check Type` (written as the key `check2Type` when the label alone is not enough): None · Item Amount · Value Of Property · Score Amount. Starts as Item Amount. Select what you want to check for. *Only when `Number Of Checks` is 2 or more.*
  - `Comparison` (written as the key `check2ScoreComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the score. *Only when `Check Type` (`check2Type`) is Score Amount and `Number Of Checks` is 2 or more.*
  - `Value` (written as the key `check2ScoreValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check2Type`) is Score Amount and `Number Of Checks` is 2 or more.*
  - `Property` (written as the key `check2PropertyName` when the label alone is not enough): property name (max 64). The name of the property to check for. The corresponding property must be a number to work properly. *Only when `Check Type` (`check2Type`) is Value Of Property and `Number Of Checks` is 2 or more.*
  - `Comparison` (written as the key `check2PropertyComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the property. *Only when `Check Type` (`check2Type`) is Value Of Property and `Number Of Checks` is 2 or more.*
  - `Value` (written as the key `check2PropertyValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check2Type`) is Value Of Property and `Number Of Checks` is 2 or more.*
  - `Item` (written as the key `check2ItemId` when the label alone is not enough): item name. The item whose amount to check for. *Only when `Check Type` (`check2Type`) is Item Amount and `Number Of Checks` is 2 or more.*
  - `Comparison` (written as the key `check2ItemComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the item amount. *Only when `Check Type` (`check2Type`) is Item Amount and `Number Of Checks` is 2 or more.*
  - `Value` (written as the key `check2ItemValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check2Type`) is Item Amount and `Number Of Checks` is 2 or more.*
  - `Check Type` (written as the key `check3Type` when the label alone is not enough): None · Item Amount · Value Of Property · Score Amount. Starts as Item Amount. Select what you want to check for. *Only when `Number Of Checks` is 3 or more.*
  - `Comparison` (written as the key `check3ScoreComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the score. *Only when `Check Type` (`check3Type`) is Score Amount and `Number Of Checks` is 3 or more.*
  - `Value` (written as the key `check3ScoreValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check3Type`) is Score Amount and `Number Of Checks` is 3 or more.*
  - `Property` (written as the key `check3PropertyName` when the label alone is not enough): property name (max 64). The name of the property to check for. The corresponding property must be a number to work properly. *Only when `Check Type` (`check3Type`) is Value Of Property and `Number Of Checks` is 3 or more.*
  - `Comparison` (written as the key `check3PropertyComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the property. *Only when `Check Type` (`check3Type`) is Value Of Property and `Number Of Checks` is 3 or more.*
  - `Value` (written as the key `check3PropertyValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check3Type`) is Value Of Property and `Number Of Checks` is 3 or more.*
  - `Item` (written as the key `check3ItemId` when the label alone is not enough): item name. The item whose amount to check for. *Only when `Check Type` (`check3Type`) is Item Amount and `Number Of Checks` is 3 or more.*
  - `Comparison` (written as the key `check3ItemComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the item amount. *Only when `Check Type` (`check3Type`) is Item Amount and `Number Of Checks` is 3 or more.*
  - `Value` (written as the key `check3ItemValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check3Type`) is Item Amount and `Number Of Checks` is 3 or more.*
  - `Check Type` (written as the key `check4Type` when the label alone is not enough): None · Item Amount · Value Of Property · Score Amount. Starts as Item Amount. Select what you want to check for. *Only when `Number Of Checks` is 4 or more.*
  - `Comparison` (written as the key `check4ScoreComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the score. *Only when `Check Type` (`check4Type`) is Score Amount and `Number Of Checks` is 4 or more.*
  - `Value` (written as the key `check4ScoreValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check4Type`) is Score Amount and `Number Of Checks` is 4 or more.*
  - `Property` (written as the key `check4PropertyName` when the label alone is not enough): property name (max 64). The name of the property to check for. The corresponding property must be a number to work properly. *Only when `Check Type` (`check4Type`) is Value Of Property and `Number Of Checks` is 4 or more.*
  - `Comparison` (written as the key `check4PropertyComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the property. *Only when `Check Type` (`check4Type`) is Value Of Property and `Number Of Checks` is 4 or more.*
  - `Value` (written as the key `check4PropertyValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check4Type`) is Value Of Property and `Number Of Checks` is 4 or more.*
  - `Item` (written as the key `check4ItemId` when the label alone is not enough): item name. The item whose amount to check for. *Only when `Check Type` (`check4Type`) is Item Amount and `Number Of Checks` is 4 or more.*
  - `Comparison` (written as the key `check4ItemComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the item amount. *Only when `Check Type` (`check4Type`) is Item Amount and `Number Of Checks` is 4 or more.*
  - `Value` (written as the key `check4ItemValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check4Type`) is Item Amount and `Number Of Checks` is 4 or more.*
  - `Check Type` (written as the key `check5Type` when the label alone is not enough): None · Item Amount · Value Of Property · Score Amount. Starts as Item Amount. Select what you want to check for. *Only when `Number Of Checks` is 5 or more.*
  - `Comparison` (written as the key `check5ScoreComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the score. *Only when `Check Type` (`check5Type`) is Score Amount and `Number Of Checks` is 5 or more.*
  - `Value` (written as the key `check5ScoreValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check5Type`) is Score Amount and `Number Of Checks` is 5 or more.*
  - `Property` (written as the key `check5PropertyName` when the label alone is not enough): property name (max 64). The name of the property to check for. The corresponding property must be a number to work properly. *Only when `Check Type` (`check5Type`) is Value Of Property and `Number Of Checks` is 5 or more.*
  - `Comparison` (written as the key `check5PropertyComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the value of the property. *Only when `Check Type` (`check5Type`) is Value Of Property and `Number Of Checks` is 5 or more.*
  - `Value` (written as the key `check5PropertyValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check5Type`) is Value Of Property and `Number Of Checks` is 5 or more.*
  - `Item` (written as the key `check5ItemId` when the label alone is not enough): item name. The item whose amount to check for. *Only when `Check Type` (`check5Type`) is Item Amount and `Number Of Checks` is 5 or more.*
  - `Comparison` (written as the key `check5ItemComparison` when the label alone is not enough): Less Than · Equal To · Greater Than. Starts as Equal To. How to compare the item amount. *Only when `Check Type` (`check5Type`) is Item Amount and `Number Of Checks` is 5 or more.*
  - `Value` (written as the key `check5ItemValue` when the label alone is not enough): -1000000000000000000 to 1000000000000000000. Starts as 1. The value used for comparison. *Only when `Check Type` (`check5Type`) is Item Amount and `Number Of Checks` is 5 or more.*
  - `Number Of Checks`: 1 · 2 · 3 · 4 · 5. Starts as 1. Run up-to 5 unique checks.
  - `Pass Condition`: All Checks Must Pass · Any Check Can Pass. Starts as All Checks Must Pass. In order for the device to transmit a pass, do all checks need to pass or just one of them? *Only when `Number Of Checks` is 2 or more.*

### Checkpoint

A respawn point for players.

- Place it: `place checkpoint "Name" at world x,y`
- Memory: 40 each; at most 256 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Checkpoint activated". Wires in: "Set as active checkpoint".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Visible In-Game`: Yes · No. Starts as Yes. Is the checkpoint visible to players in-game?
  - `Play Audio`: Yes · No. Starts as Yes. Play audio when the checkpoint is activated. *Only when `Visible In-Game` is not No.*
  - `Activation Limit`: Infinite · Once. Starts as Infinite. How many times can a player activate this checkpoint?
  - `Set as active checkpoint when receiving on`: channel name (max 100) (the device listens on it). Set as active checkpoint when the device receives a signal from the selected channel.
  - `When checkpoint activated, transmit on`: channel name (max 100) (the device sends on it). When the this checkpoint is activated for a player, the device sends a signal on the selected channel.
  - `Width`: 65 to 300. Starts as 125.

### Counter

Keep track of how many times something has been done.

- Place it: `place counter "Name" at world x,y`
- Memory: 25 each; at most 512 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Target value reached". Wires in: "Increment counter", "Decrement counter", "Reset counter".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Starting Value`: -999999999 to 999999999. Starts as 0. The value the counter starts at.
  - `Increment counter when receiving on`: channel name (max 100) (the device listens on it). Increment the counter by 1 when the device receives a signal from the selected channel.
  - `Decrement counter when receiving on`: channel name (max 100) (the device listens on it). Decrement the counter by 1 when the device receives a signal from the selected channel.
  - `Visible In-Game`: Yes · No. Starts as Yes. Should the counter be visible in-game?
  - `Count Scope`: global · player · team. Starts as global. When the count is updated, it applies to who?
  - `Reset counter when receiving on`: channel name (max 100) (the device listens on it). Reset the counter to the starting value when the device receives a signal from the selected channel.
  - `Update Property`: Yes · No. Starts as No. When the counter value changes, update a property.
  - `Property To Update`: property name (max 64). The name of the property to update. Must be a number property to work correctly. *Only when `Update Property` is Yes.*
  - `Use Target Value`: Yes · No. Starts as No. Have a target number for the counter to reach.
  - `Target Value`: number. Starts as 10. The target number the counter is working towards. *Only when `Use Target Value` is Yes.*
  - `When target reached, transmit on`: channel name (max 100) (the device sends on it). When the target value is reached, the device sends a signal on the selected channel. *Only when `Use Target Value` is Yes.*

### Crafting Recipe

Configure recipes that can be crafted with a crafting table.

- Place it: `place crafting recipe "Name" at world x,y`
- Memory: 15 each; at most 5,000 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Recipe begins crafting", "Recipe crafted". Wires in: "Activate recipe", "Deactivate recipe".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Crafted Item`: item name. Item crafted by this recipe.
  - `Amount To Craft`: 1 to 999999999999999. Starts as 1. Amount of item crafted by this recipe.
  - `Ingredient Count`: 1 · 2 · 3 · 4 · 5. Starts as 2. Number of ingredients required to craft this item.
  - `Ingredient #1`: item name. Select an item required to craft this recipe. *Only when `Ingredient Count` is 1 or more.*
  - `Ingredient #1 Amount`: 1 to 999999999999999. Starts as 3. How much of this item is required to craft this recipe? *Only when `Ingredient Count` is 1 or more.*
  - `Ingredient #2`: item name. Select an item required to craft this recipe. *Only when `Ingredient Count` is 2 or more.*
  - `Ingredient #2 Amount`: 1 to 999999999999999. Starts as 3. How much of this item is required to craft this recipe? *Only when `Ingredient Count` is 2 or more.*
  - `Ingredient #3`: item name. Select an item required to craft this recipe. *Only when `Ingredient Count` is 3 or more.*
  - `Ingredient #3 Amount`: 1 to 999999999999999. Starts as 3. How much of this item is required to craft this recipe? *Only when `Ingredient Count` is 3 or more.*
  - `Ingredient #4`: item name. Select an item required to craft this recipe. *Only when `Ingredient Count` is 4 or more.*
  - `Ingredient #4 Amount`: 1 to 999999999999999. Starts as 3. How much of this item is required to craft this recipe? *Only when `Ingredient Count` is 4 or more.*
  - `Ingredient #5`: item name. Select an item required to craft this recipe. *Only when `Ingredient Count` is 5 or more.*
  - `Ingredient #5 Amount`: 1 to 999999999999999. Starts as 3. How much of this item is required to craft this recipe? *Only when `Ingredient Count` is 5 or more.*
  - `Time To Craft`: Instant · 1 Second · 3 Seconds · 5 Seconds · 10 Seconds · 20 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 4 Minutes · 5 Minutes · 10 Minutes · 15 Minutes · 20 Minutes. Starts as Instant. How long does it take to craft this item?
  - `Item Expiration`: Yes · No. Starts as No. Should the item expire after a certain amount of time?
  - `Item Expiration Time`: 5 Seconds · 10 Seconds · 20 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 4 Minutes · 5 Minutes · 10 Minutes · 15 Minutes · 20 Minutes. Starts as 5 Seconds. How long until the item expires? *Only when `Item Expiration` is Yes.*
  - `Group`: text. If set, this recipe will only be available at tables with a matching group.
  - `Active On Game Start`: Yes · No. Starts as Yes. Is this recipe available to craft when the game starts?
  - `When item begins crafting, transmit on`: channel name (max 100) (the device sends on it). When item begins crafting, the device sends a signal on the selected channel.
  - `When item is crafted, transmit on`: channel name (max 100) (the device sends on it). When item is crafted, the device sends a signal on the selected channel.
  - `Active Scope`: global · player · team. Starts as global. When activated/deactivated, who does it apply to?
  - `Activate recipe when receiving on`: channel name (max 100) (the device listens on it). Activate recipe when the device receives a signal from the selected channel.
  - `Deactivate recipe when receiving on`: channel name (max 100) (the device listens on it). Deactivate recipe when the device receives a signal from the selected channel.

### Crafting Table

Add crafting or farming mechanics into your map!

- Place it: `place crafting table "Name" at world x,y`
- Memory: 250 each; at most 100 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Item begins crafting", "Item crafted", "Item collected", "Item expires". Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Style`: Crafting Table · Farming Plot. Starts as Crafting Table. Set the look and appearance of this crafting table. Only in top-down maps.
  - `Crafting Scope`: global · player · team. Starts as global. The status of the crafting table (crafting, ready to collect, etc) is scoped to who?
  - `Crafting Group`: text. If set, the crafting table will only be able to craft recipes with a matching group.
  - `Allow Crafter To Collect First`: Yes · No. Starts as Yes. When an item is crafted, does the crafter get the first chance to collect it?
  - `When item begins crafting, transmit on`: channel name (max 100) (the device sends on it). When an item begins crafting, the device sends a signal on the selected channel.
  - `When item finishes crafting, transmit on`: channel name (max 100) (the device sends on it). When an item finishes crafting, the device sends a signal on the selected channel.
  - `When item is collected, transmit on`: channel name (max 100) (the device sends on it). When an item is collected, the device sends a signal on the selected channel.
  - `When item expires, transmit on`: channel name (max 100) (the device sends on it). When an item expires, the device sends a signal on the selected channel.

### Custom Shape

Create custom shapes to use as props in your map!

- Place it: `place custom shape "Name" at world x,y`
- Memory: 75 each; at most 512 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Show shape", "Hide shape", "Start shape animation".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Shape`: the id of a shape drawn in Gimkit's own editor (a script cannot make one). Select a custom shape to use.
  - `Color`: color (#rrggbb). Starts as #ffffff. The color of the shape.
  - `Fill`: Yes · No. Starts as No. Fill the enclosed areas of the shape with color.
  - `Border Color`: color (#rrggbb). Starts as #000000. The color of the shape's border.
  - `Border Width`: 0 to 64. Starts as 32. Modify the size of the border.
  - `Visible On Game Start`: Yes · No. Starts as Yes. Is the shape visible when the game begins?
  - `Show when receiving on`: channel name (max 100) (the device listens on it). Show the shape when the device receives a signal from the selected channel.
  - `Hide when receiving on`: channel name (max 100) (the device listens on it). Hide the shape when the device receives a signal from the selected channel.
  - `Shape Scope`: global · player · team. Starts as global. When the shape is shown/hidden or animated, who does it apply to?
  - `Width`: 1 to 2048. Starts as 512.
  - `Height`: 1 to 2048. Starts as 512.
  - `Angle`: 0 to 360. Starts as 0.
  - `Animation`: None · Pulse · Spin clockwise · Spin counterclockwise. Starts as None. Select an animation that plays on the shape.
  - `Animation duration`: 0.1 to 10, in steps of 0.1. Starts as 2. How long it takes to play the animation (in seconds). *Only when `Animation` is not None.*
  - `Loop animation`: Yes · No. Starts as No. Should the animation loop after it finishes? *Only when `Animation` is not None.*
  - `Animation loop delay`: 0 to 10, in steps of 0.1. Starts as 0.5. How long to wait (in seconds) before restarting the animation. *Only when `Animation` is not None and `Loop animation` is not No.*
  - `Animate on game start`: Yes · No. Starts as No. Should the shape be animating when the game starts? *Only when `Animation` is not None and `Loop animation` is not No.*
  - `Animate when receiving on`: channel name (max 100) (the device listens on it). Animate the shape when the device receives a signal from the selected channel. *Only when `Animation` is not None and `Loop animation` is not No.*

### Damage Boost

Increase the amount of damage a player deals.

- Place it: `place damage boost "Name" at world x,y`
- Memory: 30 each; at most 32 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate damage boost", "Deactivate damage boost".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Boost Amount`: 0.25x · 0.5x · 0.75x · 1x · 1.25x · 1.5x · 1.75x · 2x · 2.5x · 3x · 4x · 5x · 6x · 7x · 8x · 9x · 10x. Starts as 2x. When a deals damage, multiply the amount by this value.
  - `Boost Duration`: Forever · 5 Seconds · 10 Seconds · 20 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 5 Minutes. Starts as 30 Seconds. How long the boost lasts for.
  - `Activate boost when receiving on`: channel name (max 100) (the device listens on it). Activate the damage boost when the device receives a signal from the selected channel.
  - `Deactivate boost when receiving on`: channel name (max 100) (the device listens on it). Deactivate the damage boost when the device receives a signal from the selected channel.

### Damager

Deal a specific amount of a damage to a player.

- Place it: `place damager "Name" at world x,y`
- Memory: 30 each; at most 128 in a map.
- Block code runs on its events "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Damage Player (Custom Amount) — does something; takes a number: `damage(10)`
- Wires out: none. Wires in: "Damage player", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Damage Amount`: 1 to 10000. Starts as 15. The amount of damage to deal to the player.
  - `Damage player when receiving on`: channel name (max 100) (the device listens on it). Damage the triggering player when the device receives a signal from the selected channel.
  - `Knockout Activity Feed Message`: text. When the damage applied knocks out a player, this message will be displayed in the activity feed. Use {name} to insert the player's name.

### Dialogue

A dialogue box that can be interacted with to create rich conversations.

- Place it: `place dialogue "Name" at world x,y`
- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.
- Memory: 50 each; at most 200 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "First call to action clicked", "Second call to action clicked", "Third call to action clicked", "Fourth call to action clicked", "Dialogue closed". Wires in: "Open dialogue", "Close dialogue".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Message`: text (max 512). Text content to display in the dialogue box.
  - `Gim`: skin name. Set a Gim speaking the dialogue.
  - `Open when receiving on`: channel name (max 100) (the device listens on it). Open when the device receives a signal from the selected channel.
  - `Action #1`: text (max 64). Text to display on action button #1.
  - `Action #1 channel`: channel name (max 100) (the device sends on it). When the first action button is clicked, the device sends a signal on the selected channel.
  - `Action #2`: text (max 64). Text to display on action button #2.
  - `Action #2 channel`: channel name (max 100) (the device sends on it). When the second action button is clicked, the device sends a signal on the selected channel.
  - `Action #3`: text (max 64). Text to display on action button #3.
  - `Action #3 channel`: channel name (max 100) (the device sends on it). When the third action button is clicked, the device sends a signal on the selected channel.
  - `Action #4`: text (max 64). Text to display on action button #4.
  - `Action #4 channel`: channel name (max 100) (the device sends on it). When the fourth action button is clicked, the device sends a signal on the selected channel.
  - `Dialogue Group`: text. Set a group to show actions from matching Dialogue Action Devices.
  - `Font`: Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · Fugaz One · Outfit · PT Mono · Space Grotesk · Lobster · Zeyada · Titan One · Rye · Caprasimo. Starts as Rubik. Select the font for the text.
  - `Typewriter Effect`: Yes · No. Starts as Yes. Write out the message with a typewriter effect.
  - `Darken Background`: Yes · No. Starts as Yes. Darken the background behind the dialogue box.
  - `Close when receiving on`: channel name (max 100) (the device listens on it). Close when the device receives a signal from the selected channel.
  - `When closed, transmit on`: channel name (max 100) (the device sends on it). When the dialogue is closed, the device sends a signal on the selected channel.

### Dialogue Action

An action button that can be clicked on in the Dialogue Device.

- Place it: `place dialogue action "Name" at world x,y`
- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.
- Memory: 25 each; at most 512 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Action clicked". Wires in: "Activate action", "Deactivate action".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Text`: text (max 64). Text displayed on the action button.
  - `When action clicked, transmit on`: channel name (max 100) (the device sends on it). When the action is clicked, the device sends a signal on the selected channel.
  - `Dialogue Group`: text. This action will be displayed on all Dialogue devices with the same group name.
  - `Active Scope`: global · player · team. Starts as global. When the action is activated/deactivated, who does it apply to?
  - `Active on Game Start`: Yes · No. Starts as Yes. Is this action active when the game starts?
  - `Deactivate After Use`: Yes · No. Starts as No. Deactivate the action after it is clicked.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the action when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the action when the device receives a signal from the selected channel.

### End Game

Nothing lasts forever. End the game with this device.

- Place it: `place end game "Name" at world x,y`
- Memory: 10 each; at most 16 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "End the game".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `End the game when receiving on`: channel name (max 100) (the device listens on it). End the game when the device receives a signal from the selected channel.

### End of Game Widget

Create widgets to show information at the end of the game.

- Place it: `place end of game widget "Name" at world x,y`
- Memory: 10 each; at most 24 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate widget", "Deactivate widget".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Widget Type`: Statistic · Game Time. Starts as Statistic. What type of the widget should be display?
  - `Widget Placement`: Featured · Primary · Secondary. Starts as Primary. Featured widgets sit above all content. Primary widgets sit above the leaderboard. Secondary widgets sit beneath the leaderboard.
  - `Property`: property name. Name of the property used for the statistic. Should match up with a Property Device. *Only when `Widget Type` is Statistic.*
  - `Label` (written as the key `gameTimeLabel` when the label alone is not enough): text. Text to display alongside the game time. *Only when `Widget Type` is Game Time.*
  - `Label` (written as the key `statisticLabel` when the label alone is not enough): text. Text to display alongside the statistic. *Only when `Widget Type` is Statistic.*
  - `Show To`: Everybody · Players · Game Host Only. Starts as Everybody. Who should see the widget at the end of the game?
  - `Active On Game Start`: Yes · No. Starts as Yes. Is this widget ready to be shown at the end of the game by default?
  - `Active Scope`: global · player · team. Starts as player. When activated/deactivated, who does it apply to?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the widget when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the widget when the device receives a signal from the selected channel.

### Flag

A flag that can be carried around and used for Capture The Flag games.

- Place it: `place flag "Name" at world x,y`
- Memory: 450 each; at most 6 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Flag captured", "Flag dropped", "Flag picked up", "Flag returned to base", "Flag manually returned to base", "Flag picked up from base". Wires in: "Capture flag", "Drop flag", "Return flag to base".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Flag Color`: Black · Blue · Green · Orange · Purple · Red · White. Starts as Black. The color of the flag that is spawned.
  - `Protecting Team`: Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Team 1. The team that this flag belongs to. Players on this team won't be able to pick up the flag.
  - `Use Safe Zone`: Yes · No. Starts as Yes. If enabled, an area will exist around the flag that will prevent the protecting team from entering it.
  - `Automatic Return To Base`: 1 to 999. Starts as 15. How long (in seconds) the flag will return to the base after it is dropped.
  - `Pickup Alert`: Yes · No. Starts as Yes. Send an alert to the protecting team when the flag is picked up.
  - `When flag captured, transmit on`: channel name (max 100) (the device sends on it). When the flag is captured, the device sends a signal on the selected channel.
  - `Capture the flag when receiving on`: channel name (max 100) (the device listens on it). Capture the flag and return it to the base when the device receives a signal from the selected channel.
  - `When flag picked up, transmit on`: channel name (max 100) (the device sends on it). When the flag is picked up, the device sends a signal on the selected channel.
  - `When flag picked up from the base, transmit on`: channel name (max 100) (the device sends on it). When the flag is picked up from the base, the device sends a signal on the selected channel.
  - `When flag dropped, transmit on`: channel name (max 100) (the device sends on it). When the flag is dropped, the device sends a signal on the selected channel.
  - `Drop the flag when receiving on`: channel name (max 100) (the device listens on it). Force the flag to drop when the device receives a signal from the selected channel.
  - `When flag returned to base, transmit on`: channel name (max 100) (the device sends on it). When the flag is returned to base, the device sends a signal on the selected channel.
  - `When flag returned to the base manually, transmit on`: channel name (max 100) (the device sends on it). When the flag is returned to the base manually, the device sends a signal on the selected channel.
  - `Return flag to base when receiving on`: channel name (max 100) (the device listens on it). Force the flag to return to base when the device receives a signal from the selected channel.
  - `Hidden Zone Radius`: 150 to 1000. Starts as 200.

### Flag Capture Zone

Automatically capture a flag when a player enters the zone with one.

- Place it: `place flag capture zone "Name" at world x,y`
- Memory: 300 for the first, 200 for each more; at most 64 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Flag captured". Wires in: "Activate zone", "Deactivate zone".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Flag Color`: Black · Blue · Green · Orange · Purple · Red · White. Starts as Black. The color of the flag the zone listens for. When a player enters the zone with a flag of this color, the flag is captured.
  - `Active On Game Start`: Yes · No. Starts as Yes. If enabled, the zone will be active when the game starts.
  - `Visible In Game`: Yes · No. Starts as No. Is the zone visible to players during the game?
  - `Background Color`: color (#rrggbb). Starts as #FFFFFF.
  - `When flag is captured in the zone, transmit on`: channel name (max 100) (the device sends on it). When the flag is captured in the zone, the device sends a signal on the selected channel.
  - `Activate zone when receiving on`: channel name (max 100) (the device listens on it). Activate the zone when the device receives a signal from the selected channel.
  - `Deactivate zone when receiving on`: channel name (max 100) (the device listens on it). Deactivate the zone when the device receives a signal from the selected channel.
  - `Width`: 100 to 7000. Starts as 400.
  - `Height`: 100 to 7000. Starts as 300.
  - `Angle`: number. Starts as 0.

### Game Overlay

Display text or a button on-screen for players during the game.

- Place it: `place game overlay "Name" at world x,y`
- Memory: 175 each; at most 32 in a map.
- Block code runs on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Set Text — does something; takes text: `text = "Hello"`
- Wires out: "Button pressed". Wires in: "Show overlay", "Hide overlay".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Overlay Type`: Text · Button · Tracked Item. Starts as Text. Type of overlay to show.
  - `Overlay Position`: Top Left · Top Right · Bottom Left · Bottom Right. Starts as Top Left. Which corner of the screen the overlay will appear in.
  - `Overlay Text`: text (max 64). The default text shown on the overlay. *Only when `Overlay Type` is not Tracked Item.*
  - `Tracked Item`: item name. The item & amount to show on the overlay. *Only when `Overlay Type` is Tracked Item.*
  - `Show Tracked Item Maximum Amount`: Yes · No. Starts as No. If enabled, the maximum amount of the tracked item will be shown (e.g: 70/100). *Only when `Overlay Type` is Tracked Item.*
  - `When button clicked, transmit on`: channel name (max 100) (the device sends on it). When a player clicks the overlay button, the device sends a signal on the selected channel. *Only when `Overlay Type` is Button.*
  - `Visible On Game Start`: Yes · No. Starts as Yes. Is the overlay visible when the game begins?
  - `Overlay Color`: color (#rrggbb). Starts as #ffffff. Background color of the overlay. *Only when `Overlay Type` is not Button.*
  - `Content Scope`: global · player · team. Starts as global. When the overlay content is updated, who is it applied to? *Only when `Overlay Type` is not Tracked Item.*
  - `Visibility Scope`: global · player · team. Starts as global. When the overlay is shown/hidden, who does it apply to?
  - `Show overlay when receiving on`: channel name (max 100) (the device listens on it). Show the overlay when the device receives a signal from the selected channel.
  - `Hide overlay when receiving on`: channel name (max 100) (the device listens on it). Hide the overlay when the device receives a signal from the selected channel.

### Health Granter

Grant a player health & shield.

- Place it: `place health granter "Name" at world x,y`
- Memory: 20 each; at most 100 in a map.
- Block code runs on its events "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Grant Player Health (Custom Amount) — does something; takes a number: `heal(10)`
- Wires out: none. Wires in: "Grant player health", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Amount`: 1 to 200. Starts as 25. Amount of health or shield to grant.
  - `Grant Type`: Health · Shield · Health, Then Shield. Starts as Health. Grant just health, just shield, or health first, then shield (if leftovers).
  - `Grant health when receiving on`: channel name (max 100) (the device listens on it). Grant health to the triggering player when the device receives a signal from the selected channel.

### Inventory Item Manager

Keep track of how much of a certain item a player has.

- Place it: `place inventory item manager "Name" at world x,y`
- Memory: 215 each; at most 75 in a map.
- Block code runs on its events "When amount of item changes" (`blocks "Name" { … }` means "When amount of item changes"; another one: `blocks "Name" when "<event>" { … }`).
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Get Amount Of Current Item — gives a number: `set X = amount()`
- Wires out: "Amount of item changes". Wires in: "Activate manager", "Clear item from inventory".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Item`: item name. The item this device manages.
  - `Use By Default`: Yes · No. Starts as Yes. Is this manager active for players by default?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate this manager for the triggering player when the device receives a signal from the selected channel.
  - `Set Maximum Amount`: Yes · No. Starts as No. Set a specific maximum amount a player is allowed to hold of this item.
  - `Maximum Amount`: 0 to 999999999999999. Starts as 10. The maximum amount a player is allowed to hold of this item. *Only when `Set Maximum Amount` is Yes.*
  - `Override Respawn Behavior`: Yes · No. Starts as No. Override the default respawn behavior of the item.
  - `Respawn Behavior`: Keep · Delete. Starts as Keep. Decide if the item should be deleted or kept when a player respawns. *Only when `Override Respawn Behavior` is Yes.*
  - `Show Item Alerts`: Yes · No. Starts as Yes. When a user collects this item, is an alert shown?
  - `Item amount changes when receiving on`: channel name (max 100) (the device listens on it). The amount of this item changes when the device receives a signal from the selected channel.
  - `Clear item from inventory when receiving on`: channel name (max 100) (the device listens on it). Remove all of this item from a player's inventory when the device receives a signal from the selected channel.
  - `Update Property`: Yes · No. Starts as No. When the item amount changes, update a property.
  - `Property To Update`: property name (max 64). The name of the property to update. Must be a number property to work correctly. *Only when `Update Property` is Yes.*

### Item Granter

Grant/remove items from a player's inventory.

- Place it: `place item granter "Name" at world x,y`
- Memory: 35 each; at most 300 in a map.
- Block code runs on its events "When item granted to player", "On wire pulse" (`blocks "Name" { … }` means "When item granted to player"; another one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Grant Player Selected Item — does something: `grant()`
  - Grant Player Selected Item (Custom Amount) — does something; takes a number: `grant(5)`
- Wires out: none. Wires in: "Grant item", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Item To Grant`: item name. Select the item granted to the player.
  - `Amount To Grant`: -999999999999999 to 999999999999999. Starts as 1. How much of the selected item should be granted/taken away?
  - `Grant item when receiving on`: channel name (max 100) (the device listens on it). Grant the item to the triggering player when the device receives a signal from the selected channel.
  - `Grant Strategy`: Overflow · Grant Safe Amount · Don't Grant. Starts as Overflow. When the inventory is full, how should the item be granted?
  - `Replace When Full`: Yes · No. Starts as No. When granting a gadget or usable item, should this granted item replace one of the player's existing items?
  - `Initial Gadget Projectiles`: 0 to 999, or none. If granting a gadget, set a custom amount of projectiles loaded into the gadget by default. If left empty, the gadget's default amount will be used.

### Item Image

Display an image of an item on the map.

- Place it: `place item image "Name" at world x,y`
- Memory: 15 each; at most 1,024 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Show item image", "Hide item image".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Item`: item name. Select an item to display an image of.
  - `Outline`: Yes · No. Starts as No. Show an outline around the item.
  - `Outline Color`: color (#rrggbb). Starts as #ffffff. Set the color of item's outline. *Only when `Outline` is Yes.*
  - `Outline Size`: Automatic · Custom. Starts as Automatic. Select what strategy to use for the size of the outline. *Only when `Outline` is Yes.*
  - `Custom Outline Size`: 1 to 50. Starts as 3. Set the size of the item outline. *Only when `Outline` is Yes and `Outline Size` is Custom.*
  - `Visible On Game Start`: Yes · No. Starts as Yes. Is the item image visible when the game begins?
  - `Visibility Scope`: global · player · team. Starts as global. When the item image is shown/hidden, who does it apply to?
  - `Show when receiving on`: channel name (max 100) (the device listens on it). Show the item image when the device receives a signal from the selected channel.
  - `Hide when receiving on`: channel name (max 100) (the device listens on it). Hide the item image when the device receives a signal from the selected channel.
  - `Size`: 32 to 512. Starts as 64.
  - `Angle`: number. Starts as 0.

### Item Spawner

Spawn items for players to collect.

- Place it: `place item spawner "Name" at world x,y`
- Memory: 20 for the first, 8 for each more; at most 100 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Item`: item name. The item to spawn for players to collect.
  - `Amount Of Item`: 1 to 999999999999999. Starts as 1. The amount of the selected item player receive when they collect it.
  - `Time Between Spawns`: Instant · 1 Second · 3 Seconds · 5 Seconds · 10 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 5 Minutes · 10 Minutes. Starts as 1 Second. When the item is collected, how long should it take before the item respawns?
  - `Respawn Scope`: global · player · team. Starts as global. The time between spawns is applied to who?

### Jump Crystal

Grant players additional jumps!

- Place it: `place jump crystal "Name" at world x,y`
- **Only in platformer maps.** An ordinary Creative map is top-down: there the build refuses this device. Ask the person which kind of map they have before using it.
- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.
- Memory: 50 each; at most 256 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate", "Deactivate".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Grant Mode`: Grant Jumps · Reset Jumps. Starts as Grant Jumps. Specify whether to grant or reset jumps.
  - `Jump Count`: 1 to 10. Starts as 1. The number of jumps to grant. *Only when `Grant Mode` is Grant Jumps.*
  - `Cooldown Time (Seconds)`: a number up to 120, in steps of 0.1. Starts as 1. After being used, how long does it take for the Jump Crystal to be usable again?
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the Jump Crystal active when the game starts?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate when the device receives a signal from the selected channel.
  - `Scope`: global · player · team. Starts as player. When the Jump Crystal is used or activated/deactivated, who does it apply to?

### Knockout Manager

Drop items and run actions when knockouts occur.

- Place it: `place knockout manager "Name" at world x,y`
- Memory: 10 each; at most 10 in a map.
- Block code runs on its events "On knockout" (`blocks "Name" { … }` means "On knockout"; another one: `blocks "Name" when "<event>" { … }`).
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Broadcast Message (As Knocked Out Player) On Channel — does something; takes text: `other broadcast "knocked-out"`
  - Get Property As Knocked Out Player — gives a value; takes text: `set V = other.prop("score")`
  - Knocked Player's Name — gives text: `set N = other.name`
  - Knocked Player's ID — gives text: `set N = other.id`
  - Set Property (As Knocked Out Player) — does something; takes text, a value: `other property score = 1`
  - Knocked Player's Team Number — gives a number: `set N = other.team`
- Wires out: "Target knocked out". Wires in: "Activate manager", "Deactivate manager".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Knockout Target`: Player · Sentry. Starts as Player. What entity to listen for knockouts.
  - `When target knocked out, transmit on`: channel name (max 100) (the device sends on it). When the specified target is knocked out, the device sends a signal on the selected channel.
  - `Grant Item`: Yes · No. Starts as No. Grant an item to the player when they are knocked out.
  - `Item To Grant`: item name. *Only when `Grant Item` is Yes.*
  - `Item Amount`: 1 to 999999999999999. Starts as 1. The amount of the item to grant. *Only when `Grant Item` is Yes.*
  - `Grant Strategy`: Grant Into Inventory · Drop On Player · Drop On Knocked Out Player. Starts as Grant Into Inventory. How to grant the dropped item. *Only when `Grant Item` is Yes.*
  - `Use Drop Chance`: Yes · No. Starts as No. Randomly determine if the item should be dropped. *Only when `Grant Item` is Yes.*
  - `Drop Chance`: 1 to 99. Starts as 50. The percentage chance of dropping the item. *Only when `Grant Item` is Yes and `Use Drop Chance` is Yes.*
  - `Active On Game Start`: Yes · No. Starts as Yes. Is this knockout manager active when the game starts?
  - `Active Scope`: global · player · team. Starts as global. When activated/deactivated, who does it apply to?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate when the device receives a signal from the selected channel.

### Laser Beam

A laser that deals damage to players that touch it.

- Place it: `place laser beam "Name" at world x,y`
- Memory: 250 for the first, 75 for each more; at most 100 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Player hit by laser". Wires in: "Activate laser", "Deactivate laser".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Damage Dealt`: 0 to 500000. Starts as 10. Amount of damage dealt to players when hit by the laser beam.
  - `Style`: Standard · Plant. Starts as Standard. Change the style of the laser beam emitters.
  - `Laser Color`: color (#rrggbb). Starts as #ff0000.
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the laser on when the game begins?
  - `Laser Group`: text. Set the name of a group this laser belongs to.
  - `Laser Scope`: global · player · team. Starts as global. When the laser is activated/deactivated, who does it apply to?
  - `When player hit, transmit on`: channel name (max 100) (the device sends on it). When a player is hit, the device sends a signal on the selected channel.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the laser when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the laser when the device receives a signal from the selected channel.
  - `Angle`: number. Starts as 0.
  - `Distance`: 75 to 3500. Starts as 350.
  - `Show Path`: Yes · No. Starts as Yes. When the laser is inactive, show a dotted path showing the start & end points.
  - `Show Start Point`: Yes · No. Starts as Yes. Show the starting point of the laser beam.
  - `Show End Point`: Yes · No. Starts as Yes. Show the ending point of the laser beam.

### Laser Beam Manager

Activate/deactivate multiple lasers at the same time.

- Place it: `place laser beam manager "Name" at world x,y`
- Memory: 32 each; at most 16 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate managed lasers", "Deactivate managed lasers".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Laser Group`: text. The group of lasers the manager will update. Leave empty to update all lasers without a group.
  - `Auto-Switch`: Yes · No. Starts as Yes. Automatically active & deactivate lasers at a set interval.
  - `Activated Duration`: 1 to 60, in steps of 0.1. Starts as 2. How long (in seconds) the lasers will be activated. *Only when `Auto-Switch` is not No.*
  - `Deactivated Duration`: 1 to 60, in steps of 0.1. Starts as 3. How long (in seconds) the lasers will be deactivated. *Only when `Auto-Switch` is not No.*
  - `Activate lasers when receiving on`: channel name (max 100) (the device listens on it). Activate the managed lasers when the device receives a signal from the selected channel.
  - `Deactivate lasers when receiving on`: channel name (max 100) (the device listens on it). Deactivate the managed lasers when the device receives a signal from the selected channel.

### Lifecycle

Run actions when lifecycle events occur in-game.

- Place it: `place lifecycle "Name" at world x,y`
- Memory: 50 each; at most 16 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Event occurs". Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Event`: Game Start · Player Joins Late · Player Knocks Out · Player Knocked Out · Player's Health Changes · Player Fires Gadget · Player Hit By Gadget · Game Ending. Starts as Game Start. Event the device listens for.
  - `When event occurs, transmit on`: channel name (max 100) (the device sends on it). When when the event occurs, the device sends a signal on the selected channel.

### Lucky Block

Grant players something special when they hit this block!

- Place it: `place lucky block "Name" at world x,y`
- **Needs a Season Ticket** on the person's Gimkit account (the SDK cannot check that). Ask before using it.
- Memory: 200 each; at most 200 in a map.
- Block code runs on its events "When hit" (`blocks "Name" { … }` means "When hit"; another one: `blocks "Name" when "<event>" { … }`).
- Wires out: "Block hit". Wires in: "Activate Lucky Block", "Deactivate Lucky Block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `When hit, transmit on`: channel name (max 100) (the device sends on it). When this Lucky Block is hit, the device sends a signal on the selected channel.
  - `Active On Game Start`: Yes · No. Starts as Yes. Can this Lucky Block be used when the game starts?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate this Lucky Block when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate this Lucky Block when the device receives a signal from the selected channel.
  - `Active & Recharge Scope`: global · player · team. Starts as global. Who shares this Lucky Block’s active state and recharge timer?
  - `Recharge Time`: 0 to 1000, in steps of 0.1. Starts as 3. How long (in seconds) does this Lucky Block take to recharge after being used? Set to 0 for no recharge time.
  - `Trigger Delay`: 0 to 5, in steps of 0.01. Starts as 0. After this Lucky Block is hit, how long (in seconds) does it wait before sending a signal through channels and wires?
  - `Scale`: 0.3 to 3, in steps of 0.1. Starts as 0.7.
  - `Show Shadow`: Yes · No. Starts as Yes. Is a shadow shown beneath this Lucky Block? Only in top-down maps.

### Movement Meter

Require a player to have an item to move around.

- Place it: `place movement meter "Name" at world x,y`
- Memory: 400 for the first, 100 for each more; at most 10 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Player runs out of movement resource", "Player reaches warning amount of movement resource". Wires in: "Activate Movement Meter", "Deactivate Movement Meter".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Tracked Item`: item name. The item tied to a player's movement speed.
  - `Item Drain Per Tick`: 1 to 1000000000. Starts as 1. The amount of the tracked item to remove from the player's inventory.
  - `Drain Interval`: Every 0.25 Seconds · Every 0.5 Seconds · Every 1 Second. Starts as Every 0.5 Seconds. How often to drain the tracked item from the player's inventory.
  - `Show Out Of Item Alert`: Yes · No. Starts as No. Show an alert when the player runs out of the tracked item.
  - `Out Of Item Alert Title`: text (max 128). The title of the alert. *Only when `Show Out Of Item Alert` is not No.*
  - `Warning Alert Content` (written as the key `outOfItemAlertContent` when the label alone is not enough): text (max 256). The content of the alert. *Only when `Show Out Of Item Alert` is not No.*
  - `When player runs out of tracked item, transmit on`: channel name (max 100) (the device sends on it). When the player runs out of the tracked item, the device sends a signal on the selected channel.
  - `Player Speed When Out Of Tracked Item`: 0 to 4, in steps of 0.01. Starts as 0. When the player runs out of the tracked item, what should their speed be set to? 1 is default speed, 0.5 is half speed, 2 is double speed, etc.
  - `Use As Default`: Yes · No. Starts as Yes. Use this Movement Meter for all players by default.
  - `Warning Amount`: 1 to 1000000000. Starts as 5. Transmit when the player has reaches than this amount or less of the tracked item.
  - `Show Warning Alert`: Yes · No. Starts as No. Show an alert when the player reaches the warning amount.
  - `Warning Alert Title`: text (max 128). The title of the warning alert. *Only when `Show Warning Alert` is not No.*
  - `Warning Alert Content` (written as the key `warningAlertContent` when the label alone is not enough): text (max 256). The content of the warning alert. *Only when `Show Warning Alert` is not No.*
  - `When warning amount reached, transmit on`: channel name (max 100) (the device sends on it). When the amount of the tracked item reaches the warning amount, the device sends a signal on the selected channel.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the movement meter when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the movement meter when the device receives a signal from the selected channel.

### Notification

Send an important message/alert to players.

- Place it: `place notification "Name" at world x,y`
- Memory: 15 each; at most 5,000 in a map.
- Block code runs on its events "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Send Notification — does something; takes text, text: `notify("Title", "Content")`
- Wires out: none. Wires in: "Send notification", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Notification Title`: text (max 128). Text shown on the notification in larger text.
  - `Notification Content`: text (max 512). Text shown on the notification in smaller text.
  - `Send notification when receiving on`: channel name (max 100) (the device listens on it). Send the notification when the device receives a signal from the selected channel.
  - `Notification Type`: None · Info · Success · Warning · Error. Starts as None.
  - `Notification Placement`: Top Right · Top Left · Bottom Right · Bottom Left. Starts as Top Right. Which corner of the screen the notification will appear in.
  - `Notification Duration` (written as the key `notificationDurationStrategy` when the label alone is not enough): Auto · Specific Time Amount. Starts as Auto. Set a manual duration or let the notification disappear automatically based off the length of the content.
  - `Notification Duration` (written as the key `customDurationSeconds` when the label alone is not enough): 1 to 30. Starts as 10. How long (in seconds) the notification sticks around. *Only when `Notification Duration` (`notificationDurationStrategy`) is Specific Time Amount.*
  - `Send Notification To`: Triggering Player · All On Triggering Player's Team · All On Triggering Player's Team, Except Triggering Player · Everybody. Starts as Triggering Player.

### Player Coordinates

Detect when a player's position changes and get their coordinates.

- Place it: `place player coordinates "Name" at world x,y`
- Memory: 3,500 each; at most 1 in a map.
- Block code runs on its events "When player position changes" (`blocks "Name" { … }` means "When player position changes"; another one: `blocks "Name" when "<event>" { … }`).
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Player's X Position — gives a number: `set X = playerx()`
  - Player's Y Position — gives a number: `set Y = playery()`
- Wires out: "Position Change Detected". Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `When player position changes, transmit on`: channel name (max 100) (the device sends on it). When a player's position changes, the device sends a signal on the selected channel.
  - `Update Properties`: Yes · No. Starts as No. When a player's position changes, update a property.
  - `X Position Property`: property name (max 64). The name of the property to update when the X position changes. Must be a number property to work correctly. *Only when `Update Properties` is Yes.*
  - `Y Position Property`: property name (max 64). The name of the property to update when the Y position changes. Must be a number property to work correctly. *Only when `Update Properties` is Yes.*

### Popup

Create modals & banners.

- Place it: `place popup "Name" at world x,y`
- Memory: 50 each; at most 200 in a map.
- Block code runs on its events "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Set Header — does something; takes text: `header("Hello")`
  - Set Content — does something; takes text: `content("Hello")`
- Wires out: "Popup closed", "Primary call to action clicked", "Secondary call to action clicked". Wires in: "Open popup", "Close popup", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Header Text`: text (max 256). Content shown in larger text.
  - `Content Text`: text (max 512). Content shown in smaller text. Use for descriptions & additional info.
  - `Open popup when receiving on`: channel name (max 100) (the device listens on it). Open the popup when the device receives a signal from the selected channel.
  - `Icon Image`: text (max 128). Small icon image shown above the header & content. Custom images are not allowed. Refer to the Gimkit Creative documentation for usage of icon images.
  - `Popup Style`: Modal · Banner. Starts as Modal. Modal: a large popup the obstructs the center of the screen. Banner: a smaller popup that slides up from the bottom. *Only when `Call To Action Style` is not List.*
  - `Call To Action Style`: Standard · List. Starts as Standard. Set to 'List' to use Popup Call To Action devices for dynamic call to actions.
  - `Popup Group`: text. Group this popup belongs to. If set, only Popup Call To Actions with a matching group will show for this popup. *Only when `Call To Action Style` is List.*
  - `Call To Action Label`: text (max 32). Label shown on call to action button. Leave empty for no call to action. *Only when `Call To Action Style` is Standard.*
  - `Call To Action Channel`: channel name (max 100) (the device sends on it). Channel to transmit on when call to action is clicked. *Only when `Call To Action Style` is Standard.*
  - `Secondary Call To Action Label`: text (max 32). Label shown on secondary call to action button. Leave empty for no secondary call to action. *Only when `Call To Action Style` is Standard.*
  - `Secondary Call To Action Channel`: channel name (max 100) (the device sends on it). Channel to transmit on when secondary call to action is clicked. *Only when `Call To Action Style` is Standard.*
  - `Content Scope`: global · player · team. Starts as global. When the content of the popup is updated, who does it apply to?
  - `Background Color`: color (#rrggbb). Starts as #FFFFFF. Background color of the popup. The text color will automatically adapt to be readable.
  - `Font`: Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · Fugaz One · Outfit · PT Mono · Space Grotesk · Lobster · Zeyada · Titan One · Rye · Caprasimo. Starts as Rubik. Select a font that fits the style of your popup.
  - `Closable By Player`: Yes · No. Starts as Yes. Are players allowed to close the popup once opened?
  - `Close popup when receiving on`: channel name (max 100) (the device listens on it). Close the popup when the device receives a signal from the selected channel.
  - `When popup closed, transmit on`: channel name (max 100) (the device sends on it). When popup closed, the device sends a signal on the selected channel.

### Popup Call To Action

List item to be used as a call to action in a popup.

- Place it: `place popup call to action "Name" at world x,y`
- Memory: 35 each; at most 500 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Call to action selected". Wires in: "Activate call to action", "Deactivate call to action".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Header Text`: text. Content shown in larger text.
  - `Context Text`: text. Content shown in smaller text. Use for descriptions & additional info.
  - `Image`: text. Image used for the call to action.
  - `When call to action selected, transmit on`: channel name (max 100) (the device sends on it). When a player selects this call to action, the device sends a signal on the selected channel.
  - `Popup Group`: text. Corresponding group of Popup Devices this call to action belongs to. If set, this call to action will only be shown on Popup Devices with the same group.
  - `Scope`: global · player · team. Starts as global. When this call to action is activated/deactivated, who does it apply to?
  - `Active On Game Start`: Yes · No. Starts as Yes. Is this call to action active when the game starts?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate this call to action when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate this call to action when the device receives a signal from the selected channel.

### Prop

- Place it: `place prop "Name" at world x,y { Prop = <a prop name from Part 5> }` — a Prop must be told which prop it shows.
- Memory: 10 each; at most 5,000 in a map.
- Block code runs on its events "When health changes" (`blocks "Name" { … }` means "When health changes"; another one: `blocks "Name" when "<event>" { … }`).
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Prop's Current Health — gives a number: `set H = prophealth()`
  - Prop's Current Health (Percent) — gives a number: `set H = prophealthpercent()`
  - Prop's Max Health — gives a number: `set H = propmaxhealth()`
- Wires out: "Prop made visible", "Prop made hidden", "Prop destroyed", "Prop hit". Wires in: "Show prop", "Hide prop", "Heal prop".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Prop ID`: text.
  - `Scale`: -10 to 10. Starts as 1.
  - `Angle`: -360 to 360. Starts as 0.
  - `Collision Enabled`: Yes · No. Starts as Yes. Does this prop have collision?
  - `Visible On Game Start`: Yes · No. Starts as Yes. Is this prop visible when the game starts?
  - `Scope`: global · player · team. Starts as global. Scope of the visibility and damage of the prop.
  - `Show prop when receiving on`: channel name (max 100) (the device listens on it). Show prop when the device receives a signal from the selected channel.
  - `Hide prop when receiving on`: channel name (max 100) (the device listens on it). Hide prop when the device receives a signal from the selected channel.
  - `Tint`: color (#rrggbb). Starts as #FFFFFF. Adjust the color tint of the prop.
  - `Alpha`: a number from 0.15 up, in steps of 0.01. Starts as 1. Adjust the transparency of the prop. 0 is invisible, 1 is fully visible.
  - `Flip`: Yes · No. Starts as No. Flip the prop to face the other direction.
  - `Shadows Enabled`: Yes · No. Starts as Yes. Does this prop cast a shadow? *Only when `Angle` is 0.* Only in top-down maps.
  - `Shadows Placement`: Floor · Beneath Prop. Starts as Floor. Are shadows cast to the floor or beneath the prop? *Only when `Shadows Enabled` is Yes and `Angle` is 0.* Only in top-down maps.
  - `Prop Damage Enabled`: Yes · No. Starts as No. If enabled, the prop can be damaged by player gadgets.
  - `Prop Health`: 1 to 999999999. Starts as 100. How much health does the prop have? *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Health Bar`: Off · On · When Hit. Starts as Off. Select the visibility of the health bar. *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Use Adaptive Health`: Yes · No. Starts as No. If enabled, the prop will increase in health with each player in-game. *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Adaptive Health Per Player`: 1 to 999999. Starts as 25. Amount of health to give the prop per additional player. *Only when `Prop Damage Enabled` is Yes and `Use Adaptive Health` is Yes and `Infinite Health` is No.*
  - `Safe Team`: No Safe Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as No Safe Team. Select a team that cannot damage this prop. *Only when `Prop Damage Enabled` is Yes.*
  - `When prop destroyed, transmit on`: channel name (max 100) (the device sends on it). When the prop is destroyed, the device sends a signal on the selected channel. *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Respawn Enabled`: Yes · No. Starts as No. Does the prop respawn with full health after being destroyed? *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Respawn Delay (Seconds)`: 0.5 to 999999999, in steps of 0.1. Starts as 3. How many seconds after being destroyed does the prop respawn? *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No and `Respawn Enabled` is Yes.*
  - `Heal Amount`: 1 to 999999999. Starts as 25. Amount of health to heal the prop when receiving a signal. *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*
  - `Heal prop when receiving on`: channel name (max 100) (the device listens on it). Heal prop when the device receives a signal from the selected channel. *Only when `Prop Damage Enabled` is Yes and `Infinite Health` is No.*

### Property

Core device to store data used in blocks.

- Place it: `place property "Name" at world x,y`
- Memory: 10 each; at most 128 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Property value changed". Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Property Name`: property name (max 64). Provide a unique name for this property.
  - `Property Type`: Text · Number · True/False. Starts as Text. Select a data type for this property.
  - `Default Value` (written as the key `defaultValueText` when the label alone is not enough): text (max 256). The default value for this property. *Only when `Property Type` is Text.*
  - `Default Value` (written as the key `defaultValueNumber` when the label alone is not enough): -99999999999 to 99999999999. Starts as 0. The default value for this property. *Only when `Property Type` is Number.*
  - `Default Value` (written as the key `defaultValueBoolean` when the label alone is not enough): True · False. Starts as True. The default value for this property. *Only when `Property Type` is True/False.*
  - `Property Scope`: global · player · team. Starts as global. When this property is updated, the value is applied to who?
  - `When property value changes, transmit on`: channel name (max 100) (the device sends on it). When the value of the property changes, the device sends a signal on the selected channel.
  - `Broadcast value change on game start`: Yes · No. Starts as No. When the game begins, should the property be marked as changed?

### Questioner

Bring in a kit for players to answer multiple choice questions.

- Place it: `place questioner "Name" at world x,y`
- Memory: 250 each; at most 6 in a map.
- Block code runs on its events "When question answered correctly", "When question answered incorrectly", "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Set Message Shown When Player Answers Correctly — does something; takes text: `block "Set Message Shown When Player Answers Correctly" "Hello"`
  - Set Message Shown When Player Answers Incorrectly — does something; takes text: `block "Set Message Shown When Player Answers Incorrectly" "Hello"`
- Wires out: "Question answered correctly", "Question answered incorrectly", "Question answering screen opened", "Question answering screen closed". Wires in: "Open question answering screen", "Close question answering screen", "Enable Questioner", "Disable Questioner", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Kit Link`: text (max 128). Paste in the link of the kit you want players to answer questions from.
  - `When question answered correctly, transmit on`: channel name (max 100) (the device sends on it). When a player answers a question correctly, the device sends a signal on the selected channel.
  - `When question answered incorrectly, transmit on`: channel name (max 100) (the device sends on it). When a player answers a question incorrectly, the device sends a signal on the selected channel.
  - `Open answering screen when receiving on`: channel name (max 100) (the device listens on it). Open the question answering screen when the device receives a signal from the selected channel.
  - `Closable by player`: Yes · No. Starts as Yes. Once the answering screen is opened, can it be closed by the player?
  - `Correct Answer Message`: text (max 48). The message shown to the player when they answer correctly.
  - `Incorrect Answer Message`: text (max 48). The message shown to the player when they answer incorrectly.
  - `Message Scope`: global · player · team. Starts as global. When the correct/incorrect message is updated from within Blocks, who does it apply to?
  - `Close answering screen when receiving on`: channel name (max 100) (the device listens on it). Close the question answering screen when the device receives a signal from the selected channel.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate when the device receives a signal from the selected channel.
  - `When answering screen opened, transmit on`: channel name (max 100) (the device sends on it). When the question answering screen is opened, the device sends a signal on the selected channel.
  - `When answering screen closed, transmit on`: channel name (max 100) (the device sends on it). When the question answering screen is closed, the device sends a signal on the selected channel.
  - `Sound`: None · Default · Gimkit (Classic). Starts as Default. Sounds played when a player answers a question correctly or incorrectly.
  - `Size`: 25 to 100. Starts as 48.

### Relay

Trigger events on behalf of other players.

- Place it: `place relay "Name" at world x,y`
- Memory: 20 each; at most 128 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Relay trigger". Wires in: "Trigger relay".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Relay Audience`: All Players · All Other Players · All Players On My Team · Random Player · All Players On Specific Team · Random Player On Specific Team · Single Player On Each Team. Starts as All Players. Select the audience to relay the message on behalf of.
  - `Team`: Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Team 1. Set the configured team for the audience. *Only when `Relay Audience` is All Players On Specific Team or Random Player On Specific Team.*
  - `Relay channel`: channel name (max 100) (the device sends on it). The channel the relayed message will be transmitted on for each player in the selected audience.
  - `Relay when receiving on`: channel name (max 100) (the device listens on it). Relay when the device receives a signal from the selected channel.

### Repeater

Repeat a task at a set interval.

- Place it: `place repeater "Name" at world x,y`
- Memory: 500 for the first, 400 for each more; at most 10 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Repeater runs task". Wires in: "Start repeater", "Stop repeater".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Start repeater when receiving on`: channel name (max 100) (the device listens on it). Start the repeater when the device receives a signal from the selected channel.
  - `When task occurs, transmit on`: channel name (max 100) (the device sends on it). When the repeater runs the task, the device sends a signal on the selected channel.
  - `Task Interval`: 0.5 to 600, in steps of 0.5. Starts as 5. How often (in seconds) the task will run.
  - `Stop Strategy`: After period of time · After number of repetitions · After receiving on a channel. Starts as After period of time. When the repeater will stop repeating the task.
  - `Time To Run`: 3 to 1800. Starts as 10. How long (in seconds) the repeater will run. *Only when `Stop Strategy` is After period of time.*
  - `Number of Repetitions`: 2 to 100. Starts as 5. How many times the repeater will run a task before stopping. *Only when `Stop Strategy` is After number of repetitions.*
  - `Stop repeater when receiving on`: channel name (max 100) (the device listens on it). Stop the repeater when the device receives a signal from the selected channel. *Only when `Stop Strategy` is After receiving on a channel.*
  - `Max Concurrent Tasks Per Player`: 1 to 8. Starts as 1. The maximum number of tasks that can be running at the same time for each player.
  - `Trigger Task On Start`: Yes · No. Starts as Yes. If enabled, the task will run when the repeater starts. If disabled, it will wait until the first interval to run the task.

### Respawn

Force a player to respawn.

- Place it: `place respawn "Name" at world x,y`
- Memory: 10 each; at most 16 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Respawn player".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Respawn player when receiving on`: channel name (max 100) (the device listens on it). Respawn the triggering player when the device receives a signal from the selected channel.

### Sentry

An AI enemy that will attempt to knockout other players.

- Place it: `place sentry "Name" at world x,y`
- Memory: 1,000 for the first, 500 for each more; at most 100 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Sentry knocked out". Wires in: "Activate sentry", "Deactivate sentry".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Gadget`: item name. Starts as zapper_common. The gadget the sentry will use to fire at players.
  - `Aim Accuracy`: Very Low · Low · Medium · High · Very High · Max. Starts as Medium. Customize how accurate the sentry is when aiming at players.
  - `Fire Rate`: Super Slow · Very Slow · Slow · Medium · Fast · Very Fast · Fastest. Starts as Medium. How quickly does the sentry fire projectiles?
  - `Sentry Scale`: 0.5 to 2, in steps of 0.1. Starts as 1. How large is the sentry?
  - `Sentry Health`: 1 to 100000. Starts as 100. How much health does the sentry have?
  - `Sentry Shield`: 0 to 100000. Starts as 0. How much shield does the sentry have?
  - `Show Health Bar`: Yes · No. Starts as No. Should a health bar be shown beneath the Sentry?
  - `Use Adaptive Health`: Yes · No. Starts as No. If enabled, the sentry will increase its health and shield based on the number of players in the game.
  - `Adaptive Health Amount`: 0 to 10000. Starts as 5. How much health should the sentry gain per player? *Only when `Use Adaptive Health` is not No.*
  - `Adaptive Shield Amount`: 0 to 10000. Starts as 5. How much shield should the sentry gain per player? *Only when `Use Adaptive Health` is not No.*
  - `Sentry Appearance`: skin name. Starts as character_sentryRobot. Change the appearance of the sentry.
  - `Sentry Team`: Team Sentry · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Team Sentry. Set the team the Sentry belongs to. The Sentry will not attack other players/sentries on the same team.
  - `Respawn Enabled`: Yes · No. Starts as Yes. Does the sentry respawn after getting knocked out?
  - `Respawn Duration (Seconds)`: 0 to 600. Starts as 10. When knocked out, how many seconds does the sentry take to respawn? *Only when `Respawn Enabled` is Yes.*
  - `Sentry Name`: text (max 24). Set a custom name for this sentry, shown when a player causes it to get knocked out.
  - `Range Radius`: 250 to 5000. Starts as 1000. How far away can the sentry detect players?
  - `Item Drop`: Yes · No. Starts as No. Does this sentry drop an item when knocked out?
  - `Dropped Item`: item name. What item does this sentry drop when knocked out? *Only when `Item Drop` is Yes.*
  - `Dropped Item Amount`: 1 to 999999999. Starts as 1. How many of the item does this sentry drop when knocked out? *Only when `Item Drop` is Yes.*
  - `When sentry knocked out, transmit on`: channel name (max 100) (the device sends on it). When the sentry is knocked out, the device sends a signal on the selected channel.
  - `Active on Game Start`: Yes · No. Starts as Yes. Is the sentry spawned in when the game starts?
  - `Activate sentry when receiving on`: channel name (max 100) (the device listens on it). Activate the sentry when the device receives a signal from the selected channel.
  - `Deactivate sentry when receiving on`: channel name (max 100) (the device listens on it). Deactivate the sentry when the device receives a signal from the selected channel.

### Spawn Pad

Set where players should be when the game begins.

- Place it: `place spawn pad "Name" at world x,y`
- Memory: 10 each; at most 200 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Visible In-Game`: Yes · No. Starts as No. Is the spawn pad visible when the game starts?
  - `Use During Phase`: All · Game · Pre-Game. Starts as All. Which phase of the game should this spawn pad be used?
  - `Allowed Team`: Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Any Team. Which team can spawn at this spawn pad?
  - `Allowed Player Type`: Everybody · Game Host · Players. Starts as Everybody. Which kinds of players can spawn at this spawn pad?

### Speed Modifier

Change how fast a player moves.

- Place it: `place speed modifier "Name" at world x,y`
- Memory: 10 each; at most 32 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Set player to configured speed".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Speed`: 0 to 4, in steps of 0.01. Starts as 1. Speed the player will move at. 1 is default speed, 0.5 is half speed, 2 is double speed, etc.
  - `Set player to configured speed when receiving on`: channel name (max 100) (the device listens on it). Set the triggering player to the configured speed when the device receives a signal from the selected channel.

### Starting Inventory

Give players items when the game begins.

- Place it: `place starting inventory "Name" at world x,y`
- Memory: 10 each; at most 64 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: none.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Item To Grant`: item name. The item that will be granted to the player at the start of the game.
  - `Granted Item Amount`: 1 to 999999999999999. Starts as 1. The amount of the item that will be granted to the player at the start of the game.
  - `Equip When Granted`: Yes · No. Starts as No. If the item is a gadget or usable, should it be automatically equipped when granted?

### Tag Zone

Allow players to tag each-other!

- Place it: `place tag zone "Name" at world x,y`
- Memory: 1,500 each; at most 6 in a map.
- Block code runs on its events "On player tags someone", "On player tagged by someone else" (name one: `blocks "Name" when "<event>" { … }`).
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Other Player's Name — gives text: `set N = other.name`
  - Other Player's Team Number — gives a number: `set N = other.team`
- Wires out: "Player tags someone", "Player gets tagged by someone else". Wires in: "Activate Tag Zone Device", "Deactivate Tag Zone Device".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Tagging Team`: Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Team 1. The team that is allowed to tag other players.
  - `When player tagged, transmit on`: channel name (max 100) (the device sends on it). When a player is tagged, the device sends a signal on the selected channel.
  - `When player tags another player, transmit on`: channel name (max 100) (the device sends on it). When a player tags another player, the device sends a signal on the selected channel.
  - `Respawn When Tagged`: Yes · No. Starts as Yes. Respawn the tagged player when they are tagged.
  - `Tag Area`: Entire Map · Zone. Starts as Entire Map. Set up tagging across the entire map or within a specific area.
  - `Tag Distance`: 0.5 to 3, in steps of 0.1. Starts as 1.5. Distance (in tiles) two players can be apart before a tag is registered.
  - `Active on Game Start`: Yes · No. Starts as Yes. Whether the tag zone is active when the game starts.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the tag zone when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the tag zone when the device receives a signal from the selected channel.
  - `Zone Width`: 350 to 100000. Starts as 500.
  - `Zone Height`: 350 to 100000. Starts as 500.

### Team Switcher

Switch a player to a different team.

- Place it: `place team switcher "Name" at world x,y`
- Memory: 7 each; at most 100 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Switch player to configured team".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Switch Strategy`: Random Team · Specific Team. Starts as Random Team. How to choose which team to switch to.
  - `Team`: Spectators · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Spectators. The team the player will switch to. *Only when `Switch Strategy` is Specific Team.*
  - `Switch to configured team when receiving on`: channel name (max 100) (the device listens on it). Switch to configured team when the device receives a signal from the selected channel.

### Teleporter

Teleport players from one location to another.

- Place it: `place teleporter "Name" at world x,y`
- Memory: 50 each; at most 300 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Player teleported here". Wires in: "Teleport player here", "Teleport player to target".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Group`: text (max 64). The group this teleporter belongs to.
  - `Target Group`: text (max 64). When a player enters, they will teleport to a teleporter with this group.
  - `When teleported here, transmit on`: channel name (max 100) (the device sends on it). When a player is teleported here, the device sends a signal on the selected channel.
  - `Teleport here when receiving on`: channel name (max 100) (the device listens on it). Teleport to this teleporter when the device receives a signal from the selected channel.
  - `Teleport to target when receiving on`: channel name (max 100) (the device listens on it). Teleport to the teleporter's target when the device receives a signal from the selected channel.
  - `Visible In-Game`: Yes · No. Starts as Yes. Whether the teleporter is visible in-game.

### Text

Place down text with your content & style.

- Place it: `place text "Name" at world x,y`
- Memory: 60 each; at most 400 in a map.
- Block code runs on its events "On wire pulse" (name one: `blocks "Name" when "<event>" { … }`); and on a channel: `blocks "Name" on <channel> { … }`.
- Its own blocks (only in block code on this device, besides the blocks every block code has):
  - Set Text — does something; takes text: `text = "Hello"`
  - Set Text Color To — does something; takes a colour: `textcolor("#ff0000")`
- Wires out: none. Wires in: "Show text", "Hide text", "Run wire pulse block".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Text`: text (max 256). Set the text to display.
  - `Text Size`: 6 to 144. Starts as 22. Set the font size.
  - `Content Scope`: global · player · team. Starts as global. When the content of the text changes, who does it apply to?
  - `Font`: Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · Fugaz One · Outfit · PT Mono · Space Grotesk · Lobster · Zeyada · Titan One · Rye · Caprasimo. Starts as Rubik. Select the font for the text.
  - `Text Color`: color (#rrggbb). Starts as #000000.
  - `Alpha`: 0.2 to 1, in steps of 0.01. Starts as 1. Set the transparency of the text. 1 is fully visible, 0 is invisible.
  - `Stroke Width`: 0 to 36. Starts as 0. Add a stroke traced around each letter.
  - `Stroke Color`: color (#rrggbb). Starts as #FFFFFF. The color of the stroke around each letter. *Only when `Stroke Width` is not 0.*
  - `Rotation`: -360 to 360. Starts as 0.
  - `Visible On Game Start`: Yes · No. Starts as Yes. Should the text be visible when the game starts?
  - `Show text when receiving on`: channel name (max 100) (the device listens on it). Show the text when the device receives a signal from the selected channel.
  - `Hide text when receiving on`: channel name (max 100) (the device listens on it). Hide the text when the device receives a signal from the selected channel.

### Trigger

Core device to send messages and run events.

- Place it: `place trigger "Name" at world x,y`
- Memory: 40 each; at most 5,000 in a map.
- Block code runs on its events "When triggered" (`blocks "Name" { … }` means "When triggered"; another one: `blocks "Name" when "<event>" { … }`).
- Wires out: "Triggered". Wires in: "Trigger", "Activate trigger", "Deactivate trigger".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `When triggered, transmit on`: channel name (max 100) (the device sends on it). When this trigger is triggered, the device sends a signal on the selected channel.
  - `Trigger when receiving on`: channel name (max 100) (the device listens on it). Trigger this trigger when the device receives a signal from the selected channel.
  - `Trigger Delay`: 0 to 120, or none. Once triggered, how long (in seconds) does it wait before taking action?
  - `Visible In-Game`: Yes · No. Starts as Yes. Is this trigger visible in-game?
  - `Allowed Team`: Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Any Team. What team is allowed to trigger this device?
  - `Max Triggers`: 1 to 100, or none. How many times can this trigger be triggered?
  - `Max Triggers Scope`: global · player · team. Starts as global. The count of times triggers is shared by who? *Only when `Max Triggers` is set.*
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the trigger active and ready to transmit when the game starts?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate this trigger when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate this trigger when the device receives a signal from the selected channel.
  - `Active Scope`: global · player · team. Starts as global. When the trigger is activated/deactivated, who does it apply to?
  - `Trigger By Player Collision`: Yes · No. Starts as Yes. Can this trigger be triggered by a player stepping over it?

### Vending Machine

Device used to sell items to players.

- Place it: `place vending machine "Name" at world x,y`
- Memory: 125 each; at most 5,000 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Item purchased", "Machine activated", "Machine deactivated", "Attempt to purchase fails". Wires in: "Attempt to purchase", "Activate machine", "Deactivate machine".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Purchase Action`: Grant Item · Transmit On Channel. Starts as Grant Item. When a player purchases from the vending machine, does the device grant an item or transmit on a channel?
  - `Required Item`: item name. The item required for a player to purchase from the vending machine.
  - `Required Item Amount`: 0 to 999999999999999. Starts as 1. How much of the required item a player must have to purchase from the vending machine.
  - `Granted Item`: item name. When a player purchases from the vending machine, what item is granted to them? *Only when `Purchase Action` is Grant Item.*
  - `Granted Item Amount`: 1 to 999999999999999. Starts as 1. How much of the granted item is given to the player. *Only when `Purchase Action` is Grant Item.*
  - `When item purchased, transmit on`: channel name (max 100) (the device sends on it). When a player purchases the item from the vending machine, the device sends a signal on the selected channel.
  - `Visible In-Game`: Yes · No. Starts as Yes. Is the body of the Vending Machine present in-game?
  - `Item Image`: text (max 64). Supply an image shown for the item in the vending machine. Custom images are not allowed. Refer to the Gimkit Creative documentation for usage of icon images. *Only when `Purchase Action` is Transmit On Channel and `Visible In-Game` is not No.*
  - `Item Name`: text (max 64). The name of the item being purchased from the vending machine. By default, the name of the Granted Item is used.
  - `Item Description`: text (max 128). An optional description of the item being purchased from the vending machine.
  - `Deactivate On Purchase`: Yes · No. Starts as No. If enabled, the vending machine will deactivate after the item is purchased.
  - `Use Adaptive Cost`: Yes · No. Starts as No. If enabled, the cost of the item will increase based on the number of players in-game.
  - `Adaptive Cost Increase Per Player`: 0 to 999999999. Starts as 0. How much the cost of the item increases per additional player. *Only when `Use Adaptive Cost` is Yes.*
  - `Allow Funding`: Yes · No. Starts as No. If enabled, players can fund the vending machine to decrease the cost of the item.
  - `Funding Scope`: global · player · team. Starts as global. For funding, the current price of the item is applied to who? *Only when `Allow Funding` is Yes.*
  - `Use Limited Stock`: Yes · No. Starts as No. If enabled, the vending machine will be out of stock after a certain amount of purchases. *Only when `Deactivate On Purchase` is not Yes.*
  - `Limited Stock Amount`: 1 to 999. Starts as 10. The maximum amount of purchases that can be made from the vending machine before it goes out of stock. *Only when `Use Limited Stock` is Yes and `Deactivate On Purchase` is not Yes.*
  - `Limited Stock Scope`: global · player · team. Starts as global. The current stock of the vending machine is applied to who? *Only when `Use Limited Stock` is Yes and `Deactivate On Purchase` is not Yes.*
  - `Attach Cost To Name`: Yes · No. Starts as Yes. When enabled, the cost of the item will be added to the end of the item's name. *Only when `Visible In-Game` is not Yes.*
  - `Active On Game Start`: Yes · No. Starts as Yes. Is this vending machine available to make purchases from when the game starts?
  - `Active Scope`: global · player · team. Starts as player. When activated/deactivated, who does it apply to?
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate the vending machine when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate the vending machine when the device receives a signal from the selected channel.
  - `Team Allowed To Purchased`: Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Any Team. Which team is allowed to purchase from the vending machine?
  - `Attempt to purchase when receiving on`: channel name (max 100) (the device listens on it). Attempt to purchase an item from the vending machine when the device receives a signal from the selected channel.
  - `When attempted purchase failed, transmit on`: channel name (max 100) (the device sends on it). When a player attempted to purchase an item from the vending machine, but failed, the device sends a signal on the selected channel.
  - `Interaction Duration`: Instant · 1 Second · 3 Seconds · 5 Seconds. Starts as 1 Second. How long does a player have to interact with the vending machine to make the purchase?
  - `Match Item Rarity`: Yes · No. Starts as No. Match the colors of the vending machine to the granted item's rarity. *Only when `Purchase Action` is Grant Item.*
  - `Exterior Color`: color (#rrggbb). Starts as #d44224. The color of the vending machine background exterior. *Only when `Match Item Rarity` is not Yes.*
  - `Interior Color`: color (#rrggbb). Starts as #f7d253. The color of the vending machine background interior. *Only when `Match Item Rarity` is not Yes.*
  - `Rays Color`: color (#rrggbb). Starts as #f7d253. The color of the rays rotating on the vending machine. *Only when `Match Item Rarity` is not Yes.*
  - `Sound Enabled`: Yes · No. Starts as Yes. Play a sound effect when the item is purchased.
  - `Cast Shadow`: Yes · No. Starts as Yes. Does the vending machine cast a shadow?
  - `Width`: 250 to 750. Starts as 250.
  - `Height`: 250 to 750. Starts as 250.
  - `InteractionRadius`: 50 to 200. Starts as 100.

### Waypoint

Mark a location for players to pay attention to.

- Place it: `place waypoint "Name" at world x,y`
- Memory: 175 each; at most 64 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: none. Wires in: "Activate waypoint", "Deactivate waypoint".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Waypoint Target`: Location Of Device · Location Of Player · Flag · Ball. Starts as Location Of Device. What is the waypoint tracking?
  - `Flag Color`: Black · Blue · Green · Orange · Purple · Red · White. Starts as Black. The color of the flag the waypoint will track. *Only when `Waypoint Target` is Flag.*
  - `Ball Identifier`: text. Enter the identifier of the Ball you want to track. Make sure to set the identifier on the proper Ball Device as well. *Only when `Waypoint Target` is Ball.*
  - `Waypoint Name`: text (max 32). The display name of the waypoint shown in-game.
  - `Deactivate When Player Within Range`: Yes · No. Starts as No. Automatically deactivate the waypoint when a player is within range to it. *Only when `Waypoint Target` is Location Of Device.*
  - `Automatic Deactivation Range`: 1 to 50. Starts as 3. Distance (in meters) the waypoint will automatically deactivate when a player is within range to it. *Only when `Waypoint Target` is Location Of Device and `Deactivate When Player Within Range` is Yes.*
  - `Start following player when receiving on`: channel name (max 100) (the device listens on it). Start following the triggering player when the device receives a signal from the selected channel. *Only when `Waypoint Target` is Location Of Player.*
  - `Stop following player when receiving on`: channel name (max 100) (the device listens on it). Stop following the currently tracked player when the device receives a signal from the selected channel. *Only when `Waypoint Target` is Location Of Player.*
  - `Hide When Flag Is In Base`: Yes · No. Starts as Yes. Hide the waypoint when the flag is in the base. *Only when `Waypoint Target` is Flag.*
  - `Active On Game Start`: Yes · No. Starts as Yes. Is the waypoint active & visible when the game starts?
  - `Waypoint Color`: color (#rrggbb). Starts as #FFFFFF. Change the color of the waypoint's UI.
  - `Activate when receiving on`: channel name (max 100) (the device listens on it). Activate when the device receives a signal from the selected channel.
  - `Deactivate when receiving on`: channel name (max 100) (the device listens on it). Deactivate when the device receives a signal from the selected channel.
  - `Activate Scope`: global · player · team. Starts as global. Activation/deactivation of the waypoint applies to who?

### Wire Repeater

A node to connect wires to/from.

- Place it: `place wire repeater "Name" at world x,y`
- Memory: 5 each; at most 1,000 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires: a wire may start or end here without naming anything: `wire "A" -> "Name"`, `wire "Name" -> "B" "<input of B>"`.
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `Delay`: 0 to 60, in steps of 0.1. Starts as 0. When a pulse is received, how long (in seconds) to wait before relaying it.
  - `Allowed Team`: Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · Team 7 · Team 8 · Team 9 · Team 10 · Team 11 · Team 12 · Team 13 · Team 14 · Team 15 · Team 16 · Team 17 · Team 18 · Team 19 · Team 20 · Team 21 · Team 22 · Team 23 · Team 24 · Team 25 · Team 26 · Team 27 · Team 28 · Team 29 · Team 30 · Team 31 · Team 32 · Team 33 · Team 34 · Team 35 · Team 36 · Team 37 · Team 38 · Team 39 · Team 40 · Team 41 · Team 42 · Team 43 · Team 44 · Team 45 · Team 46 · Team 47 · Team 48 · Team 49 · Team 50 · Team 51 · Team 52 · Team 53 · Team 54 · Team 55 · Team 56 · Team 57 · Team 58 · Team 59 · Team 60. Starts as Any Team. The wire's pulse will be blocked if the message is not from a player on this team.

### Zone

Detect when players enter certain areas, and change characteristics about those areas.

- Place it: `place zone "Name" at world x,y`
- Memory: 300 for the first, 200 for each more; at most 64 in a map.
- Block code: **none**. Put the code on a Trigger and let this device set the Trigger off.
- Wires out: "Player enters zone", "Player leaves zone". Wires in: "Activate zone", "Deactivate zone".
- Settings (`{ Label = value; … }` on the place line, or `options "Name" { … }`):
  - `When player enters zone, transmit on`: channel name (max 100) (the device sends on it). When player enters the zone, the device sends a signal on the selected channel.
  - `When player leaves zone, transmit on`: channel name (max 100) (the device sends on it). When player leaves the zone, the device sends a signal on the selected channel.
  - `Allow Gadget Fire`: Yes · No. Starts as Yes. Are gadgets allowed to be fired in the zone?
  - `Zone Shape`: Rectangle · Circle. Starts as Rectangle. Set the shape of the zone.
  - `Visible In Game`: Yes · No. Starts as No. Is the zone visible to players during the game?
  - `Background Color`: color (#rrggbb). Starts as #FFFFFF.
  - `Active On Game Start`: Yes · No. Starts as Yes. If enabled, the zone will be active when the game starts.
  - `Activate zone when receiving on`: channel name (max 100) (the device listens on it). Activate the zone when the device receives a signal from the selected channel.
  - `Deactivate zone when receiving on`: channel name (max 100) (the device listens on it). Deactivate the zone when the device receives a signal from the selected channel.
  - `Allow Gadget Drop`: Do Not Override · Yes · No. Starts as Do Not Override. Are players allowed to drop gadgets in the zone?
  - `Allow Usable Drop`: Do Not Override · Yes · No. Starts as Do Not Override. Are players allowed to drop usable items in the zone?
  - `Allow Resource Drop`: Do Not Override · Yes · No. Starts as Do Not Override. Are players allowed to drop resources in the zone?
  - `Dropped Item Decay Enabled`: Yes · No. Starts as No. If enabled, items dropped in the zone will automatically disappear after a set amount of time.
  - `Dropped Item Decay`: 1 to 600. Starts as 1. How long (in seconds) it takes for items to disappear after being dropped in the zone. *Only when `Dropped Item Decay Enabled` is Yes.*
  - `Width`: 100 to 25000. Starts as 200.
  - `Height`: 100 to 25000. Starts as 200.
  - `Radius`: 50 to 3500. Starts as 100.
  - `Angle`: number. Starts as 0.

## Settings of the map itself

Written as `options map { Label = value; … }`.

  - `Background Terrain`: terrain name. Starts as Grass. Set the background of the map. Only in top-down maps.
  - `Floor Terrain`: terrain name. Set the floor of the map. Only in platformer maps.
  - `Game Clock`: Off · Count Down · Count Up. Starts as Off. Set the game clock mode.
  - `Countdown Duration`: 1 to 60. Starts as 10. How long (in minutes) the game will last. The game automatically ends when the countdown completes. *Only when `Game Clock` is Count Down.*
  - `Music Track`: None · Creative Funk · Spy · Jazz Club · Peaceful Guitar · Epic Battle · Hip Hop - Neon · Hip Hop - Movement · Rock Band · Spooky · Wild West. Starts as Creative Funk. Select the music track played when the game begins.
  - `Allow Solo Play`: Yes · No. Starts as Yes. Can the game host start the game with only themselves?
  - `Teams`: Free For All · Cooperative · Split Into Size · Specific Team Amount. Starts as Free For All. Set the team mode.
  - `Team Size`: 2 · 3 · 4 · 5 · 6 · 7 · 8 · 9 · 10 · 11 · 12 · 13 · 14 · 15 · 16 · 17 · 18 · 19 · 20 · 21 · 22 · 23 · 24 · 25 · 26 · 27 · 28 · 29 · 30. Starts as 4. Set the number of players per team. *Only when `Teams` is Split Into Size.*
  - `Number Of Teams`: 2 · 3 · 4 · 5 · 6 · 7 · 8 · 9 · 10 · 11 · 12 · 13 · 14 · 15 · 16 · 17 · 18 · 19 · 20 · 21 · 22 · 23 · 24 · 25 · 26 · 27 · 28 · 29 · 30. Starts as 4. Set the number of teams players are split into. *Only when `Teams` is Specific Team Amount.*
  - `Team Placement`: Split Evenly · Randomly (Possible Uneven Teams). Starts as Split Evenly. How are players split into teams? *Only when `Teams` is Specific Team Amount.*
  - `Late Players Join Spectators`: Yes · No. Starts as No. For players that join after the game has started, should they join as spectators?
  - `Ally Indicators`: Disabled · Enabled. Starts as Disabled. Are ally indicators enabled? The ally indicator show friendly players with green text, and puts an arrow over their Gims.
  - `Enemy Indicators`: Disabled · Enabled. Starts as Disabled. Are enemy indicators enabled? The enemy indicator shows enemy players with red text. *Only when `Match Nametag to Team Color` is not Yes.*
  - `Allow Game Host to Spectate`: Yes · No. Starts as Yes. Is the game host allowed to spectate or are they forced to join?
  - `Health Mode`: Health & Shield · Fragility. Starts as Health & Shield. Set the health mode for the game.
  - `Max Health`: 1 · 10 · 15 · 20 · 25 · 30 · 40 · 50 · 60 · 75 · 100 · 125 · 150 · 200 · 250 · 300 · 350 · 400 · 450 · 500 · 750 · 1000 · 2000 · 5000. Starts as 100. Maximum amount of health a player can have. *Only when `Health Mode` is Health & Shield.*
  - `Max Shield`: 1 · 10 · 15 · 20 · 25 · 30 · 40 · 50 · 60 · 75 · 100 · 125 · 150 · 200 · 250 · 300 · 350 · 400 · 450 · 500 · 750 · 1000 · 2000 · 5000. Starts as 100. Maximum amount of shield a player can have. *Only when `Health Mode` is Health & Shield.*
  - `Starting Health`: 1% · 25% · 50% · 75% · 100%. Starts as 100%. What percentage of max health a player has at the start of the game. *Only when `Health Mode` is Health & Shield.*
  - `Starting Shield`: 0% · 25% · 50% · 75% · 100%. Starts as 100%. What percentage of max shield a player has at the start of the game. *Only when `Health Mode` is Health & Shield.*
  - `Starting Fragility`: 0 to 999. Starts as 0. How fragile a player is at the start of the game. *Only when `Health Mode` is Fragility.*
  - `Show Health and Shield`: Yes · No. Starts as Yes. Show the health & shield bar. *Only when `Health Mode` is not Fragility.*
  - `Spawn Immunity`: 0 to 120. Starts as 10. How long (in seconds) players are immune after respawning.
  - `PvP Damage Enabled`: Yes · No. Starts as Yes. Are players allowed to damage each other?
  - `Item Slots`: None · 1 · 2 · 3 · 4 · 5. Starts as 3. How many slots players have for gadgets & usable items.
  - `Infinite Refills`: Yes · No. Starts as Yes. Can players refill gadgets without having the required resource?
  - `Refill Duration`: Instant · Default. Starts as Default. When players need to refill their gadgets, how long does it take?
  - `Allow Gadget Drop`: Yes · No. Starts as Yes. Are players allowed to drop gadgets from their inventory?
  - `Allow Usable Drop`: Yes · No. Starts as Yes. Are players allowed to drop usable items from their inventory?
  - `Allow Resource Drop`: Yes · No. Starts as Yes. Are players allowed to drop resources from their inventory?
  - `Gadget Respawn Behavior`: Keep · Delete. Starts as Keep. Set what happens to a player's gadget when they respawn.
  - `Item Respawn Behavior`: Keep · Delete. Starts as Keep. Set what happens to a player's usable items when they respawn.
  - `Resource Respawn Behavior`: Keep · Delete. Starts as Keep. Set what happens to a player's resources when they respawn.
  - `Infinite Durability`: Yes · No. Starts as Yes. Are gadgets that use durability, such as pickaxes, indestructible?
  - `Dropped Item Visibility`: global · player · team. Starts as global. When a player drops an item, who is it visible to? *Only when `Allow Usable Drop` is not No.*
  - `Use Leaderboard`: Yes · No. Starts as Yes. Is the leaderboard enabled & visible in-game?
  - `Score Type`: Knockouts · Amount Of Specific Item · Property. Starts as Knockouts. Set what the leaderboard tracks. *Only when `Use Leaderboard` is Yes.*
  - `Score Item`: item name. Starts as cash. The tracked item which determines a player's ranking on the leaderboard. *Only when `Score Type` is Amount Of Specific Item and `Use Leaderboard` is Yes.*
  - `Score Property`: property name (max 64). The tracked property which determines a player's ranking on the leaderboard. *Only when `Score Type` is Property and `Use Leaderboard` is Yes.*
  - `Score Name`: text (max 24). Starts as Score. *Only when `Use Leaderboard` is Yes.*
  - `Score Group`: Player · Team. Starts as Team. How is the leaderboard sorted, by player or by team? *Only when `Use Leaderboard` is Yes.*
  - `Leaderboard Sort Mode`: High to low · Low to high. Starts as High to low. Are players sorted from lowest to highest, or highest to lowest? *Only when `Use Leaderboard` is Yes.*
  - `Show Leaderboard On Game End`: Yes · No. Starts as Yes. Show the leaderboard when the game ends. *Only when `Use Leaderboard` is Yes.*
  - `Show Placement`: Yes · No. Starts as Yes. Show a player's placement ranking at the end of a game. *Only when `Use Leaderboard` is Yes.*
  - `Disable Knockouts From Activity Feed`: Yes · No. Starts as No. Prevent knockout messages from appearing in the activity feed.
  - `Allow Floating Dynamic Builds`: Yes · No. Starts as Yes. When players build structures, and then their connection to a solid base is removed, should the builds float? Only in platformer maps.
  - `Look Around With Mouse`: Yes · No. Starts as No. Can players look around with their mouse?

---

# Part 5 — Names to copy, and what cannot be placed

A setting that takes an *item name*, a *terrain name* or a *skin name*, and a Prop's `Prop` setting, take one of the names below, spelled exactly (capital letters and brackets included). A name that is not in these lists is refused by the Check — do not guess one.

## Terrain

`terrain "Name" x1,y1 to x2,y2` — tile numbers, one tile is 64 pixels (world 16000 is tile 250). The 88 terrains:

Asphalt Road, Blastball Court, Boardwalk, Brick & Concrete, Cafeteria, Castle Tile (Green), Castle Tile (Purple), Castle Tile (Red), Cinema Carpet, Classroom Tile (Blue), Classroom Tile (Green), Classroom Tile (Red), Concrete, Cracked Oak, Crackled Desert (Red), Crackled Desert (White), Dark Scraps, Dirt, Disco, Dry Grass, Dungeon (Blue), Dungeon (Gray), Dungeon (Green), Dungeon (Purple), Dynamic Copper, Dynamic Diamond, Dynamic Dirt, Dynamic Gold, Dynamic Ruby, Dynamic Sand, Dynamic Silver, Dynamic Stone, Exposed Boardwalk, Field, Field (Solid Border), Frozen Lake, Grass, Gym Floor, Hallway, Lab Floor (Blue), Lab Floor (Green), Lab Floor (Magenta), Lab Floor (White), Library Carpet, Light Scraps, Marble Stone (Dark), Marble Stone (Light), Metallic (Dark), Metallic (Light), Mud, Plastic (Blue), Plastic (Green), Plastic (Purple), Plastic (Red), Purple Grass, Purple Sand, Restroom, Rusty Metallic, Sand, Sidewalk Pavement, Snow, Snowy Grass, Space, Space (Moving), Space Rock, Spaceship Catwalk (Grills), Spaceship Catwalk (Lined), Spaceship Corridor, Spaceship Corridor (White), Spaceship Interior, Speckled Gray, Stone (Brown), Stone (Dark), Stone (Light), Stone Pavement (Dry Grass), Stone Pavement (Grass), Stone Pavement (Purple Grass), Team Color Tile, Toxic Water, Wasteland, Wasteland (Clear), Wasteland (Red), Water, Water (Dark Blue), Water (Gray), Water (Pink), Water (Purple), Water (White).

## Items

For settings that take an item name (an Item Granter's `Item To Grant`, a Vending Machine's `Required Item` and `Granted Item`, …). The 159 items:

Bait · Banana · Beach Fish · Berry Fish · Black Seed · Blackberry · Blaster (Common) · Blaster (Epic) · Blaster (Legendary) · Blaster (Rare) · Blaster (Uncommon) · Blue Fish · Blue Key · Blue Keycard · Blue Seed · Blueberry · Bronze Seed · Brown Seed · Cash · Cash Berry · Chemicals · Coffee Bean · Coral Seed · Corn · Cyan Seed · Dark Green Seed · Diamond · Dynamic Copper · Dynamic Diamond · Dynamic Dirt · Dynamic Gold · Dynamic Ruby · Dynamic Sand · Dynamic Silver · Dynamic Stone · Energy · Energy Bar · Evil Eye (Common) · Evil Eye (Epic) · Evil Eye (Legendary) · Evil Eye (Rare) · Evil Eye (Uncommon) · Flag · Galaxy Fish · GimBerry · GimFish · GimGulp · Gold · Gold Key · Gold Keycard · Gold Seed · Grapes · Gray Crystal · Gray Fish · Green Fish · Green Key · Green Keycard · Green Pepper · Green Seed · Hammer (Common) · Hammer (Epic) · Hammer (Legendary) · Hammer (Rare) · Hammer (Uncommon) · Heavy Shards · Light Shards · Lottery Ticket · Magenta Seed · Med Pack · Medium Shards · Orange · Orange Seed · P.M.L (Common) · P.M.L (Epic) · P.M.L (Legendary) · P.M.L (Rare) · P.M.L (Uncommon) · Pickaxe (Common) · Pickaxe (Epic) · Pickaxe (Legendary) · Pickaxe (Rare) · Pickaxe (Uncommon) · Pink Crystal · Pink Seed · Pixelator (Common) · Pixelator (Epic) · Pixelator (Legendary) · Pixelator (Rare) · Pixelator (Uncommon) · Plastic Bottle · Potato · Prickler (Common) · Prickler (Epic) · Prickler (Legendary) · Prickler (Rare) · Prickler (Uncommon) · Purple Fish · Purple Key · Purple Keycard · Purple Seed · Quantum Portal (Common) · Quantum Portal (Epic) · Quantum Portal (Legendary) · Quantum Portal (Rare) · Quantum Portal (Uncommon) · Raspberry · Red Fish · Red Pepper · Red Seed · Research · Shield Can · Silver Ore · Silver Seed · Slingshot (Common) · Slingshot (Epic) · Slingshot (Legendary) · Slingshot (Rare) · Slingshot (Uncommon) · Snowball · Snowball Launcher (Common) · Snowball Launcher (Epic) · Snowball Launcher (Legendary) · Snowball Launcher (Rare) · Snowball Launcher (Uncommon) · Starfish · Stoneburster (Common) · Stoneburster (Epic) · Stoneburster (Legendary) · Stoneburster (Rare) · Stoneburster (Uncommon) · Strawberry · Tan Seed · Teal Seed · Ticket · Timekeeper (Common) · Timekeeper (Epic) · Timekeeper (Legendary) · Timekeeper (Rare) · Timekeeper (Uncommon) · Twister (Common) · Twister (Epic) · Twister (Legendary) · Twister (Rare) · Twister (Uncommon) · Water · Watermelon · Wheat · White Seed · Wooden Wand (Common) · Wooden Wand (Epic) · Wooden Wand (Legendary) · Wooden Wand (Rare) · Wooden Wand (Uncommon) · Yellow Seed · Zapper (Common) · Zapper (Epic) · Zapper (Legendary) · Zapper (Rare) · Zapper (Uncommon).

## Props

For `place prop "Name" at world x,y { Prop = <prop name> }`. The 595 props:

3D Printer · 3D Printer (Infected) · Alien Plant · Ancient Painting · Anvil · Arcade Machine (Off) · Arcade Machine (On) · Arena Flag (Blue) · Arena Flag (Purple) · Arena Flag (Red) · Armor Display · Armor Display (Empty) · Arrow (Thin) · Art Palette · Art Shelf · Art Shelf (Empty) · Backpack (Green) · Backpack (Red) · Ball Bin · Barn (Closed) · Barrel · Barrel (Empty) · Barrel (Water) · Barrier (Horizontal) · Barrier (Vertical) · Baseball Glove · Basket Of Apples · Basketball · Basketball Hoop · Bathroom Stall (Locked) · Bathroom Stall (Unlocked) · Beaker · Bicycle Rack · Black Briefcase · Blackboard (Tall) · Blackboard (Wide) · Blackboard Leg · Blank Map · Blastball Trophy · Blue Chemical  · Blue Chemical (Infected) · Blue Corner Sofa (Back) · Blue Corner Sofa (Front) · Boat · Boat 1 · Boat 2 · Boat Dark 1 · Boat Dark 2 · Boat Purple 1 · Boat Purple 2 · Boat Space 1 · Boat Space 2 · Boat Space Milky 1 · Boat Space Milky 2 · Book · Book (History) · Book (Math) · Book (Science) · Book (Spanish) · Books · Bookshelf · Bookshelf (Infected) · Bottle · Box · Box (Dirty) · Bread · Broken Glass · Brushes Pack · Bucket · Bulletin Board · Bunsen Burner · Cactus · Cafeteria Food Line · Calculator · Camera · Campfire Pan · Candle · Cardboard Box · Cash Stack  · Ceramic Plate · Ceramic Plate (Broccoli) · Ceramic Plate (Infested) · Ceramic Plate Pile (Infested) · Cheese Plate · Chemical Bottle · Chemical Tube · Chemical Tube (Infected) · Circular Shield · Circus Tent (Blue) · Circus Tent (Red) · Classroom Board · Classroom Board (Empty) · Classroom Chair · Classroom Desk · Clover Tree · Clovers · Clowers · Coal · Codex · Codex (Open) · Codex Stack · Command Table · Command Table (Infected) · Compressor · Computer · Cone · Coral · Corn Stalk · Corn Stalk (Empty) · Cow Bones · Cow Skull · Crashed Ship · Crayon (Blue) · Crayon (Green) · Crayon (Pink) · Crayon (Yellow) · Cutting Board · Dark Gray Stone Barrier · Dark Gray Stone Barrier (Tall Vertical) · Dark Gray Stone Barrier (Vertical) · Dark Gray Stone Barrier (Wide) · Dark Wooden Pole · Dark Wooden Sign · Desk · Dirt · Dirt Pile · Drinking Fountain · Dropper · Dry Bush · Dry Bush (Small) · Dry Bush (Wide) · Dry Grass (Brown) · Dry Grass (Green) · Dry Grass (Yellow) · Dry Plant (Brown) · Dry Plant (Burned) · Dry Plant (Gray) 1 · Dry Plant (Gray) 2 · Dry Plant (Gray) 3 · Dry Plant (Gray) 4 · Easel (Front) · Easel (Side) · Electric Generator · Electric Generator (Rusty) · Electric Post · Escape Hatch · Evil Potted Plant · Filing Cabinet · Firewood · Fish Stack  · Flag Pole (Blue) · Flag Pole (Empty) · Flag Pole (gimkit) · Flag Pole (Green) · Flag Pole (Orange) · Flag Pole (Pink) · Flag Pole (Purple) · Flag Pole (Red) · Flag Pole (White) · Flag Pole (Yellow) · Flower · Flower Pot · Flowers · Food Tray · Fork · Fruit Box (Apples) · Fruit Box (Cabbage) · Fruit Box (Corn) · Fruit Box (Empty) · Fruit Box (Grape) · Fruit Box (Lemons) · Fruit Box (Oranges) · Fruit Box (Peaches) · Fruit Box (Watermelon) · Funnel · Gaming Chair · Gas Cylinder · Gas Tank · Gasoline Bottle · Gasoline Bottle (Rusty) · Gasoline Pump · Gasoline Pump (Rusty) · Gate Console · Glass Cup · Glass Cup (Infested) · Globe · Grand Trophy · Grass Earth Patch 1 · Grass Earth Patch 2 · Grass Earth Patch 3 · Grass Earth Patch 4 · Grass Patch 1 · Grass Patch 2 · Grass Patch 3 · Grass Patch 4 · Grass Purple Patch 1 · Grass Purple Patch 2 · Grass Purple Patch 3 · Grass Purple Patch 4 · Grass Structure · Grass Structure  · Gray Space Container (Off) · Gray Space Container (On) · Gray Stone Barrier · Gray Stone Barrier (Tall Vertical) · Gray Stone Barrier (Vertical) · Gray Stone Barrier (Wide) · Green Bush  · Green Bush (Small) · Green Bush (Wide) · Green Chemical  · Green Chemical (Infected) · Green Corner Sofa (Back) · Green Corner Sofa (Front) · Green Stone Barrier · Green Stone Barrier (Tall Vertical) · Green Stone Barrier (Vertical) · Green Stone Barrier (Wide) · Ground Hay · Groundbreaking Plant · Guide Book · Gumball Machine (Blue) · Gumball Machine (Red) · Gym Ball Rack · Gym Bars · Hay Pile · Hay Stack · Heavy Hammer · Horseshoe · Hot Air Balloon · Hydration Drink (Blue) · Hydration Drink (Green) · Hydration Drink (Purple) · Hydration Drink (Red) · Ice Barrier (Horizontal) · Ice Barrier (Vertical) · Ice Bucket (Blue) · Ice Bucket (Purple) · Ice Bucket (Red) · Igloo · Igloo (Snow) · Infested Computer · Ink & Pen · Janitor Cart · Jug (Infested) · Junk Pile · Kettle · Kitchen Table (Infected) · Lab Table · Lab Table (Infected) · Ladder · Ladle · Ladybug · Lamp 1 (Off) · Lamp 1 (On) · Lamp 2 (Off) · Lamp 2 (On) · Laptop · Large Barrel · Large Leaf Pile · Large Snow Pile · Leaf · Library Cart · Light Gray Space Container (Off) · Light Gray Space Container (On) · Locker (Blue) · Locker (Gray) · Locker (Open Blue) · Locker (Open Gray) · Locker (Open Purple) · Locker (Open Red) · Locker (Open Yellow) · Locker (Purple) · Locker (Red) · Locker (Wide Open Blue) · Locker (Wide Open Gray) · Locker (Wide Open Purple) · Locker (Wide Open Red) · Locker (Wide Open Yellow) · Locker (Yellow) · Locker Row (Blue) · Locker Row (Gray) · Locker Row (Purple) · Locker Row (Red) · Locker Row (Yellow) · Lucky Block · Lunch Box · Lunch Box (Rusty) · Lunch Table (Horizontal) · Lunch Table (Vertical) · Lunch Tray Stack · Mailbox (Rusty Empty) · Mailbox (Rusty Full) · Marble Sign · Market Stand (Blue) · Market Stand (Red) · Masher · Medal · Medieval Banner (Blue) · Medieval Banner (Red) · Medieval Bed (Blue) · Medieval Fork · Medieval Lantern · Medieval Pitcher (Purple) · Medieval Pitcher (Red) · Medieval Streetlight Lamp (Off) · Medieval Streetlight Lamp (On) · Medium Leaf Pile · Medium Snow Pile · Metal Briefcase · Metal Can · Metal Cup · Metal House · Metal Pole · Metal Shelf · Metal Shovel · Metal Shovel (Standing) · Metal Sign · Microscope · Milk · Milk (Chocolate) · Mining Cart · Mining Cart Rails · Molecule Model · Molten Lava Bucket · Moss · Muffin Tray · Notebook (Blue) · Notebook (Green) · Notebook (Open) · Notebook (Purple) · Notebook (Red) · Notebook (Yellow) · Nuclear Barrel (Down) · Nuclear Barrel (Horizontal) · Nuclear Barrel (Vertical) · Oak Bench (Horizontal) · Oak Bench (Vertical) · Oak Bookshelf · Office Chair · Office Plant · Oil Barrel (Down) · Oil Barrel (Horizontal) · Oil Barrel (Vertical) · Old Billboard · Old Billboard (Rusty) · Old TV · Old TV (Rusty) · Old TV Console · Old TV Console (Rusty) · Olive Jar · Open Book · Open Paint Tube (Blue) · Open Paint Tube (Pink) · Open Paint Tube (Yellow) · Orange Space Container (Off) · Orange Space Container (On) · Paint Bottle (Blue) · Paint Bottle (Pink) · Paint Bottle (Yellow) · Paint Box · Paint Tube (Blue) · Paint Tube (Green) · Paint Tube (Pink) · Paint Tube (Red) · Paint Tube (Yellow) · Pan · Paper Map · Paper Scroll · Paper Scroll (Opened) · Papers · Park Bench · Pen · Pencil · Pencil Case · Pencil Holder · Pencil Sharpener · Petri Dish · Pickle Jar · Pipe · Pitchfork · Pitchfork (Standing) · Plant · Plant Barrier (Horizontal) · Plant Barrier (Vertical) · Plant Canister · Plant In Pot · Plant Pot · Pond Grass · Potted Plant · Pumpkin · Purple Corner Sofa (Back) · Purple Corner Sofa (Front) · Purple Seat · Purple Space Container (Off) · Purple Space Container (On) · Purple Stone Barrier · Purple Stone Barrier (Tall Vertical) · Purple Stone Barrier (Vertical) · Purple Stone Barrier (Wide) · Racing Flag (Blue) · Racing Flag (Checkered) · Racing Flag (Gold) · Racing Flag (Green) · Racing Flag (Red) · Racing Flag (Yellow) · Railing · Rake · Rake (Standing) · Red Chemical  · Red Corner Sofa (Back) · Red Corner Sofa (Front) · Rock · Rocks · Roller · Roulotte · Roulotte (Rusty) · Ruins · Ruler · Safe · Safety Goggles · Sand Patch 1 · Sand Patch 2 · Sand Patch 3 · Sand Patch 4 · Sand Pile · Sand Purple Patch 1 · Sand Purple Patch 2 · Sand Purple Patch 3 · Sand Purple Patch 4 · Scarerow · School Backpack (Blue) · School Backpack (Green) · School Backpack (Pink) · School Backpack (Purple) · School Bus · School Computer · School Statue · Scifi Plant Barrier (Horizontal) · Scifi Plant Barrier (Vertical) · Shell · Shield · Shield Display · Shield Display (Empty) · Shovel · Sink (Horizontal) · Sink (Vertical) · Small Leaf Pile · Small Snow Pile · Snowman · Snowman (Arms) · Snowy Bare Tree · Snowy Log (Horizontal) · Snowy Log (Vertical) · Snowy Tree · Space Bed (Blue) · Space Bed (Green) · Space Bed (Purple) · Space Bed (Red) · Space Bed (Yellow) · Space Rover · Space Telescope · Space Trash · Spacerock Patch 1 · Spacerock Patch 2 · Spacerock Patch 3 · Spacerock Patch 4 · Spaceship Barrier (Horizontal) · Spaceship Barrier (Vertical) · Spacesuit Cabinet · Spider · Spoon · Sports Banner · Stadium Ad Base · Stadium Bench (Blue) · Stadium Bench (Grey) · Stadium Bench (Purple) · Stadium Bench (Red) · Stake · Stake Group (Horizontal) · Stake Group (Vertical) · Stone Column (Dark Gray) · Stone Column (Gray) · Stone Column (Green) · Stone Column (Purple) · Stone Rock · Stool · Storage Container · Storage Tray (Blue) · Storage Tray (Red) · Storage Tray (Yellow) · Stovetop · Stump · Stump (Snowy) · Supergim Comic · Supergim Toy · Supergim Toy (Dirty) · Sword Stone · Table · Tall Plant Barrier · Tape · Tape (Dirty) · Teacher Chair (Back) · Teacher Chair (Front) · Teacher Chair (Side) · Teacher Desk (Back) · Teacher Desk (Front) · Teapot · Television · Tent · Test · Test Tube · Theater Chair · Thermometer · Tire · Tongs · Toolbox · Town Hall · Town Sign · Toy Ball (Basketball) · Toy Ball (Blue) · Toy Ball (Football) · Toy Ball (Gimkit) · Toy Ball (Green) · Toy Ball (Red) · Toy Ball (Soccer) · Toy Ball (Volleyball) · Toy Ball (Yellow) · Toy Boxes · Toy Boxes (Dirty) · Tractor · Trash · Trash Bin · Trash Pile · Tree (Dry) · Tree (Green) · Tree (Pink) · Tree (Purple) · Tree (Red) · Trophy · Trophy Cabinet · Trophy Plate (Gold) · Trophy Plate (Silver) · Tumbleweed · Tumbleweed (Brown) · Tumbleweed (Burned) · Vault (Closed) · Vault (Open) · Vending Machine · Vending Machine (Rusty) · Vendor Stand (Blue) · Vendor Stand (Green) · Vendor Stand (Purple) · Vendor Stand (Red) · Vendor Stand (Yellow) · Vertical Medieval Bed (Blue) · Vertical Space Bed (Blue) · Vertical Space Bed (Green) · Vertical Space Bed (Purple) · Vertical Space Bed (Red) · Vertical Space Bed (Yellow) · Vial (Infected) · Wall Barbed Wire (Horizonta) · Wall Barbed Wire (Horizontal Rusty) · Wall Barbed Wire (Vertical Rusty) · Wall Barbed Wire (Vertical) · Warning Sign · Water Dispenser · Water Well · Wet Floor Sign · Wood Fired Oven · Wooden Bench · Wooden Bowl · Wooden Bucket · Wooden Chair · Wooden Crate · Wooden Fence (Horizontal) · Wooden Fence (Vertical) · Wooden Log · Wooden Plate · Wooden Pole 1 · Wooden Pole 2 · Wooden Pole 3 · Wooden Sign · Wooden Spoon · Wooden Stool · Wooden Table · Wooden Table (Vertical) · Wooden Wagon · Working Bench · Working Bench (Rusty) · World Map · Wrecked Car · Yellow Corner Sofa (Back) · Yellow Corner Sofa (Front).

## Skins

For settings that take a skin name (what a Character or a Sentry looks like). The 358 skins:

Adam · Admiral Pulsar · Aero · Airheart · Angler · Ant-onio · Aqua · Atlantis · Axle (Blue) · Axle (Pink) · Axle (Yellow) · Baron Big Top · Bedrock · Beetrix · Bellz · Blast Off · BlastBro · Block Party · Blu3Pr1nt · Bonesy · Bonesy (Ghoul) · Brock · Bruno · Brushwing · Build-A-Bug · Buzz · Calavera · Camo (Blue) · Camo (Sand) · Candle Kin · Cappy · Capt. Camouflage · Captain Buck · Captain Grimwater · Carver Costume · Casky · Cato · CaveGim · Cell Snap (Blue) · Cell Snap (Gold) · Chocolate Sprinkles · Chompz · Chompz Costume · Chronos · Chug Bud · Clock-O-Matic · Clover · Cocoa Cup · Colosseum · Confettius · Constellar · Constellar (Lemonade) · Constellar (Midnight) · Constellar (Spooky) · Constellar (Sweet Galaxy) · Cornelius · Corny Candy · Crimson Cruz · Crumb13 · Crumble · Crunch · Cumulus · Custom Coaster · Custom Kitten · Daisy · Dandy · Day One · Dazzle · Detective Baka · DODG3 · Dodge · Dorado · Dottie The Dalmatian · Dotty (Festive Flipped) · Dotty (Festive) · Dotty (Snow & Berry) · Dotty (Water & Sun) · Doug · Dozer The Rottweiler · Dr. Synapse · Drizzle · Duality · Echo Agent · Echolocation · Eiffel · Elfy · Ember · Everything · Evil Plant (Green) · Evil Plant (Pink) · Fair Play · Feast · Fender · Festive Onesie (Blue) · Festive Onesie (Green) · Festive Onesie (Red) · Festive Onesie (Yellow) · Fiesta · Finn The Boston Terrier · Fleece Navidad · Flurry · Flutter · Flux (Blue) · Flux (Gray) · Flux (Green) · Focus · Fortu-Nate · Fraise · Frankengim · Fresco · Freya · FrostBuddy · Frostington · frozenMummy · Fuzzfoot · Gasolino · Geckasaurus · Ghost Grimwater · Ghostume · Gimaldo · Gimbit  (Cyan) · Gimbit  (Green) · Gimbit  (Purple) · Gimbit  (Red) · Gimbit  (Yellow) · GimBurger · Gimdini · Gimessi · GimFish Guru · Gimhakea · GimStrong · Giza · Glacier · Glass Ha1f Fu11 · Glass Half Full · Glorp · Gobble · Golden Cocoa · Graduate · Graduate (Blue) · Graydient · Green Split · Gus · Harold · Hauntis · Heat Wave · Heirloom · Horizono · Houston · Huebert · Hydro (Berry Blast) · Hydro (Deep Sea) · Hydro (Fishtopia) · Hydro (Lagoon) · Hydro (Lime Time) · Hydro (Purple Pond) · Ice Scream · Icebeard · Icelis · Inferno · Ironhook · Jack-O-Treat · Jigsaw (Black & White) · Jigsaw (Green & Blue) · Jigsaw (Green & Magenta) · Jigsaw (Orange & Blue) · Jigsaw (Purple & Lime) · Jolt · Juno The Shiba Inu · Kaboom · King Gimrick · Kit Claus · Kool · Koru · Krampus · Kynami · Layers · Libre · Life Saver · Lovely · Lt. Leek · Luna The Corgi · Maple · Market Mix · Marv · Mash · Matterhorn · mayorCoal · Melodioso · Melody · Menorah · Merrygreen · Milo The Beagle · MineRide · Miso · Mistle Pro · Mocha Mist · Mothica · Mr. Crumbly · Mt. Rushmore · Mushroom Mania · Niblet · Nightclaw · Nightroot · Nocturne · Noodles · Octo · Orbit · Orbitron · Orehound · Ornamento · Osaka · Otis The Pug · Ozi · Patches · Peaceful Morning · Peggie · Pencil Pack · Peony · Pep Rally · Peppy · Pink Paste · Pinky · Pinllama · Polaris · Poppy · Portobello · Presento · Puffer · Pumpgim · Pumpgim Pie · Purpl3 Pa5t3 · Purple Paste · Purple Split · R.I.P · Rags · Rainbow Wave · Raveena · Raveena's Creation · Raze · Red Split · Red Sprinkles · Reddy · Reinkle · Reinkle The Gold-Nosed · Riff · Ring Around · Rocky West · Romaine Calm · Root Route · Rosalind · Salad Party · Scaredy Cat · Scarflet · Scoville · Scribblz · Sea Stash · Seed Sid · Sentry Robot · Shadeborn · Shamrock Sam · Short Fuse · Shuffler · Sirath · SizzleStar · Skara · Sketch · Sketch (Graph Paper) · Skully · Slate · Smurf · Snowfall · Snowmuff · Snowsphere · Solaria · Speckles · Splitzy · Spotlight (Dazzling) · Spotlight (Heat) · Spotlight (Jungle) · Spotlight (Late Night) · Spotlight (Party) · Spotlight (Sunrise) · Sprite · Sprout · Spyde · Stach3 · Stache · Stache (Brown) · Stache (Pink) · Stache Santa · Stardust · Starry Night · Stella · Striperson · Stripy (Beach Towel) · Stubby · Summit Seeker · Sunny · Sunset Diamond · Sweet Celebration · Taj Mahal · Tater Tote · Tectonic Rumbles · The "Golden" Retriever · The Broker · The Experiment · The Nomad · The Showrunner · The Skull Armadana · Tidal (Apple) · Tidal (Borealis) · Tidal (Deep Sleep) · Tidal (Fantasy) · Tidal (Fire) · Tidal (Ice Cream) · Tidal (Ocean) · Tidal (Taffy) · Toasty · Topsy · Tourist · Treasure Truffle · Tropicool · Truck-A-Tron · U.F.O · Valentime · Volley · Vordon · Vortex Agent · Wayfinder · Wheelie Wonder · Whistler · Wick · Wobble · Wrapped · Yellow Split · Yorp · Zappy · Zenith · zombieBasicGrey · zombieBasicPurple · zombieBasicTan · zombieCactusBrightGreen · zombieCactusGreen · zombieCactusPurple · zombieCageGrey · zombieCagePurple · zombieCageTan · zombieGeckoGrey · zombieGeckoPurple · zombieRockDarkGrey · zombieRockGrey · zombieRockPurple · zombieTornadoBrown · zombieTornadoGreen · zombieTornadoPurple · zombieTruckGreen · zombieTruckGrey.

## Devices an ordinary account cannot place

Gimkit keeps these for its own staff, or makes them itself during a game. A script that places one is refused by the Check. Do not use them, and tell the person when what they ask for needs one.

Achievement, Air Vent, Assignment Checkpoint, Assignment Context, Background Tiles Zone, Blocking Zone, Bounce Pad, Changing Booth, Chest, Class Designer, Code UI, Cosmos Modifier, Countdown, Dropped Item, Editing Access Point, Gadget Blaster, Gadget Modifier, Gravity Zone, Image, Mood, Movement Zone, Music, Outline, Password Lock, Placed Sticker, Player Appearance Modifier, Player Proximity, Procedural Terrain Zone, Procedural Terrain Zone Instruction, RNG, Scorebar, Script Runner, Shadow, Sound Effect, Team Color Tiles Manager, Team Settings, Voice Line, XP Granter, Zombie Designer, Zombie Invasion, Zombie Spawn Zone, Zombie Wave Designer.

## Limits, once more

- 100,000 map memory in all; a block code costs 500, a wire 10, a floor tile 2, a wall tile 3.
- 75 blocks in one block code; 6 block codes on one device.
- 2,500 wall tiles in a map.
- A device's name: 64 characters. A channel name: 100. What a Text shows: 256.
- One wire from a device to another device.
