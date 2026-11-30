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
| `public/js/tv/tv-input.js` | remote / keyboard / Gamepad API → actions, de-duplicated |
| `public/js/tv/tv-app.js` | Arrange, Patterns, Drum machine, Mixer, transport strip, spatial focus |
| `tests/tv.test.js` | 37 end-to-end checks (relay, host, TV page, keyboard nav) |

## Status against the handoff phases

| Phase | State |
|---|---|
| 0 Recon | done (this file) |
| 1 Host foundation | done — relay, protocol v1, validation, revisions, tests |
| 2 TV read-only UI | done in desktop Chrome — live state, reconnect, focus, help strip |
| 3 Transport / mixer / patterns | done except **sound picker** and master level (master shown, set on PC) |
| 4 Arrangement editing | **view only** — blocks show and select their pattern; add/move/resize/delete not yet |
| 5 Piano roll / drums | drum steps toggle; **piano roll not built**; step accent/roll not editable |
| 6 TV packaging | **not started** — needs JDK + Android SDK + adb, all with approval |

## Verified

- `node tests/tv.test.js` — 37/37, three runs, headless Chromium, desktop sizes.
- Existing suites rerun after the change: see the changelog entry for results.
- **Not tested on the Hisense or with a DualShock 4 yet.** The Gamepad mapping is
  the standard one and must be confirmed on the TV (`tv-input.js` notes why both
  keys and Gamepad events are de-duplicated).

## Known limits

- Snapshot is the whole song on each change (debounced 60 ms). Fine for normal
  songs; a 12-part orchestral template is a few hundred KB per edit. Scoped deltas
  are the next optimisation if it feels slow on the TV.
- No meters (the engine exposes none). Playhead shows as bar.beat text only.
- `project.save` clicks Save on the PC; if Save wants to ask a question (replace a
  different name) the dialog appears on the PC.
- The relay holds state in memory: a server restart drops the link until the
  Studio tab reconnects (EventSource does this by itself).

## Changelog

- **29 Nov 2026** — Phases 1–2 and most of 3 (see table). No ADB commands run, no
  device changes.
