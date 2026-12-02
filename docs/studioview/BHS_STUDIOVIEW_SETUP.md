# BHS StudioView — setup

## Every time

**With the StudioView app (sound from the TV):** open **StudioView** from the TV's app row.
The TV starts its own copy of the Studio, so the song and the sound are on the TV and come
out of the TV's speakers (or whatever is connected to the TV). No laptop, no Bluetooth set-up.
It opens on Songs: pick a template or a saved song, then Options plays.

**With the laptop instead (sound from the laptop):** on the TV, Songs → *The Studio runs on*
→ **The PC**. On the laptop open BHS Studio, open a song, press **TV** in the top bar (it
turns amber; "TV on · 1" means a TV is watching). Leave that tab open. Only one Studio tab
can be the host — pressing TV in another tab takes over.

The badge at the top right says where the sound is: **Sound: this TV** or **Sound: PC**.
**Sound: this TV ⚠ struggling** means the TV was late with some notes in the last few
seconds: its processor isn't keeping up with that song. Then use the PC for the sound.

## Using the Railway site (recommended)

The TV and the PC both talk to the Railway server, so there is **no firewall rule,
no fixed IP and no port to open**. Each command takes one internet round trip
(usually well under a quarter second).

## Running locally instead

`node server.js` listens on port 8080 on all interfaces. For the TV to reach it,
Windows Firewall needs an inbound rule for TCP 8080 on the **Private** profile —
ask before adding it; nothing here adds it automatically. Then open
`http://<PC's LAN IP>:8080/tv.html` on the TV. Set `APP_PASSWORD` if the
network isn't only yours.

## The StudioView TV app (recommended)

A small Android TV app (`tv-app/`, 38 KB) that opens the TV page full screen. It is a
window onto the live site, so StudioView changes reach the TV without a new app. Over
the browser it adds: it opens the TV page directly, the controller's buttons are read
by the app and handed to the page (so every DualShock button works whatever the TV's
web engine does with controllers), Back never closes it by accident, the screen stays
on, and a lost connection retries by itself.

**Install or update** (on the laptop, PowerShell, TV on and on the same network):

    irm https://rhythm-maker-production.up.railway.app/apps/install-tv-app.ps1 | iex

