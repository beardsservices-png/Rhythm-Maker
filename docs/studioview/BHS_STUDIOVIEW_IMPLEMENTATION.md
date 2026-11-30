# BHS StudioView — implementation notes and status

Spec: Brian's "BHS StudioView — Android TV Companion" handoff (kept outside the
repo). Decision 29 Nov 2026: **sound stays on the PC**; the TV is a remote screen.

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
| `public/js/studio-tv-link.js` | host side in the Studio: snapshot, revision, command handlers |
| `public/studio.html` | TV button + script tag |
| `public/tv.html`, `css/tv.css` | the TV page |
| `public/js/tv/tv-client.js` | connection, one-at-a-time commands, reconnect |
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
