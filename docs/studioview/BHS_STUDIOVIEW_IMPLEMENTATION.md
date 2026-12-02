# BHS StudioView — implementation notes and status

Spec: Brian's "BHS StudioView — Android TV Companion" handoff (kept outside the
repo), with his *Android TV Development, Inspection & ADB Handoff Guide* as the safety
rules. Decision 29 Nov 2026: sound stays on the PC; the TV is a remote screen.
**Changed 30 Nov 2026 at Brian's request** ("it'd be nice if I could hear it from the TV
without having to set up Bluetooth from the laptop to speakers that already connect to the
TV"): the TV app now runs its own Studio, hidden, so the sound comes from the TV. The PC
way is still there (Songs → The PC). This departs from handoff §4.1 on purpose.

## Where this differs from the handoff (on purpose, or not yet done)

| Handoff | What's built | Why |
|---|---|---|
| §4.1 audio stays on the computer | default in the TV app: the Studio runs on the TV | Brian asked for sound from the TV; PC mode kept |
| §8.2/8.7 TV ↔ computer over the LAN, WebSocket | PC mode goes through the Railway site (SSE + POST); TV mode needs no network link at all | no firewall rule, no fixed IP; Railway was already the app's home |
| §1.6 separate `Rhythm-TV/` workspace | `tv-app/` in this repo, APK in `public/apps/` | Brian keeps no local copies; one place for page and app |
| §2.1 package like `com.beardshomeservices…` | `com.bhs.studioview` | project-owned; changing it means reinstalling |
| §1.7 / §10.7 push only with approval | pushed to `main` | Brian's standing permission (ai-context `profile.md`) |
| §1.1 each device-changing ADB command approved | the installer now prints each and asks y/n | fixed 30 Nov (first version ran them unasked) |
| §11.7 tested on the TV with the DualShock | not yet | no cloud session can reach the TV |

## What the code actually is (Phase 0 findings)

- The song model, sequencer, mixer and all audio run **in the Studio page**
  (`Project`, `Sequencer`, `Transport`, `Mixer` globals). `server.js` is static
  files + project storage + password. So the "host" is a Studio tab; the server relays.
- Every song change goes through `Project.*` and emits an event; `History`
  snapshots those (undo) and autosaves. TV edits use the same calls, so they are
  undoable, autosaved and respect locks with no extra code.
- There was no revision/conflict mechanism — added in the host link (`revision`).

## Files

