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
