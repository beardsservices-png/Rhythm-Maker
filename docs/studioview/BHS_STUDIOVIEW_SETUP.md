# BHS StudioView — setup

## Every time

1. On the PC, open BHS Studio (the Railway site, or `node server.js` locally) and
   open or start a song.
2. Press **TV** in the top bar. It turns amber; "TV on · 1" means a TV is watching.
   Sound plays from the PC (Bluetooth it to the big speaker if you like). Leave that
   tab open (other tabs/windows are fine).
3. On the TV, open the **StudioView** app from the app row (or, without the app, the
   site's home page in the browser -> **On the TV**). Sign in with the app password once.

Only one Studio tab can be the host — pressing TV in another tab takes over.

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

Installed on the Hisense 30 Nov 2026 and connected. A change to the TV screen needs no
reinstall: on the TV, hold Back for the menu -> Reload (or close and reopen the app).
Still to confirm with the DualShock: ✕ ○ □ △, L1 R1 L2 R2, Share, Options, D-pad, stick.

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
| △ / Y | menu for the focused thing (bar, section, track, note…) |
| □ / X | mute the focused track |
| L1 R1 / `[` `]` | previous / next track |
| L2 R2 / `-` `=` | change the focused value (fader, BPM, letter, hit type); on the on-screen keyboard, delete / space |
| Options / Play-pause / P | play / stop |
| Share / Tab | next screen |

Screens: Songs (templates, saved songs, save under a typed name), Arrange, Patterns,
Drum machine, Piano roll, Mixer. The PS button is left to Android. The help strip at
the bottom always shows what the focused control does.

In the browser the controller is read through the Gamepad API (standard mapping); in
the app, the app reads it (Android 10's DualShock 4 layout: ✕ = A, ○ = B, □ = X, △ = Y,
Share = Select, Options = Start) and the page does not poll the Gamepad API, so no
press can arrive twice.