| File | Role |
|---|---|
| `tv-relay.js` | server relay: SSE + POST, validation, command allow-list, one host |
| `server.js` | +2 lines: mounts the relay after the password check |
| `public/js/studio-tv-link.js` | host side in the Studio: snapshot, revision, command handlers; in a `?tvhost=1` frame it starts by itself and talks to its parent page directly, 0.3 s lookahead, `health()` |
| `public/js/engine/transport.js`, `sequencer.js` | `requestAnimationFrame` loops get a timer stand-in (a frame that's never drawn gets no animation frames, and the visual/hit queues would only grow); `setLookahead`, `health()` counts late steps |
| `tv-relay.js` | also `POST /api/tv/report`: the TV's sound-health numbers into the server log |
| `public/studio.html` | TV button + script tag |
| `public/tv.html`, `css/tv.css` | the TV page |
| `public/js/tv/tv-client.js` | connection, one-at-a-time commands, reconnect; `setWhere('tv'\|'pc')`: a hidden `studio.html?tvhost=1` frame (sound on the TV) or the relay (the PC) |
| `public/js/tv/tv-input.js` | remote / keyboard / Gamepad API → actions, de-duplicated; `TvInput.press` for the app |
| `public/js/tv/tv-app.js` | Songs, Arrange, Patterns, Drum machine, Piano roll, Mixer, transport strip, spatial focus, on-screen keyboard |
| `tests/tv.test.js` | 83 end-to-end checks (relay, host, every TV screen, keyboard nav, the app's way in) |
| `tv-app/` | the Android TV app: `MainActivity` (WebView, keys, stick, menu, retry), `Keys` (mapping), `build.sh`, `check/` |
| `public/apps/` | the built `StudioView.apk` and `install-tv-app.ps1`, open without the password |

## Status against the handoff phases

| Phase | State |
|---|---|
| 0 Recon | done (this file) |
| 1 Host foundation | done — relay, protocol v1, validation, revisions, tests |
| 2 TV read-only UI | done in desktop Chrome — live state, reconnect, focus, help strip |
| 3 Transport / mixer / patterns | done — incl. sound / kit picker, add / delete tracks, master level |
| 4 Arrangement editing | done — bars on/off, letters, add / lengthen / duplicate / move / rename / delete sections |
| 5 Piano roll / drums | done — notes add / remove / lengthen, transpose; soft hits, accents, rolls, kit, swing |
| 6 TV packaging | **built 30 Nov, not yet on the TV** — `tv-app/` APK (no Gradle: `build.sh` uses the SDK tools directly; Gradle's Maven downloads fail through the cloud proxy), installed with `public/apps/install-tv-app.ps1` |

## Verified

- `node tests/tv.test.js` — 83/83 (30 Nov, cloud), headless Chromium, desktop sizes.
- `tv-app/check/run.sh` — 33/33 button-mapping checks on a plain JVM.
- The APK: `aapt2 dump badging` shows a LEANBACK launcher activity with banner, min SDK 21,
  touchscreen / gamepad / leanback not required; `apksigner verify` passes.
- Existing suites rerun after the change: see the changelog entry for results.
- **Not tested on the Hisense or with a DualShock 4 yet.** In the browser the
  Gamepad mapping is the standard one; in the app it is Android's DualShock 4 key
  layout (`Keys.java`). Both must be confirmed on the TV.

## Known limits

- Snapshot is the whole song on each change (debounced 60 ms). Fine for normal
  songs; a 12-part orchestral template is a few hundred KB per edit. Scoped deltas
  are the next optimisation if it feels slow on the TV.
- No meters (the engine exposes none). Playhead shows as bar.beat text only.
- Saving from the TV never opens a dialog on the PC: a name that belongs to a
  different song is refused (`NAME_TAKEN`) and the TV asks for another name.
- The relay holds state in memory: a server restart drops the link until the
  Studio tab reconnects (EventSource does this by itself).

## Changelog

- **29 Nov 2026** — Phases 1–2 and most of 3 (see table). No ADB commands run, no
  device changes.
- **29 Nov 2026 (later)** — Phases 3–5 finished: the whole Studio from the controller
  (Songs, Arrange editing, Piano roll, sounds and tracks, mixer). ADB connected to the
  TV over Wi-Fi; HiBrowser path quirk found, so the home page got the **On the TV** card.
- **30 Nov 2026** — Phase 6: the StudioView Android TV app (`tv-app/`), served with its
  installer from `public/apps/`. `TvInput.press` added for it; the page skips the
  Gamepad API inside the app. Built and checked in a cloud session, then installed by Brian.
- **30 Nov 2026 (later)** — On the TV it looked ~40% too big with the right edge cut off: Android
  TV calls a 1080p screen 960x540 at 2x, and the page's 14 px minimum text size kicked in. The
  floor is now 14 *real* pixels (`min-resolution` queries in `tv.css`); code-drawn sizes (bar
  width, piano-roll gutter) follow the rem; canvases draw at real pixels. Also fixed: the pop-up
  backdrop ignored `hidden` and dimmed the whole screen all the time, and the "Connected" box
  shared the on-screen keyboard's `.ok` style and was squeezed. `tv.test.js` checks the TV size.
- **30 Nov 2026 (night)** — From Brian's first evening with it: (1) **sound from the TV** — the
  TV app runs its own Studio in a hidden frame (default in the app; Songs → *The Studio runs
  on* switches); a badge says where the sound is and warns when the TV falls behind; the TV
  posts its numbers to `/api/tv/report` so a session can read them in the Railway log.
  (2) **Windows** like the Studio's: show/hide screens, ready-made and saved layouts, move &
  resize with L1/R1 L2/R2 □, remembered on the TV. (3) **Patterns**: ✕ on a letter in Play song
  switches to Loop parts (letters only play there — they looked dead before), each letter shows
  what's in it, the bar count no longer overlaps the next row. (4) The installer asks before every
  command that changes the TV. (5) **The app never found the page's controls**: MainActivity checks
  `window.TvInput`, which a top-level `const` never sets — so in the app only the D-pad and OK reached
  the page (□ △ L1 R1 L2 R2 Share Options did nothing, ○ acted as the browser's Back). `tv-input.js`
  now sets `window.TvInput`; no reinstall. (6) Options / ▶ send `transport.toggle`: the host decides play
  or stop, so two quick presses can't both mean "play". `tv.test.js` 109/109 twice, `studio.test.js`
  186/186, the other suites green.
- **1 Dec 2026** — Brian's controller layout (he found navigation "wonky"). **Movement** is Android's
  FocusFinder rule (nearest in the direction, beams overlapping first), so ↑/↓ land even when nothing
  is straight below, and cross windows. **Right stick** = fast scroll. **LT/RT tap** jump (section,
  letter, beat, note, channel); **LT hold** drags (a ghost shows where it lands; let go drops, ○ cancels);
  **RT hold** records the mic into the pattern (`voice.start` / `voice.stop` → `VoiceIn.begin/end`);
  **L1/R1** copy/paste blocks, patterns (`pattern.paste`), notes, mixes; **□** inserts a 4-bar block
  (A–D, length 1–16); **L3/R3** mute/solo. **Counter** shows the position within the loop/section
  (host sends `bar beat stepInBar step songBars`; the TV interpolates between beats), with a play line on
  the timeline (Play song), the drum steps and the piano roll. **● Rec song** (`song.record`) writes each
  bar's letters into a fresh timeline; muted or silent tracks get OFF. Piano roll: the cursor is one cell
  plus the note name, no bands to the edge. `tv-input.js` is now a button model (down/up, tap vs hold
  320 ms, stick axes) fed by the Gamepad API, keys, or the app; the v1 app's `press()` still works.
  `tv.test.js` 127/127, other suites green.
- **2 Dec 2026** — Brian: remappable buttons "like Minecraft / GTA", the triggers off "next note", the note length
  could not be lowered, transpose and copying between instruments easy, and the screens all blended together. Survey
  (Korg Gadget on Switch, Shield Tracker, Steam Input, PS5 custom assignments, Fortnite / GTA presets, Xbox accessibility
  guideline 107) → `ctlTranslate` in tv-app.js maps each press to a job per screen (`CTL_DEFAULT`, user overrides in
  localStorage); the Controller screen (`paintControls`) draws the pad in SVG with a line to every job label; help strings
  use `{job}` tokens resolved by `helpText`. New jobs: shorter / longer (`nudge`), transpose (`transposeHere`), undo / redo.
  L1 on an instrument's name copies A–D; R1 on another pastes all four. ✕ on New notes opens a length picker. Per-screen
  colours via `--wc` on `[data-ws] [data-win] [data-scr]`. `tv.test.js` 143/143.
- **2 Dec 2026 (later)** — On the TV: each note's volume (△, and brightness), each hit's own volume (△; kept when the
  hit type changes; a bar inside the step), a volume button on every drum lane and in the piano roll, 808 slide on / off
  (△ on a note; a white ramp marks it), reverb / delay per instrument on every mixer strip and the shared reverb & delay
  settings under the mixer. New commands `drums.setStepVol`, `mixer.setSend`, `fx.set`; the snapshot carries notes' `sl`
  and `pan`, drums' `vols`, `slide`, kit `rows`, sends and `fx` — and every TV note rewrite now keeps `sl` / `pan` (it used
  to drop them). Also: the 808 drum hit and the drum-kit instrument (named rows on the TV too). `tv.test.js` 158/158.

