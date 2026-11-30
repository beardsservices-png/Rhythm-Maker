// studio-tv-link.js — BHS StudioView, the PC side. Press "TV" in the top bar and
// this Studio tab becomes the host a TV screen controls: the song, the sequencer
// and the sound stay here; the TV gets snapshots and sends commands.
//
// Every command maps to the same Project / Transport / Mixer call the Studio's
// own buttons use, so locks, undo (History listens to Project) and autosave all
// apply exactly as if the edit was made here. Messages travel through the
// server relay (tv-relay.js); the contract is in BHS_STUDIOVIEW_PROTOCOL.md.

const TvLink = (() => {
  const V = 1;
  const $ = (id) => document.getElementById(id);
  const clientId = 'host-' + Math.random().toString(36).slice(2, 12);
  let es = null;
  let on = false;
  let revision = 0;
  let tvCount = 0;
  let fullTimer = null;
  let lastPos = '';

  // ── what the TV sees: a plain copy, never engine objects or audio ──
  function soundLabel(t) {
    if (t.kind === 'drum') {
      const s = t.sound || {};
      if (s.kit === 'lib') return s.role;
      const kit = DrumKits.KITS[s.kit];
      return (kit ? kit.label + ' · ' : '') + DrumKits.roleLabel(s.role);
    }
    if (t.kind === 'synth') { try { return Instruments.label(t.instrument); } catch (_) { return t.instrument; } }
    return 'Recording';
  }
  function stepLevel(v) { const i = Project.stepInfo(v); return i ? i.level : 0; }
  function trackDto(t) {
    const out = { id: t.id, kind: t.kind, name: t.name, bars: t.bars, live: t.live, edit: t.edit,
                  pending: t.pending, sound: soundLabel(t), lockLane: !!t.lockLane };
    if (t.kind === 'synth') out.instrument = t.instrument;
    if (t.patterns) {
      out.patterns = t.patterns.map(p => t.kind === 'drum'
        ? p.map(stepLevel)
        : p.map(n => ({ s: n.s, m: n.m, l: n.l, vel: n.vel == null ? 1 : n.vel })));
      out.filled = t.patterns.map(p => t.kind === 'drum' ? p.some(Boolean) : p.length > 0);
    }
    return out;
  }
  function mixerDto() {
    return { master: Mixer.getMasterVolume(),
             channels: Mixer.snapshot().map(c => ({ id: c.id, volume: c.volume, pan: c.pan, muted: c.muted, soloed: c.soloed, audible: c.audible })) };
  }
  function transportDto() {
    const s = Transport.getState();
    return { playing: s.playing, bpm: Project.bpm(), mode: Project.mode(), metronome: Sequencer.metronome(),
             loopSection: Sequencer.loopedSection(), position: $('pos') ? $('pos').textContent : '' };
  }
  function snapshot() {
    return {
      project: { name: ($('projName') && $('projName').value) || 'Untitled track' },
      stepsPerBar: Project.STEPS_PER_BAR, patternNames: Project.NAMES,
      key: Project.key(), swing: Project.swing(), kit: Project.kit(),
      tracks: Project.tracks().map(trackDto),
      sections: Project.sections().map(s => ({ id: s.id, name: s.name, bars: s.bars, cells: s.cells, solo: s.solo || [] })),
      songBars: Project.songBars(),
      mixer: mixerDto(),
      transport: transportDto(),
      selectedTrack: App.selected()
    };
  }

  // ── sending ──
  function post(msg) {
    if (!on) return Promise.resolve();
    return fetch(`/api/tv/send?role=host&client=${clientId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ v: V }, msg))
    }).then(r => { if (r.status === 409) stop('Another Studio tab took over the TV.'); }).catch(() => {});
  }
  function sendFull() { clearTimeout(fullTimer); fullTimer = null; post({ type: 'state.full', revision, payload: snapshot() }); }
  function queueFull() { if (on && !fullTimer) fullTimer = setTimeout(sendFull, 60); }
  function sendScope(scope, payload) { if (on) post({ type: 'state.update', revision, scope, payload }); }

  // ── commands: each one is a real Studio operation, checked first ──
  class CmdError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const isInt = (x) => Number.isInteger(x);
  function needTrack(p, kind) {
    const t = Project.track(String(p.track || ''));
    if (!t) throw new CmdError('BAD_TRACK', 'That track does not exist.');
    if (kind && t.kind !== kind) throw new CmdError('BAD_TRACK', `That track is not a ${kind} track.`);
    return t;
  }
  function needLetter(p) {
    if (!isInt(p.v) || p.v < 0 || p.v >= Project.COUNT) throw new CmdError('BAD_PATTERN', 'Pattern must be A, B, C or D (0–3).');
    return p.v;
  }
  function needBool(x, name) { if (typeof x !== 'boolean') throw new CmdError('BAD_PAYLOAD', `${name} must be true or false.`); return x; }
  function needNum(x, lo, hi, name) {
    if (typeof x !== 'number' || !isFinite(x) || x < lo || x > hi) throw new CmdError('BAD_PAYLOAD', `${name} must be a number from ${lo} to ${hi}.`);
    return x;
  }
  function mixerChannel(p) {
    const t = needTrack(p);
    if (!Mixer.get(t.id)) throw new CmdError('BAD_TRACK', 'That track has no mixer channel yet.');
    return t;
  }

  // Edits to the song must name the revision they were made against.
  const EDITS = new Set(['drums.toggleStep']);

  const COMMANDS = {
    'state.get': () => ({ state: snapshot() }),
    'transport.play': () => { if (!App.ensureAudio()) throw new CmdError('NO_AUDIO', 'This browser has no Web Audio.'); if (!Transport.isPlaying) Transport.play(); },
    'transport.stop': () => { if (Transport.isPlaying) Transport.stop(); },
    'transport.setBpm': (p) => { Project.setBpm(needNum(p.bpm, 40, 220, 'bpm')); return { bpm: Project.bpm() }; },
    'transport.setClick': (p) => { if (Sequencer.metronome() !== needBool(p.on, 'on')) $('clickBtn').click(); },
    'transport.setMode': (p) => {
      if (p.mode !== 'pattern' && p.mode !== 'song') throw new CmdError('BAD_PAYLOAD', 'mode must be pattern or song.');
      Project.setMode(p.mode);
    },
    'transport.loopSection': (p) => {
      if (p.section != null && !Project.section(String(p.section))) throw new CmdError('BAD_SECTION', 'That section does not exist.');
      Sequencer.loopSection(p.section == null ? null : String(p.section));
    },
    'mixer.setVolume': (p) => { const t = mixerChannel(p); Mixer.setVolume(t.id, needNum(p.value, 0, 1.5, 'value')); },
    'mixer.setMute': (p) => { const t = mixerChannel(p); Mixer.setMuted(t.id, needBool(p.on, 'on')); },
    'mixer.setSolo': (p) => { const t = mixerChannel(p); Mixer.setSoloed(t.id, needBool(p.on, 'on')); },
    'mixer.clearSolo': () => { Mixer.clearSolo(); },
    'pattern.select': (p) => {
      const t = needTrack(p);
      if (t.kind === 'audio') throw new CmdError('BAD_TRACK', 'A recording has no A–D patterns.');
      Project.setLive(t.id, needLetter(p));
      App.select(t.id);
    },
    'drums.toggleStep': (p) => {
      const t = needTrack(p, 'drum');
      const v = needLetter(p);
      const len = Project.pattern(t.id, v).length;
      if (!isInt(p.i) || p.i < 0 || p.i >= len) throw new CmdError('BAD_STEP', `Step must be 0–${len - 1}.`);
      if (Project.stepLocked(t.id, v, p.i)) throw new CmdError('LOCKED', 'That step is locked.');
      const now = Project.toggleStep(t.id, v, p.i);
      return { level: stepLevel(now) };
    },
    'project.undo': () => { History.undo(); },
    'project.redo': () => { History.redo(); },
    'project.save': () => { const b = $('saveBtn'); if (b.disabled) throw new CmdError('BUSY', 'A save is already running.'); b.click(); }
  };

  function run(msg) {
    const reply = { type: 'command.result', to: msg.from, requestId: msg.requestId };
    try {
      const fn = COMMANDS[msg.command];
      if (!fn) throw new CmdError('UNKNOWN_COMMAND', 'That command is not supported.');
      if (EDITS.has(msg.command) && msg.expectedRevision !== revision) {
        throw new CmdError('REVISION_CONFLICT', 'The song changed since this edit was prepared.');
      }
      const payload = fn(msg.payload || {}) || {};
      if (fullTimer) sendFull();              // the TV gets the new state before the answer
      Object.assign(reply, { ok: true, revision, payload });
    } catch (e) {
      Object.assign(reply, { ok: false, revision, error: { code: e.code || 'HOST_ERROR', message: e.code ? e.message : 'The Studio could not do that.' } });
      if (!e.code) console.error(e);
    }
    post(reply);
  }

  // ── connection ──
  function paint(text) {
    const b = $('tvBtn'); if (!b) return;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.textContent = on ? `TV on${tvCount ? ' · ' + tvCount : ''}` : 'TV';
    if (text) App.msg(text);
  }
  function start() {
    if (on) return;
    App.ensureAudio();                        // this click is the gesture that lets the TV start playback later
    on = true;
    es = new EventSource(`/api/tv/stream?role=host&client=${clientId}`);
    es.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.type === 'hello') { tvCount = m.tvClients || 0; sendFull(); paint(); }
      else if (m.type === 'tv.count') { tvCount = m.tvClients || 0; paint(); if (tvCount) sendFull(); }
      else if (m.type === 'command') run(m);
      else if (m.type === 'host.replaced') stop('Another Studio tab took over the TV.');
    };
    paint(`TV link on. On the TV open ${location.origin}/tv.html`);
  }
  function stop(why) {
    on = false; tvCount = 0;
    if (es) { es.close(); es = null; }
    clearTimeout(fullTimer); fullTimer = null;
    paint(why || 'TV link off.');
  }

  // ── keep the TV current ──
  Project.on((reason) => {
    if (reason !== 'live' && reason !== 'mode') revision++;
    queueFull();
  });
  App.on((kind) => { if (kind === 'select') queueFull(); });
  Mixer.onChange(() => sendScope('mixer', mixerDto()));
  Transport.onStateChange(() => sendScope('transport', transportDto()));
  Sequencer.onLoopSection(() => sendScope('transport', transportDto()));
  Transport.onVisualStep(() => {
    const pos = $('pos') ? $('pos').textContent : '';
    if (pos !== lastPos) { lastPos = pos; sendScope('transport', transportDto()); }
  });
  const clickBtn = $('clickBtn');
  if (clickBtn) clickBtn.addEventListener('click', () => setTimeout(() => sendScope('transport', transportDto()), 0));
  const nameIn = $('projName');
  if (nameIn) nameIn.addEventListener('change', queueFull);

  const btn = $('tvBtn');
  if (btn) btn.addEventListener('click', () => (on ? stop() : start()));

  return { start, stop, isOn: () => on, revision: () => revision, snapshot };
})();
