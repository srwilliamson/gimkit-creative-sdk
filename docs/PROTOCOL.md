# How Gimkit Creative works underneath

What the SDK relies on. Everything here was observed in the real editor or in a real test
game on 2026-12-24 and 2026-12-25, in a scratch map, with an ordinary account. Nothing is
guessed; where something was not measured, it says so. Gimkit can change any of this in an
update: `gkc catalog --refresh` re-reads the editor's tables, and
`node scripts/verify-catalog-live.mjs` repeats the device sweep of section 5.

## 1. How the editor talks to its server

The editor page holds a Colyseus room (`stores.network.room`). The SDK reaches the stores
through the React fiber tree (`#root.__reactContainer…` → a context provider whose value has
`worldOptions, world, network, me, session`) and calls `room.send(type, payload)` — the same
call the editor's own UI makes. It then waits until the editor's own state shows the change
(that is the confirmation; the server sends no reply message for most of these).

| message | payload | effect |
|---|---|---|
| `PLACE_DEVICE` | `{id, deviceTypeId, options: <JSON string>, x, y, depth?, layerId?}` | new 21-char nanoid `id` → places a device; an existing `id` → updates that device (options and/or position) |
| `REMOVE_DEVICE` | `{id}` | removes the device (its wires and block codes go with it) |
| `PLACE_WIRE` | `{startDevice, endDevice, startConnection, endConnection}` | connects an output of one device to an input of another |
| `REMOVE_WIRE` | `{id}` | removes a wire |
| `CREATE_CODE_GRID` | `{deviceId, triggerType, triggerValue}` | creates an (empty) block code on a device for an event or a channel |
| `JOIN_CODE_GRID` → `SET_CODE_GRID_JSON {json, deviceId, gridId}` → `LEAVE_CODE_GRID` | | replaces the blocks of a block code. SET without JOIN is silently ignored. The server type-checks block connections. |
| `DELETE_CODE_GRID` | `{deviceId, gridId}` | removes a block code |
| `START_GAME` | `{ownerAsSpectator:false, modeType:"liveGame"}` | starts a test game (`session.phase` → "game") |
| `END_GAME` | `{}` | ends it (`gameSession.phase` → "results") |
| `RESTORE_MAP_EARLIER` | `{}` | back to the editor (`session.phase` → "preGame") |
| `SAVE` | `{}` | saves the map |
| `PLACE_TERRAIN` / `REMOVE_TERRAIN` | see section 7 | paints / removes a terrain tile |
| `REQUEST_INITIAL_WORLD` | none | the server sends the whole map again (section 4) |
| `REQUEST_ALL_PROPS` | none | the server sends the prop list (section 6) |
| `MESSAGE_FOR_DEVICE` | `{key, deviceId, data?}` | what a player does to a device during a game (section 8) |

The editor can send 43 message types in all. The SDK never sends `PUBLISH`,
`SET_GLOBAL_PERMISSIONS`, `KICK_PLAYER` or anything else that reaches other people.

Limits (from the editor's own tables, `src/data/catalog.json`): 100 device types, 1,071 options,
129 block types; 75 blocks per block code, 6 block codes per device; map memory 100,000
(a wire costs 10, a block code 500, each device its own cost).

Server-side rules seen:
- A number option that has a `step` is ROUNDED to that step without any message
  (step 1: 2.5 → 3, 22.4 → 22, -2.5 → -2; step 0.01: 0.555 → 0.56). Number options with no step
  keep decimals (Trigger "Trigger Delay" 1.5, Text "Rotation" 10.5). So a Property's number
  default is always a whole number.
- A number outside an option's minimum and maximum is moved to the nearest limit without any
  message (Trigger "Max Triggers" 0 → 1 and 1,000,000,000 → 100; "Trigger Delay" −1 → 0 and
  1,000,000,000 → 120). The SDK refuses such a value with the limits in the message instead.
- Text options are stored as text exactly (the word `No` stays "No").
- A block code is only stored while the sender has JOINed it.

## 2. An editing session ends

Clicking a map on the Creative dashboard (gimkit.com/creative → "My Maps", one row per map,
click the name) starts an editing server and moves the tab to `/host?id=<session id>`.
After a few hours Gimkit shows "Server lifetime warning: This server is about to shut down in a
few minutes!", then closes the socket (`room.connection.isOpen === false`,
`network.failedToReconnect === true`, the page says "We couldn't reconnect you to our servers…").
The page still looks alive but nothing sent reaches the server. Reloading `/host?id=…` then says
"Looks like this link is invalid" — the address is good for ONE session. The map has to be opened
from the dashboard again (new id). The SDK detects this (`status().connection === "lost"`) and,
when it knows the map's dashboard name (`--map "<name>"`), reopens it by itself.

