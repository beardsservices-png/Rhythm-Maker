# More on the TV: manual

Four things to play on the TV with the PS4 controller, all inside the **StudioView** app
(no reinstall needed: they are pages on this site). Built 12 Dec 2026.

**Getting there:** open StudioView on the TV → on the tab row, move right to **More ▸** → ✕.
The menu has four tiles. **○** on the menu goes back to the Studio.

The same pages open in any browser too (`/tv-more.html`), with a controller plugged into a
laptop or a keyboard.

## 1. Minecraft build planner

The Lifted Tacoma Build planner, in TV build mode, driven by the controller.

- Pick a build with the D-pad, ✕ to open it. The big ones (the truck at 1 inch) take a few seconds.
- Then one row at a time, as before:

| Button | Does |
|---|---|
| ✕ | Done, next row (remembered) |
| □ or ▲ | Back a row |
| △ or ▼ | Skip ahead without marking it done |
| L1 / R1 (or L2 / R2) | Down / up a layer |
| ○ | Leave, back to the list (○ again: back to the menu) |

- **Builds follow you:** open the planner from this site on the phone (`/mc/`) and the builds you
  make there (kit builds, pictures, 3D files) show on the TV. Builds made in the claude.ai copy
  stay in that browser.
- The /fill command for each row shows when the starting block is set (set it on the phone).

## 2. Note block songs

Write a tune, hear it, get it built in Minecraft Bedrock with note blocks.

- The grid is a piano roll: up/down = pitch, left/right = step. One row of note blocks = one
  track, one note per step. Numbers beside the note names are the **clicks** that note block needs.
- An example song is in it (Ode to Joy, public domain).

| Button | Does |
|---|---|
| D-pad | Move |
| ✕ | Put a note here / take it away |
| □ | Clear this step |
| L1 / R1 | Previous / next track (row of note blocks) |
| LT / RT | A bar back / forward |
| Right stick | Fast move |
| Options | Play from the start / stop |
| Share | Play from this bar |
| △ | Menu: sound for this row, add / remove a row, speed, length, songs, **Build it** |
| ○ | Back |

**Build it** (in the △ menu): set where the song starts (X, Y, Z: ◀ ▶ = 1, LT / RT = 10) and
which way it runs. R1 jumps to the list. The list is:
1. the commands to type in the chat (lay out every row with repeaters and wool caps),
2. for every note: break its wool cap and click it that many times (a • is a drum: just break the cap),
3. put a lever on the gold block and flip it.

Bedrock can't set a note block's pitch by command, so the clicks are by hand: that's why the sheet
lists them. Songs are saved on the server (on the phone and the TV).

## 3. Rhythm game

Your songs (and the Studio's built-in grooves) play through the Studio's own sound; every drum hit
falls down one of four lanes. Hit it when it reaches the line.

| Lane | Buttons | Drums |
|---|---|---|
| 1 | L1 or L2 | cymbals, toms, percussion |
| 2 | D-pad (any direction) | kick, 808 |
| 3 | ✕ (or □, △) | snare, clap, rim |
| 4 | R1 or R2 | hi-hats |

- **Easy** = kick and snare on the beat; **Normal** = every lane in eighth notes; **Hard** = every hit.
- **You play the drums: on** takes the drums out of the song so your presses make them.
- **Line up my timing:** press ✕ on 12 clicks once. TVs play sound a little late; this measures it
  so a hit on the beat counts as on the beat. Do this first.
- ○ (or Options) pauses: keep going (from the start of that bar), start again, quit.
- Perfect = within 50 ms, Good = within 100 ms. Runs of hits raise the multiplier (up to x4).
  Stars: 60% one, 80% two, 95% three. Your best per song and level is kept.

## 4. Hands (your phone is the camera)

The TV has no camera, so the phone watches your hands and sends just their positions (never the
video) to the TV.

1. On the TV: More → **Hands**. It shows a 4-letter code and a square to scan.
2. On the phone: scan the square (or open `/hands-cam.html` on this site), check the code, press
   **Start the camera** and allow it. Prop the phone up under the TV, facing you, about an arm and
   a half away.
3. On the TV, pick a game:
   - **Drum pads**: bring a hand down onto a pad like hitting a drum. Faster = louder.
   - **Balloon pop**: move a hand over a balloon and pinch (thumb to first finger). 45 seconds;
     small balloons count 3. Your best is kept.

There is a short delay (phone → server → TV), so it's for fun more than tight drumming. The code
stays the same on that TV, so the phone remembers it.

## For the next Claude

- Pages: `public/tv-more.html`, `tv-noteblocks.html`, `tv-rhythm.html`, `tv-hands.html`,
  `hands-cam.html` (the phone); shared `js/tv/tv-more-ui.js` (D-pad focus, saved data, toast) and
  `css/tv-more.css`. The controller comes in through `js/tv/tv-input.js` like the Studio's TV screen.
- `public/mc/index.html` is a **copy** of `vrlike/tools/mc-builder/index.html`. Edit it there, then
  copy it here (and republish the artifact).
- Server: `tv-more.js` = `/api/kv` (the planner's and note block maker's saved data, `DATA_DIR/mc-kv.json`,
  same shape as the vrlike server so the planner syncs unchanged) and `/api/hands/:code` (phone POSTs a
  frame, the TV listens by Server-Sent Events; nothing stored).
- The rhythm game watches `TvInput.key` / `TvInput.axes` before tv-input does, because tv-input turns
  LT / RT into taps on release, which is too late for a drum hit.
- Not checked on the real TV and phone yet: the TV's sound delay (use Line up my timing), how fast the
  phone tracks hands, and the TV app's handling of the new pages' buttons.
