# Devices

<!-- GENERATED FILE. Do not edit it by hand: change scripts/make-device-docs.mjs and run `npm run docs:devices`. -->

Every device an ordinary Gimkit account can put in a Gimkit Creative map with this SDK — 58 of them — and everything a script can set on each: its 705 options, its wire connections, when its block code runs, and the blocks only it has. At the end is the list of the 42 device types an ordinary account cannot place.

This page is written by a script (`npm run docs:devices`, which runs `node scripts/make-device-docs.mjs`) from the SDK's copy of Gimkit's own tables, read from the editor on 2026-12-25. It says the same as `gkc device <name>`. After a Gimkit update, `gkc catalog --refresh` reads the tables again and the script writes this page again.

The command language itself is in [LANGUAGE.md](LANGUAGE.md); getting started is in the [README](../README.md).

## How to read a device's section

**Placing it.** Each section starts with the line that places the device. Any way of writing the name works (`item granter`, `Item Granter`, `itemgranter`); the name in quotes is the name *you* give this one device, so that later lines can find it.

**Setting its options.** Write the label from the *Option* column and a value from the *What to write* column — when you place the device, or later:

```gkc
place trigger "Gate" at r0c0 { Trigger Delay = 2; Max Triggers = 3 }
options "Gate" { Visible In-Game = No }
option "Gate" "Active On Game Start" = No
```

