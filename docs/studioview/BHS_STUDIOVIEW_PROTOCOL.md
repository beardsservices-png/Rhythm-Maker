# BHS StudioView — protocol v1

The song, sequencer and sound live in the **Studio tab on the PC** (the host),
not on the server. The server (`tv-relay.js`) only relays messages between that
tab and TV screens. Everything is behind the app password like every `/api/` route.

```
TV page ──POST /api/tv/send──▶ server ──SSE──▶ Studio tab (host)
TV page ◀──SSE /api/tv/stream── server ◀──POST── Studio tab
```

Server-Sent Events down + POST up instead of WebSocket: no new dependency (the
server is zero-framework by design), passes Railway's proxy, auto-reconnects.

## HTTP

| Route | Purpose |
|---|---|
| `GET /api/tv/health` | `{ok, protocolVersion, hostConnected, tvClients}` |
| `GET /api/tv/bootstrap` | `{protocolVersion, app, commands[], hostConnected, state, revision}` — last snapshot, if a host is on |
| `GET /api/tv/stream?role=host\|tv&client=<id>` | event stream (`data:` lines of JSON; `: ping` every 20 s) |
| `POST /api/tv/send?role=host\|tv&client=<id>` | one JSON message |
| `POST /api/tv/report` | how the sound keeps up when the Studio runs on the TV (numbers only: late steps, glitches, long tasks, latency, screen size, user agent) — logged as `[tv-report] {...}`, 204 |

### Sound on this TV (no relay)