## 3. What runs in a game (runtime semantics)

Measured with test/fixtures/runtime/measured.gkc; results in measured.expected.json.
Reading results: in a test game a Text device's shown text is
`world.devices.states.get(<device id>).properties.get("GLOBAL_text")`.

Block code is JavaScript underneath:
- only the blocks in the editor's toolbox exist (no modulo, no "not", no loops, no lists);
- a variable that was never set is `undefined`; `"5" + 1` is "51"; `1 / 0` is Infinity; `==` is
  loose; trig functions take degrees; text positions count from 1;
- "change X by 1" on an unset variable gives 1;
- variables do NOT survive between runs of a block code: each run starts with every variable unset
  (run `C += 1; property v = C` twice → v is 1, not 2);
- reading a property no Property device declares gives `undefined`; writing one does nothing.

Channels:
- channel names are case-sensitive ("x-case" does not reach a receiver of "x-Case").
- A `broadcast` made BY BLOCK CODE is queued. The code that sent it runs to its end first
  (`log+="a"; broadcast x; log+="c"`, receiver appends "b" → "acb"), and so does every other
  receiver of the channel currently being delivered (P1 and P2 both receive "go"; P1's code
  broadcasts "q"; result order: P1, P2, then the receiver of "q"). Queued broadcasts are then
  delivered first-in first-out (three queued messages "k", "act", "k" arrived in that order).
- A device's own "transmit on" option is different: when a Trigger is triggered it FIRST transmits
  on its "When triggered, transmit on" channel and the receivers of that run at once, THEN its own
  "When triggered" block code runs, THEN its wire output "Triggered" pulses the wired devices
  (measured order: "chan", "code", "wire").
- Receivers of one channel run in the order the devices were placed (P1 before P2). [P1 was placed
  first; only this one case was measured.]

Triggers:
- "Max Triggers = 2": the third trigger is ignored (3 broadcasts → code ran twice).
- "Active On Game Start = No": triggers are ignored until a message arrives on its
  "Activate when receiving on" channel; after that it fires normally.
- "Trigger Delay = 3": the transmit happened about 3 s after the trigger was triggered.
- "Trigger By Player Collision" (default Yes) only matters for players walking into it.
- A trigger wired from another trigger ("Triggered" → "Trigger") runs its block code once per pulse.

