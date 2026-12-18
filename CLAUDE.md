# Rhythm Shop — notes for Claude

## Shared context (all Claude surfaces)
@../ai-context/profile.md
@../ai-context/areas/rhythm-shop.md

Pull the `ai-context` repo (github.com/beardsservices-png/ai-context) before
trusting these if it's been more than a day. If it isn't cloned as a sibling of
this repo, adjust the paths above. Ground rule: that repo is public — never put
customer names, family details, or financials in it.

## This repo

Static site + zero-framework Node server, deployed on Railway with a mounted
volume at `$DATA_DIR`. Two surfaces: **Practice Mode** (`public/practice.html`)
and **BHS Studio** (`public/studio.html`). See `README.md` for the file map.

- **No build step.** Plain HTML/CSS/JS in `public/`, `<script>` tags in source
  order, IIFE modules that hang one global each. Match that style. The one
  exception: `hand-piano.js` does a dynamic `import()` of MediaPipe from a CDN,
  lazily, only when that instrument is picked.
- **Practice Mode** is built to grow: `public/js/practice/note-utils.js` and
  `pitch-detector.js` are DOM-free and meant to be reused by the Studio/DAW
  later. Add an instrument = new module in `instruments/` + one line in
  `registry.js` + a `<script>` in `practice.html`.
- **Design tokens** live in `public/css/base.css` (dark ground, amber accent,
  Courier body, Georgia headings). Stay within them.
- **Flute fingering data** (`instruments/flute.js`) was lifted from a prototype
  and is NOT verified against a specific method book. It's a teaching aid only —
  the mic scores the sound, not the picture. Treat corrections as a data edit to
  `FINGERING_CHARTS`.
- **Studio model** (`public/js/engine/project-model.js`): tracks → four patterns
  (A–D) → sections whose `cells[trackId][bar]` hold a pattern index or OFF (-1),
  plus per-section `solo`. Every drum sound is its own track. One sequencer
  (`engine/sequencer.js`) plays it live AND renders the export — keep it that way
  so the download always matches what you hear. Add an instrument = a recipe in
  `engine/instruments.js`; a kit = an entry in `engine/drumkits.js`.
- **Drum step values:** `false` off, `true` normal (old projects), or a number —
  ones digit = level (1 soft, 2 normal, 3 accent), tens digit = roll (2/3/4).
  Always read them through `Project.stepInfo()`. Swing, key and per-track `pump`
  live on the project; undo snapshots exclude live letters and play mode.
