# BHS StudioView — setup

## Every time

1. On the PC, open BHS Studio (the Railway site, or `node server.js` locally) and
   open or start a song.
2. Press **TV** in the top bar. It turns amber; "TV on · 1" means a TV is watching.
   Sound plays from the PC. Leave that tab open (other tabs/windows are fine).
3. On the TV, open `<same site>/tv.html` and sign in with the app password once.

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

## Getting the page onto the Hisense (Android TV 10)

The TV (Hisense "SmartTV 4K FFM", Android 10, 1920x1080, WebView 158) already has
a browser, **HiBrowser** (`com.hisense.hibrowser`). No app install is needed.

- ADB works over Wi-Fi with only **USB debugging** on: `adb connect <TV IP>:5555`,
  then accept the prompt on the TV. (Its USB port is a host port, so a USB-A to
  USB-C cable can't carry ADB.)
- **HiBrowser keeps only the host from a VIEW intent**: `am start -d https://site/tv.html`
  opens `https://site/`. So the home page has an **On the TV** card. Open the site,
  then click that card.
- Sign in once with the app password; the cookie lasts.

A full-screen launcher APK is still possible later (JDK 17 + Android SDK, not installed).

## Controller (DualShock 4 / TV remote / keyboard)

| Input | Action |
|---|---|
| D-pad / left stick / arrows | move focus |
| ✕ / OK / Enter | select, toggle step, pick letter |
| ○ / Back / Esc | back to the tabs |
| □ / X | mute focused track · △ / Y solo |
| L1 R1 / `[` `]` | previous / next track |
| L2 R2 / `-` `=` | adjust focused fader or BPM |
| Options / Play-pause / P | play / stop |
| Share / Tab | next tab |

The PS button is left to Android. The help strip at the bottom always shows what the
focused control does. Mapping is the Gamepad API's standard layout — confirm it on
the real TV before relying on it.