Properties:
- A Property with "When property value changes, transmit on = ch": setting it to a NEW value
  transmits "ch"; setting it again to the SAME value does not (two `property zp = 5` → one message).
  That transmit is queued like a broadcast from block code (the setter's code finished first: "sp").
- Property writes are immediate inside a block code (a later read in the same code sees the value).
- number + 1 on a number property adds (2 + 1 → 3); text + anything joins text.

Text devices:
- `text = "…"` in a Text device's block code changes what it shows.
- A Text device has a wire input "Run wire pulse block" that runs its "On wire pulse" block code.

Lifecycle: with event "Game Starts" (the default) it transmits on its channel when the game starts.

Not measured: player- and team-scoped properties with more than one player, counters,
repeaters, relays, items, and anything that needs a player to walk (the test games had the
map's owner as the only player; pressing a Button from outside is covered in section 8).

## 4. Wires, and what the server tells the page (measured 2026-12-25)

- The server answers every change with a `WORLD_CHANGES` message:
  `{devices: {addedDevices, removedDevices: [ids], initial}, wires: {addedWires: [{id, startDevice, endDevice, startConnection, endConnection}], removedWires: [ids], initial}, …}`.
  The page builds its lists (and the SDK reads them) from these.
- A wire's id is `"<start device id>-<end device id>"`. So there is ONE wire from a device to
  another: a second `PLACE_WIRE` for the same ordered pair REPLACES the first (other
  connections, same id, no extra memory). A → B and B → A are two different wires.
- `PLACE_WIRE` with a connection name the device type does not have is ignored.
- `REMOVE_WIRE {id}` removes a wire. `REMOVE_DEVICE` removes the device's wires and block codes
  too (the server lists them under removedWires).
- Flaw in Gimkit's editor page (not the server): after a wire has been removed, the page puts
  it back into its own list the next time ANY device is placed. The server does not have that
  wire (so `REMOVE_WIRE` on it does nothing), but the page shows it and counts 10 memory for it.
  These "ghost" wires go away when the page gets the whole map again: sending
  `REQUEST_INITIAL_WORLD` makes the server answer with `WORLD_CHANGES` where `initial: true`,
  and the page rebuilds its lists from that (this is what the editor itself does after a
  reconnect). The SDK keeps its own record of removed wire ids, leaves ghosts out of
  `wires()`, corrects the memory figure, and re-syncs the page when it finds ghosts
  (`DirectEditor.ghostWires()`, `DirectEditor.resync()`).
- The memory figure is added up by the page from costs the server sends once
  (`MEMORY_COSTS_AND_LIMITS`): a wire 10, a block code 500, each device type its own cost
  (first one / later ones).

## 5. Every device type, tried against the live server (full sweep, 2026-12-25)

The script `scripts/verify-catalog-live.mjs` placed each of the catalog's 100 device types in a
scratch map, compared what the server stored with the catalog's defaults and memory cost,
set every option to another allowed value, created a block code for every event, wired every
connection, then removed everything.

- 55 types placed and behaved exactly as the catalog says: 575 option values, 25 block codes
  and 152 wires all accepted; every memory cost matched.
- 7 not tried: 6 exist only in platformer maps (Air Vent, Background Tiles Zone, Bounce Pad,
  Gravity Zone, Jump Granter, Movement Zone) and Map Options is always present.
- 38 refused by the server without any message:
  - 35 are marked `role: 90` in Gimkit's own tables. The account that made the map has role
    level 50 (`me.roleLevel`). **Role 90 = Gimkit's own staff.** The catalog has 40 such types
    (35 top-down, 5 platformer-only).
  - `droppedItem` and `placedSticker` are things players create during a game, not devices
    the editor adds.
  - `prop` needs to be told which prop (`propId`); with one it is accepted (see §6).
- Options: 54 options are marked `role: 90`; all 28 that could be tried were silently left
  unchanged by the server. 8 choices of select options carry `minimumRoleLevel: 90`
  (for example the Lifecycle events "character starts moving", "character stops moving",
  "character destroys terrain", "character places terrain", "character captures team color
  tile", and the End of Game Widget's "Image" type) and are refused the same way; 3 choices
  carry `supportedMapStyles`.
- Numbers: an option with a `step` is rounded to that step by the server (2.5 → 3,
  0.555 → 0.56, −2.5 → −2) and stored as plain floating point (0.6 comes back as
  0.6000000000000001). Options without a step keep their decimals.
- One default differs from the catalog: Ball Zone width and height are stored as 250
  (catalog says 200).
- Not exercised by the sweep: options that take an item (23), a skin (3), a custom asset (1).

## 6. Props

- The editor loads its prop list only when asked: `REQUEST_ALL_PROPS` → `ALL_PROPS`, an array of
  1,142 entries `{ id, name, tags, image, scale, available: { topDown, platformer }, colliders … }`.
  Ids look like `space/crashed_ship`; several props share a name.
- A prop is a device of type `prop`: `PLACE_DEVICE` with `options.propId` = the prop's id.

## 7. Terrain (measured 2026-12-25)

- `PLACE_TERRAIN { depth, terrain, x, y, collides }` and `REMOVE_TERRAIN { depth, x, y }`.
  x and y are tile numbers; a tile is 64 world pixels and a default map is 500 × 500 tiles.
  The page keeps tiles in `world.terrain.tiles`, a map keyed `"<depth>_<x>_<y>"`.
- `depth` is the layer, 1 (bottom) to 5 (top); the editor starts on 3. Depths 0, −1 and 10
  were ignored.
- `terrain` is the terrain's id (its name, e.g. "Grass", "Boardwalk"). An unknown id is ignored.
- `collides: true` makes the tile a wall. A floor tile costs 2 memory, a wall 3 (the limits
  table allows 2,500 walls).
- A cell holds one tile per layer. Placing onto a cell+layer that already has a tile does
  nothing — to change a tile, remove it first. Different layers of one cell stack.
- A position outside the map is ignored. A fractional position (250.5) is **stored as given**,
  so a client must send whole numbers.
- `DirectEditor.fillTerrain / clearTerrain / terrain` implement these rules; painting 40 tiles
  and repainting 6 took under a second live.

## 8. Acting inside a test game (measured 2026-12-25)

- What a player does to a device travels as `MESSAGE_FOR_DEVICE { key, deviceId, data? }`.
  Keys seen in Gimkit's code: Button `interacted`, Trigger `steppedOn`, Vending Machine
  `purchase`, Questioner `answered { answer }`, Popup `primaryCallToAction` /
  `secondaryCallToAction`, Dialogue actions, Crafting Table `craft { recipe }` / `collect`,
  Password Lock `guess { password }`, Overlay `clicked`.
- The server checks where the player is. A Button press sent while the player stood about
  2,400 pixels away was ignored; the same message with the player 70 pixels from the button
  (Radius 100) ran the button's channel — twice in a row gave "pressed 1", "pressed 2".
  `steppedOn` for a Trigger was ignored at 60, 100, 140 and 260 pixels away, and did nothing
  extra for a trigger the player was already standing on; that trigger had fired once by
  itself when the game began (the game sends `steppedOn` when the player's body touches it).
  So a client cannot fake a step — only a Button press can be sent from outside.
- Ending a game: `END_GAME`, then `RESTORE_MAP_EARLIER`. The page reports "preGame" about a
  second before the server sends the restored map (two `WORLD_CHANGES` messages); a change sent
  in that gap is undone by the restore. `DirectEditor.endGame()` waits for the restore to arrive.
- With no Spawn Pad the player appears in the middle of the map (16000, 16000 on a default
  map). `REQUEST_TELEPORT { x, y }` did nothing during a game.
- A device's live state is in `world.devices.states.get(id).properties` (a Text's shown text is
  `GLOBAL_text`, a Button's `GLOBAL_active`).
- `DirectEditor.pressButton / deviceState / player` wrap these.
- The server refuses a whole `PLACE_DEVICE` (new device or update) whose options contain a key
  the device type does not have — nothing is stored and nothing is said.

## 9. Saving, and what happens to a session that is left (measured 2026-12-25)

Every time a map is opened from the dashboard Gimkit starts a new editing server for it (a new
`/host?id=…` address and a different server name each time: `4uelrzvt`, `1jusrbip`, `3hujypkt`, …
`.gimkitconnect.com`). The map a session shows is that server's own copy.

- **A change is only kept once the map is saved.** `SAVE {}` writes the map at once; the server
  answers with the notice "Saved! Map successfully saved!". A device placed without a save was
  gone when the map was opened again 8 seconds later; one placed and saved was there. The same
  for removals: a saved removal held, an unsaved one came back.
- **A session that is simply abandoned saves by itself later, and can overwrite newer work.**
  When the tab navigates away or is closed, its editing server keeps running with nobody
  connected. Later it writes its own last state — including changes that were never saved —
  over whatever has been saved since:
  - Ten reopens in a row, about 7 seconds apart. Each session saved one value, then made one
    more change without saving, then the tab navigated away. Session *k* always loaded the
    unsaved last state of session *k − 4* — never the newest save. Opening one more session
    than Gimkit keeps alive ends the oldest abandoned one, and it saves just before the new
    session loads.
  - With about 100 seconds between reopens, an abandoned session's unsaved change turned up in
    a later load 3.5 to 4.5 minutes after it was abandoned — about 5 minutes after that
    session had been created (seen twice).
  - This is how a map can show devices again that were removed and saved an hour earlier.
- **A session that is told goodbye saves at once and stops.** `room.leave()` (the connection's
  own consented leave) made the server save its last state, unsaved changes included, within a
  few seconds: four reopens in a row each loaded exactly the state of the session before.
  The first reopen after a run of abandoned sessions can still load an old state, because the
  abandoned ones are still being ended.
  Checked once more with the SDK's own command: an emptied map, `gkc leave`, opened again
  12 seconds later — still empty.
- What the SDK does about it: the direct driver saves at the end of every run that changed the
  map and when a session is closed (`--no-save` turns both off; `gkc save` saves on request); before the SDK itself opens a map in a tab that still holds a live editor, and
  before it closes a browser it started, it saves and leaves properly (`GkcSession.leaveEditor`);
  `gkc leave` does the same on request. What it cannot do is leave for a person who closes the
  tab: after closing an editor tab by hand, wait about five minutes before building in that map
  again, or open the map once and check `gkc status` before running a script.
- The page's list of devices follows the server while connected, with one known exception
  (section 4, wires). After a test game the SDK waits for the restored map before it sends
  anything (section 8).

## 10. More than one block code for the same event (measured 2026-12-25)

`CREATE_CODE_GRID` twice with the same `triggerType` and `triggerValue` gives a device two
block codes for one event; each costs 500 memory. In a test game both ran, in the order they
were created (a Trigger whose two "When triggered" codes append "1" and "2" to a property
showed "12"). The SDK writes into the first block code it finds for an event and never creates
a second one.

## 11. The click driver, checked live (2026-12-25)

The click (`--ui`) driver is the fallback; these are the things measured with it on the real
editor, each read back afterwards through the direct driver.

- Placing a Trigger, a Button, two Properties and a Text, setting a Number property and a
  True/False property, a Button's channel, a Trigger's channel and Trigger Delay, a Text's
  words and a block code: 13 of 13 steps, all stored as asked (68 seconds; the direct driver
  builds the same in about a second).
- A text option gets the words as the script wrote them: `Button Message = Yes` stored "Yes",
  `text "007"` stored "007".
- A colour cannot be set by clicking: Gimkit uses a colour picker, and the box nearest to the
  "Text Color" label belongs to another setting (it read "1.00"). The check refuses colour
  options in click mode.
- Replacing a block code builds the new blocks first and removes the old ones afterwards, so a
  build that fails leaves the old code in place. Checked: a Trigger's 4-block code replaced by a
  2-block one ended with exactly the 2 new blocks. (Variables of the old code stay declared
  in the block editor's variable list, unused; Gimkit's "item" variable appears there as well.)
- An editing session that Gimkit closed overnight was not noticed by clicks alone — a placement
  "worked" on a page that no longer reached the server. Both drivers now ask the page whether
  its connection is alive before they start, and reopen the map by its name when it is not.
- In the Devices search a result is a heading with the name and a line that describes the
  device. The driver used to skip a result whose name and description together were longer
  than 50 letters, so an Item Granter ("Grant/remove items from a player's inventory") was
  never found. Fixed (`isDeviceResult()`); when a type is not found the driver no longer clicks
  the map and closes the Add panel.
- A blocks command that names no event, on a device with several kinds of block code: checked
  on an Item Granter — the block code was created under "When item granted to player", the
  device's own event, as the direct driver does (2 blocks, read back through the direct driver).
- A device's panel does not say what kind of device it is; it lists that device's settings, each
  under a heading (a Trigger: "When triggered, transmit on", "Trigger when receiving on",
  "Trigger Delay", "Visible In-Game"). The driver now compares those headings with the settings of
  the kind of device an action means and turns a panel of another kind away. Checked: a `trigger`
  command aimed at the spot of a Button failed with "wrong-device" in about a second and left the
  Button as it was (before, the channel could be written into the neighbour). The 7-step script
  with a Trigger, a Button, a Text and two block codes still ran 7 of 7.

## 12. Wire Repeaters (measured 2026-12-25)

Gimkit's device table lists no connections for the Wire Repeater ("A node to connect wires
to/from"), and the editor's own code treats it as the one device a wire may touch without
naming a connection. Measured on the real editor:

- `PLACE_WIRE { startDevice, endDevice, startConnection, endConnection }` with the connection
  of the repeater's side **left out** is accepted: Button → Repeater stored
  `["pressed" → nothing]`, Repeater → Repeater `[nothing → nothing]`, Repeater → Text
  `[nothing → "codeGrid"]`. Each wire costs 10 memory, like any other; a repeater costs 5.
- A pulse passes straight through. In a test game a Button press travelled Button → Repeater →
  Repeater → Text ("Run wire pulse block") and the Text's block code ran: it showed "relayed".
- **Delay** (`delaySeconds`, 0 to 60) holds the pulse back. Button → Repeater (Delay 3) →
  Text: the Text changed 3.15 s after the press; next to it the same chain with Delay 0 changed
  within 0.2 s.
- **Allowed Team** (`team`, default `__ANY_TEAM__`) lets only that team's pulses through. The
  one player of a test game is on Team 1: a repeater set to `"1"` passed the press, one set to
  `"2"` did not (its Text still showed "waiting" 7 s later).
- Not measured: what the server does with a wire that does name a connection on a repeater's
  side (the editor never sends one; the stand-in editor refuses it).
- In the SDK: `wire "Button" -> "Repeater"`, `wire "Repeater" -> "Sign" "Run wire pulse block"`,
  `wire "Repeater" -> "Other Repeater"`. A connection named on the repeater's side is an
  error. Since Gimkit keeps one wire from a device to another, a repeater is the way to reach a
  second input of the same device with a wire.
- The simulator plays all of this (`relay()` in `src/simulate.mjs`).

## 13. Text blocks and values that are not text (measured 2026-12-25)

One Button, one sign per case; each sign's block code is `text = "r=" + <the expression>`, so a
sign that still shows "waiting" after the press means its block code stopped.

| Given to the block | length | random letter | letter #, first, last, find, part of |
|---|---|---|---|
| a Number property, as it is (`get_property` straight into the block) | `r=undefined` | `r=undefined` | block code stops |
| a variable that holds a number | `r=undefined` | `r=undefined` | block code stops (statements before it ran) |
| the same inside "create text with" (`text_join`, one item) | `r=5` for 12345 | a digit | `r=1`, `r=5`, `r=3`, `r=12` |
| a True/False property inside "create text with" | | | first letter `t` |
| a random letter of an empty text (unset) | block code stops | | block code stops |

- "Number with commas" takes the number itself: `r=12,345`.
- An unset value joined to ONE text reads `undefined` (`"r=" + randomchar("")` → `r=undefined`),
  also with "create text with" around the random letter block, which the SDK does not build
  around a block that already gives text. Joined in a text of THREE pieces it is left out
  (`"a" + randomchar("") + "b"` → `ab`).
- In the SDK: the compiler (`textArg()` in `src/blockjson.mjs`) puts "create text with" around a
  property that the script or the map declares as a Number or True/False, also inside
  `number({p})`. A variable goes in as it is; the simulator then does what the table says and
  warns.
- Not measured: what a property holds after an unset value is stored in it.
