# More on the TV: manual

Five things to play on the TV with the PS4 controller, all inside the **StudioView** app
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

## 5. Flute Hero (play your real flute; added 14 Dec 2026)

**On a phone by itself (15 Dec 2026):** Rhythm Shop home page → **Flute Hero** (or `/tv-flute.html`). The phone
shows the game AND listens: tap **🎤 Start listening** (or just tap a song; it asks for the microphone the first
time). Prop the phone on the music stand, screen facing you, sound on. Songs, settings, *Tune to my flute*,
*Line up my timing* and best scores are the same ones the TV uses. Tap the game to pause. Upright, the score and
the fingering sit across the top and the lanes fill the screen below. (Inside the StudioView app, or with `?tv=1`,
the page stays the TV version; `?phone=1` forces the phone version.)

**Polish for a demo (18 Dec 2026, Brian wanted to show a band teacher):** each note is now a solid bar as long as it
is held, a square-cornered block like a piano roll (it used to be a round "gem" on a thin tail, which Brian said looked
phallic; keep note shapes plain blocks, no rounded tops or centre lines); its bottom edge is when to start, the bar is eaten at the line as you play it, a white box on the line = due and not heard, faint
beat lines and a progress line across the top. **Slowed down (75% / 50%) each note is held only as long as at 100%**
(Brian: a beginner shouldn't hold a note twice as long); the notes just come further apart, and the TV's guide tune is
shortened to match while the song plays (put back after). The score panel shows level and speed; results list the
**notes to practise** and what Perfect/Good/Missed mean. A **?** beside every setting (and on the set-up panel, the part
picker and the pause menu) explains every choice. Short addresses: `/flute`, `/mic`, `/flute-manual`.
**My library songs: Hidden / Shown** (18 Dec, Brian: "I don't want to jeopardize any songs that are 'for practice only'"):
starts Hidden, so Flute Hero lists only the free songbook and built-in pieces (it doesn't even ask the server for the
library list); Shown adds *Your songs*. The manual's pictures were taken with an empty library.
**The manual:** `public/flute-hero-manual.html` (cover, contents, 19 chapters, appendices, glossary, index; the three
set-ups: phone alone, laptop screen + phone mic, laptop alone, and casting/HDMI to a TV) and its printable
`flute-hero-manual.pdf` (page numbers in the contents and index). Pictures, numbered boxes and the PDF all come from
`node tools/make-flute-manual.js` (needs `pdftotext` for the page numbers): re-run it after any visible change.

Like Guitar Hero, but the controller is your flute. The song's tune falls toward you, one lane per
note (C red up to B violet, the same colours in every song). Each note is a bar as long as you hold it. On the right is **Now / Next** with the fingering picture, and what the mic hears
with a flat/sharp needle. The TV has no microphone, so **the phone is the ear**. It only sends the
note it hears, never the sound.

1. On the TV: More → **Flute Hero**. It shows a 4-letter code and a square to scan.
2. On the phone: scan it (or open `/flute-mic.html`), check the code, **Start listening**, allow the
   microphone. Put the phone **close to you** (music stand), not by the TV. Play a note: the TV's
   left column says *Hearing E*.
3. First time: **Tune to my flute** (stay quiet 2 s, then hold each of C D E F G A B♭ B) and
   **Line up my timing** (a short note on each of 8 clicks).
4. Pick a song, pick the part you play (the likely tune is chosen for you), **▶ Play** or
   **🎧 Hear it first** (plays it with the tune, no score).

| Option | Choices |
|---|---|
| How it plays | **Play along** (the song keeps going) · **Wait for me** (each note waits until you play it; no band) |
| Level | Easy = notes on the beat (held longer) · Normal = on the eighths · Hard = every note |
| Speed | 100 / 75 / 50% |
| TV plays the tune | Off (you are the tune) · Quiet · Loud (for learning; the phone may hear it, so scores aren't fair) |
| The band | Full · Low (default, keeps the mic clearer) · Off |
| How close counts | Normal (±60 cents) · Easy-going (±85) · Strict (±40) |
| Fingering picture, Notes fall | show/hide · slow/normal/fast |

- A note counts **in any octave** (the same rule as Practice Mode's flute). Scoring is how much of each
  note you held: 70% = Perfect, 30% = Good. The first 0.12 s of a note is free (time to start it).
- **Tune to my flute** (Brian: "calibrate it by playing our notes and it accept those... to an extent"):
  learns how sharp/flat this flute plays each note (at most 45 cents moved per note; more than that says
  to move the head joint), how clear the mic hears it (asks for no less than 65% clarity), and how loud
  the room is (sounds as quiet as the room are ignored). Only sounds within 1½ semitones of the asked
  note are learned from, so a wrong note teaches nothing. *Back to the standard* undoes it.
- **The flute songbook** (`js/tv/flute-songs.js`): 17 well-known tunes written out for a beginner flute with
  a small band (piano chords, a cello bass, a click), in three levels: Hot Cross Buns, Mary Had a Little Lamb,
  Au Clair de la Lune, Lightly Row, Canon in D (the famous part) · Twinkle, Frère Jacques, London Bridge, Ode
  to Joy, Yankee Doodle, Row Your Boat, Happy Birthday, We Wish You a Merry Christmas, Jingle Bells · Amazing
  Grace, Silent Night, Auld Lang Syne. **Public domain only** (Brian, 14 Dec: "popular songs ... that don't
  copyright anyone else's"). Written from memory of the standard tunes, checked bar by bar by the tests;
  if a note looks wrong to him, it's a one-line fix in that file. A modern song (copyrighted) never goes
  there: it goes into his own password-protected library through the `song-to-studio` skill, from a recording he owns.
- Also: the built-in pieces
  (Hot Cross Buns, Ode to Joy, Greensleeves, Bach chorale, Beethoven 5's flute part, Für Elise,
  Bach prelude), and any of your songs (pick which part is yours). The beat templates are left out
  (chords and bass lines, no tune).
- Bests are kept per song, part, mode and level.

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
- **Flute Hero:** `public/tv-flute.html` (TV), `public/flute-mic.html` (phone ear: Practice Mode's McLeod pitch finder,
  sends `[time, Hz, level, clarity]` frames ~25 posts/s to `/api/ear/:code`), `public/js/tv/flute-chart.js` (DOM-free:
  parts, melody (top note, one at a time), Easy/Normal, the judge, `learnTuning`, Practice tunes as songs). Timing: the
  phone's clock is mapped onto the TV's with the smallest (arrival − sent) seen lately, which takes out the Wi-Fi wobble;
  *Line up my timing* measures the rest. Tests: `node tests/flute-hero.test.js` (a pretend phone through the real relay).
  The fingering chart is Practice Mode's (`flute.js`, first-octave, not checked against a method book).
- Not checked on the real TV and phone yet: the TV's sound delay (use Line up my timing), how fast the
  phone tracks hands, and the TV app's handling of the new pages' buttons.