It finds ADB (installs Google's platform tools with winget if missing), finds the TV
on the network (or `$env:TV_IP = '...'` first), installs the app and opens it. If the
TV asks "Allow USB debugging?", tick Always allow, press OK. An update built with a
different signing key replaces the old copy, which asks for the Studio password once
more. The APK and the script are served from `public/apps/`, open without the
password (nothing private in them).

**In the app:** hold Back or ○ (about a second) for its menu — Reload, Change the
Studio address (e.g. a test copy at `http://<PC IP>:8080/tv.html`), Close. The sign-in
page works with the remote and the TV's on-screen keyboard.

The installer prints every command that changes the TV (connect, install, remove an old
StudioView with a different key, open) and runs it only after a **y** — Brian's Android TV
ADB guide. It only ever touches `com.bhs.studioview`.

Installed on the Hisense 30 Nov 2026 and connected. A change to the TV screen needs no
reinstall: on the TV, hold Back for the menu -> Reload (or close and reopen the app).
Still to confirm with the DualShock: ✕ ○ □ △, L1 R1 LT RT, L3 R3, both sticks, Share, Options, D-pad;
and whether the TV keeps up with the sound (the badge, and `[tv-report]` lines in the
Railway log).

## Windows (▦ Windows, on the tab row)

Like the Studio's Windows menu: several screens at once, laid out with the controller,
remembered on the TV.

- **Show on the TV:** tick Songs, Arrange, Patterns, Drum machine, Piano roll, Mixer on/off.
- **Ready-made layouts:** One at a time (the tabs switch screens, as before), Make a beat,
  Lay out the song, Write notes, Mix it, Everything.
- **Your layouts:** Save this layout… (named on the on-screen keyboard), pick one to load,
  delete one.
- **Move & resize windows:** every window becomes a frame. Arrows pick one, **L1/R1** move it
  earlier / later, **L2/R2** make it narrower / wider (4–12 twelfths), **□** hides it,
  **△** opens the menu, **✕ or ○** finish.

A window is as tall as what's in it; the screen scrolls as you move down. With several
windows showing, a tab jumps to its window (or adds it), **Share** jumps to the next window,
**○** goes up to the tabs.

## Without the app: the TV's browser

The TV (Hisense "SmartTV 4K FFM", Android 10, 1920x1080, WebView 158) already has
a browser, **HiBrowser** (`com.hisense.hibrowser`).

- ADB works over Wi-Fi with only **USB debugging** on: `adb connect <TV IP>:5555`,
  then accept the prompt on the TV. (Its USB port is a host port, so a USB-A to
  USB-C cable can't carry ADB.)
- **HiBrowser keeps only the host from a VIEW intent**: `am start -d https://site/tv.html`
  opens `https://site/`. So the home page has an **On the TV** card. Open the site,
  then click that card.
- Sign in once with the app password; the cookie lasts.
- The full Studio page (not StudioView) opened in HiBrowser skipped its start screen
  (29 Nov); not looked into, since StudioView is the TV's way in.

## Controller (DualShock 4 / TV remote / keyboard)

**Your buttons (2 Dec 2026):** ▦ Windows → *Controller: your buttons* shows the DualShock with a line from every
button to the job it does, per screen (Every screen, Arrange, Patterns, Drum machine, Piano roll, Mixer). Press a button
to find it; ✕ on a job to change it (jobs: menu, insert, copy, paste, jump back / forward, shorter / longer, transpose
up / down a semitone or octave, mute, solo, play, next screen, undo, redo, nothing; LT / RT held: grab, record, nothing).
**Layouts…** on that screen: ready-made Standard, Gadget style (□ menu, △ play / stop, Options insert, LT / RT shorter /
longer), Triggers = transpose, No holding (plain-tap triggers, R3 tap-to-record); "Save this layout as…" keeps your own by
name. A screen's own choice beats Every screen. ✕, ○, the D-pad and the right stick stay fixed, so a layout can't lock you out.
Saved on the TV (`bhs.tv.controls.v1`). Help text everywhere names whatever button now does the job. Default change:
in the piano roll LT / RT make the note under the cursor (or new notes, on an empty spot) shorter / longer, instead of
jumping to the next note. Each screen also has its own colour (tab, window edge, title bar): Songs grey, Arrange blue,
Patterns violet, Drum machine teal, Piano roll green, Mixer red; amber is still "what you're on".

Brian's layout, 1 Dec 2026. The bottom strip always says what each button does on the thing
you're on; △ → Windows → **Controller guide** lists them all and shows the last button pressed
(handy for checking the DualShock's mapping on the TV).

| Input | Action |
|---|---|
| D-pad / left stick / arrows | one item at a time. Up/down find the nearest thing in that direction even when nothing is straight below (and cross from window to window) |
| right stick / Shift+arrows, PgUp PgDn Home End | fast: several items at once, faster the further it's pushed (like Minecraft's item menu). In the piano roll, 4 steps / 5 notes at a time |
| ✕ / OK / Enter | do it: select, toggle a step or bar, pick. On a value (BPM, swing, fader, pan): grab it, ↕/↔ change it, ✕ keeps it, ○ puts it back |
| ○ / Back / Esc | back to the tabs, close a menu, cancel a drag (hold: the app's menu, in the app) |
| △ / Y | menu for the focused thing (bar, block, section, track, note…) |
| □ / X | insert: on the timeline a 4-bar block of A/B/C/D (length 1–16 in the menu); in the drum machine, fill; in the piano roll, duplicate the note |
| L1 / `[` | copy what's under the cursor (a block, a pattern, a note, a channel's mix) |
| R1 / `]` | paste it here |
| LT tap / `-` | jump left: previous section (timeline), letter (patterns), beat (drums), note (piano roll), channel (mixer) |
| RT tap / `=` | jump right: the same, the other way |
| LT held | grab and drag what's under the cursor: a block (↔ move, ↕ letter, L1/R1 length), a note (↔ time, ↕ pitch, L1/R1 length), the whole pattern when not on a note (↕ transpose, ↔ shift), a hit (↕ soft/hit/accent/rolls, ↔ nudge), a letter (↔ copy it to another letter, ↕ transpose). Let go to drop |
| RT held | record into the pattern you're on: hum → notes, taps → drum hits, until you let go; then it keeps looping (needs a microphone: the PC's, or the app's once updated) |
| L3 / `,` | mute the picked track |
| R3 / `.` | solo the picked track |
| Options / Play-pause / P | play / stop |
| Share / Tab | next screen (next window, with several showing) |

The top bar shows where you are, not a running count: *Loop · bar/bars · beat* in Loop parts,
*Section · bar/bars · beat* in Play song. A line runs along the timeline in Play song, the step
being played glows amber in the drum machine, and a line crosses the piano roll.

**● Rec song** (top bar, or △): records the arrangement from what you play. It clears the
timeline and plays; every bar, each track's current letter is written into the timeline, and a
track that is muted (or silent) during a bar gets nothing there. Stop (or ■ Stop recording)
ends it.

On-screen keyboard: ✕ types, L2 deletes, R2 adds a space. Arranging windows keeps its own
buttons (L1/R1 move, L2/R2 width, □ hide).

Holds (LT/RT), the right stick and L3/R3 need TV app v2 (1 Dec 2026; reinstall with the same
PowerShell line). Going from v1 to v2 the installer removes the old app first (different signing
key) and the TV asks for the Studio password once more; later versions install straight over it.
RT hold records from the TV's microphone if it has one (Android asks once); otherwise use the
Studio on the PC.

Screens: Songs (templates, saved songs, save under a typed name, where the Studio runs),
Arrange, Patterns (each letter shows what's in it, drawn small), Drum machine, Piano roll, Mixer. The PS button is left to Android. The help strip at
the bottom always shows what the focused control does.

In the browser the controller is read through the Gamepad API (standard mapping); in
the app, the app reads it (Android 10's DualShock 4 layout: ✕ = A, ○ = B, □ = X, △ = Y,
Share = Select, Options = Start) and the page does not poll the Gamepad API, so no
press can arrive twice.
