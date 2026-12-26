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
- Part 5 — Terrain names, and what cannot be placed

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
click through. The script is the whole answer. (A JSON map format exists — Part 3 — but the
script form is easier to get right.)

## 1.2 How a Gimkit Creative map works (the model to think in)

- A map is a flat world. You put **devices** on it: a Button, a Trigger, a Text (a sign), a
  Property (a stored value), a Spawn Pad, a Zone, an Item Granter and so on. Part 4 lists all
  of them. There is nothing else: no scripts outside devices, no custom art.
- Devices talk to each other in two ways:
  - **Channels.** One device *transmits on* a channel (a name, like `door-open`), every device
    that *receives on* that channel reacts. This is the normal way. Channel names are plain
    text and **capital letters count** (`Go` and `go` are two channels).
  - **Wires.** A wire leads from one device's output to another device's input. At most one
    wire between any two devices. Use channels unless you have a reason.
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
6. A script is read **top to bottom**. The line that places a device comes before every line
   that uses it. Declare a property before the block code that reads it.

**Devices and their settings**

7. Use only device kinds from Part 4 and only the settings listed for that device, spelled as
   written there. `place <device kind> "Name" at world x,y { Setting = value; Setting = value }`.
8. A setting's value is a number, `yes`/`no`, one of the choices listed, or text. Text with a
   space or a sign in it goes in double quotes. A number must be inside the range shown.
9. Some devices and settings are for Gimkit's own staff. They are **not** in Part 4 (Part 5
   lists them). Gimkit ignores them silently, so the SDK refuses them: do not use them.
10. The four most used devices have short commands. Prefer them:
    - `button "Name" transmits <channel>` — the channel a press sends on
    - `trigger "Name" receives <channel>` — the channel that sets the Trigger off
      (add `delay N` for N seconds, `hidden` to hide it)
    - `text "words"` / `place text "Name" at world x,y { Text = words }` — a sign
    - `property name = value at world x,y` — a stored value; the value decides its type:
      `0` a Number, `"word"` a Text, `true` a True/False. **Whole numbers only.**

**Block code**

11. `blocks "Device" { … }` runs on the device's own event (for a Trigger: when it is
    triggered). `blocks "Sign" on <channel> { … }` runs when the channel fires — that form
    is for a Text, a Game Overlay, a Notification, a Popup and a few more (Part 4 says
    "block code runs … on a channel" for those).
12. **A Trigger has one block code and one channel.** Do not write `blocks "T" on other`
    for a Trigger that already receives a different channel.
13. **At most 75 blocks in one block code**, and every piece counts: `set A = 1` is 2 blocks,
    `broadcast go` is 2, `property score = {score} + 1` is 6. Stay well under: about
    **10 short statements** per block code. Need more? Let the first Trigger `broadcast` a
    channel that a second Trigger receives, and continue there.
14. At most **6 block codes on one device**, and each block code costs 500 of the map's
    100,000 memory. A map with 150 block codes does not fit.
15. **There are no loops** (`while`, `for`, `repeat` do not exist) and no lists. To repeat
    something over time, let a Trigger with a `delay` send on the channel that triggers it
    (Part 2 has a clock built that way).
16. **Variables forget.** A variable (`set A = …`) lasts for one run of one block code. What
    must be remembered goes into a property (`property score = …`), read back as `{score}`.
17. `text = …` works **only on a Text or a Game Overlay**. To change a sign from a Trigger,
    `broadcast` a channel and give the sign `blocks "Sign" on <that channel> { text = … }`.
18. `+` adds numbers and joins text: `"Score: " + {score}`. Do not do arithmetic on text.
    Compare like with like. `and` / `or` need comparisons on both sides
    (`{a} > 0 and {b} > 0`). No chained comparisons (`0 < A < 5`).
19. Only the functions in Part 3 ("Functions") exist: `random(a, b)`, `round`, `floor`, `ceil`,
    `abs`, `sqrt`, the other number functions listed there, `text(x)`, `number(x)`, `len` and
    the text functions. There is no `max`, no `min`, no string formatting, no time of day.
    Operators: `+ - * / ^ %`, the comparisons, `and`, `or`, `not`.
20. A text function (`len`, `charat`, …) needs text. On a property declared as a Number it
    works. On a number held in a **variable** it does not (measured: no answer, or the block
    code stops): write `len(text(N))`.
21. Do not use `append`. Write each block code whole.

**Channels and wires**

22. Every channel that is transmitted should be received somewhere, and the other way round.
    The Check warns about a channel with only one end; treat that warning as a mistake unless
    you meant it.
23. Prefer channels. If you wire: `wire "From" -> "To"`; only one wire between two devices; a
    second input of the same device is reached through a Wire Repeater (Part 3, "wire").

**Size**

24. The map has **100,000 memory**. Rough costs: a Property 10, a Trigger 40, a Button 50, a
    Text 60, a block code 500, a wire 10, a floor tile 2, a wall tile 3. The Check prints the
    total. At most 128 Properties; Part 4 gives the most of each device kind.
25. A sign shows at most 256 characters; a channel name is at most 100 characters.

**Terrain**

26. `terrain "Name" x1,y1 to x2,y2` paints a rectangle of floor, in **tile numbers**, not
    pixels: one tile is 64 pixels, so world 16000 is tile 250. Use a terrain name from
    Part 5, spelled exactly. At most 4,000 tiles in one command; walls (Part 3, "terrain")
    at most 2,500 in a map. Terrain is decoration and walls; a map works without any.

**Leave these alone**

27. Do not write `layout`, `click`, `press`, `screenshot`, `prepare`, `wait`, `note` or
    `read`. They are for people driving the editor by hand; a map script does not need them,
    and `screenshot` does not work in the extension.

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
  a player walks into).
- **Staff-only devices and settings** (Part 5): an ordinary account cannot place them.
- **Publishing, inviting players, changing who may edit.** The SDK never does these.
- **More than the limits** in rule 24, whatever the person asks.
- **Testing.** Nobody has played your script when you hand it over. Say what you expect, and
  ask the person to press Check, Build, then ▶ and tell you what happened.

## 1.5 Before you hand it over — read your script once more for these

- [ ] Every device has a quoted name, a kind from Part 4, and `at world x,y`.
- [ ] There is a Spawn Pad, near the things a player must touch.
- [ ] No two devices closer than 100 pixels.
- [ ] Every setting name is copied from that device's entry in Part 4.
- [ ] Every channel has a sender and a receiver, spelled the same, same capitals.
- [ ] Every `{property}` in block code is declared by a `property` line above it, same capitals.
- [ ] Block code is only on devices that can hold it; `text =` only on a Text or Game Overlay.
- [ ] No block code is long (about 10 statements at most); no loops; no `append`.
- [ ] Nothing in the script was invented: every command is in Part 3.