- Capital letters and spaces in a label do not matter. A label may be shortened as long as it still means one option only (`Delay` for a Trigger's “Trigger Delay”).
- Write an option once in a command. The same option twice — also under two spellings, such as `Trigger Delay` and `Delay` — is refused.
- An option that holds text keeps the words exactly as written (`Yes` stays the word “Yes”, `007` stays “007”). An apostrophe inside a word is a letter: `Text = Don't touch` needs no quotes.
- *Yes or No* can also be written `true` / `false` or `on` / `off`. For a list of choices, write the choice as it is shown here.
- A *channel name* or the *name of a property* is any text you choose. Capital letters count: `Go` and `go` are two different channels.
- A *colour* is `#rrggbb` (for example `#ff0000`) or one of these names: black, white, red, green, blue, yellow, orange, purple, pink, gray, cyan, magenta, brown.
- Names of items, terrains and skins are listed by `gkc catalog items`, `gkc catalog terrains` and `gkc catalog skins`.
- A number outside the limits shown, or a choice that is not in the list, is refused by `gkc check` before anything is built. So is a number that does not fit the option's steps (Gimkit would round it without saying so).
- **Gimkit staff only** marks what Gimkit keeps for its own staff. Gimkit ignores such a change from an ordinary account without any message, so the SDK refuses it and says why.
- *Shown only when …*: Gimkit's editor hides the option unless another option has that value. A script can still write it, but it then has no effect, and the SDK warns about that during the run.
- When several options of one device share a label, the label alone means the one the editor would show; the name in `code style` under the label means exactly that option.

**Memory.** A map has 100,000 memory. Each device costs what its section says; on top of that every block code costs 500 (however small it is), every wire 10, a floor tile of terrain 2 and a wall tile 3. `gkc check` adds a script up and says how much it needs.

**Other limits.** 75 blocks in one block code, 6 block codes on one device, 2,500 wall tiles in a map, and for each device type the number its section gives.

**Wires.** `wire "From" "output" -> "To" "input"` connects one of the *wires out* of a device to one of the *wires in* of another. A side that is not named uses the first connection listed here. Gimkit keeps one wire from a device to another. The [Wire Repeater](#wire-repeater) is the one exception to the names: a wire starts or ends at it without a connection name.

**Block code.** `blocks "Name" when "On wire pulse" { … }` or `blocks "Name" on some-channel { … }` writes the code that runs at that moment. The blocks every block code can use are in [LANGUAGE.md](LANGUAGE.md#the-block-code-language); *Its own blocks* lists what only this device adds.

## The devices

| Device | What Gimkit says it does | Options | Block code |
|---|---|---|---|
| [Ball](#ball) | A physics ball that can be moved by firing at it with a gadget *(top-down maps only)* | 12 | — |
| [Ball Capture Zone](#ball-capture-zone) | Detect when a ball enters an area *(top-down maps only)* | 12 | — |
| [Barrier](#barrier) | Block off areas with precision | 14 | — |
| [Button](#button) | Run actions when interacted with | 10 | — |
| [Camera Point](#camera-point) | Move the camera to a specific location | 2 | — |
| [Camera View](#camera-view) | Set the bounds that players are allowed to see within | 2 | — |
| [Character](#character) | Place a Gim on your map to be used for decoration or as an NPC | 12 | — |
| [Checker](#checker) | Trigger actions depending on certain conditions | 50 | — |
| [Checkpoint](#checkpoint) | A respawn point for players | 7 | — |
| [Counter](#counter) | Keep track of how many times something has been done | 11 | — |
| [Crafting Recipe](#crafting-recipe) | Configure recipes that can be crafted with a crafting table | 23 | — |
| [Crafting Table](#crafting-table) | Add crafting or farming mechanics into your map! | 8 | — |
| [Custom Shape](#custom-shape) | Create custom shapes to use as props in your map! | 18 | — |
| [Damage Boost](#damage-boost) | Increase the amount of damage a player deals | 4 | — |
| [Damager](#damager) | Deal a specific amount of a damage to a player | 3 | yes |
| [Dialogue](#dialogue) | A dialogue box that can be interacted with to create rich conversations | 17 | — |
| [Dialogue Action](#dialogue-action) | An action button that can be clicked on in the Dialogue Device | 8 | — |
| [End Game](#end-game) | Nothing lasts forever. End the game with this device | 1 | — |
| [End of Game Widget](#end-of-game-widget) | Create widgets to show information at the end of the game | 15 | — |
| [Flag](#flag) | A flag that can be carried around and used for Capture The Flag games *(top-down maps only)* | 15 | — |
| [Flag Capture Zone](#flag-capture-zone) | Automatically capture a flag when a player enters the zone with one *(top-down maps only)* | 10 | — |
| [Game Overlay](#game-overlay) | Display text or a button on-screen for players during the game | 12 | yes |
| [Health Granter](#health-granter) | Grant a player health & shield | 3 | yes |
| [Inventory Item Manager](#inventory-item-manager) | Keep track of how much of a certain item a player has | 14 | yes |
| [Item Granter](#item-granter) | Grant/remove items from a player's inventory | 6 | yes |
| [Item Image](#item-image) | Display an image of an item on the map | 11 | — |
| [Item Spawner](#item-spawner) | Spawn items for players to collect | 4 | — |
| [Jump Crystal](#jump-crystal) | Grant players additional jumps! *(platformer maps only)* | 7 | — |
| [Knockout Manager](#knockout-manager) | Drop items and run actions when knockouts occur | 12 | yes |
| [Laser Beam](#laser-beam) | A laser that deals damage to players that touch it | 14 | — |
| [Laser Beam Manager](#laser-beam-manager) | Activate/deactivate multiple lasers at the same time | 6 | — |
| [Lifecycle](#lifecycle) | Run actions when lifecycle events occur in-game | 2 | — |
| [Lucky Block](#lucky-block) | Grant players something special when they hit this block! | 9 | yes |
| [Map Options](#map-options) | Modify core game options | 66 | — |
| [Movement Meter](#movement-meter) | Require a player to have an item to move around | 16 | — |
| [Notification](#notification) | Send an important message/alert to players | 8 | yes |
| [Player Coordinates](#player-coordinates) | Detect when a player's position changes and get their coordinates | 4 | yes |
| [Popup](#popup) | Create modals & banners | 17 | yes |
| [Popup Call To Action](#popup-call-to-action) | List item to be used as a call to action in a popup | 9 | — |
| [Prop](#prop) | — | 28 | yes |
| [Property](#property) | Core device to store data used in blocks | 8 | — |
| [Questioner](#questioner) | Bring in a kit for players to answer multiple choice questions | 21 | yes |
| [Relay](#relay) | Trigger events on behalf of other players | 4 | — |
| [Repeater](#repeater) | Repeat a task at a set interval | 9 | — |
| [Respawn](#respawn) | Force a player to respawn | 1 | — |
| [Sentry](#sentry) | An AI enemy that will attempt to knockout other players | 29 | — |
| [Spawn Pad](#spawn-pad) | Set where players should be when the game begins | 4 | — |
| [Speed Modifier](#speed-modifier) | Change how fast a player moves | 2 | — |
| [Starting Inventory](#starting-inventory) | Give players items when the game begins | 6 | — |
| [Tag Zone](#tag-zone) | Allow players to tag each-other! | 11 | yes |
| [Team Switcher](#team-switcher) | Switch a player to a different team | 3 | — |
| [Teleporter](#teleporter) | Teleport players from one location to another | 6 | — |
| [Text](#text) | Place down text with your content & style | 12 | yes |
| [Trigger](#trigger) | Core device to send messages and run events | 13 | yes |
| [Vending Machine](#vending-machine) | Device used to sell items to players | 40 | — |
| [Waypoint](#waypoint) | Mark a location for players to pay attention to | 14 | — |
| [Wire Repeater](#wire-repeater) | A node to connect wires to/from | 2 | — |
| [Zone](#zone) | Detect when players enter certain areas, and change characteristics about those areas | 18 | — |

## Ball

A physics ball that can be moved by firing at it with a gadget.

- **In a script:** `place ball "Name" at r0c0`
- **Memory:** 1,000 for each one. **At most** 12 in a map.
- **Only in top-down maps.**
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate ball", "Deactivate ball"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Ball Appearance | Blastball · Inverted Blastball · Blue · Green · Purple · Red · Solid · Teal · Yellow | Blastball | Select the look of the ball. |
| Respawn Duration (Seconds) | a whole number from 1 to 5 | 3 | When the ball respawns, how long (in seconds) does it take? |
| Top Speed | Very Slow · Slow · Normal · Fast · Very Fast | Normal | Set how fast the ball can travel. |
| Hit Impact | Very Low · Low · Normal · High · Very High | Normal | How much do projectiles impact the velocity of the ball? |
| Bounce | a whole number from 0 to 100 | 70 | Set the bounciness of the ball (0 is no bounce, 100 is maximum bounce). |
| Friction | a whole number from 0 to 100 | 10 | Set how quickly the ball slows down. (0 is no friction, 100 is maximum friction). |
| Mass | Very Light · Light · Normal · Heavy · Very Heavy | Normal | Increasing the mass will make the ball harder to move. The size of the ball is also factored into the mass. |
| Radius | a whole number from 45 to 200 | 75 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Active On Game Start | Yes or No | Yes | Is the ball spawned in when the game starts? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the ball when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the ball when the device receives a signal from the selected channel. |
| Identifier | text | (empty) | Set a unique identifier for this ball, so it can be tracked by the Waypoint Device. |

[Back to the list](#the-devices)

## Ball Capture Zone

Detect when a ball enters an area.

- **In a script:** `place ball capture zone "Name" at r0c0`
- **Memory:** 300 for the first, 200 for each one after it. **At most** 16 in a map.
- **Only in top-down maps.**
- **Wires out** (what it can start a wire with): "Ball enters zone"
- **Wires in** (what a wire can make it do): "Activate zone", "Deactivate zone"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Respawn Ball | Yes or No | Yes | Should the ball respawn upon entering the zone? |
| Visible In-Game | Yes or No | Yes | Is the zone visible to players during the game? |
| Zone Style | None or Blastball Goal | None | The style of the zone. |
| Goal Side | Right or Left | Right | Which side the goal faces. Shown only when “Zone Style” is Blastball Goal. |
| Background Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` |  |
| Background Alpha | a number from 0 to 1, in steps of 0.01 | 0.2 | Set the transparency of the barrier. 0 is completely transparent, 1 is completely visible. |
| Active On Game Start | Yes or No | Yes | Is the zone active when the game starts? |
| When ball enters the zone, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When ball enters the zone, the device sends a signal on the selected channel. |
| Activate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the zone when the device receives a signal from the selected channel. |
| Deactivate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the zone when the device receives a signal from the selected channel. |
| Width | a number from 250 to 2,500 | 250 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. Gimkit's own table gives 200 here, which is outside the limits; Gimkit moves it to the nearest limit, so a device that is placed has 250. |
| Height | a number from 250 to 2,500 | 250 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. Gimkit's own table gives 200 here, which is outside the limits; Gimkit moves it to the nearest limit, so a device that is placed has 250. |

[Back to the list](#the-devices)

## Barrier

Block off areas with precision.

- **In a script:** `place barrier "Name" at r0c0`
- **Memory:** 20 for each one. **At most** 500 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate barrier", "Deactivate barrier"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (14)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Barrier Shape | Rectangle or Circle | Rectangle | Set the shape of the barrier. |
| Active On Game Start | Yes or No | Yes | Is the barrier active when the game starts? |
| Barrier Color | a colour: `#rrggbb`, or a name such as `red` | `#ffb300` | Set the color of the barrier. |
| Active Scope | global · player · team | global | When the barrier is activated/deactivated, who does that apply to? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the barrier when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the barrier when the device receives a signal from the selected channel. |
| Alpha | a number from 0.01 to 1, in steps of 0.01 | 0.8 | Set the transparency of the barrier. 0 is completely transparent, 1 is completely visible. |
| Show Border | Yes or No | Yes | Show a border around the barrier. |
| Visible In-Game | Yes or No | Yes | If off, the barrier will be invisible. |
| Collision Enabled | Yes or No | Yes | Does the barrier block players and projectiles? |
| Height | a number from 30 to 25,000 | 200 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Width | a number from 30 to 25,000 | 200 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a number from -360 to 360 | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Radius | a number from 15 to 12,500 | 100 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Button

Run actions when interacted with.

- **In a script:** `place button "Name" at r0c0`
- **Its own command:** `button "Name" transmits <channel>` sets “When button pressed, transmit on” in one line. When the line ends with `at <position>` and the device is not on the map yet, it is placed there too (default driver). Words that may follow: `message "…"` (Button Message), `hidden` (Visible In-Game = No), `visible` (Visible In-Game = Yes).
- **Memory:** 50 for each one. **At most** 300 in a map.
- **Wires out** (what it can start a wire with): "Button pressed"
- **Wires in** (what a wire can make it do): "Activate button", "Deactivate button"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (10)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Button Message | text, up to 128 characters | Interact | The message shown to player when they become within interaction distance of the button. |
| When button pressed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the button is pressed, the device sends a signal on the selected channel. |
| Visible In-Game | Yes or No | Yes | Is the button visible to players in-game? |
| Interaction Duration | Instant · 1 Second · 3 Seconds · 5 Seconds | 1 Second | How long does the player have to interact to press the button? |
| Active On Game Start | Yes or No | Yes | Can the button be pressed when the game starts? |
| Activate button when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the button when the device receives a signal from the selected channel. |
| Deactivate button when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the button when the device receives a signal from the selected channel. |
| Active Scope | global · player · team | global | When the button is activated/deactivated, who does it apply to? |
| Interaction Radius | a number from 75 to 300 | 100 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Size | a number from 20 to 100 | 26 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Camera Point

Move the camera to a specific location.

- **In a script:** `place camera point "Name" at r0c0`
- **Memory:** 100 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate camera point", "Deactivate camera point"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (2)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Activate point when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the camera point when the device receives a signal from the selected channel. |
| Deactivate point when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the camera point when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Camera View

Set the bounds that players are allowed to see within.

- **In a script:** `place camera view "Name" at r0c0`
- **Memory:** 150 for each one. **At most** 128 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (2)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Width | a number from 500 to 50,000 | 1,000 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Height | a number from 500 to 50,000 | 1,000 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Character

Place a Gim on your map to be used for decoration or as an NPC.

- **In a script:** `place character "Name" at r0c0`
- **Memory:** 200 for each one. **At most** 300 in a map.
- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.
- **Wires out** (what it can start a wire with): "Interacted with character"
- **Wires in** (what a wire can make it do): "Activate character", "Deactivate character"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Gim | the name of a skin, or `none` | Niblet | Set the Gim for this character. |
| Interaction Enabled | Yes or No | Yes | Can the player interact with the character? |
| Character Message | text, up to 128 characters | Talk | The message shown to player when they become within interaction distance of the character. Shown only when “Interaction Enabled” is Yes. |
| Direction | Right or Left | Right | Which way is the character facing? |
| Use Natural Depth | Yes or No | Yes | Automatically set the the depth of the character based on their position. Disable to customize the depth via the layers panel. |
| When interact with character, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When interact with character, the device sends a signal on the selected channel. Shown only when “Interaction Enabled” is Yes. |
| Interaction Duration | Instant · 1 Second · 3 Seconds · 5 Seconds | 1 Second | How long does it takes to trigger the interaction? Shown only when “Interaction Enabled” is Yes. |
| Active On Game Start | Yes or No | Yes | Can the player interact with character when the game starts? |
| Activate character when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the character when the device receives a signal from the selected channel. |
| Deactivate character when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the character when the device receives a signal from the selected channel. |
| Active Scope | global · player · team | global | When the character is activated/deactivated, who does it apply to? |
| Interaction Radius | a number from 75 to 300 | 100 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Checker

Trigger actions depending on certain conditions.

- **In a script:** `place checker "Name" at r0c0`
- **Memory:** 35 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): "Check passes", "Check fails"
- **Wires in** (what a wire can make it do): "Run check"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (50)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Check when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Run the check when the device receives a signal from the selected channel. |
| When the check passes, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the check passes, the device sends a signal on the selected channel. |
| When the check fails, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the check fails, the device sends a signal on the selected channel. |
| Check Type<br>`check1Type` | None · Item Amount · Value Of Property · Score Amount | Item Amount | Select what you want to check for. Shown only when “Number Of Checks” is 1 or more. Shares its label with 4 other options: write `check1Type` to mean exactly this one. |
| Comparison<br>`check1ScoreComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the score. Shown only when “Check Type” (`check1Type`) is Score Amount and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1ScoreComparison` to mean exactly this one. |
| Value<br>`check1ScoreValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check1Type`) is Score Amount and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1ScoreValue` to mean exactly this one. |
| Property<br>`check1PropertyName` | the name of a property, up to 64 characters | (empty) | The name of the property to check for. The corresponding property must be a number to work properly. Shown only when “Check Type” (`check1Type`) is Value Of Property and “Number Of Checks” is 1 or more. Shares its label with 4 other options: write `check1PropertyName` to mean exactly this one. |
| Comparison<br>`check1PropertyComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the property. Shown only when “Check Type” (`check1Type`) is Value Of Property and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1PropertyComparison` to mean exactly this one. |
| Value<br>`check1PropertyValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check1Type`) is Value Of Property and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1PropertyValue` to mean exactly this one. |
| Item<br>`check1ItemId` | the name of an item, or `none` | — | The item whose amount to check for. Shown only when “Check Type” (`check1Type`) is Item Amount and “Number Of Checks” is 1 or more. Shares its label with 4 other options: write `check1ItemId` to mean exactly this one. |
| Comparison<br>`check1ItemComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the item amount. Shown only when “Check Type” (`check1Type`) is Item Amount and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1ItemComparison` to mean exactly this one. |
| Value<br>`check1ItemValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check1Type`) is Item Amount and “Number Of Checks” is 1 or more. Shares its label with 14 other options: write `check1ItemValue` to mean exactly this one. |
| Check Type<br>`check2Type` | None · Item Amount · Value Of Property · Score Amount | Item Amount | Select what you want to check for. Shown only when “Number Of Checks” is 2 or more. Shares its label with 4 other options: write `check2Type` to mean exactly this one. |
| Comparison<br>`check2ScoreComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the score. Shown only when “Check Type” (`check2Type`) is Score Amount and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2ScoreComparison` to mean exactly this one. |
| Value<br>`check2ScoreValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check2Type`) is Score Amount and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2ScoreValue` to mean exactly this one. |
| Property<br>`check2PropertyName` | the name of a property, up to 64 characters | (empty) | The name of the property to check for. The corresponding property must be a number to work properly. Shown only when “Check Type” (`check2Type`) is Value Of Property and “Number Of Checks” is 2 or more. Shares its label with 4 other options: write `check2PropertyName` to mean exactly this one. |
| Comparison<br>`check2PropertyComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the property. Shown only when “Check Type” (`check2Type`) is Value Of Property and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2PropertyComparison` to mean exactly this one. |
| Value<br>`check2PropertyValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check2Type`) is Value Of Property and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2PropertyValue` to mean exactly this one. |
| Item<br>`check2ItemId` | the name of an item, or `none` | — | The item whose amount to check for. Shown only when “Check Type” (`check2Type`) is Item Amount and “Number Of Checks” is 2 or more. Shares its label with 4 other options: write `check2ItemId` to mean exactly this one. |
| Comparison<br>`check2ItemComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the item amount. Shown only when “Check Type” (`check2Type`) is Item Amount and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2ItemComparison` to mean exactly this one. |
| Value<br>`check2ItemValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check2Type`) is Item Amount and “Number Of Checks” is 2 or more. Shares its label with 14 other options: write `check2ItemValue` to mean exactly this one. |
| Check Type<br>`check3Type` | None · Item Amount · Value Of Property · Score Amount | Item Amount | Select what you want to check for. Shown only when “Number Of Checks” is 3 or more. Shares its label with 4 other options: write `check3Type` to mean exactly this one. |
| Comparison<br>`check3ScoreComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the score. Shown only when “Check Type” (`check3Type`) is Score Amount and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3ScoreComparison` to mean exactly this one. |
| Value<br>`check3ScoreValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check3Type`) is Score Amount and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3ScoreValue` to mean exactly this one. |
| Property<br>`check3PropertyName` | the name of a property, up to 64 characters | (empty) | The name of the property to check for. The corresponding property must be a number to work properly. Shown only when “Check Type” (`check3Type`) is Value Of Property and “Number Of Checks” is 3 or more. Shares its label with 4 other options: write `check3PropertyName` to mean exactly this one. |
| Comparison<br>`check3PropertyComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the property. Shown only when “Check Type” (`check3Type`) is Value Of Property and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3PropertyComparison` to mean exactly this one. |
| Value<br>`check3PropertyValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check3Type`) is Value Of Property and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3PropertyValue` to mean exactly this one. |
| Item<br>`check3ItemId` | the name of an item, or `none` | — | The item whose amount to check for. Shown only when “Check Type” (`check3Type`) is Item Amount and “Number Of Checks” is 3 or more. Shares its label with 4 other options: write `check3ItemId` to mean exactly this one. |
| Comparison<br>`check3ItemComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the item amount. Shown only when “Check Type” (`check3Type`) is Item Amount and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3ItemComparison` to mean exactly this one. |
| Value<br>`check3ItemValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check3Type`) is Item Amount and “Number Of Checks” is 3 or more. Shares its label with 14 other options: write `check3ItemValue` to mean exactly this one. |
| Check Type<br>`check4Type` | None · Item Amount · Value Of Property · Score Amount | Item Amount | Select what you want to check for. Shown only when “Number Of Checks” is 4 or more. Shares its label with 4 other options: write `check4Type` to mean exactly this one. |
| Comparison<br>`check4ScoreComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the score. Shown only when “Check Type” (`check4Type`) is Score Amount and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4ScoreComparison` to mean exactly this one. |
| Value<br>`check4ScoreValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check4Type`) is Score Amount and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4ScoreValue` to mean exactly this one. |
| Property<br>`check4PropertyName` | the name of a property, up to 64 characters | (empty) | The name of the property to check for. The corresponding property must be a number to work properly. Shown only when “Check Type” (`check4Type`) is Value Of Property and “Number Of Checks” is 4 or more. Shares its label with 4 other options: write `check4PropertyName` to mean exactly this one. |
| Comparison<br>`check4PropertyComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the property. Shown only when “Check Type” (`check4Type`) is Value Of Property and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4PropertyComparison` to mean exactly this one. |
| Value<br>`check4PropertyValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check4Type`) is Value Of Property and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4PropertyValue` to mean exactly this one. |
| Item<br>`check4ItemId` | the name of an item, or `none` | — | The item whose amount to check for. Shown only when “Check Type” (`check4Type`) is Item Amount and “Number Of Checks” is 4 or more. Shares its label with 4 other options: write `check4ItemId` to mean exactly this one. |
| Comparison<br>`check4ItemComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the item amount. Shown only when “Check Type” (`check4Type`) is Item Amount and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4ItemComparison` to mean exactly this one. |
| Value<br>`check4ItemValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check4Type`) is Item Amount and “Number Of Checks” is 4 or more. Shares its label with 14 other options: write `check4ItemValue` to mean exactly this one. |
| Check Type<br>`check5Type` | None · Item Amount · Value Of Property · Score Amount | Item Amount | Select what you want to check for. Shown only when “Number Of Checks” is 5 or more. Shares its label with 4 other options: write `check5Type` to mean exactly this one. |
| Comparison<br>`check5ScoreComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the score. Shown only when “Check Type” (`check5Type`) is Score Amount and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5ScoreComparison` to mean exactly this one. |
| Value<br>`check5ScoreValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check5Type`) is Score Amount and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5ScoreValue` to mean exactly this one. |
| Property<br>`check5PropertyName` | the name of a property, up to 64 characters | (empty) | The name of the property to check for. The corresponding property must be a number to work properly. Shown only when “Check Type” (`check5Type`) is Value Of Property and “Number Of Checks” is 5 or more. Shares its label with 4 other options: write `check5PropertyName` to mean exactly this one. |
| Comparison<br>`check5PropertyComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the value of the property. Shown only when “Check Type” (`check5Type`) is Value Of Property and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5PropertyComparison` to mean exactly this one. |
| Value<br>`check5PropertyValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check5Type`) is Value Of Property and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5PropertyValue` to mean exactly this one. |
| Item<br>`check5ItemId` | the name of an item, or `none` | — | The item whose amount to check for. Shown only when “Check Type” (`check5Type`) is Item Amount and “Number Of Checks” is 5 or more. Shares its label with 4 other options: write `check5ItemId` to mean exactly this one. |
| Comparison<br>`check5ItemComparison` | Less Than · Equal To · Greater Than | Equal To | How to compare the item amount. Shown only when “Check Type” (`check5Type`) is Item Amount and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5ItemComparison` to mean exactly this one. |
| Value<br>`check5ItemValue` | a whole number from -1,000,000,000,000,000,000 to 1,000,000,000,000,000,000 | 1 | The value used for comparison. Shown only when “Check Type” (`check5Type`) is Item Amount and “Number Of Checks” is 5 or more. Shares its label with 14 other options: write `check5ItemValue` to mean exactly this one. |
| Number Of Checks | 1 · 2 · 3 · 4 · 5 | 1 | Run up-to 5 unique checks. |
| Pass Condition | All Checks Must Pass or Any Check Can Pass | All Checks Must Pass | In order for the device to transmit a pass, do all checks need to pass or just one of them? Shown only when “Number Of Checks” is 2 or more. |

[Back to the list](#the-devices)

## Checkpoint

A respawn point for players.

- **In a script:** `place checkpoint "Name" at r0c0`
- **Memory:** 40 for each one. **At most** 256 in a map.
- **Wires out** (what it can start a wire with): "Checkpoint activated"
- **Wires in** (what a wire can make it do): "Set as active checkpoint"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (7)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Enabled | Yes or No | Yes | Is the checkpoint enabled? **Gimkit staff only** — an ordinary account cannot change it. |
| Visible In-Game | Yes or No | Yes | Is the checkpoint visible to players in-game? |
| Play Audio | Yes or No | Yes | Play audio when the checkpoint is activated. Shown only when “Visible In-Game” is not No. |
| Activation Limit | Infinite or Once | Infinite | How many times can a player activate this checkpoint? |
| Set as active checkpoint when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Set as active checkpoint when the device receives a signal from the selected channel. |
| When checkpoint activated, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the this checkpoint is activated for a player, the device sends a signal on the selected channel. |
| Width | a number from 65 to 300 | 125 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Counter

Keep track of how many times something has been done.

- **In a script:** `place counter "Name" at r0c0`
- **Memory:** 25 for each one. **At most** 512 in a map.
- **Wires out** (what it can start a wire with): "Target value reached"
- **Wires in** (what a wire can make it do): "Increment counter", "Decrement counter", "Reset counter"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (11)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Starting Value | a whole number from -999,999,999 to 999,999,999 | 0 | The value the counter starts at. |
| Increment counter when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Increment the counter by 1 when the device receives a signal from the selected channel. |
| Decrement counter when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Decrement the counter by 1 when the device receives a signal from the selected channel. |
| Visible In-Game | Yes or No | Yes | Should the counter be visible in-game? |
| Count Scope | global · player · team | global | When the count is updated, it applies to who? |
| Reset counter when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Reset the counter to the starting value when the device receives a signal from the selected channel. |
| Update Property | Yes or No | No | When the counter value changes, update a property. |
| Property To Update | the name of a property, up to 64 characters | (empty) | The name of the property to update. Must be a number property to work correctly. Shown only when “Update Property” is Yes. |
| Use Target Value | Yes or No | No | Have a target number for the counter to reach. |
| Target Value | a number | 10 | The target number the counter is working towards. Shown only when “Use Target Value” is Yes. |
| When target reached, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the target value is reached, the device sends a signal on the selected channel. Shown only when “Use Target Value” is Yes. |

[Back to the list](#the-devices)

## Crafting Recipe

Configure recipes that can be crafted with a crafting table.

- **In a script:** `place crafting recipe "Name" at r0c0`
- **Memory:** 15 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): "Recipe begins crafting", "Recipe crafted"
- **Wires in** (what a wire can make it do): "Activate recipe", "Deactivate recipe"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (23)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Crafted Item | the name of an item, or `none` | — | Item crafted by this recipe. |
| Amount To Craft | a whole number from 1 to 999,999,999,999,999 | 1 | Amount of item crafted by this recipe. |
| Ingredient Count | 1 · 2 · 3 · 4 · 5 | 2 | Number of ingredients required to craft this item. |
| Ingredient #1 | the name of an item, or `none` | — | Select an item required to craft this recipe. Shown only when “Ingredient Count” is 1 or more. |
| Ingredient #1 Amount | a whole number from 1 to 999,999,999,999,999 | 3 | How much of this item is required to craft this recipe? Shown only when “Ingredient Count” is 1 or more. |
| Ingredient #2 | the name of an item, or `none` | — | Select an item required to craft this recipe. Shown only when “Ingredient Count” is 2 or more. |
| Ingredient #2 Amount | a whole number from 1 to 999,999,999,999,999 | 3 | How much of this item is required to craft this recipe? Shown only when “Ingredient Count” is 2 or more. |
| Ingredient #3 | the name of an item, or `none` | — | Select an item required to craft this recipe. Shown only when “Ingredient Count” is 3 or more. |
| Ingredient #3 Amount | a whole number from 1 to 999,999,999,999,999 | 3 | How much of this item is required to craft this recipe? Shown only when “Ingredient Count” is 3 or more. |
| Ingredient #4 | the name of an item, or `none` | — | Select an item required to craft this recipe. Shown only when “Ingredient Count” is 4 or more. |
| Ingredient #4 Amount | a whole number from 1 to 999,999,999,999,999 | 3 | How much of this item is required to craft this recipe? Shown only when “Ingredient Count” is 4 or more. |
| Ingredient #5 | the name of an item, or `none` | — | Select an item required to craft this recipe. Shown only when “Ingredient Count” is 5 or more. |
| Ingredient #5 Amount | a whole number from 1 to 999,999,999,999,999 | 3 | How much of this item is required to craft this recipe? Shown only when “Ingredient Count” is 5 or more. |
| Time To Craft | Instant · 1 Second · 3 Seconds · 5 Seconds · 10 Seconds · 20 Seconds · … · 20 Minutes (15 choices) | Instant | How long does it take to craft this item? |
| Item Expiration | Yes or No | No | Should the item expire after a certain amount of time? |
| Item Expiration Time | 5 Seconds · 10 Seconds · 20 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 4 Minutes · 5 Minutes · 10 Minutes · 15 Minutes · 20 Minutes | 5 Seconds | How long until the item expires? Shown only when “Item Expiration” is Yes. |
| Group | text | (empty) | If set, this recipe will only be available at tables with a matching group. |
| Active On Game Start | Yes or No | Yes | Is this recipe available to craft when the game starts? |
| When item begins crafting, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When item begins crafting, the device sends a signal on the selected channel. |
| When item is crafted, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When item is crafted, the device sends a signal on the selected channel. |
| Active Scope | global · player · team | global | When activated/deactivated, who does it apply to? |
| Activate recipe when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate recipe when the device receives a signal from the selected channel. |
| Deactivate recipe when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate recipe when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Crafting Table

Add crafting or farming mechanics into your map!

- **In a script:** `place crafting table "Name" at r0c0`
- **Memory:** 250 for each one. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): "Item begins crafting", "Item crafted", "Item collected", "Item expires"
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (8)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Style | Crafting Table or Farming Plot | Crafting Table | Set the look and appearance of this crafting table. Only in top-down maps. Farming Plot: only in top-down maps. |
| Crafting Scope | global · player · team | global | The status of the crafting table (crafting, ready to collect, etc) is scoped to who? |
| Crafting Group | text | (empty) | If set, the crafting table will only be able to craft recipes with a matching group. |
| Allow Crafter To Collect First | Yes or No | Yes | When an item is crafted, does the crafter get the first chance to collect it? |
| When item begins crafting, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When an item begins crafting, the device sends a signal on the selected channel. |
| When item finishes crafting, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When an item finishes crafting, the device sends a signal on the selected channel. |
| When item is collected, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When an item is collected, the device sends a signal on the selected channel. |
| When item expires, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When an item expires, the device sends a signal on the selected channel. |

[Back to the list](#the-devices)

## Custom Shape

Create custom shapes to use as props in your map!

- **In a script:** `place custom shape "Name" at r0c0`
- **Memory:** 75 for each one. **At most** 512 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Show shape", "Hide shape", "Start shape animation"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (18)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Shape | the id of a custom asset (passed on as written; the SDK does not check it) | — | Select a custom shape to use. |
| Color | a colour: `#rrggbb`, or a name such as `red` | `#ffffff` | The color of the shape. |
| Fill | Yes or No | No | Fill the enclosed areas of the shape with color. |
| Border Color | a colour: `#rrggbb`, or a name such as `red` | `#000000` | The color of the shape's border. |
| Border Width | a whole number from 0 to 64 | 32 | Modify the size of the border. |
| Visible On Game Start | Yes or No | Yes | Is the shape visible when the game begins? |
| Show when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Show the shape when the device receives a signal from the selected channel. |
| Hide when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Hide the shape when the device receives a signal from the selected channel. |
| Shape Scope | global · player · team | global | When the shape is shown/hidden or animated, who does it apply to? |
| Width | a whole number from 1 to 2,048 | 512 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Height | a whole number from 1 to 2,048 | 512 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a whole number from 0 to 360 | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Animation | None · Pulse · Spin clockwise · Spin counterclockwise | None | Select an animation that plays on the shape. |
| Animation duration | a number from 0.1 to 10, in steps of 0.1 | 2 | How long it takes to play the animation (in seconds). Shown only when “Animation” is not None. |
| Loop animation | Yes or No | No | Should the animation loop after it finishes? Shown only when “Animation” is not None. |
| Animation loop delay | a number from 0 to 10, in steps of 0.1 | 0.5 | How long to wait (in seconds) before restarting the animation. Shown only when “Animation” is not None and “Loop animation” is not No. |
| Animate on game start | Yes or No | No | Should the shape be animating when the game starts? Shown only when “Animation” is not None and “Loop animation” is not No. |
| Animate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Animate the shape when the device receives a signal from the selected channel. Shown only when “Animation” is not None and “Loop animation” is not No. |

[Back to the list](#the-devices)

## Damage Boost

Increase the amount of damage a player deals.

- **In a script:** `place damage boost "Name" at r0c0`
- **Memory:** 30 for each one. **At most** 32 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate damage boost", "Deactivate damage boost"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (4)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Boost Amount | 0.25x · 0.5x · 0.75x · 1x · 1.25x · 1.5x · … · 10x (17 choices) | 2x | When a deals damage, multiply the amount by this value. |
| Boost Duration | Forever · 5 Seconds · 10 Seconds · 20 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 5 Minutes | 30 Seconds | How long the boost lasts for. |
| Activate boost when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the damage boost when the device receives a signal from the selected channel. |
| Deactivate boost when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the damage boost when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Damager

Deal a specific amount of a damage to a player.

- **In a script:** `place damager "Name" at r0c0`
- **Memory:** 30 for each one. **At most** 128 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Damage player", "Run wire pulse block"
- **Block code runs:** `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Damage Player (Custom Amount) | does something; takes a number | `damage(10)` |

### Options (3)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Damage Amount | a whole number from 1 to 10,000 | 15 | The amount of damage to deal to the player. |
| Damage player when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Damage the triggering player when the device receives a signal from the selected channel. |
| Knockout Activity Feed Message | text | (empty) | When the damage applied knocks out a player, this message will be displayed in the activity feed. Use {name} to insert the player's name. |

[Back to the list](#the-devices)

## Dialogue

A dialogue box that can be interacted with to create rich conversations.

- **In a script:** `place dialogue "Name" at r0c0`
- **Memory:** 50 for each one. **At most** 200 in a map.
- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.
- **Wires out** (what it can start a wire with): "First call to action clicked", "Second call to action clicked", "Third call to action clicked", "Fourth call to action clicked", "Dialogue closed"
- **Wires in** (what a wire can make it do): "Open dialogue", "Close dialogue"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (17)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Message | text, up to 512 characters | (empty) | Text content to display in the dialogue box. |
| Gim | the name of a skin, or `none` | — | Set a Gim speaking the dialogue. |
| Open when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Open when the device receives a signal from the selected channel. |
| Action #1 | text, up to 64 characters | (empty) | Text to display on action button #1. |
| Action #1 channel | a channel name (the device sends on it), up to 100 characters | (empty) | When the first action button is clicked, the device sends a signal on the selected channel. |
| Action #2 | text, up to 64 characters | (empty) | Text to display on action button #2. |
| Action #2 channel | a channel name (the device sends on it), up to 100 characters | (empty) | When the second action button is clicked, the device sends a signal on the selected channel. |
| Action #3 | text, up to 64 characters | (empty) | Text to display on action button #3. |
| Action #3 channel | a channel name (the device sends on it), up to 100 characters | (empty) | When the third action button is clicked, the device sends a signal on the selected channel. |
| Action #4 | text, up to 64 characters | (empty) | Text to display on action button #4. |
| Action #4 channel | a channel name (the device sends on it), up to 100 characters | (empty) | When the fourth action button is clicked, the device sends a signal on the selected channel. |
| Dialogue Group | text | (empty) | Set a group to show actions from matching Dialogue Action Devices. |
| Font | Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · … · Caprasimo (15 choices) | Rubik | Select the font for the text. |
| Typewriter Effect | Yes or No | Yes | Write out the message with a typewriter effect. |
| Darken Background | Yes or No | Yes | Darken the background behind the dialogue box. |
| Close when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Close when the device receives a signal from the selected channel. |
| When closed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the dialogue is closed, the device sends a signal on the selected channel. |

[Back to the list](#the-devices)

## Dialogue Action

An action button that can be clicked on in the Dialogue Device.

- **In a script:** `place dialogue action "Name" at r0c0`
- **Memory:** 25 for each one. **At most** 512 in a map.
- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.
- **Wires out** (what it can start a wire with): "Action clicked"
- **Wires in** (what a wire can make it do): "Activate action", "Deactivate action"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (8)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Text | text, up to 64 characters | (empty) | Text displayed on the action button. |
| When action clicked, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the action is clicked, the device sends a signal on the selected channel. |
| Dialogue Group | text | (empty) | This action will be displayed on all Dialogue devices with the same group name. |
| Active Scope | global · player · team | global | When the action is activated/deactivated, who does it apply to? |
| Active on Game Start | Yes or No | Yes | Is this action active when the game starts? |
| Deactivate After Use | Yes or No | No | Deactivate the action after it is clicked. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the action when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the action when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## End Game

Nothing lasts forever. End the game with this device.

- **In a script:** `place end game "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 16 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "End the game"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (1)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| End the game when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | End the game when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## End of Game Widget

Create widgets to show information at the end of the game.

- **In a script:** `place end of game widget "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 24 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate widget", "Deactivate widget"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (15)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Widget Type | Statistic or Game Time | Statistic | What type of the widget should be display? Gimkit staff only: Image. |
| Widget Placement | Featured · Primary · Secondary | Primary | Featured widgets sit above all content. Primary widgets sit above the leaderboard. Secondary widgets sit beneath the leaderboard. |
| Property | the name of a property | (empty) | Name of the property used for the statistic. Should match up with a Property Device. Shown only when “Widget Type” is Statistic. |
| Label<br>`gameTimeLabel` | text | (empty) | Text to display alongside the game time. Shown only when “Widget Type” is Game Time. Shares its label with 1 other option: write `gameTimeLabel` to mean exactly this one. |
| Label<br>`statisticLabel` | text | (empty) | Text to display alongside the statistic. Shown only when “Widget Type” is Statistic. Shares its label with 1 other option: write `statisticLabel` to mean exactly this one. |
| Image Style | Contain · Cover · Full Width | Contain | How to display the image? **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Widget Type” is Image. |
| Image URL | text | (empty) | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Widget Type” is Image. |
| Image Height | a whole number from 50 to 300 | 100 | How to display the image? **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Widget Type” is Image and “Image Style” is not Full Width. |
| Image Color | a colour: `#rrggbb`, or a name such as `red` | `#ffffff` | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Widget Type” is Image and “Image Style” is not Full Width. |
| Show To | Everybody · Players · Game Host Only | Everybody | Who should see the widget at the end of the game? |
| Allowed Mode Type | All · Live Game · Assignment | All | Will only show when the mode type matches. **Gimkit staff only** — an ordinary account cannot change it. |
| Active On Game Start | Yes or No | Yes | Is this widget ready to be shown at the end of the game by default? |
| Active Scope | global · player · team | player | When activated/deactivated, who does it apply to? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the widget when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the widget when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Flag

A flag that can be carried around and used for Capture The Flag games.

- **In a script:** `place flag "Name" at r0c0`
- **Memory:** 450 for each one. **At most** 6 in a map.
- **Only in top-down maps.**
- **Wires out** (what it can start a wire with): "Flag captured", "Flag dropped", "Flag picked up", "Flag returned to base", "Flag manually returned to base", "Flag picked up from base"
- **Wires in** (what a wire can make it do): "Capture flag", "Drop flag", "Return flag to base"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (15)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Flag Color | Black · Blue · Green · Orange · Purple · Red · White | Black | The color of the flag that is spawned. |
| Protecting Team | Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · … · Team 60 (60 choices) | Team 1 | The team that this flag belongs to. Players on this team won't be able to pick up the flag. |
| Use Safe Zone | Yes or No | Yes | If enabled, an area will exist around the flag that will prevent the protecting team from entering it. |
| Automatic Return To Base | a whole number from 1 to 999 | 15 | How long (in seconds) the flag will return to the base after it is dropped. |
| Pickup Alert | Yes or No | Yes | Send an alert to the protecting team when the flag is picked up. |
| When flag captured, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is captured, the device sends a signal on the selected channel. |
| Capture the flag when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Capture the flag and return it to the base when the device receives a signal from the selected channel. |
| When flag picked up, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is picked up, the device sends a signal on the selected channel. |
| When flag picked up from the base, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is picked up from the base, the device sends a signal on the selected channel. |
| When flag dropped, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is dropped, the device sends a signal on the selected channel. |
| Drop the flag when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Force the flag to drop when the device receives a signal from the selected channel. |
| When flag returned to base, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is returned to base, the device sends a signal on the selected channel. |
| When flag returned to the base manually, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is returned to the base manually, the device sends a signal on the selected channel. |
| Return flag to base when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Force the flag to return to base when the device receives a signal from the selected channel. |
| Hidden Zone Radius | a whole number from 150 to 1,000 | 200 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Flag Capture Zone

Automatically capture a flag when a player enters the zone with one.

- **In a script:** `place flag capture zone "Name" at r0c0`
- **Memory:** 300 for the first, 200 for each one after it. **At most** 64 in a map.
- **Only in top-down maps.**
- **Wires out** (what it can start a wire with): "Flag captured"
- **Wires in** (what a wire can make it do): "Activate zone", "Deactivate zone"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (10)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Flag Color | Black · Blue · Green · Orange · Purple · Red · White | Black | The color of the flag the zone listens for. When a player enters the zone with a flag of this color, the flag is captured. |
| Active On Game Start | Yes or No | Yes | If enabled, the zone will be active when the game starts. |
| Visible In Game | Yes or No | No | Is the zone visible to players during the game? |
| Background Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` |  |
| When flag is captured in the zone, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the flag is captured in the zone, the device sends a signal on the selected channel. |
| Activate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the zone when the device receives a signal from the selected channel. |
| Deactivate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the zone when the device receives a signal from the selected channel. |
| Width | a number from 100 to 7,000 | 400 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Height | a number from 100 to 7,000 | 300 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a number | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Game Overlay

Display text or a button on-screen for players during the game.

- **In a script:** `place game overlay "Name" at r0c0`
- **Memory:** 175 for each one. **At most** 32 in a map.
- **Wires out** (what it can start a wire with): "Button pressed"
- **Wires in** (what a wire can make it do): "Show overlay", "Hide overlay"
- **Block code runs:** `on <channel>` — a `blocks` command must name the channel.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Set Text | does something; takes text | `text = "Hello"` |

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Overlay Type | Text · Button · Tracked Item | Text | Type of overlay to show. |
| Overlay Position | Top Left · Top Right · Bottom Left · Bottom Right | Top Left | Which corner of the screen the overlay will appear in. |
| Overlay Text | text, up to 64 characters | (empty) | The default text shown on the overlay. Shown only when “Overlay Type” is not Tracked Item. |
| Tracked Item | the name of an item, or `none` | — | The item & amount to show on the overlay. Shown only when “Overlay Type” is Tracked Item. |
| Show Tracked Item Maximum Amount | Yes or No | No | If enabled, the maximum amount of the tracked item will be shown (e.g: 70/100). Shown only when “Overlay Type” is Tracked Item. |
| When button clicked, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player clicks the overlay button, the device sends a signal on the selected channel. Shown only when “Overlay Type” is Button. |
| Visible On Game Start | Yes or No | Yes | Is the overlay visible when the game begins? |
| Overlay Color | a colour: `#rrggbb`, or a name such as `red` | `#ffffff` | Background color of the overlay. Shown only when “Overlay Type” is not Button. |
| Content Scope | global · player · team | global | When the overlay content is updated, who is it applied to? Shown only when “Overlay Type” is not Tracked Item. |
| Visibility Scope | global · player · team | global | When the overlay is shown/hidden, who does it apply to? |
| Show overlay when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Show the overlay when the device receives a signal from the selected channel. |
| Hide overlay when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Hide the overlay when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Health Granter

Grant a player health & shield.

- **In a script:** `place health granter "Name" at r0c0`
- **Memory:** 20 for each one. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Grant player health", "Run wire pulse block"
- **Block code runs:** `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Grant Player Health (Custom Amount) | does something; takes a number | `heal(10)` |

### Options (3)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Amount | a whole number from 1 to 200 | 25 | Amount of health or shield to grant. |
| Grant Type | Health · Shield · Health, Then Shield | Health | Grant just health, just shield, or health first, then shield (if leftovers). |
| Grant health when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Grant health to the triggering player when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Inventory Item Manager

Keep track of how much of a certain item a player has.

- **In a script:** `place inventory item manager "Name" at r0c0`
- **Memory:** 215 for each one. **At most** 75 in a map.
- **Wires out** (what it can start a wire with): "Amount of item changes"
- **Wires in** (what a wire can make it do): "Activate manager", "Clear item from inventory"
- **Block code runs:** `when "When amount of item changes"` — a `blocks` command that names no event means this one.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Get Amount Of Current Item | gives a number | `set X = amount()` |

### Options (14)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Item | the name of an item, or `none` | — | The item this device manages. |
| Use By Default | Yes or No | Yes | Is this manager active for players by default? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate this manager for the triggering player when the device receives a signal from the selected channel. |
| Set Maximum Amount | Yes or No | No | Set a specific maximum amount a player is allowed to hold of this item. |
| Maximum Amount | a whole number from 0 to 999,999,999,999,999 | 10 | The maximum amount a player is allowed to hold of this item. Shown only when “Set Maximum Amount” is Yes. |
| Override Respawn Behavior | Yes or No | No | Override the default respawn behavior of the item. |
| Respawn Behavior | Keep or Delete | Keep | Decide if the item should be deleted or kept when a player respawns. Shown only when “Override Respawn Behavior” is Yes. |
| Show Item Alerts | Yes or No | Yes | When a user collects this item, is an alert shown? |
| Custom Item Name | text | (empty) | **Gimkit staff only** — an ordinary account cannot change it. |
| Custom Item Description | text | (empty) | **Gimkit staff only** — an ordinary account cannot change it. |
| Item amount changes when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | The amount of this item changes when the device receives a signal from the selected channel. |
| Clear item from inventory when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Remove all of this item from a player's inventory when the device receives a signal from the selected channel. |
| Update Property | Yes or No | No | When the item amount changes, update a property. |
| Property To Update | the name of a property, up to 64 characters | (empty) | The name of the property to update. Must be a number property to work correctly. Shown only when “Update Property” is Yes. |

[Back to the list](#the-devices)

## Item Granter

Grant/remove items from a player's inventory.

- **In a script:** `place item granter "Name" at r0c0`
- **Memory:** 35 for each one. **At most** 300 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Grant item", "Run wire pulse block"
- **Block code runs:** `when "When item granted to player"`, `when "On wire pulse"`, `on <channel>` — a `blocks` command that names no event means `when "When item granted to player"`.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Grant Player Selected Item | does something | `grant()` |
| Grant Player Selected Item (Custom Amount) | does something; takes a number | `grant(5)` |

### Options (6)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Item To Grant | the name of an item, or `none` | — | Select the item granted to the player. |
| Amount To Grant | a whole number from -999,999,999,999,999 to 999,999,999,999,999 | 1 | How much of the selected item should be granted/taken away? |
| Grant item when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Grant the item to the triggering player when the device receives a signal from the selected channel. |
| Grant Strategy | Overflow · Grant Safe Amount · Don't Grant | Overflow | When the inventory is full, how should the item be granted? |
| Replace When Full | Yes or No | No | When granting a gadget or usable item, should this granted item replace one of the player's existing items? |
| Initial Gadget Projectiles | a whole number from 0 to 999, or `none` | — | If granting a gadget, set a custom amount of projectiles loaded into the gadget by default. If left empty, the gadget's default amount will be used. |

[Back to the list](#the-devices)

## Item Image

Display an image of an item on the map.

- **In a script:** `place item image "Name" at r0c0`
- **Memory:** 15 for each one. **At most** 1,024 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Show item image", "Hide item image"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (11)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Item | the name of an item, or `none` | — | Select an item to display an image of. |
| Outline | Yes or No | No | Show an outline around the item. |
| Outline Color | a colour: `#rrggbb`, or a name such as `red` | `#ffffff` | Set the color of item's outline. Shown only when “Outline” is Yes. |
| Outline Size | Automatic or Custom | Automatic | Select what strategy to use for the size of the outline. Shown only when “Outline” is Yes. |
| Custom Outline Size | a whole number from 1 to 50 | 3 | Set the size of the item outline. Shown only when “Outline” is Yes and “Outline Size” is Custom. |
| Visible On Game Start | Yes or No | Yes | Is the item image visible when the game begins? |
| Visibility Scope | global · player · team | global | When the item image is shown/hidden, who does it apply to? |
| Show when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Show the item image when the device receives a signal from the selected channel. |
| Hide when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Hide the item image when the device receives a signal from the selected channel. |
| Size | a number from 32 to 512 | 64 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a number | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Item Spawner

Spawn items for players to collect.

- **In a script:** `place item spawner "Name" at r0c0`
- **Memory:** 20 for the first, 8 for each one after it. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (4)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Item | the name of an item, or `none` | — | The item to spawn for players to collect. |
| Amount Of Item | a whole number from 1 to 999,999,999,999,999 | 1 | The amount of the selected item player receive when they collect it. |
| Time Between Spawns | Instant · 1 Second · 3 Seconds · 5 Seconds · 10 Seconds · 30 Seconds · 1 Minute · 2 Minutes · 3 Minutes · 5 Minutes · 10 Minutes | 1 Second | When the item is collected, how long should it take before the item respawns? |
| Respawn Scope | global · player · team | global | The time between spawns is applied to who? |

[Back to the list](#the-devices)

## Jump Crystal

Grant players additional jumps!

- **In a script:** `place jump crystal "Name" at r0c0`
- **Memory:** 50 for each one. **At most** 256 in a map.
- **Only in platformer maps.**
- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate", "Deactivate"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (7)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Grant Mode | Grant Jumps or Reset Jumps | Grant Jumps | Specify whether to grant or reset jumps. |
| Jump Count | a number from 1 to 10 | 1 | The number of jumps to grant. Shown only when “Grant Mode” is Grant Jumps. |
| Cooldown Time (Seconds) | a number, 120 or less, in steps of 0.1 | 1 | After being used, how long does it take for the Jump Crystal to be usable again? |
| Active On Game Start | Yes or No | Yes | Is the Jump Crystal active when the game starts? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate when the device receives a signal from the selected channel. |
| Scope | global · player · team | player | When the Jump Crystal is used or activated/deactivated, who does it apply to? |

[Back to the list](#the-devices)

## Knockout Manager

Drop items and run actions when knockouts occur.

- **In a script:** `place knockout manager "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 10 in a map.
- **Wires out** (what it can start a wire with): "Target knocked out"
- **Wires in** (what a wire can make it do): "Activate manager", "Deactivate manager"
- **Block code runs:** `when "On knockout"` — a `blocks` command that names no event means this one.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Broadcast Message (As Knocked Out Player) On Channel | does something; takes text | `other broadcast "knocked-out"` |
| Get Property As Knocked Out Player | gives a value; takes text | `set V = other.prop("score")` |
| Knocked Player's Name | gives text | `set N = other.name` |
| Knocked Player's ID | gives text | `set N = other.id` |
| Set Property (As Knocked Out Player) | does something; takes text, a value | `other property score = 1` |
| Knocked Player's Team Number | gives a number | `set N = other.team` |

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Knockout Target | Player or Sentry | Player | What entity to listen for knockouts. |
| When target knocked out, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the specified target is knocked out, the device sends a signal on the selected channel. |
| Grant Item | Yes or No | No | Grant an item to the player when they are knocked out. |
| Item To Grant | the name of an item, or `none` | — | Shown only when “Grant Item” is Yes. |
| Item Amount | a whole number from 1 to 999,999,999,999,999 | 1 | The amount of the item to grant. Shown only when “Grant Item” is Yes. |
| Grant Strategy | Grant Into Inventory · Drop On Player · Drop On Knocked Out Player | Grant Into Inventory | How to grant the dropped item. Shown only when “Grant Item” is Yes. |
| Use Drop Chance | Yes or No | No | Randomly determine if the item should be dropped. Shown only when “Grant Item” is Yes. |
| Drop Chance | a whole number from 1 to 99 | 50 | The percentage chance of dropping the item. Shown only when “Grant Item” is Yes and “Use Drop Chance” is Yes. |
| Active On Game Start | Yes or No | Yes | Is this knockout manager active when the game starts? |
| Active Scope | global · player · team | global | When activated/deactivated, who does it apply to? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Laser Beam

A laser that deals damage to players that touch it.

- **In a script:** `place laser beam "Name" at r0c0`
- **Memory:** 250 for the first, 75 for each one after it. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): "Player hit by laser"
- **Wires in** (what a wire can make it do): "Activate laser", "Deactivate laser"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (14)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Damage Dealt | a whole number from 0 to 500,000 | 10 | Amount of damage dealt to players when hit by the laser beam. |
| Style | Standard or Plant | Standard | Change the style of the laser beam emitters. |
| Laser Color | a colour: `#rrggbb`, or a name such as `red` | `#ff0000` |  |
| Active On Game Start | Yes or No | Yes | Is the laser on when the game begins? |
| Laser Group | text | (empty) | Set the name of a group this laser belongs to. |
| Laser Scope | global · player · team | global | When the laser is activated/deactivated, who does it apply to? |
| When player hit, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player is hit, the device sends a signal on the selected channel. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the laser when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the laser when the device receives a signal from the selected channel. |
| Angle | a number | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Distance | a number from 75 to 3,500 | 350 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Show Path | Yes or No | Yes | When the laser is inactive, show a dotted path showing the start & end points. |
| Show Start Point | Yes or No | Yes | Show the starting point of the laser beam. |
| Show End Point | Yes or No | Yes | Show the ending point of the laser beam. |

[Back to the list](#the-devices)

## Laser Beam Manager

Activate/deactivate multiple lasers at the same time.

- **In a script:** `place laser beam manager "Name" at r0c0`
- **Memory:** 32 for each one. **At most** 16 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate managed lasers", "Deactivate managed lasers"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (6)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Laser Group | text | (empty) | The group of lasers the manager will update. Leave empty to update all lasers without a group. |
| Auto-Switch | Yes or No | Yes | Automatically active & deactivate lasers at a set interval. |
| Activated Duration | a number from 1 to 60, in steps of 0.1 | 2 | How long (in seconds) the lasers will be activated. Shown only when “Auto-Switch” is not No. |
| Deactivated Duration | a number from 1 to 60, in steps of 0.1 | 3 | How long (in seconds) the lasers will be deactivated. Shown only when “Auto-Switch” is not No. |
| Activate lasers when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the managed lasers when the device receives a signal from the selected channel. |
| Deactivate lasers when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the managed lasers when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Lifecycle

Run actions when lifecycle events occur in-game.

- **In a script:** `place lifecycle "Name" at r0c0`
- **Memory:** 50 for each one. **At most** 16 in a map.
- **Wires out** (what it can start a wire with): "Event occurs"
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (2)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Event | Game Start · Player Joins Late · Player Knocks Out · Player Knocked Out · Player's Health Changes · Player Fires Gadget · Player Hit By Gadget · Game Ending | Game Start | Event the device listens for. Gimkit staff only: Player Starts Moving, Player Stops Moving, Player Destroys Terrain, Player Places Terrain, Player Captures Team's Color Tile. |
| When event occurs, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When when the event occurs, the device sends a signal on the selected channel. |

[Back to the list](#the-devices)

## Lucky Block

Grant players something special when they hit this block!

- **In a script:** `place lucky block "Name" at r0c0`
- **Memory:** 200 for each one. **At most** 200 in a map.
- Gimkit's tables say this device needs a Season Ticket. The SDK does not check that.
- **Wires out** (what it can start a wire with): "Block hit"
- **Wires in** (what a wire can make it do): "Activate Lucky Block", "Deactivate Lucky Block"
- **Block code runs:** `when "When hit"` — a `blocks` command that names no event means this one.

### Options (9)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| When hit, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When this Lucky Block is hit, the device sends a signal on the selected channel. |
| Active On Game Start | Yes or No | Yes | Can this Lucky Block be used when the game starts? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate this Lucky Block when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate this Lucky Block when the device receives a signal from the selected channel. |
| Active & Recharge Scope | global · player · team | global | Who shares this Lucky Block’s active state and recharge timer? |
| Recharge Time | a number from 0 to 1,000, in steps of 0.1 | 3 | How long (in seconds) does this Lucky Block take to recharge after being used? Set to 0 for no recharge time. |
| Trigger Delay | a number from 0 to 5, in steps of 0.01 | 0 | After this Lucky Block is hit, how long (in seconds) does it wait before sending a signal through channels and wires? |
| Scale | a number from 0.3 to 3, in steps of 0.1 | 0.7 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Show Shadow | Yes or No | Yes | Is a shadow shown beneath this Lucky Block? Only in top-down maps. |

[Back to the list](#the-devices)

## Map Options

Modify core game options.

Every map has these options once. They are not a device to place: write `option map "Label" = value`, or several at once with `options map { Label = value }`.

### Options (66)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Background Terrain | the name of a terrain | Grass | Set the background of the map. Only in top-down maps. |
| Background | Sky · Pixel Galaxy · Painted Sky · Painted Sky Stripes | Sky | Set the background of the map. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Floor Terrain | the name of a terrain | `platformer_grass` | Set the floor of the map. Only in platformer maps. |
| Game Clock | Off · Count Down · Count Up | Off | Set the game clock mode. |
| Countdown Duration | a whole number from 1 to 60 | 10 | How long (in minutes) the game will last. The game automatically ends when the countdown completes. Shown only when “Game Clock” is Count Down. |
| Use Game Clock For Mode Type | All · Live Game · Assignment | Live Game | Will only use the game clock when the mode type matches. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Game Clock” is not Off. |
| Game Music URL | text | (empty) | **Gimkit staff only** — an ordinary account cannot change it. |
| Music Track | None · Creative Funk · Spy · Jazz Club · Peaceful Guitar · Epic Battle · Hip Hop - Neon · Hip Hop - Movement · Rock Band · Spooky · Wild West | Creative Funk | Select the music track played when the game begins. |
| Music Volume | a whole number from 1 to 100 | 100 | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Game Music URL” is set. |
| Allow Solo Play | Yes or No | Yes | Can the game host start the game with only themselves? |
| Teams | Free For All · Cooperative · Split Into Size · Specific Team Amount | Free For All | Set the team mode. |
| Team Size | 2 · 3 · 4 · 5 · 6 · 7 · … · 30 (29 choices) | 4 | Set the number of players per team. Shown only when “Teams” is Split Into Size. |
| Number Of Teams | 2 · 3 · 4 · 5 · 6 · 7 · … · 30 (29 choices) | 4 | Set the number of teams players are split into. Shown only when “Teams” is Specific Team Amount. |
| Team Placement | Split Evenly or Randomly (Possible Uneven Teams) | Split Evenly | How are players split into teams? Shown only when “Teams” is Specific Team Amount. Gimkit staff only: Custom. |
| Late Players Join Spectators | Yes or No | No | For players that join after the game has started, should they join as spectators? |
| Ally Indicators | Disabled or Enabled | Disabled | Are ally indicators enabled? The ally indicator show friendly players with green text, and puts an arrow over their Gims. |
| Enemy Indicators | Disabled or Enabled | Disabled | Are enemy indicators enabled? The enemy indicator shows enemy players with red text. Shown only when “Match Nametag to Team Color” is not Yes. |
| Match Nametag to Team Color | Yes or No | No | Should player nametags match their team color? **Gimkit staff only** — an ordinary account cannot change it. |
| Allow Game Host to Spectate | Yes or No | Yes | Is the game host allowed to spectate or are they forced to join? |
| Infinite Lives | Yes or No | Yes | Do players have infinite lives? **Gimkit staff only** — an ordinary account cannot change it. |
| Number Of Lives | a whole number from 1 to 10 | 3 | How many lives do players have? **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Infinite Lives” is not Yes. |
| Health Mode | Health & Shield or Fragility | Health & Shield | Set the health mode for the game. |
| Max Health | 1 · 10 · 15 · 20 · 25 · 30 · … · 5000 (24 choices) | 100 | Maximum amount of health a player can have. Shown only when “Health Mode” is Health & Shield. |
| Max Shield | 1 · 10 · 15 · 20 · 25 · 30 · … · 5000 (24 choices) | 100 | Maximum amount of shield a player can have. Shown only when “Health Mode” is Health & Shield. |
| Starting Health | 1% · 25% · 50% · 75% · 100% | 100% | What percentage of max health a player has at the start of the game. Shown only when “Health Mode” is Health & Shield. |
| Starting Shield | 0% · 25% · 50% · 75% · 100% | 100% | What percentage of max shield a player has at the start of the game. Shown only when “Health Mode” is Health & Shield. |
| Starting Fragility | a whole number from 0 to 999 | 0 | How fragile a player is at the start of the game. Shown only when “Health Mode” is Fragility. |
| Show Health and Shield | Yes or No | Yes | Show the health & shield bar. Shown only when “Health Mode” is not Fragility. |
| Spawn Immunity | a whole number from 0 to 120 | 10 | How long (in seconds) players are immune after respawning. |
| PvP Damage Enabled | Yes or No | Yes | Are players allowed to damage each other? |
| Item Slots | None · 1 · 2 · 3 · 4 · 5 | 3 | How many slots players have for gadgets & usable items. |
| Infinite Refills | Yes or No | Yes | Can players refill gadgets without having the required resource? |
| Refill Duration | Instant or Default | Default | When players need to refill their gadgets, how long does it take? |
| Allow Gadget Drop | Yes or No | Yes | Are players allowed to drop gadgets from their inventory? |
| Allow Usable Drop | Yes or No | Yes | Are players allowed to drop usable items from their inventory? |
| Allow Resource Drop | Yes or No | Yes | Are players allowed to drop resources from their inventory? |
| Gadget Respawn Behavior | Keep or Delete | Keep | Set what happens to a player's gadget when they respawn. |
| Item Respawn Behavior | Keep or Delete | Keep | Set what happens to a player's usable items when they respawn. |
| Resource Respawn Behavior | Keep or Delete | Keep | Set what happens to a player's resources when they respawn. |
| Infinite Durability | Yes or No | Yes | Are gadgets that use durability, such as pickaxes, indestructible? |
| Dropped Item Visibility | global · player · team | global | When a player drops an item, who is it visible to? Shown only when “Allow Usable Drop” is not No. |
| Use Leaderboard | Yes or No | Yes | Is the leaderboard enabled & visible in-game? |
| Score Type | Knockouts · Amount Of Specific Item · Property | Knockouts | Set what the leaderboard tracks. Shown only when “Use Leaderboard” is Yes. |
| Score Item | the name of an item, or `none` | Cash | The tracked item which determines a player's ranking on the leaderboard. Shown only when “Score Type” is Amount Of Specific Item and “Use Leaderboard” is Yes. |
| Score Property | the name of a property, up to 64 characters | (empty) | The tracked property which determines a player's ranking on the leaderboard. Shown only when “Score Type” is Property and “Use Leaderboard” is Yes. |
| Score Name | text, up to 24 characters | Score | Shown only when “Use Leaderboard” is Yes. |
| Score Group | Player or Team | Team | How is the leaderboard sorted, by player or by team? Shown only when “Use Leaderboard” is Yes. |
| Leaderboard Sort Mode | High to low or Low to high | High to low | Are players sorted from lowest to highest, or highest to lowest? Shown only when “Use Leaderboard” is Yes. |
| Show Leaderboard On Game End | Yes or No | Yes | Show the leaderboard when the game ends. Shown only when “Use Leaderboard” is Yes. |
| Include Spectators in Leaderboard | Yes or No | No | Should spectators be included in the leaderboard? **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Use Leaderboard” is Yes. |
| Show Placement | Yes or No | Yes | Show a player's placement ranking at the end of a game. Shown only when “Use Leaderboard” is Yes. |
| Disable Knockouts From Activity Feed | Yes or No | No | Prevent knockout messages from appearing in the activity feed. |
| Allow Floating Dynamic Builds | Yes or No | Yes | When players build structures, and then their connection to a solid base is removed, should the builds float? Only in platformer maps. |
| Dynamic Building Health Multiplier | a number from 0.1 to 10, in steps of 0.1 | 1 | How much health the dynamic building has compared to a normal block. **Gimkit staff only** — an ordinary account cannot change it. |
| Disable Destruction of Dynamic Buildings | Yes or No | No | When a player hits a dynamic building, should it be damaged? **Gimkit staff only** — an ordinary account cannot change it. |
| Grant Dynamic Block Inventory Item When Dynamic Terrain Is Destroyed | Yes or No | Yes | When a dynamic block is destroyed, should it be added to the player inventory? **Gimkit staff only** — an ordinary account cannot change it. |
| Max Gravity Multiplier | a number from 0.1 to 3, in steps of 0.05 | 1 | Multiplies the default maximum gravity velocity. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Time To Max Gravity Multiplier | a number from 0.08 to 3.2, in steps of 0.01 | 1 | Multiplies how long it takes to reach maximum gravity velocity. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Fall Distance Until Max Gravity Multiplier | a number from 0.29 to 2.86, in steps of 0.01 | 1 | Multiplies how far the character falls before reaching max gravity. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Jump Height Multiplier | a number from 0.26 to 2.08, in steps of 0.01 | 1 | Multiplies how high the character jumps. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Jump Duration Multiplier | a number from 0.25 to 5, in steps of 0.05 | 1 | Multiplies how long the jump lasts. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Jump Hang Time Multiplier | a number from 0 to 10, in steps of 0.05 | 1 | Multiplies how long the character hangs during the jump. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Subsequent Jump Height Multiplier | a number from 0.15 to 3.03, in steps of 0.01 | 1 | Multiplies the default height multiplier for subsequent jumps. **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Max Jumps | a whole number from 0 to 5 | 2 | How Many Jumps The Character Can Make? **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Wall Jump | Yes or No | No | Can players wall jump? **Gimkit staff only** — an ordinary account cannot change it. Only in platformer maps. |
| Look Around With Mouse | Yes or No | No | Can players look around with their mouse? |

[Back to the list](#the-devices)

## Movement Meter

Require a player to have an item to move around.

- **In a script:** `place movement meter "Name" at r0c0`
- **Memory:** 400 for the first, 100 for each one after it. **At most** 10 in a map.
- **Wires out** (what it can start a wire with): "Player runs out of movement resource", "Player reaches warning amount of movement resource"
- **Wires in** (what a wire can make it do): "Activate Movement Meter", "Deactivate Movement Meter"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (16)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Tracked Item | the name of an item, or `none` | — | The item tied to a player's movement speed. |
| Item Drain Per Tick | a whole number from 1 to 1,000,000,000 | 1 | The amount of the tracked item to remove from the player's inventory. |
| Drain Interval | Every 0.25 Seconds · Every 0.5 Seconds · Every 1 Second | Every 0.5 Seconds | How often to drain the tracked item from the player's inventory. |
| Show Out Of Item Alert | Yes or No | No | Show an alert when the player runs out of the tracked item. |
| Out Of Item Alert Title | text, up to 128 characters | (empty) | The title of the alert. Shown only when “Show Out Of Item Alert” is not No. |
| Warning Alert Content<br>`outOfItemAlertContent` | text, up to 256 characters | (empty) | The content of the alert. Shown only when “Show Out Of Item Alert” is not No. Shares its label with 1 other option: write `outOfItemAlertContent` to mean exactly this one. |
| When player runs out of tracked item, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the player runs out of the tracked item, the device sends a signal on the selected channel. |
| Player Speed When Out Of Tracked Item | a number from 0 to 4, in steps of 0.01 | 0 | When the player runs out of the tracked item, what should their speed be set to? 1 is default speed, 0.5 is half speed, 2 is double speed, etc. |
| Use As Default | Yes or No | Yes | Use this Movement Meter for all players by default. |
| Warning Amount | a whole number from 1 to 1,000,000,000 | 5 | Transmit when the player has reaches than this amount or less of the tracked item. |
| Show Warning Alert | Yes or No | No | Show an alert when the player reaches the warning amount. |
| Warning Alert Title | text, up to 128 characters | (empty) | The title of the warning alert. Shown only when “Show Warning Alert” is not No. |
| Warning Alert Content<br>`warningAlertContent` | text, up to 256 characters | (empty) | The content of the warning alert. Shown only when “Show Warning Alert” is not No. Shares its label with 1 other option: write `warningAlertContent` to mean exactly this one. |
| When warning amount reached, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the amount of the tracked item reaches the warning amount, the device sends a signal on the selected channel. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the movement meter when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the movement meter when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Notification

Send an important message/alert to players.

- **In a script:** `place notification "Name" at r0c0`
- **Memory:** 15 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Send notification", "Run wire pulse block"
- **Block code runs:** `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Send Notification | does something; takes text, text | `notify("Title", "Content")` |

### Options (8)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Notification Title | text, up to 128 characters | (empty) | Text shown on the notification in larger text. |
| Notification Content | text, up to 512 characters | (empty) | Text shown on the notification in smaller text. |
| Send notification when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Send the notification when the device receives a signal from the selected channel. |
| Notification Type | None · Info · Success · Warning · Error | None |  |
| Notification Placement | Top Right · Top Left · Bottom Right · Bottom Left | Top Right | Which corner of the screen the notification will appear in. |
| Notification Duration<br>`notificationDurationStrategy` | Auto or Specific Time Amount | Auto | Set a manual duration or let the notification disappear automatically based off the length of the content. Shares its label with 1 other option: write `notificationDurationStrategy` to mean exactly this one. |
| Notification Duration<br>`customDurationSeconds` | a whole number from 1 to 30 | 10 | How long (in seconds) the notification sticks around. Shown only when “Notification Duration” (`notificationDurationStrategy`) is Specific Time Amount. Shares its label with 1 other option: write `customDurationSeconds` to mean exactly this one. |
| Send Notification To | Triggering Player · All On Triggering Player's Team · All On Triggering Player's Team, Except Triggering Player · Everybody | Triggering Player |  |

[Back to the list](#the-devices)

## Player Coordinates

Detect when a player's position changes and get their coordinates.

- **In a script:** `place player coordinates "Name" at r0c0`
- **Memory:** 3,500 for each one. **At most** 1 in a map.
- **Wires out** (what it can start a wire with): "Position Change Detected"
- **Wires in** (what a wire can make it do): none
- **Block code runs:** `when "When player position changes"` — a `blocks` command that names no event means this one.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Player's X Position | gives a number | `set X = playerx()` |
| Player's Y Position | gives a number | `set Y = playery()` |

### Options (4)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| When player position changes, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player's position changes, the device sends a signal on the selected channel. |
| Update Properties | Yes or No | No | When a player's position changes, update a property. |
| X Position Property | the name of a property, up to 64 characters | (empty) | The name of the property to update when the X position changes. Must be a number property to work correctly. Shown only when “Update Properties” is Yes. |
| Y Position Property | the name of a property, up to 64 characters | (empty) | The name of the property to update when the Y position changes. Must be a number property to work correctly. Shown only when “Update Properties” is Yes. |

[Back to the list](#the-devices)

## Popup

Create modals & banners.

- **In a script:** `place popup "Name" at r0c0`
- **Memory:** 50 for each one. **At most** 200 in a map.
- **Wires out** (what it can start a wire with): "Popup closed", "Primary call to action clicked", "Secondary call to action clicked"
- **Wires in** (what a wire can make it do): "Open popup", "Close popup", "Run wire pulse block"
- **Block code runs:** `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Set Header | does something; takes text | `header("Hello")` |
| Set Content | does something; takes text | `content("Hello")` |

### Options (17)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Header Text | text, up to 256 characters | (empty) | Content shown in larger text. |
| Content Text | text, up to 512 characters | (empty) | Content shown in smaller text. Use for descriptions & additional info. |
| Open popup when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Open the popup when the device receives a signal from the selected channel. |
| Icon Image | text, up to 128 characters | (empty) | Small icon image shown above the header & content. Custom images are not allowed. Refer to the Gimkit Creative documentation for usage of icon images. |
| Popup Style | Modal or Banner | Modal | Modal: a large popup the obstructs the center of the screen. Banner: a smaller popup that slides up from the bottom. Shown only when “Call To Action Style” is not List. |
| Call To Action Style | Standard or List | Standard | Set to 'List' to use Popup Call To Action devices for dynamic call to actions. |
| Popup Group | text | (empty) | Group this popup belongs to. If set, only Popup Call To Actions with a matching group will show for this popup. Shown only when “Call To Action Style” is List. |
| Call To Action Label | text, up to 32 characters | (empty) | Label shown on call to action button. Leave empty for no call to action. Shown only when “Call To Action Style” is Standard. |
| Call To Action Channel | a channel name (the device sends on it), up to 100 characters | (empty) | Channel to transmit on when call to action is clicked. Shown only when “Call To Action Style” is Standard. |
| Secondary Call To Action Label | text, up to 32 characters | (empty) | Label shown on secondary call to action button. Leave empty for no secondary call to action. Shown only when “Call To Action Style” is Standard. |
| Secondary Call To Action Channel | a channel name (the device sends on it), up to 100 characters | (empty) | Channel to transmit on when secondary call to action is clicked. Shown only when “Call To Action Style” is Standard. |
| Content Scope | global · player · team | global | When the content of the popup is updated, who does it apply to? |
| Background Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` | Background color of the popup. The text color will automatically adapt to be readable. |
| Font | Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · … · Caprasimo (15 choices) | Rubik | Select a font that fits the style of your popup. |
| Closable By Player | Yes or No | Yes | Are players allowed to close the popup once opened? |
| Close popup when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Close the popup when the device receives a signal from the selected channel. |
| When popup closed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When popup closed, the device sends a signal on the selected channel. |

[Back to the list](#the-devices)

## Popup Call To Action

List item to be used as a call to action in a popup.

- **In a script:** `place popup call to action "Name" at r0c0`
- **Memory:** 35 for each one. **At most** 500 in a map.
- **Wires out** (what it can start a wire with): "Call to action selected"
- **Wires in** (what a wire can make it do): "Activate call to action", "Deactivate call to action"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (9)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Header Text | text | (empty) | Content shown in larger text. |
| Context Text | text | (empty) | Content shown in smaller text. Use for descriptions & additional info. |
| Image | text | (empty) | Image used for the call to action. |
| When call to action selected, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player selects this call to action, the device sends a signal on the selected channel. |
| Popup Group | text | (empty) | Corresponding group of Popup Devices this call to action belongs to. If set, this call to action will only be shown on Popup Devices with the same group. |
| Scope | global · player · team | global | When this call to action is activated/deactivated, who does it apply to? |
| Active On Game Start | Yes or No | Yes | Is this call to action active when the game starts? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate this call to action when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate this call to action when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Prop

Gimkit's tables give no description. A Prop is one of Gimkit's ready-made pieces of scenery, such as “Tree (Red)” or “3D Printer”.

- **In a script:** `place prop "Name" at r0c0 { Prop = <name of the prop> }` — a Prop must be told which prop it shows. `gkc props <words>` searches the 1,142 props.
- **Memory:** 10 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): "Prop made visible", "Prop made hidden", "Prop destroyed", "Prop hit"
- **Wires in** (what a wire can make it do): "Show prop", "Hide prop", "Heal prop"
- **Block code runs:** `when "When health changes"` — a `blocks` command that names no event means this one.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Prop's Current Health | gives a number | `set H = prophealth()` |
| Prop's Current Health (Percent) | gives a number | `set H = prophealthpercent()` |
| Prop's Max Health | gives a number | `set H = propmaxhealth()` |

### Options (28)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Prop ID | text | (empty) | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Scale | a number from -10 to 10 | 1 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a number from -360 to 360 | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Collision Enabled | Yes or No | Yes | Does this prop have collision? |
| Visible On Game Start | Yes or No | Yes | Is this prop visible when the game starts? |
| Scope | global · player · team | global | Scope of the visibility and damage of the prop. |
| Show prop when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Show prop when the device receives a signal from the selected channel. |
| Hide prop when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Hide prop when the device receives a signal from the selected channel. |
| Tint | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` | Adjust the color tint of the prop. |
| Alpha | a number, 0.15 or more, in steps of 0.01 | 1 | Adjust the transparency of the prop. 0 is invisible, 1 is fully visible. |
| Flip | Yes or No | No | Flip the prop to face the other direction. |
| Shadows Enabled | Yes or No | Yes | Does this prop cast a shadow? Shown only when “Angle” is 0. Only in top-down maps. |
| Shadows Placement | Floor or Beneath Prop | Floor | Are shadows cast to the floor or beneath the prop? Shown only when “Shadows Enabled” is Yes and “Angle” is 0. Only in top-down maps. |
| Prop Damage Enabled | Yes or No | No | If enabled, the prop can be damaged by player gadgets. |
| Infinite Health | Yes or No | No | If enabled the prop will not be destroyed when damaged. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Prop Damage Enabled” is Yes. |
| Prop Health | a whole number from 1 to 999,999,999 | 100 | How much health does the prop have? Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Health Bar | Off · On · When Hit | Off | Select the visibility of the health bar. Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Use Adaptive Health | Yes or No | No | If enabled, the prop will increase in health with each player in-game. Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Adaptive Health Per Player | a whole number from 1 to 999,999 | 25 | Amount of health to give the prop per additional player. Shown only when “Prop Damage Enabled” is Yes and “Use Adaptive Health” is Yes and “Infinite Health” is No. |
| Safe Team | No Safe Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | No Safe Team | Select a team that cannot damage this prop. Shown only when “Prop Damage Enabled” is Yes. |
| When prop destroyed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the prop is destroyed, the device sends a signal on the selected channel. Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Grant Item When Hit | Yes or No | No | If enabled, the prop will grant an item when hit. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Prop Damage Enabled” is Yes. |
| Item To Grant | the name of an item, or `none` | — | The item to grant when the prop is destroyed. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Prop Damage Enabled” is Yes and “Grant Item When Hit” is Yes. |
| Amount Of Item | a whole number from 1 to 999,999,999,999,999 | 1 | How much of the item to grant when the prop is destroyed. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Prop Damage Enabled” is Yes and “Grant Item When Hit” is Yes. |
| Respawn Enabled | Yes or No | No | Does the prop respawn with full health after being destroyed? Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Respawn Delay (Seconds) | a number from 0.5 to 999,999,999, in steps of 0.1 | 3 | How many seconds after being destroyed does the prop respawn? Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No and “Respawn Enabled” is Yes. |
| Heal Amount | a whole number from 1 to 999,999,999 | 25 | Amount of health to heal the prop when receiving a signal. Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |
| Heal prop when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Heal prop when the device receives a signal from the selected channel. Shown only when “Prop Damage Enabled” is Yes and “Infinite Health” is No. |

[Back to the list](#the-devices)

## Property

Core device to store data used in blocks.

- **In a script:** `place property "Name" at r0c0`
- **Its own command:** `property score = 0` sets its name, its type, what it starts as and its scope in one line. When the line ends with `at <position>` and the device is not on the map yet, it is placed there too (default driver). Optional words after the value: `type Number` / `type Text` / `type True/False`, and `scope global` / `scope player` / `scope team`.
- **Memory:** 10 for each one. **At most** 128 in a map.
- **Wires out** (what it can start a wire with): "Property value changed"
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (8)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Property Name | the name of a property, up to 64 characters | (empty) | Provide a unique name for this property. |
| Property Type | Text · Number · True/False | Text | Select a data type for this property. |
| Default Value<br>`defaultValueText` | text, up to 256 characters | (empty) | The default value for this property. Shown only when “Property Type” is Text. Shares its label with 2 other options: write `defaultValueText` to mean exactly this one. |
| Default Value<br>`defaultValueNumber` | a whole number from -99,999,999,999 to 99,999,999,999 | 0 | The default value for this property. Shown only when “Property Type” is Number. Shares its label with 2 other options: write `defaultValueNumber` to mean exactly this one. |
| Default Value<br>`defaultValueBoolean` | True or False | True | The default value for this property. Shown only when “Property Type” is True/False. Shares its label with 2 other options: write `defaultValueBoolean` to mean exactly this one. |
| Property Scope | global · player · team | global | When this property is updated, the value is applied to who? |
| When property value changes, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the value of the property changes, the device sends a signal on the selected channel. |
| Broadcast value change on game start | Yes or No | No | When the game begins, should the property be marked as changed? |

[Back to the list](#the-devices)

## Questioner

Bring in a kit for players to answer multiple choice questions.

- **In a script:** `place questioner "Name" at r0c0`
- **Memory:** 250 for each one. **At most** 6 in a map.
- **Wires out** (what it can start a wire with): "Question answered correctly", "Question answered incorrectly", "Question answering screen opened", "Question answering screen closed"
- **Wires in** (what a wire can make it do): "Open question answering screen", "Close question answering screen", "Enable Questioner", "Disable Questioner", "Run wire pulse block"
- **Block code runs:** `when "When question answered correctly"`, `when "When question answered incorrectly"`, `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Set Message Shown When Player Answers Correctly | does something; takes text | `block "Set Message Shown When Player Answers Correctly" "Hello"` |
| Set Message Shown When Player Answers Incorrectly | does something; takes text | `block "Set Message Shown When Player Answers Incorrectly" "Hello"` |

### Options (21)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Kit Link | text, up to 128 characters | (empty) | Paste in the link of the kit you want players to answer questions from. |
| When question answered correctly, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player answers a question correctly, the device sends a signal on the selected channel. |
| When question answered incorrectly, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player answers a question incorrectly, the device sends a signal on the selected channel. |
| Open answering screen when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Open the question answering screen when the device receives a signal from the selected channel. |
| Closable by player | Yes or No | Yes | Once the answering screen is opened, can it be closed by the player? |
| Correct Answer Message | text, up to 48 characters | (empty) | The message shown to the player when they answer correctly. |
| Incorrect Answer Message | text, up to 48 characters | (empty) | The message shown to the player when they answer incorrectly. |
| Message Scope | global · player · team | global | When the correct/incorrect message is updated from within Blocks, who does it apply to? |
| Close answering screen when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Close the question answering screen when the device receives a signal from the selected channel. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate when the device receives a signal from the selected channel. |
| When answering screen opened, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the question answering screen is opened, the device sends a signal on the selected channel. |
| When answering screen closed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the question answering screen is closed, the device sends a signal on the selected channel. |
| Sound | None · Default · Gimkit (Classic) | Default | Sounds played when a player answers a question correctly or incorrectly. Gimkit staff only: Advanced. |
| Correct Sound | None · Default · Gimkit (Classic) | Default | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Sound” is Advanced. |
| Incorrect Sound | None · Default · Gimkit (Classic) | Default | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Sound” is Advanced. |
| Click Sound | None · Default · Gimkit (Classic) | Default | **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Sound” is Advanced. |
| Use Custom Action | Yes or No | No | Once a player answers a question correctly, replace the close button with a custom call to action? **Gimkit staff only** — an ordinary account cannot change it. |
| Custom Action Button Label | text, up to 48 characters | (empty) | Text shown on the button after a player answers a question correctly. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Use Custom Action” is Yes. |
| When custom action button clicked, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player clicks the custom action button, the device sends a signal on the selected channel. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Use Custom Action” is Yes. |
| Size | a number from 25 to 100 | 48 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Relay

Trigger events on behalf of other players.

- **In a script:** `place relay "Name" at r0c0`
- **Memory:** 20 for each one. **At most** 128 in a map.
- **Wires out** (what it can start a wire with): "Relay trigger"
- **Wires in** (what a wire can make it do): "Trigger relay"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (4)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Relay Audience | All Players · All Other Players · All Players On My Team · Random Player · All Players On Specific Team · Random Player On Specific Team · Single Player On Each Team | All Players | Select the audience to relay the message on behalf of. |
| Team | Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · … · Team 60 (60 choices) | Team 1 | Set the configured team for the audience. Shown only when “Relay Audience” is All Players On Specific Team or Random Player On Specific Team. |
| Relay channel | a channel name (the device sends on it), up to 100 characters | (empty) | The channel the relayed message will be transmitted on for each player in the selected audience. |
| Relay when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Relay when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Repeater

Repeat a task at a set interval.

- **In a script:** `place repeater "Name" at r0c0`
- **Memory:** 500 for the first, 400 for each one after it. **At most** 10 in a map.
- **Wires out** (what it can start a wire with): "Repeater runs task"
- **Wires in** (what a wire can make it do): "Start repeater", "Stop repeater"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (9)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Start repeater when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Start the repeater when the device receives a signal from the selected channel. |
| When task occurs, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the repeater runs the task, the device sends a signal on the selected channel. |
| Task Interval | a number from 0.5 to 600, in steps of 0.5 | 5 | How often (in seconds) the task will run. |
| Stop Strategy | After period of time · After number of repetitions · After receiving on a channel | After period of time | When the repeater will stop repeating the task. |
| Time To Run | a whole number from 3 to 1,800 | 10 | How long (in seconds) the repeater will run. Shown only when “Stop Strategy” is After period of time. |
| Number of Repetitions | a whole number from 2 to 100 | 5 | How many times the repeater will run a task before stopping. Shown only when “Stop Strategy” is After number of repetitions. |
| Stop repeater when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Stop the repeater when the device receives a signal from the selected channel. Shown only when “Stop Strategy” is After receiving on a channel. |
| Max Concurrent Tasks Per Player | a whole number from 1 to 8 | 1 | The maximum number of tasks that can be running at the same time for each player. |
| Trigger Task On Start | Yes or No | Yes | If enabled, the task will run when the repeater starts. If disabled, it will wait until the first interval to run the task. |

[Back to the list](#the-devices)

## Respawn

Force a player to respawn.

- **In a script:** `place respawn "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 16 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Respawn player"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (1)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Respawn player when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Respawn the triggering player when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Sentry

An AI enemy that will attempt to knockout other players.

- **In a script:** `place sentry "Name" at r0c0`
- **Memory:** 1,000 for the first, 500 for each one after it. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): "Sentry knocked out"
- **Wires in** (what a wire can make it do): "Activate sentry", "Deactivate sentry"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (29)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Gadget | the name of an item, or `none` | Zapper (Common) | The gadget the sentry will use to fire at players. Items of this kind only: weapon. |
| Aim Accuracy | Very Low · Low · Medium · High · Very High · Max | Medium | Customize how accurate the sentry is when aiming at players. |
| Fire Rate | Super Slow · Very Slow · Slow · Medium · Fast · Very Fast · Fastest | Medium | How quickly does the sentry fire projectiles? |
| Dynamic Sentry | Yes or No | No | If enabled, the sentry will move around the map. **Gimkit staff only** — an ordinary account cannot change it. *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Damage Multiplier | a number from 0.01 to 100, in steps of 0.01 | 1 | How much damage the sentry is causing? **Gimkit staff only** — an ordinary account cannot change it. |
| Sentry Scale | a number from 0.5 to 2, in steps of 0.1 | 1 | How large is the sentry? |
| Sentry Intention | Normal or Destroy | Normal | What is the sentry's intention? **Gimkit staff only** — an ordinary account cannot change it. |
| Intention Metadata | text | (empty) | Extra information about the sentry's intention. **Gimkit staff only** — an ordinary account cannot change it. Only in top-down maps. |
| Runs From Obstacles | Yes or No | No | If enabled, the sentry will try to avoid obstacles. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Sentry Intention” is Destroy. Only in top-down maps. |
| Speed | a number from 0.01 to 1, in steps of 0.01 | 0.25 | Speed the sentry will move at. 0.5 is half of normal speed, 1 is a normal speed. **Gimkit staff only** — an ordinary account cannot change it. Shown only when “Sentry Intention” is Destroy. Only in top-down maps. |
| Sentry Health | a whole number from 1 to 100,000 | 100 | How much health does the sentry have? |
| Sentry Shield | a whole number from 0 to 100,000 | 0 | How much shield does the sentry have? |
| Show Health Bar | Yes or No | No | Should a health bar be shown beneath the Sentry? |
| Use Adaptive Health | Yes or No | No | If enabled, the sentry will increase its health and shield based on the number of players in the game. |
| Adaptive Health Amount | a whole number from 0 to 10,000 | 5 | How much health should the sentry gain per player? Shown only when “Use Adaptive Health” is not No. |
| Adaptive Shield Amount | a whole number from 0 to 10,000 | 5 | How much shield should the sentry gain per player? Shown only when “Use Adaptive Health” is not No. |
| Sentry Appearance | the name of a skin, or `none` | Sentry Robot | Change the appearance of the sentry. |
| Sentry Team | Team Sentry · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Team Sentry | Set the team the Sentry belongs to. The Sentry will not attack other players/sentries on the same team. |
| Respawn Enabled | Yes or No | Yes | Does the sentry respawn after getting knocked out? |
| Respawn Duration (Seconds) | a whole number from 0 to 600 | 10 | When knocked out, how many seconds does the sentry take to respawn? Shown only when “Respawn Enabled” is Yes. |
| Sentry Name | text, up to 24 characters | (empty) | Set a custom name for this sentry, shown when a player causes it to get knocked out. |
| Range Radius | a whole number from 250 to 5,000 | 1,000 | How far away can the sentry detect players? *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Item Drop | Yes or No | No | Does this sentry drop an item when knocked out? |
| Dropped Item | the name of an item, or `none` | — | What item does this sentry drop when knocked out? Shown only when “Item Drop” is Yes. |
| Dropped Item Amount | a whole number from 1 to 999,999,999 | 1 | How many of the item does this sentry drop when knocked out? Shown only when “Item Drop” is Yes. |
| When sentry knocked out, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When the sentry is knocked out, the device sends a signal on the selected channel. |
| Active on Game Start | Yes or No | Yes | Is the sentry spawned in when the game starts? |
| Activate sentry when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the sentry when the device receives a signal from the selected channel. |
| Deactivate sentry when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the sentry when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Spawn Pad

Set where players should be when the game begins.

- **In a script:** `place spawn pad "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 200 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (4)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Visible In-Game | Yes or No | No | Is the spawn pad visible when the game starts? |
| Use During Phase | All · Game · Pre-Game | All | Which phase of the game should this spawn pad be used? |
| Allowed Team | Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Any Team | Which team can spawn at this spawn pad? |
| Allowed Player Type | Everybody · Game Host · Players | Everybody | Which kinds of players can spawn at this spawn pad? |

[Back to the list](#the-devices)

## Speed Modifier

Change how fast a player moves.

- **In a script:** `place speed modifier "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 32 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Set player to configured speed"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (2)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Speed | a number from 0 to 4, in steps of 0.01 | 1 | Speed the player will move at. 1 is default speed, 0.5 is half speed, 2 is double speed, etc. |
| Set player to configured speed when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Set the triggering player to the configured speed when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Starting Inventory

Give players items when the game begins.

- **In a script:** `place starting inventory "Name" at r0c0`
- **Memory:** 10 for each one. **At most** 64 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): none
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (6)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Item To Grant | the name of an item, or `none` | — | The item that will be granted to the player at the start of the game. |
| Granted Item Amount | a whole number from 1 to 999,999,999,999,999 | 1 | The amount of the item that will be granted to the player at the start of the game. |
| Equip When Granted | Yes or No | No | If the item is a gadget or usable, should it be automatically equipped when granted? |
| Grant During Phase | All · Game · Pre-Game | Game | The phase the player gets the item. **Gimkit staff only** — an ordinary account cannot change it. |
| Grant For Saved Players | Yes or No | No | Should the item still be granted for players that have a save? This could allow players to duplicate the item by loading in, leaving, and then rejoining. **Gimkit staff only** — an ordinary account cannot change it. |
| Enabled | Yes or No | Yes | If disabled, then this item will not be granted to the player. **Gimkit staff only** — an ordinary account cannot change it. |

[Back to the list](#the-devices)

## Tag Zone

Allow players to tag each-other!

- **In a script:** `place tag zone "Name" at r0c0`
- **Memory:** 1,500 for each one. **At most** 6 in a map.
- **Wires out** (what it can start a wire with): "Player tags someone", "Player gets tagged by someone else"
- **Wires in** (what a wire can make it do): "Activate Tag Zone Device", "Deactivate Tag Zone Device"
- **Block code runs:** `when "On player tags someone"`, `when "On player tagged by someone else"` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Other Player's Name | gives text | `set N = other.name` |
| Other Player's Team Number | gives a number | `set N = other.team` |

### Options (11)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Tagging Team | Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · Team 6 · … · Team 60 (60 choices) | Team 1 | The team that is allowed to tag other players. |
| When player tagged, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player is tagged, the device sends a signal on the selected channel. |
| When player tags another player, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player tags another player, the device sends a signal on the selected channel. |
| Respawn When Tagged | Yes or No | Yes | Respawn the tagged player when they are tagged. |
| Tag Area | Entire Map or Zone | Entire Map | Set up tagging across the entire map or within a specific area. |
| Tag Distance | a number from 0.5 to 3, in steps of 0.1 | 1.5 | Distance (in tiles) two players can be apart before a tag is registered. |
| Active on Game Start | Yes or No | Yes | Whether the tag zone is active when the game starts. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the tag zone when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the tag zone when the device receives a signal from the selected channel. |
| Zone Width | a number from 350 to 100,000 | 500 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Zone Height | a number from 350 to 100,000 | 500 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Team Switcher

Switch a player to a different team.

- **In a script:** `place team switcher "Name" at r0c0`
- **Memory:** 7 for each one. **At most** 100 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Switch player to configured team"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (3)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Switch Strategy | Random Team or Specific Team | Random Team | How to choose which team to switch to. |
| Team | Spectators · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Spectators | The team the player will switch to. Shown only when “Switch Strategy” is Specific Team. |
| Switch to configured team when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Switch to configured team when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Teleporter

Teleport players from one location to another.

- **In a script:** `place teleporter "Name" at r0c0`
- **Memory:** 50 for each one. **At most** 300 in a map.
- **Wires out** (what it can start a wire with): "Player teleported here"
- **Wires in** (what a wire can make it do): "Teleport player here", "Teleport player to target"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (6)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Group | text, up to 64 characters | (empty) | The group this teleporter belongs to. |
| Target Group | text, up to 64 characters | (empty) | When a player enters, they will teleport to a teleporter with this group. |
| When teleported here, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player is teleported here, the device sends a signal on the selected channel. |
| Teleport here when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Teleport to this teleporter when the device receives a signal from the selected channel. |
| Teleport to target when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Teleport to the teleporter's target when the device receives a signal from the selected channel. |
| Visible In-Game | Yes or No | Yes | Whether the teleporter is visible in-game. |

[Back to the list](#the-devices)

## Text

Place down text with your content & style.

- **In a script:** `place text "Name" at r0c0`
- **Its own command:** `text "Hello"` sets what the Text shows in one line. When the line ends with `at <position>` and the device is not on the map yet, it is placed there too (default driver). Words that may follow: `size N` (Text Size), `color <colour>` (Text Color).
- **Memory:** 60 for each one. **At most** 400 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Show text", "Hide text", "Run wire pulse block"
- **Block code runs:** `when "On wire pulse"`, `on <channel>` — a `blocks` command must say which.

### Its own blocks

Besides the blocks every block code has, block code on this device can use:

| Block | What it does | Write it as |
|---|---|---|
| Set Text | does something; takes text | `text = "Hello"` |
| Set Text Color To | does something; takes a colour | `textcolor("#ff0000")` |

### Options (12)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Text | text, up to 256 characters | (empty) | Set the text to display. |
| Text Size | a whole number from 6 to 144 | 22 | Set the font size. |
| Content Scope | global · player · team | global | When the content of the text changes, who does it apply to? |
| Font | Rubik · Roboto · Staatliches · Galindo · Kalam · Bangers · … · Caprasimo (15 choices) | Rubik | Select the font for the text. |
| Text Color | a colour: `#rrggbb`, or a name such as `red` | `#000000` |  |
| Alpha | a number from 0.2 to 1, in steps of 0.01 | 1 | Set the transparency of the text. 1 is fully visible, 0 is invisible. |
| Stroke Width | a whole number from 0 to 36 | 0 | Add a stroke traced around each letter. |
| Stroke Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` | The color of the stroke around each letter. Shown only when “Stroke Width” is not 0. |
| Rotation | a number from -360 to 360 | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Visible On Game Start | Yes or No | Yes | Should the text be visible when the game starts? |
| Show text when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Show the text when the device receives a signal from the selected channel. |
| Hide text when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Hide the text when the device receives a signal from the selected channel. |

[Back to the list](#the-devices)

## Trigger

Core device to send messages and run events.

- **In a script:** `place trigger "Name" at r0c0`
- **Its own command:** `trigger "Name" receives <channel>` sets “Trigger when receiving on” in one line. When the line ends with `at <position>` and the device is not on the map yet, it is placed there too (default driver). Words that may follow: `hidden` (Visible In-Game = No), `invisible` (Visible In-Game = No), `visible` (Visible In-Game = Yes), `delay N` (Trigger Delay), `max N` (Max Triggers), `transmits <channel>` (When triggered, transmit on).
- **Memory:** 40 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): "Triggered"
- **Wires in** (what a wire can make it do): "Trigger", "Activate trigger", "Deactivate trigger"
- **Block code runs:** `when triggered` — a `blocks` command that names no event means this one. `on <channel>` is also accepted here and means the channel that triggers the device.

### Options (13)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| When triggered, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When this trigger is triggered, the device sends a signal on the selected channel. |
| Trigger when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Trigger this trigger when the device receives a signal from the selected channel. |
| Trigger Delay | a number from 0 to 120, or `none` | — | Once triggered, how long (in seconds) does it wait before taking action? |
| Visible In-Game | Yes or No | Yes | Is this trigger visible in-game? |
| Allowed Team | Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Any Team | What team is allowed to trigger this device? |
| Max Triggers | a number from 1 to 100, or `none` | — | How many times can this trigger be triggered? |
| Max Triggers Scope | global · player · team | global | The count of times triggers is shared by who? Shown only when “Max Triggers” is set. |
| Allowed Mode Type | All · Live Game · Assignment | All | Will only trigger when the mode type matches. **Gimkit staff only** — an ordinary account cannot change it. |
| Active On Game Start | Yes or No | Yes | Is the trigger active and ready to transmit when the game starts? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate this trigger when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate this trigger when the device receives a signal from the selected channel. |
| Active Scope | global · player · team | global | When the trigger is activated/deactivated, who does it apply to? |
| Trigger By Player Collision | Yes or No | Yes | Can this trigger be triggered by a player stepping over it? |

[Back to the list](#the-devices)

## Vending Machine

Device used to sell items to players.

- **In a script:** `place vending machine "Name" at r0c0`
- **Memory:** 125 for each one. **At most** 5,000 in a map.
- **Wires out** (what it can start a wire with): "Item purchased", "Machine activated", "Machine deactivated", "Attempt to purchase fails"
- **Wires in** (what a wire can make it do): "Attempt to purchase", "Activate machine", "Deactivate machine"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (40)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Purchase Action | Grant Item or Transmit On Channel | Grant Item | When a player purchases from the vending machine, does the device grant an item or transmit on a channel? |
| Required Item | the name of an item, or `none` | — | The item required for a player to purchase from the vending machine. |
| Required Item Amount | a whole number from 0 to 999,999,999,999,999 | 1 | How much of the required item a player must have to purchase from the vending machine. |
| Granted Item | the name of an item, or `none` | — | When a player purchases from the vending machine, what item is granted to them? Shown only when “Purchase Action” is Grant Item. |
| Granted Item Amount | a whole number from 1 to 999,999,999,999,999 | 1 | How much of the granted item is given to the player. Shown only when “Purchase Action” is Grant Item. |
| When item purchased, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player purchases the item from the vending machine, the device sends a signal on the selected channel. |
| Visible In-Game | Yes or No | Yes | Is the body of the Vending Machine present in-game? |
| Item Image | text, up to 64 characters | (empty) | Supply an image shown for the item in the vending machine. Custom images are not allowed. Refer to the Gimkit Creative documentation for usage of icon images. Shown only when “Purchase Action” is Transmit On Channel and “Visible In-Game” is not No. |
| Item Name | text, up to 64 characters | (empty) | The name of the item being purchased from the vending machine. By default, the name of the Granted Item is used. |
| Item Description | text, up to 128 characters | (empty) | An optional description of the item being purchased from the vending machine. |
| Deactivate On Purchase | Yes or No | No | If enabled, the vending machine will deactivate after the item is purchased. |
| Use Adaptive Cost | Yes or No | No | If enabled, the cost of the item will increase based on the number of players in-game. |
| Adaptive Cost Increase Per Player | a whole number from 0 to 999,999,999 | 0 | How much the cost of the item increases per additional player. Shown only when “Use Adaptive Cost” is Yes. |
| Allow Funding | Yes or No | No | If enabled, players can fund the vending machine to decrease the cost of the item. |
| Funding Scope | global · player · team | global | For funding, the current price of the item is applied to who? Shown only when “Allow Funding” is Yes. |
| Use Limited Stock | Yes or No | No | If enabled, the vending machine will be out of stock after a certain amount of purchases. Shown only when “Deactivate On Purchase” is not Yes. |
| Limited Stock Amount | a whole number from 1 to 999 | 10 | The maximum amount of purchases that can be made from the vending machine before it goes out of stock. Shown only when “Use Limited Stock” is Yes and “Deactivate On Purchase” is not Yes. |
| Limited Stock Scope | global · player · team | global | The current stock of the vending machine is applied to who? Shown only when “Use Limited Stock” is Yes and “Deactivate On Purchase” is not Yes. |
| Attach Cost To Name | Yes or No | Yes | When enabled, the cost of the item will be added to the end of the item's name. Shown only when “Visible In-Game” is not Yes. |
| Active On Game Start | Yes or No | Yes | Is this vending machine available to make purchases from when the game starts? |
| Active Scope | global · player · team | player | When activated/deactivated, who does it apply to? |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the vending machine when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the vending machine when the device receives a signal from the selected channel. |
| Team Allowed To Purchased | Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Any Team | Which team is allowed to purchase from the vending machine? |
| Attempt to purchase when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Attempt to purchase an item from the vending machine when the device receives a signal from the selected channel. |
| When attempted purchase failed, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When a player attempted to purchase an item from the vending machine, but failed, the device sends a signal on the selected channel. |
| Interaction Duration | Instant · 1 Second · 3 Seconds · 5 Seconds | 1 Second | How long does a player have to interact with the vending machine to make the purchase? |
| Match Item Rarity | Yes or No | No | Match the colors of the vending machine to the granted item's rarity. Shown only when “Purchase Action” is Grant Item. |
| Exterior Color | a colour: `#rrggbb`, or a name such as `red` | `#d44224` | The color of the vending machine background exterior. Shown only when “Match Item Rarity” is not Yes. |
| Interior Color | a colour: `#rrggbb`, or a name such as `red` | `#f7d253` | The color of the vending machine background interior. Shown only when “Match Item Rarity” is not Yes. |
| Rays Color | a colour: `#rrggbb`, or a name such as `red` | `#f7d253` | The color of the rays rotating on the vending machine. Shown only when “Match Item Rarity” is not Yes. |
| Number Of Rays | a whole number from 4 to 64 | 16 | **Gimkit staff only** — an ordinary account cannot change it. |
| Ray Width Factor | a number from 0.5 to 3, in steps of 0.05 | 1.25 | **Gimkit staff only** — an ordinary account cannot change it. |
| Ray Alpha | a number from 0 to 1, in steps of 0.01 | 0.5 | **Gimkit staff only** — an ordinary account cannot change it. |
| Use Additive Blend Mode | Yes or No | No | **Gimkit staff only** — an ordinary account cannot change it. |
| Sound Enabled | Yes or No | Yes | Play a sound effect when the item is purchased. |
| Cast Shadow | Yes or No | Yes | Does the vending machine cast a shadow? |
| Width | a whole number from 250 to 750 | 250 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Height | a whole number from 250 to 750 | 250 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| InteractionRadius | a whole number from 50 to 200 | 100 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Waypoint

Mark a location for players to pay attention to.

- **In a script:** `place waypoint "Name" at r0c0`
- **Memory:** 175 for each one. **At most** 64 in a map.
- **Wires out** (what it can start a wire with): none
- **Wires in** (what a wire can make it do): "Activate waypoint", "Deactivate waypoint"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (14)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Waypoint Target | Location Of Device · Location Of Player · Flag · Ball | Location Of Device | What is the waypoint tracking? Flag: only in top-down maps. Ball: only in top-down maps. |
| Flag Color | Black · Blue · Green · Orange · Purple · Red · White | Black | The color of the flag the waypoint will track. Shown only when “Waypoint Target” is Flag. |
| Ball Identifier | text | (empty) | Enter the identifier of the Ball you want to track. Make sure to set the identifier on the proper Ball Device as well. Shown only when “Waypoint Target” is Ball. |
| Waypoint Name | text, up to 32 characters | (empty) | The display name of the waypoint shown in-game. |
| Deactivate When Player Within Range | Yes or No | No | Automatically deactivate the waypoint when a player is within range to it. Shown only when “Waypoint Target” is Location Of Device. |
| Automatic Deactivation Range | a number from 1 to 50 | 3 | Distance (in meters) the waypoint will automatically deactivate when a player is within range to it. Shown only when “Waypoint Target” is Location Of Device and “Deactivate When Player Within Range” is Yes. |
| Start following player when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Start following the triggering player when the device receives a signal from the selected channel. Shown only when “Waypoint Target” is Location Of Player. |
| Stop following player when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Stop following the currently tracked player when the device receives a signal from the selected channel. Shown only when “Waypoint Target” is Location Of Player. |
| Hide When Flag Is In Base | Yes or No | Yes | Hide the waypoint when the flag is in the base. Shown only when “Waypoint Target” is Flag. |
| Active On Game Start | Yes or No | Yes | Is the waypoint active & visible when the game starts? |
| Waypoint Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` | Change the color of the waypoint's UI. |
| Activate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate when the device receives a signal from the selected channel. |
| Deactivate when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate when the device receives a signal from the selected channel. |
| Activate Scope | global · player · team | global | Activation/deactivation of the waypoint applies to who? |

[Back to the list](#the-devices)

## Wire Repeater

A node to connect wires to/from.

- **In a script:** `place wire repeater "Name" at r0c0`
- **Memory:** 5 for each one. **At most** 1,000 in a map.
- **Wires:** a wire can start or end at a Wire Repeater, and names nothing on this side — a repeater has no named connections: `wire "Button" -> "Name"`, `wire "Name" -> "Sign" "Run wire pulse block"`, `wire "Name" -> "Other Repeater"`. The other device's side is written as always. A connection named on the repeater's side is an error.
- **In a game** a pulse that arrives passes straight through. Measured in a test game ([PROTOCOL.md](PROTOCOL.md), section 12): a Button press went Button → Repeater → Repeater → Text and ran the Text's “On wire pulse” block code. Its two options were measured too: **Delay** holds the pulse back for that many seconds, and **Allowed Team** lets only that team's pulses through (the one player of a test game is on Team 1). `gkc simulate` plays a repeater the same way.
- **What it is for:** Gimkit keeps one wire from a device to another, so a second input of the same device is reached through a repeater: `wire "A" -> "B" "<one input>"`, `wire "A" -> "Name"`, `wire "Name" -> "B" "<another input>"`. Each wire costs 10 memory, also to or from a repeater.
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (2)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| Delay | a number from 0 to 60, in steps of 0.1 | 0 | When a pulse is received, how long (in seconds) to wait before relaying it. |
| Allowed Team | Any Team · Team 1 · Team 2 · Team 3 · Team 4 · Team 5 · … · Team 60 (61 choices) | Any Team | The wire's pulse will be blocked if the message is not from a player on this team. |

[Back to the list](#the-devices)

## Zone

Detect when players enter certain areas, and change characteristics about those areas.

- **In a script:** `place zone "Name" at r0c0`
- **Memory:** 300 for the first, 200 for each one after it. **At most** 64 in a map.
- **Wires out** (what it can start a wire with): "Player enters zone", "Player leaves zone"
- **Wires in** (what a wire can make it do): "Activate zone", "Deactivate zone"
- **Block code:** none. Put the code on a Trigger and let this device trigger it.

### Options (18)

| Option | What to write | Starts as | What it does |
|---|---|---|---|
| When player enters zone, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When player enters the zone, the device sends a signal on the selected channel. |
| When player leaves zone, transmit on | a channel name (the device sends on it), up to 100 characters | (empty) | When player leaves the zone, the device sends a signal on the selected channel. |
| Allow Gadget Fire | Yes or No | Yes | Are gadgets allowed to be fired in the zone? |
| Zone Shape | Rectangle or Circle | Rectangle | Set the shape of the zone. |
| Visible In Game | Yes or No | No | Is the zone visible to players during the game? |
| Background Color | a colour: `#rrggbb`, or a name such as `red` | `#FFFFFF` |  |
| Active On Game Start | Yes or No | Yes | If enabled, the zone will be active when the game starts. |
| Activate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Activate the zone when the device receives a signal from the selected channel. |
| Deactivate zone when receiving on | a channel name (the device listens on it), up to 100 characters | (empty) | Deactivate the zone when the device receives a signal from the selected channel. |
| Allow Gadget Drop | Do Not Override · Yes · No | Do Not Override | Are players allowed to drop gadgets in the zone? |
| Allow Usable Drop | Do Not Override · Yes · No | Do Not Override | Are players allowed to drop usable items in the zone? |
| Allow Resource Drop | Do Not Override · Yes · No | Do Not Override | Are players allowed to drop resources in the zone? |
| Dropped Item Decay Enabled | Yes or No | No | If enabled, items dropped in the zone will automatically disappear after a set amount of time. |
| Dropped Item Decay | a whole number from 1 to 600 | 1 | How long (in seconds) it takes for items to disappear after being dropped in the zone. Shown only when “Dropped Item Decay Enabled” is Yes. |
| Width | a number from 100 to 25,000 | 200 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Height | a number from 100 to 25,000 | 200 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Radius | a number from 50 to 3,500 | 100 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |
| Angle | a number | 0 | *Hidden* in Gimkit's tables (the editor's own panel may not show it); a script can set it all the same. |

[Back to the list](#the-devices)

## Devices an ordinary account cannot place

Gimkit's tables hold 100 device types. An ordinary account has what Gimkit calls role level 50; the 42 below need more, or are not placed from the editor at all. This was measured in a real top-down map with an ordinary account ([PROTOCOL.md](PROTOCOL.md), section 5): Gimkit's server ignored every attempt to place one of these, without any message. (The platformer-only ones carry the same staff mark but were not tried.) The SDK therefore refuses them in `gkc check`, before anything is built. `gkc devices --all` lists them and `gkc device <name>` still shows what each would offer.

| Device | What Gimkit says it does | Why it cannot be placed |
|---|---|---|
| Achievement | Show an achievement UI | Only for Gimkit's own staff (role level 90). |
| Air Vent | Applies a directional impulse when a character enters. | Only for Gimkit's own staff (role level 90). It also exists only in platformer maps. |
| Assignment Checkpoint | Update the percentage completion of an assignment! | Only for Gimkit's own staff (role level 90). |
| Assignment Context | Set the objective of an assignment! | Only for Gimkit's own staff (role level 90). |
| Background Tiles Zone | — | Only for Gimkit's own staff (role level 90). It also exists only in platformer maps. |
| Blocking Zone | Area that blocks different actions | Only for Gimkit's own staff (role level 90). |
| Bounce Pad | Bounce Pad Device | Only for Gimkit's own staff (role level 90). It also exists only in platformer maps. |
| Changing Booth | — | Only for Gimkit's own staff (role level 90). |
| Chest | Device that drops items when opened. | Only for Gimkit's own staff (role level 90). |
| Class Designer | Assign character to a class of characters. | Only for Gimkit's own staff (role level 90). |
| Code UI | Create modals & banners in code | Only for Gimkit's own staff (role level 90). |
| Cosmos Modifier | Modify a player's Gim! For use by Team Gimkit only. | Only for Gimkit's own staff (role level 90). |
| Countdown | A ticking countdown for an important event | Only for Gimkit's own staff (role level 90). |
| Dropped Item | — | A Dropped Item is an item lying on the ground during a game — use an Item Spawner or Item Granter instead. |
| Editing Access Point | Create points to easily access and teleport to while editing your map | Only for Gimkit's own staff (role level 90). |
| Gadget Blaster | Aims and fires a selected gadget at players or through a configured sequence. | Only for Gimkit's own staff (role level 90). |
| Gadget Modifier | Modify gadget properties. | Only for Gimkit's own staff (role level 90). |
| Gravity Zone | Changes the gravity for the player inside the zone. | Only for Gimkit's own staff (role level 90). It also exists only in platformer maps. |
| Image | Place down images from the web | Only for Gimkit's own staff (role level 90). |
| Mood | Apply effects & filters to the player's camera | Only for Gimkit's own staff (role level 90). |
| Movement Zone | A Movement Zone device. | Only for Gimkit's own staff (role level 90). It also exists only in platformer maps. |
| Music | Play music in the background | Only for Gimkit's own staff (role level 90). |
| Outline | Draws an outline | Only for Gimkit's own staff (role level 90). |
| Password Lock | Restrict access with a password players must enter! | Only for Gimkit's own staff (role level 90). |
| Placed Sticker | — | A Placed Sticker is a sticker a player put down during a game — it cannot be placed from the editor. |
| Player Appearance Modifier | Modify the color and transparency of a player | Only for Gimkit's own staff (role level 90). |
| Player Proximity | Detect when two players are within proximity of one another | Only for Gimkit's own staff (role level 90). |
| Procedural Terrain Zone | — | Only for Gimkit's own staff (role level 90). |
| Procedural Terrain Zone Instruction | — | Only for Gimkit's own staff (role level 90). |
| RNG | Run lotteries to randomly decide outcomes | Only for Gimkit's own staff (role level 90). |
| Scorebar | Shows Scorebar UI at the top | Only for Gimkit's own staff (role level 90). |
| Script Runner | Run script | Only for Gimkit's own staff (role level 90). |
| Shadow | Create more realistic lighting by casting shadows | Only for Gimkit's own staff (role level 90). |
| Sound Effect | Play a sound effect | Only for Gimkit's own staff (role level 90). |
| Team Color Tiles Manager | Keep track of how much of a team color tiles a team has. | Only for Gimkit's own staff (role level 90). |
| Team Settings | Set a team's name and modify other settings | Only for Gimkit's own staff (role level 90). |
| Voice Line | Plays Voice Overs | Only for Gimkit's own staff (role level 90). |
| XP Granter | Grant XP to allow players to level up! | Only for Gimkit's own staff (role level 90). |
| Zombie Designer | Zombie Designer | Only for Gimkit's own staff (role level 90). |
| Zombie Invasion | Sentry Waves Manager. | Only for Gimkit's own staff (role level 90). |
| Zombie Spawn Zone | Area where Zombies can spawn. | Only for Gimkit's own staff (role level 90). |
| Zombie Wave Designer | Zombie Wave Designer. | Only for Gimkit's own staff (role level 90). |