- **Windows** (`studio-windows.js`, Oct 2026 — Brian: "pick and choose whichever
  modules I want open… resize it and change the entire dashboard layout"). Every
  panel is a `.win`: timeline, editor, mixer, reverb & delay, keyboard (`#dock`),
  Ask Claude. Windows menu = tick on/off + preset layouts + saved layouts
  (localStorage `bhs.studio.layout` / `bhs.studio.layouts`). 12-column grid,
  windows never overlap and fall upward (dashboard compaction); drag by the title
  bar, drop beside another to share a row, right edge = width, corner = width +
  height, − folds, × closes. Phones: full width, stacked. The old Edit/Mixer/FX
  tabs are gone — `App.showTab('mix')` now opens the Mixer window. A new panel =
  a `<section class="panel win" data-win=…>` with a `.panel-head` + a line in
  `WINS` and the presets. **There is no "one page" or retro-look rule** — Brian
  wants whatever works best.
- **Layout rule:** the keyboard dock starts pinned at the bottom (📌 unpins it into
  the grid). **A window is as tall as its contents by default** — every drum lane
  and every timeline row is visible; the *page* scrolls instead. Only a window he
  has dragged shorter scrolls inside (↕ fits it back). The song timeline scrolls
  sideways only. Brian hated hunting inside boxes; don't regress it.
- **Pads** (`studio-pads.js`, Oct 2026 — Brian loved Handspace's layout, minus the
  camera): one big tilted pad per drum track, in a window (on in Standard and Make
  a beat). Hit = `Keys.hitDrum(id, vel)`; velocity from distance to the pad's centre.
  Under each pad: sound select (any kit × role) and M. Kit box = `Project.setKit`.
  "Write hits" just clicks the dock's `#recNotes` (one switch). Glows from
  `Sequencer.onHit`. Handspace itself lives in the `vrlike` repo.
- **Computer keys** (`studio-keys.js`): default is the **home row** — A S D F / J K L ;
  play the 8 notes of `Project.key()` root→octave (C major if no key), or the first 8
  pads. "Keys: full piano" (localStorage `bhs.studio.keysLayout`) is the old Z–M/Q–U map.
- **Locks** (`project-model.js`): `n.lk` on a note, `t.lockRows` (pitches), `t.lockSteps[v]`
  (drum step indexes), `t.lockLane`. Enforced in the model — `setNotes`, `setPatternSteps`,
  `toggleStep`, `clearPattern`, `copyPattern`, `setStepMix`, `setNoteMix` keep locked things —
  so the editor, Clear, Copy, Write notes, MIDI and Claude all respect them. UI = 🔒 Lock mode
  in the drum machine / piano roll. **Editor re-render keeps each box's scroll** (`saveScroll`)
  and holds `root` min-height; do NOT `window.scrollTo` there (it broke the record test).
  808 slide toggles live in the `.rslide` row under the volume lane. Explanation paragraphs
  are hidden unless `body.tips` (ⓘ Tips, localStorage `bhs.studio.tips`).
- **Hearing less:** "Hear only this" on the editor (solo the selected track), ⟲ on a
  section = `Sequencer.loopSection(id)` (not saved with the song), and top-bar chips
  that name whatever is muted / soloed / looping with the button that undoes it.
- **Timeline** (`studio-arrange.js`) is drawn from `Project.runs()` — the blocks
  are just runs of equal cells, and edits go through `Project.setCells()` (which
  grows the song). Clicking a block selects that track AND that pattern letter.
  **A block remembers its part** (Dec 2026, Brian: "only the beginning ever plays"): by default a pattern follows
  the section's bar count, but a block moved, copied, duplicated, stretched or trimmed on the timeline stores the
  pattern (or clip) bar each of its bars plays in `section.from[trackId][barIn]` (setCells edits carry `p`; an edit
  without `p` goes back to following the section; `Project.phaseAt`). So trimming the LEFT edge keeps the END and
  it stays that part wherever it goes; the label reads "A · 3–4". `songStateAt` uses it, so playback, export and the
  TV's hidden Studio all hear it. On the TV (`tv-app.js`): the snapshot carries `from`, cells show the part ("A·2"),
  hold-LT moves and L1/R1 copy-paste carry it (`runAt` parts, `partOf`), and a block's △ menu has *Cut the first bar
  (keep the end)* (the controller's way to trim from the left); `arrange.setCells` takes `p` (whole number).
  **Follow** (⇥ button, `bhs.studio.follow`) is off by default: the play line moves, the view stays where he put it.
  Tests: `tests/timeline-part.test.js`.
- **What's sounding:** the sequencer calls `onHit(trackId)` on every hit; the
  timeline LED, the drum-lane names and the pads light from `Sequencer.onHit`.
- **Recorded instruments** (`engine/samples.js`, files in `public/samples/`, map in
  the GENERATED `sample-manifest.js`): presets with `sampled: true` in
  `instruments.js` and kits with `recorded: true` in `drumkits.js`. Lazy-loaded;
  until a file arrives the synth `fallback` plays. Export awaits
  `Samples.preloadFor()`. To change the set, edit and run `tools/build-samples.js`
  (pitch-checks every file; some libraries name octaves differently) and bump the
  cache name in `sw.js` (samples are cache-first). Credits/licences are in the
  manifest and the manual — the Rhodes and upright bass are BY-NC samples (music
  made with them is free); swap them if the app is ever sold.
- **General MIDI + sound library** (Nov 2026, `tools/build-samples.js`): ~110 `gm-*` instruments
  from FluidR3_GM (CC BY 3.0; names trusted, no pitch check — it fakes octave errors on organs),
  registered from `SAMPLE_MANIFEST.gm` (label/group/fallback). The **library** (Sonic Pi, CC0) is
  `samples/lib/<id>.mp3`, played on a drum lane as `sound = {kit:'lib', role:<id>}` via
  `Samples.libShot`; loops carry `beats` and are rate-stretched to `Project.bpm()`. `setKit` skips
  lib lanes. + Add instrument is two-level (group ▸ sound). Samples total ~50 MB, lazy-loaded.
- **808 hit + drum kit instrument (2 Dec 2026, Brian: see the 808 and the drums together):** every kit has an `808`
  role (`DrumKits.ROLES`, voice `hit808` = the Synth808 voice at A1, held ~0.55 s), so an 808 can be a drum lane beside
  the kick. The melodic 808 instrument is untouched. One instrument `drumkit` (group *Drum kits*) plays the SONG's kit
  from the piano roll, one named row per drum (`Instruments.rowLabel/rowRole`, rows 36-51, kick bottom, 808 top).
- **🎲 Random patterns (`engine/randomize.js`, 2 Dec 2026):** `Randomize.drums(role, bars)` = step codes from per-drum
  odds for each sixteenth (kick near the beat, snare/clap always on 2 and 4, hats on the eighths with the odd roll), later
  bars repeat bar 1 with a change or two, the last bar of a 2/4-bar pattern gets a small fill. `Randomize.notes(track, key)`
  = a drum-kit beat, a bass line (808 may slide), held chords (pads/strings) or a one-bar tune repeated with changes, all in
  the song's key (C minor if none). Pure: callers write with setPatternSteps / setNotes (locks kept, Undo works). Buttons:
  🎲 on each drum row + 🎲 Random beat (drum machine), 🎲 Random (piano roll); TV `pattern.randomize`.
- **Per-hit / per-note mix:** a drum step may be `{c, v, p}` (code, volume, pan) —
  set via `Project.setStepMix`, notes carry `vel`/`pan` via `Project.setNoteMix`.
  The sequencer puts a StereoPanner per hit only when pan ≠ 0.
- **Character** (`engine/character.js`): `track.character = {id, amount}`; the mixer
  strip inserts the chain between duck and fader, export builds the same chain.
  Amount 0 must stay transparent.
- **Tune** (`engine/tune.js`, glue in `studio-voice.js`): `track.tune` on audio
  tracks; the tuned copy lives in memory only (`Project.playbackAudio`), rebuilt
  from the untouched original when tune/key/audio change.
- **Keep in time** (Dec 2026, `engine/stretch.js` + `stretch-worker.js`, glue in `studio-voice.js`): an audio track with
  `t.bpm` (the tempo its clip was made at; the editor's *Keep in time* box) plays a copy stretched to the song's tempo,
  pitch kept, so a loop still covers its bars at any BPM (`Project.setClipTempo`, `clipStretch`; `playbackAudio` only
  returns a copy of the right length). WSOLA, 1024-sample slices, attacks pinned to their new time (tests: every click on
  the beat, 0 ms, at 100-200 BPM). Runs on a Worker: on the TV a stretch takes seconds and must not hold up the music.
  Export waits for the copies (`__bhsTune.pending`). No `t.bpm` = plays as before. Tests: `tests/clip-tempo.test.js`.
- **Big songs on the TV** (Dec 2026; an 18-track song went late/skipped on the Hisense): inside the TV app
  (`tvhost-frames.js` sets `BHS_LIGHT` and `BHS_TVHOST`) Characters keep their EQ but skip compressor + saturation, the
  live reverb tail is capped at 0.8 s and the 808 saturator oversamples 2x (exports and other devices keep the full
  sound; `BHS_LIGHT = 'all'` forces it offline too, for measuring); the hidden Studio's editor and timeline are never
  redrawn (they cost seconds per change on the TV). Everywhere: a muted or soloed-out track is unplugged from the graph
  after its fade (`mixer.js` park/wire), so muting really lightens the load. The TV report carries `light`.
- **Tour** (`studio-tour.js`): steps point at real elements by selector and advance
  on Project/App/Transport events — if you rename an id or class it uses, update it.
- **Mastering** (`engine/master.js`): styles clean / deep (default) / loud, then a
  lookahead limiter to −1 dBFS. Export has a "Hear it first" preview.
- **The manual** `public/manual.html` is the whole Rhythm Shop's book (Dec 2026, Brian: "the full Rhythm Shop manual"):
  parts Welcome · Studio (the old Studio manual; its anchors kept, so the Studio's ? links still land) · Practice Mode ·
  Flute Hero (all of it: ONE manual, Brian: "Do not make them separate. I am the only one using the app"; its anchors are
  `fh-…`, `flute-hero-manual.html` just redirects `#x` → `manual.html#fh-x`) · Guitar lessons · the TV (StudioView + More) · Help ·
  Appendices, glossary, index. Chapter numbers, contents and index are built by the page's script (add an `h2 id` and it's
  numbered; add index terms to `IDX`). Pictures: `data-shot="x"` = `manual/x.png` (Studio, `tools/make-manual.js`, server
  on 5199), `flute/x` (`tools/make-flute-manual.js`), `shop/x` (`tools/make-shop-manual.js`, which also prints
  `rhythm-shop-manual.pdf` with page numbers; run it last). Home page card + `/manual`. Tests: `tests/manual.test.js`.
- **Password** (`server.js`, Nov 2026 — Brian: copyrighted songs for his own practice, in his library,
  on every device). `APP_PASSWORD` set = every page, `/api/*`, sample and script needs the `rs_auth`
  cookie (an HMAC of the password, a year, HttpOnly); unset = open as before. Open without it: `/health`,
  `/login.html`, `/api/login|logout|auth-status`, `/css/base.css`, the manifest, `sw.js`, `pwa.js`, `/icons/`.
  Pages redirect to `/login.html?next=`; API answers 401. No lockout, one second's wait on a wrong guess.
  Changing the password signs every device out. A new route is behind the password automatically.
  **Claude sessions** send the password as an `X-Studio-Key` header instead of signing in (Dec 2026,
  same as Draft Studio): saved on the cloud environment as a network secret for this host, so a session
  can read and save his library with curl. A wrong key waits a second.
  `sw.js` never caches a response that was redirected (the sign-in page under a page's name).
- **Open a song file** (`engine/song-file.js`, start screen): MusicXML (.musicxml/.xml/.mxl, unzipped with
  `DecompressionStream`) or MIDI (.mid) -> a template spec -> `Templates.fromSpec()` -> saved to the library
  under the song's name (never over an existing one). One track per part, one per drum sound; 4-bar
  patterns, repeats reuse a pattern, more than four spill to "Name 2"; a short first bar is a pickup.
  Sound from the MIDI program (GM table) or the part name; SATB scores get choir / organ / cello. Sixteenth
  grid, repeats not expanded, chord symbols ignored. A PDF is refused with an explanation (OMR is the
  `song-to-studio` skill's job in ai-context). **Copyrighted songs go through this, never into
  `templates.js`** (this repo is public). Tests: `tests/song-file.test.js` (also covers the password).
- **StudioView** (Nov 2026 — Brian: run the whole Studio from the couch with just the DualShock, sound
  from the laptop): `public/tv.html` + `js/tv/*` is the TV screen, `js/studio-tv-link.js` makes a Studio
  tab the host (TV button), `tv-relay.js` relays commands. Docs in `docs/studioview/` (setup, protocol,
  status). The TV gets it through the **Android TV app** in `tv-app/` (WebView on the live `tv.html`; built
  with `tv-app/build.sh`, no Gradle), served with its laptop installer from `public/apps/` (open without the
  password). Keep the page and the app in step: the v1 app hands presses over with `TvInput.press()`, v2 with `TvInput.key(name, down)` + `TvInput.axes(...)` (holds, right stick, L3/R3). **Controller layout (1 Dec 2026, Brian's):** right stick fast, LT/RT tap jump, LT hold drag, RT hold record (mic), L1/R1 copy/paste, □ insert 4 bars, L3/R3 mute/solo; the table is in `docs/studioview/BHS_STUDIOVIEW_SETUP.md`. Focus moves by Android's FocusFinder rule (`nextFrom` in tv-app.js). **Buttons are remappable (2 Dec):** every press goes through `ctlTranslate` (per-screen jobs, `CTL_DEFAULT` + the TV's localStorage); write help text with `{job}` tokens through `helpText` so it names the real button. Each screen has a colour (`--wc`); amber stays the focus colour.
  **Sound from the TV** (30 Nov, Brian's ask): inside the app the TV runs its own Studio in a hidden frame
  (`studio.html?tvhost=1`, messages handed over in the page, no relay); Songs → "The PC" goes back to the
  laptop. The hidden Studio swaps `requestAnimationFrame` for a 50 ms timer (`js/tvhost-frames.js`, loaded first in
  `studio.html`): its display loops asked for frames 60x a second even when stopped, and each frame made the TV
  re-send every canvas on its screens (notes went late with six screens open). Keep loops in the hidden Studio
  off real animation frames; the transport/sequencer timer stand-ins stay too. The TV reports late notes to `/api/tv/report` (Railway log
  `[tv-report]`). **▦ Windows**: show/hide screens, presets, saved layouts, move & resize by controller,
  stored in the TV's localStorage. Check every TV screen at 960×540 @2x (what the Hisense reports).
  Tests: `tests/tv.test.js`, `tv-app/check/run.sh`.
- **More on the TV** (12 Dec 2026, Brian picked these from a brainstorm of TV / controller tools): a **More ▸** button on
  StudioView's tab row opens `tv-more.html` with four pages, all driven by the DualShock through `js/tv/tv-input.js`
  (shared helpers `js/tv/tv-more-ui.js`, `css/tv-more.css`): the Minecraft build planner in TV build mode (`mc/index.html`,
  a COPY of `vrlike/tools/mc-builder/index.html` - edit it there and copy it here), note block songs (`tv-noteblocks.html`),
  a rhythm game on the Studio's own engine (`tv-rhythm.html`) and hands from the phone's camera (`tv-hands.html` on the TV,
  `hands-cam.html` on the phone). Server side in `tv-more.js` (`/api/kv` saved data, `/api/hands/:code` relay). Manual:
  `docs/tv-more.md`. **Flute Hero** (14 Dec 2026, a fifth tile): `tv-flute.html` + the phone ear `flute-mic.html` (relay
  `/api/ear/:code`) + `js/tv/flute-chart.js` (pure; tests `tests/flute-hero.test.js`); *Tune to my flute* learns each note's
  sharp/flat (max 45 cents), the mic's clarity (min 0.65) and the room's noise. **On a phone** (15 Dec, Brian: "I can't do it on my phone") the same page
  turns into a phone version (`html.phone`: a small touch screen or a window under 760 px, never inside the TV app): its own mic
  (`startLocalMic`, started inside the tap on a song), one column, a tall game layout (top band + full-width lanes), tap to pause,
  a card on the home page. Notes are bars as long as they're held; slowed down, each note keeps its 100% length (`n.d`
  uses the full-speed step; the guide tune's `n.l` is shortened during play and restored in `restoreMix`). A `?` beside
  every setting (`HELP` / `CH_HELP`, each `sec` = anchor `fh-<sec>` in `manual.html`). `opts.lib` (*My library songs*) starts `hide`: the library
  list (`/api/projects`) is not even fetched, so songs kept for his own practice never show in a demo. **Manual:** part four of `manual.html`; pictures from
  `tools/make-flute-manual.js`, then `tools/make-shop-manual.js` for the PDF (tests check every link and anchor). Its songbook `js/tv/flute-songs.js` is PUBLIC DOMAIN ONLY
  (this repo is public); every bar is checked by the test. MediaPipe is pinned to 0.10.21: 0.10.22 was never released (404), which had also broken Practice
  Mode's "watch my hands".
- **Guitar lessons** (15 Dec 2026, `public/guitar.html`, a beginner course pitched at ages 10-13, self-paced on a phone): Levels 0-1 in
  `js/guitar/lessons.js` (pure data), the ear in `js/guitar/guitar-core.js` (McLeod on a 4x slowed copy so the low E fits),
  songbook tunes moved into first position, Flute Hero's judge. Progress in `/api/kv` key `guitar-progress` (numbers only,
  never sound). Rule checked by `tests/guitar.test.js`: no step asks for a note before a lesson teaches it. TV mode
  `guitar.html?tv=1` (More tile; phone ear `flute-mic.html?inst=guitar` via `/api/ear`, coach panel, family band). Levels 2-3 =
  chords: `GuitarCore.createChromaEar` (12 note names from an FFT), chord shapes + hints, strum detector, chord-song judge. Manual + next
  steps: `docs/guitar-lessons.md`.
- **Retired:** Freeplay, Round Robin, and the old Studio page (scenes, per-slot
  looper, sample timeline). `audio-engine.js` is gone. Old saved projects still
  load — `Project.restore()` converts them.

## Verify changes

```
npm install && node server.js          # then open the three pages
node tests/studio.test.js               # needs: npm install --no-save playwright
node tools/make-manual.js               # re-shoot the manual's screenshots
```

Practice Mode's live mic path can't be automated (Chrome fake-audio doesn't flow
through Web Audio) — check it by ear with a real instrument or a whistle.
