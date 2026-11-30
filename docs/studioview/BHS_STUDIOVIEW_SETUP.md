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
Still to confirm with the DualShock: ✕ ○ □ △, L1 R1 L2 R2, Share, Options, D-pad, stick;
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
**○** goes up to the tabs, and **L1/R1** step through the tracks of the window you're in.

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

| Input | Action |
|---|---|
| D-pad / left stick / arrows | move focus |
| ✕ / OK / Enter | do it: select, toggle a step or bar, pick |
| ○ / Back / Esc | back to the tabs, close a menu (hold: the app's menu, in the app) |
| ✕ on a pattern letter | play it and edit it — in Play song this switches to **Loop parts** (letters only play there; the TV says so) |
| △ / Y | menu for the focused thing (bar, section, track, note…) |
| □ / X | mute the focused track |
| L1 R1 / `[` `]` | previous / next track |
| L2 R2 / `-` `=` | change the focused value (fader, BPM, letter, hit type); on the on-screen keyboard, delete / space |
| Options / Play-pause / P | play / stop |
| Share / Tab | next screen (next window, with several showing) |

Screens: Songs (templates, saved songs, save under a typed name, where the Studio runs),
Arrange, Patterns (each letter shows what's in it, drawn small), Drum machine, Piano roll, Mixer. The PS button is left to Android. The help strip at
the bottom always shows what the focused control does.

In the browser the controller is read through the Gamepad API (standard mapping); in
the app, the app reads it (Android 10's DualShock 4 layout: ✕ = A, ○ = B, □ = X, △ = Y,
Share = Select, Options = Start) and the page does not poll the Gamepad API, so no
press can arrive twice.