When the Studio runs on the TV itself (the TV app's default since 30 Nov 2026), `tv.html`
loads `studio.html?tvhost=1` in a hidden frame of the same page. The same messages, as the
same JSON text, are handed over in the page instead of going through the server:
TV → host `frame.contentWindow.TvLink.fromTv(json)`, host → TV `window.parent.TvClient.fromHost(json)`
(both on the next turn, never re-entrant). The host starts by itself (`?tvhost=1` + a parent
with `TvClient`), schedules 0.3 s ahead instead of 0.1 s, and the relay is not used at all,
so a PC with its TV button on is left alone. `TvClient.setWhere('tv'|'pc')` switches.

`client` = 6–64 of `A–Z a–z 0–9 _ -`, chosen by the page. TV bodies ≤ 8 KB, host bodies ≤ 4 MB.

## Messages (every one has `"v": 1`)

**TV → host** `command`:
```json
{ "v":1, "type":"command", "requestId":"tv-ab12-7", "command":"drums.toggleStep",
  "expectedRevision":42, "payload":{ "track":"t1", "v":0, "i":4 } }
```
Relay answers `202` once forwarded; the result arrives on the TV's stream. If it
refuses the command itself, the HTTP body is the `command.result`.

**Host → that TV** `command.result`:
```json
{ "v":1, "type":"command.result", "requestId":"tv-ab12-7", "ok":true, "revision":43, "payload":{ "level":2 } }
{ "v":1, "type":"command.result", "requestId":"…", "ok":false, "revision":43,
  "error":{ "code":"REVISION_CONFLICT", "message":"The song changed since this edit was prepared." } }
```

**Host → all TVs** `state.full` (whole snapshot, also cached by the relay for TVs
that join later) and `state.update` with `scope` = `mixer` or `transport` (no
revision bump — playhead and fader moves don't count as song edits).

**Relay → clients**: `hello`, `host.status {connected}`, `host.replaced` (another
Studio tab pressed TV — one host at a time), `tv.count {tvClients}`.

## Revision

The host's `revision` goes up on every song change (`Project` events except
`live` / `mode`), from any source: the PC, the TV, undo, Ask Claude. Commands in
the edit set (now: `drums.toggleStep`) must carry `expectedRevision` equal to the
host's, else `REVISION_CONFLICT` and the TV refetches. TVs send one command at a
time and never queue while disconnected.

## Commands (all validated on the host, then the same call the Studio's buttons make)

| Command | Payload | Studio call |
|---|---|---|
| `state.get` | — | returns `{state}` |
| `transport.play` / `transport.stop` | — | `Transport.play/stop` |
| `transport.toggle` | — | stop if playing, else play — decided on the host (what Options and ▶ on the TV send, so two quick presses can't both mean "play") |
| `song.record` | `on` bool | starts / stops recording the arrangement: fresh timeline, each bar takes every track's current letter, muted or silent tracks get OFF (`SongRec` in studio-tv-link.js) |
| `pattern.paste` | `track`, `v` 0–3, `bars` 1/2/4/8/16, `steps` (drum codes) or `notes` — **edit** | `Project.setTrackBars` if needed, then `setPatternSteps` / `setNotes` (locks respected) |
| `voice.start` | `track` (drum or synth) | `VoiceIn.begin`: mic take for the pattern being edited; `NO_MIC` if there is none |
| `voice.stop` | — | `VoiceIn.end`: taps → hits, hum → notes into that pattern; returns `{count, kind, letter, bars}` |
| `drums.setStepVol` | `track`, `v`, `i`, `value` 0.05–1.3 or null — **edit** | `Project.setStepMix` (vel); null = back to the hit type's level |
| `mixer.setSend` | `track`, `which` reverb\|delay, `value` 0–1 | `Mixer.setSend` |
| `fx.set` | `key` reverbSize\|reverbDecay\|reverbTone\|delayDivision\|delayFeedback\|delayTone, `value` | `Effects.set` (clamped there) |
| `pattern.randomize` | `track`, `v` 0–3 | `Randomize.drums` / `Randomize.notes` (randomize.js) → setPatternSteps / setNotes |
| `transport.setBpm` | `bpm` 40–220 | `Project.setBpm` |
| `transport.setClick` | `on` bool | clicks `#clickBtn` |
| `transport.setMode` | `mode` `pattern`\|`song` | `Project.setMode` |
| `transport.loopSection` | `section` id or null | `Sequencer.loopSection` |
| `mixer.setVolume` | `track`, `value` 0–1.5 | `Mixer.setVolume` |
| `mixer.setMute` / `mixer.setSolo` | `track`, `on` bool | `Mixer.setMuted/setSoloed` |
| `mixer.clearSolo` | — | `Mixer.clearSolo` |
| `pattern.select` | `track`, `v` 0–3 | `Project.setLive` + `App.select` (same as clicking A–D) |
| `drums.toggleStep` | `track` (drum), `v` 0–3, `i` 0…len−1 — **edit** | `Project.toggleStep` (locks respected) |
| `project.undo` / `project.redo` | — | `History.undo/redo` |
| `project.save` | — | clicks `#saveBtn` (its replace-warning dialogs show on the PC) |

Error codes: `BAD_JSON BAD_MESSAGE BAD_VERSION BAD_TYPE BAD_REQUEST_ID UNKNOWN_COMMAND
BAD_PAYLOAD TOO_LARGE NOT_CONNECTED HOST_OFFLINE NOT_HOST BAD_ROLE BAD_CLIENT BAD_TRACK
BAD_PATTERN BAD_STEP BAD_SECTION LOCKED BUSY NO_AUDIO REVISION_CONFLICT HOST_ERROR`
(+ client-side `DISCONNECTED TIMEOUT NETWORK`).

There is no generic "set this property" command, by design. A new command = a line
in `TV_COMMANDS` (tv-relay.js) + a handler in `COMMANDS` (studio-tv-link.js) + a test.

## Snapshot (`state.full.payload`)

`project{name}`, `stepsPerBar`, `patternNames`, `key`, `swing`, `kit`,
`transport{playing, bpm, mode, bar, beat, stepInBar, step, songBars, recording, recBars, …}`, `tracks[{id, kind, name, bars, live, edit, pending, sound, instrument?, lockLane,
patterns, filled[4]}]` — drum patterns as step levels 0–3, synth patterns as notes
`{s, m, l, vel}`, audio tracks have none (no audio is ever sent) —
`sections[{id, name, bars, cells, solo}]`, `songBars`, `mixer{master, channels[]}`,
`transport{playing, bpm, mode, metronome, loopSection, position}`, `selectedTrack`.
