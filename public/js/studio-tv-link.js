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
  // "Sound on this TV": the TV page (tv.html) runs this Studio hidden in a frame
  // (studio.html?tvhost=1), so the song and the sound live on the TV itself. Then
  // messages go straight to the TV page in the same window — no relay, no PC.
  const LOCAL = (() => {
    try { return window.parent !== window && /[?&]tvhost=1(&|$)/.test(location.search) && !!window.parent.TvClient; }
    catch (_) { return false; }
  })();
  let es = null;
  let on = false;
  let revision = 0;
  let tvCount = 0;
  let fullTimer = null;
  let lastPos = '';
  let lastVis = null;                       // the last step you heard: where the song really is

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
    if (t.kind === 'synth') {
      out.instrument = t.instrument;
      out.slide = Instruments.hasSlide(t.instrument);                // the 808 can glide into a note
      if (Instruments.isKit(t.instrument)) {                        // a drum kit: every row is a named drum
        const [lo, hi] = Instruments.range(t.instrument);
        out.rows = { lo: lo, names: Array.from({ length: hi - lo + 1 }, (_, i) => Instruments.rowLabel(t.instrument, lo + i)) };
      }
    }
    if (t.patterns) {
      out.patterns = t.patterns.map(p => t.kind === 'drum'
        ? p.map(x => Project.codeOf(x))           // 0 off · 1 soft · 2 hit · 3 accent · tens digit = roll
        : p.map(n => { const o = { s: n.s, m: n.m, l: n.l, vel: n.vel == null ? 1 : n.vel }; if (n.sl) o.sl = true; if (n.pan) o.pan = n.pan; return o; }));
      if (t.kind === 'drum') out.vols = t.patterns.map(p => p.map(x => (x && typeof x === 'object' && x.v != null) ? x.v : null));   // a hit's own volume
      out.filled = t.patterns.map(p => t.kind === 'drum' ? p.some(Boolean) : p.length > 0);
    }
    return out;
  }
  function mixerDto() {
    return { master: Math.round(Mixer.getMasterVolume() * 100) / 100,
             channels: Mixer.snapshot().map(c => ({ id: c.id, volume: c.volume, pan: c.pan, muted: c.muted, soloed: c.soloed, audible: c.audible,
                                                    reverb: c.reverb || 0, delay: c.delay || 0 })),
             fx: typeof Effects !== 'undefined' ? Effects.getParams() : null,
             divisions: typeof Effects !== 'undefined' ? Effects.DIVISIONS : [] };
  }
  function transportDto() {
    const s = Transport.getState();
    const v = s.playing && lastVis ? lastVis : null;
    // bar / beat / stepInBar: where the song is now. In Play song the bar wraps at the end of the song;
    // in Loop parts it keeps counting (each track loops its own pattern), the TV shows it within the loop.
    return { playing: s.playing, bpm: Project.bpm(), mode: Project.mode(), metronome: Sequencer.metronome(),
             loopSection: Sequencer.loopedSection(), position: $('pos') ? $('pos').textContent : '',
             bar: v ? v.bar : 0, beat: v ? v.beat : 0, stepInBar: v ? v.stepInBar : 0, step: v ? v.step : 0,
             songBars: Project.songBars(), recording: SongRec.isOn(), recBars: SongRec.bars() };
  }

  // ── record the song from what you play (Brian, 1 Dec 2026). Loop parts plays and every bar that goes by is
  // written into the timeline: each track's letter, or nothing while it's muted — "whenever an instrument is
  // muted the timeline should delete the section until it is unmuted or recording ends". ──
  const SongRec = (() => {
    let on = false, off = null, bars = 0;
    function writeBar(bar) {
      const snap = Mixer.snapshot();
      const heard = (id) => { const c = snap.find(x => x.id === id); return !c || c.audible !== false; };
      const edits = Project.tracks().map(t => ({ track: t.id, bar: bar,
        v: t.kind === 'audio' || !heard(t.id) ? -1 : (t.pending != null ? t.pending : t.live) }));
      // Written just after the scheduler, never inside it: redrawing mid-schedule could make a note late.
      setTimeout(() => { Project.setCells(edits); bars = Math.max(bars, bar + 1); }, 0);
    }
    function start() {
      if (on) return;
      if (Transport.isPlaying) Transport.stop();
      while (Project.sections().length > 1) Project.removeSection(Project.sections().length - 1);
      const sec = Project.sections()[0];
      Project.renameSection(sec.id, 'Take');
      Project.setSectionBars(sec.id, 1);
      Project.setCells(Project.tracks().map(t => ({ track: t.id, bar: 0, v: -1 })));
      Project.setMode('pattern');
      on = true; bars = 0;
      off = Transport.onStep((ev) => { if (on && ev.stepInBar === 0) writeBar(ev.bar); });
      Transport.play();
    }
    function stop() {
      if (!on) return;
      on = false;
      if (off) { off(); off = null; }
      if (Transport.isPlaying) Transport.stop();
    }
    Transport.onStateChange((st) => { if (on && !st.playing) stop(); });
    return { start, stop, isOn: () => on, bars: () => bars };
  })();
  function snapshot() {
    return {
      project: { name: ($('projName') && $('projName').value) || 'Untitled track', named: !!($('projName') && $('projName').value.trim()) },
      stepsPerBar: Project.STEPS_PER_BAR, patternNames: Project.NAMES,
      key: Project.key(), swing: Project.swing(), kit: Project.kit(),
      tracks: Project.tracks().map(trackDto),
      sections: Project.sections().map(s => ({ id: s.id, name: s.name, bars: s.bars, cells: s.cells, solo: s.solo || [], from: s.from || null })),
      songBars: Project.songBars(),
      mixer: mixerDto(),
      transport: transportDto(),
      selectedTrack: App.selected(),
      startOpen: typeof StartScreen !== 'undefined' && StartScreen.isOpen()
    };
  }

  // ── sending ──
  function post(msg) {
    if (!on) return Promise.resolve();
    if (LOCAL) {
      // Same JSON the relay would carry, handed over on the next turn (never re-entrant).
      const body = JSON.stringify(Object.assign({ v: V }, msg));
      setTimeout(() => { try { window.parent.TvClient.fromHost(body); } catch (e) { console.error(e); } }, 0);
      return Promise.resolve();
    }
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
  const EDITS = new Set(['drums.toggleStep', 'drums.setStep', 'notes.set', 'arrange.setCells', 'section.setTrack',
                         'section.remove', 'pattern.clear', 'pattern.copy', 'track.remove']);
  const OFF = -1;
  const STEP_CODES = new Set([0, 1, 2, 3, 21, 22, 23, 31, 32, 33, 41, 42, 43]);
  function needStr(x, name, max) {
    if (typeof x !== 'string' || !x.trim() || x.length > (max || 60)) throw new CmdError('BAD_PAYLOAD', `${name} is missing or too long.`);
    return x.trim();
  }
  function needSection(p) {
    const sec = Project.section(String(p.section || ''));
    if (!sec) throw new CmdError('BAD_SECTION', 'That section does not exist.');
    return sec;
  }
  function needIndex(p) {
    if (!isInt(p.index) || p.index < 0 || p.index >= Project.sections().length) throw new CmdError('BAD_SECTION', 'That section does not exist.');
    return p.index;
  }
  function needCell(v) {
    if (!isInt(v) || v < OFF || v >= Project.COUNT) throw new CmdError('BAD_PATTERN', 'A bar plays A–D (0–3) or nothing (-1).');
    return v;
  }
  function needPatterned(p, kind) {
    const t = needTrack(p, kind);
    if (t.kind === 'audio') throw new CmdError('BAD_TRACK', 'A recording has no A–D patterns.');
    return t;
  }
  function uniqueName(base) {
    const names = new Set(Project.tracks().map(t => t.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(base + ' ' + i)) return base + ' ' + i;
  }
  // Short previews so a choice made on the TV is heard straight away from the PC.
  function hitPreview(t) {
    const ac = App.ensureAudio(); if (!ac || !t || t.kind !== 'drum') return;
    try { DrumKits.hit(ac, Mixer.input(t.id), t.sound, ac.currentTime + 0.02, 0.9); } catch (_) {}
  }
  function notePreview(t, midi) {
    const ac = App.ensureAudio(); if (!ac || !t || t.kind !== 'synth') return;
    try {
      const h = Instruments.noteOn(ac, Sequencer.liveInput(t.id), t.instrument, midi, 0.8, ac.currentTime + 0.02, t.params);
      if (h) h.release(ac.currentTime + 0.35);
    } catch (_) {}
  }
  function libLoaded(role) {
    return typeof Samples !== 'undefined' && Samples.loadLib ? Samples.loadLib(role).catch(() => {}) : Promise.resolve();
  }
  function hasLib(id) { return typeof Samples !== 'undefined' && !!Samples.library()[id]; }
  function openedFromTv() {
    if (typeof StartScreen !== 'undefined' && StartScreen.isOpen()) StartScreen.hide();
    if (typeof History !== 'undefined' && History.resume) History.resume();
    const first = Project.tracks()[0];
    if (first) App.select(first.id);
    queueFull();
  }

  const COMMANDS = {
    'state.get': () => ({ state: snapshot() }),
    'catalog.get': () => ({
      templates: Templates.list().map(t => ({ id: t.id, label: t.label, blurb: t.blurb || '' }))
        .concat([{ id: 'demo', label: 'BHS demo', blurb: '90 BPM · the beat the Studio ships with' }]),
      instruments: Instruments.list(),
      kits: DrumKits.kits(),
      roles: DrumKits.ROLES.map(r => ({ id: r.id, label: r.label })),
      library: DrumKits.library()
    }),

    // ── songs ──
    'project.list': async () => {
      const r = await fetch('/api/projects');
      const j = await r.json();
      return { names: (j.names || []).slice().sort((a, b) => a.localeCompare(b)), current: ($('projName') && $('projName').value) || '' };
    },
    'project.open': async (p) => {
      const name = needStr(p.name, 'name', 120);
      if (Transport.isPlaying) Transport.stop();
      await window.__bhsLoad(name);
      if ($('projName').value !== name) throw new CmdError('NOT_FOUND', `Could not open "${name}".`);
      openedFromTv();
      return { name };
    },
    'project.template': async (p) => {
      const id = needStr(p.id, 'id', 40);
      if (id !== 'demo' && !Templates.list().some(t => t.id === id)) throw new CmdError('BAD_TEMPLATE', 'That template does not exist.');
      await StartScreen.choose(id);
      openedFromTv();
    },
    'project.continue': async () => {
      await StartScreen.cont();
      openedFromTv();
    },
    'project.save': async (p) => {
      const name = typeof p.name === 'string' ? p.name.trim().slice(0, 80) : (($('projName') && $('projName').value) || '').trim();
      if (!name) throw new CmdError('NEED_NAME', 'Give the song a name first.');
      if ($('saveBtn').disabled) throw new CmdError('BUSY', 'A save is already running.');
      let saved;
      try { saved = await window.__bhsSave({ name, replace: p.replace === true }); }
      catch (e) { throw new CmdError('SAVE_FAILED', 'Could not save: ' + e.message); }
      if (saved === false || saved == null) throw new CmdError('NAME_TAKEN', `"${name}" is already saved.`);
      queueFull();
      return { name: saved };
    },
    'project.setKit': (p) => {
      if (!DrumKits.KITS[p.kit]) throw new CmdError('BAD_PAYLOAD', 'That kit does not exist.');
      Project.setKit(p.kit);
      hitPreview(Project.tracks().find(t => t.kind === 'drum' && t.sound.kit !== 'lib'));
    },
    'project.setSwing': (p) => { Project.setSwing(needNum(p.value, 0, 0.6, 'value')); },

    // ── transport ──
    'transport.play': () => { if (!App.ensureAudio()) throw new CmdError('NO_AUDIO', 'This browser has no Web Audio.'); if (!Transport.isPlaying) Transport.play(); },
    'transport.stop': () => { if (Transport.isPlaying) Transport.stop(); },
    // Play / stop decided here, from what is really happening — the TV's picture can be a
    // moment behind, and two quick presses must still mean "play, then stop".
    'transport.toggle': () => {
      if (Transport.isPlaying) { Transport.stop(); return { playing: false }; }
      if (!App.ensureAudio()) throw new CmdError('NO_AUDIO', 'This browser has no Web Audio.');
      Transport.play(); return { playing: true };
    },
    'transport.setBpm': (p) => { Project.setBpm(needNum(p.bpm, 40, 220, 'bpm')); return { bpm: Project.bpm() }; },
    'transport.setClick': (p) => { if (Sequencer.metronome() !== needBool(p.on, 'on')) $('clickBtn').click(); },
    'transport.setMode': (p) => {
      if (p.mode !== 'pattern' && p.mode !== 'song') throw new CmdError('BAD_PAYLOAD', 'mode must be pattern or song.');
      Project.setMode(p.mode);
    },
    'song.record': (p) => {
      if (needBool(p.on, 'on')) {
        if (!App.ensureAudio()) throw new CmdError('NO_AUDIO', 'This browser has no Web Audio.');
        SongRec.start();
      } else SongRec.stop();
      sendScope('transport', transportDto());
      return { recording: SongRec.isOn(), bars: SongRec.bars() };
    },
    'transport.loopSection': (p) => {
      if (p.section != null && !Project.section(String(p.section))) throw new CmdError('BAD_SECTION', 'That section does not exist.');
      Sequencer.loopSection(p.section == null ? null : String(p.section));
    },

    // ── mixer ──
    'mixer.setVolume': (p) => { const t = mixerChannel(p); Mixer.setVolume(t.id, needNum(p.value, 0, 1.5, 'value')); },
    'mixer.setPan': (p) => { const t = mixerChannel(p); Mixer.setPan(t.id, needNum(p.value, -1, 1, 'value')); },
    'mixer.setMaster': (p) => { Mixer.setMasterVolume(needNum(p.value, 0, 1.5, 'value')); setTimeout(() => sendScope('mixer', mixerDto()), 90); },   // the gain glides for ~50 ms
    'mixer.setMute': (p) => { const t = mixerChannel(p); Mixer.setMuted(t.id, needBool(p.on, 'on')); },
    'mixer.setSolo': (p) => { const t = mixerChannel(p); Mixer.setSoloed(t.id, needBool(p.on, 'on')); },
    'mixer.clearSolo': () => { Mixer.clearSolo(); },
    'mixer.setSend': (p) => {
      const t = mixerChannel(p);
      if (p.which !== 'reverb' && p.which !== 'delay') throw new CmdError('BAD_PAYLOAD', 'which is reverb or delay.');
      Mixer.setSend(t.id, p.which, needNum(p.value, 0, 1, 'value'));
    },
    // The shared reverb and delay (the Studio's "Reverb & delay" window).
    'fx.set': (p) => {
      const keys = ['reverbSize', 'reverbDecay', 'reverbTone', 'delayDivision', 'delayFeedback', 'delayTone'];
      if (keys.indexOf(p.key) < 0) throw new CmdError('BAD_PAYLOAD', 'Unknown effect setting.');
      if (typeof p.value !== 'number' || !isFinite(p.value)) throw new CmdError('BAD_PAYLOAD', 'value must be a number.');
      Effects.set(p.key, p.value);
      if (p.key === 'delayDivision') Effects.syncDelayToTempo();
      window.dispatchEvent(new CustomEvent('bhs:apply-fx', { detail: { fx: Effects.serialize() } }));   // the PC's panel shows it too
      setTimeout(() => sendScope('mixer', mixerDto()), 30);
    },

    // ── tracks ──
    'track.add': async (p) => {
      let t;
      if (p.kind === 'synth') {
        if (!Instruments.list().some(x => x.id === p.instrument)) throw new CmdError('BAD_PAYLOAD', 'That instrument does not exist.');
        const inst = Instruments.get(p.instrument);
        t = Project.addTrack({ kind: 'synth', name: uniqueName(inst.label), instrument: p.instrument, bars: inst.group === 'Bass' ? 1 : 2 });
      } else if (p.kind === 'drum') {
        if (!DrumKits.ROLES.some(r => r.id === p.role)) throw new CmdError('BAD_PAYLOAD', 'That drum does not exist.');
        t = Project.addTrack({ kind: 'drum', name: uniqueName(DrumKits.roleLabel(p.role)), sound: { kit: Project.kit(), role: p.role } });
      } else if (p.kind === 'lib') {
        if (!hasLib(p.id)) throw new CmdError('BAD_PAYLOAD', 'That sound does not exist.');
        const info = Samples.library()[p.id];
        t = Project.addTrack({ kind: 'drum', name: uniqueName(info.label || p.id), sound: { kit: 'lib', role: p.id } });
        await libLoaded(p.id);
      } else throw new CmdError('BAD_PAYLOAD', 'kind must be synth, drum or lib.');
      App.select(t.id);
      if (t.kind === 'drum') hitPreview(t); else notePreview(t, 60);
      return { track: t.id };
    },
    'track.remove': (p) => {
      const t = needTrack(p);
      if (Project.tracks().length <= 1) throw new CmdError('LAST_TRACK', 'A song needs at least one track.');
      Project.removeTrack(t.id);
    },
    'track.move': (p) => {
      const t = needTrack(p);
      if (p.dir !== -1 && p.dir !== 1) throw new CmdError('BAD_PAYLOAD', 'dir must be -1 or 1.');
      Project.moveTrack(t.id, p.dir);
    },
    'track.setInstrument': (p) => {
      const t = needTrack(p, 'synth');
      if (!Instruments.list().some(x => x.id === p.instrument)) throw new CmdError('BAD_PAYLOAD', 'That instrument does not exist.');
      Project.setInstrument(t.id, p.instrument);
      notePreview(Project.track(t.id), 60);
    },
    'track.setDrumSound': async (p) => {
      const t = needTrack(p, 'drum');
      if (p.kit === 'lib') {
        if (!hasLib(p.role)) throw new CmdError('BAD_PAYLOAD', 'That sound does not exist.');
        await libLoaded(p.role);
      } else if (!DrumKits.KITS[p.kit] || !DrumKits.ROLES.some(r => r.id === p.role)) throw new CmdError('BAD_PAYLOAD', 'That drum sound does not exist.');
      Project.setSound(t.id, { kit: p.kit, role: p.role });
      hitPreview(Project.track(t.id));
    },
    'track.setBars': (p) => {
      const t = needPatterned(p);
      if ([1, 2, 4].indexOf(p.bars) < 0) throw new CmdError('BAD_PAYLOAD', 'A pattern is 1, 2 or 4 bars.');
      Project.setTrackBars(t.id, p.bars);
    },
    'track.preview': (p) => {
      const t = needTrack(p);
      if (t.kind === 'synth') notePreview(t, isInt(p.m) ? Math.max(0, Math.min(127, p.m)) : 60); else hitPreview(t);
    },

    // ── patterns ──
    'pattern.select': (p) => {
      const t = needPatterned(p);
      Project.setLive(t.id, needLetter(p));
      App.select(t.id);
    },
    'pattern.edit': (p) => { const t = needPatterned(p); Project.setEdit(t.id, needLetter(p)); App.select(t.id); },
    'pattern.clear': (p) => { const t = needPatterned(p); Project.clearPattern(t.id, needLetter(p)); },
    // A copied pattern (from any track of the same kind) into one letter. Sets the pattern length to the copy's.
    'pattern.paste': (p) => {
      const t = needPatterned(p);
      const v = needLetter(p);
      if ([1, 2, 4].indexOf(p.bars) < 0) throw new CmdError('BAD_PAYLOAD', 'A pattern is 1, 2 or 4 bars.');
      const len = p.bars * Project.STEPS_PER_BAR;
      if (t.kind === 'drum') {
        if (!Array.isArray(p.steps) || p.steps.length !== len) throw new CmdError('BAD_PAYLOAD', 'steps must fill the pattern.');
        p.steps.forEach(c => { if (!STEP_CODES.has(c || 0)) throw new CmdError('BAD_PAYLOAD', 'Unknown hit type.'); });
        if (t.bars !== p.bars) Project.setTrackBars(t.id, p.bars);
        Project.setPatternSteps(t.id, v, p.steps.map(c => c || false));
      } else {
        if (!Array.isArray(p.notes) || p.notes.length > 1024) throw new CmdError('BAD_PAYLOAD', 'notes must be a list (at most 1024).');
        const notes = p.notes.map(n => {
          if (!n || !isInt(n.s) || !isInt(n.m) || !isInt(n.l) || n.s < 0 || n.s >= len || n.m < 0 || n.m > 127 || n.l < 1) throw new CmdError('BAD_PAYLOAD', 'A note needs whole-number s, m and l inside the pattern.');
          const o = { s: n.s, m: n.m, l: n.l };
          if (typeof n.vel === 'number' && isFinite(n.vel)) o.vel = Math.max(0.05, Math.min(1, n.vel));
          if (n.sl === true) o.sl = true;
          if (typeof n.pan === 'number' && isFinite(n.pan) && n.pan) o.pan = Math.max(-1, Math.min(1, n.pan));
          return o;
        });
        if (t.bars !== p.bars) Project.setTrackBars(t.id, p.bars);
        Project.setNotes(t.id, v, notes);
      }
    },
    // Hold RT on the TV: record the mic into this track's letter while held (hum → notes, taps → hits).
    'voice.start': async (p) => {
      const t = needPatterned(p);
      if (typeof VoiceIn === 'undefined' || !VoiceIn.begin) throw new CmdError('NO_MIC', 'This Studio cannot record yet — reload it.');
      const r = await VoiceIn.begin(t.id);
      if (!r.ok) throw new CmdError('NO_MIC', r.error);
      return { track: t.id, letter: t.edit };
    },
    'voice.stop': async () => {
      if (typeof VoiceIn === 'undefined' || !VoiceIn.end) throw new CmdError('NO_MIC', 'Not recording.');
      const r = await VoiceIn.end();
      if (!r.ok) throw new CmdError('NOTHING', r.error);
      return r;
    },
    'pattern.copy': (p) => {
      const t = needPatterned(p);
      const from = needLetter({ v: p.from }), to = needLetter({ v: p.to });
      if (from === to) throw new CmdError('BAD_PAYLOAD', 'Pick a different letter to copy to.');
      Project.copyPattern(t.id, from, to);
    },

    // ── drums ──
    'drums.toggleStep': (p) => {
      const t = needTrack(p, 'drum');
      const v = needLetter(p);
      const len = Project.pattern(t.id, v).length;
      if (!isInt(p.i) || p.i < 0 || p.i >= len) throw new CmdError('BAD_STEP', `Step must be 0–${len - 1}.`);
      if (Project.stepLocked(t.id, v, p.i)) throw new CmdError('LOCKED', 'That step is locked.');
      const now = Project.toggleStep(t.id, v, p.i);
      if (now) hitPreview(t);
      return { level: stepLevel(now) };
    },
    'drums.setStep': (p) => {
      const t = needTrack(p, 'drum');
      const v = needLetter(p);
      const cur = Project.pattern(t.id, v);
      if (!isInt(p.i) || p.i < 0 || p.i >= cur.length) throw new CmdError('BAD_STEP', `Step must be 0–${cur.length - 1}.`);
      if (!STEP_CODES.has(p.code)) throw new CmdError('BAD_PAYLOAD', 'Unknown hit type.');
      if (Project.stepLocked(t.id, v, p.i)) throw new CmdError('LOCKED', 'That step is locked.');
      const next = cur.slice();
      const was = cur[p.i];
      next[p.i] = p.code ? (was && typeof was === 'object' && (was.v != null || was.p) ? Object.assign({}, was, { c: p.code }) : p.code) : false;
      Project.setPatternSteps(t.id, v, next);
      if (p.code) hitPreview(t);
    },
    // 🎲 (2 Dec 2026): a new random pattern for a drum lane, or random notes for an instrument, in that letter.
    'pattern.randomize': (p) => {
      const t = needPatterned(p);
      const v = needLetter(p);
      if (typeof Randomize === 'undefined') throw new CmdError('HOST_ERROR', 'This Studio cannot do that yet — reload it.');
      if (t.kind === 'drum') Project.setPatternSteps(t.id, v, Randomize.drums((t.sound && t.sound.role) || 'perc', t.bars).map(c => c || false));
      else Project.setNotes(t.id, v, Randomize.notes(t, Project.key()));
    },
    // One hit's own volume (null = back to its level), 2 Dec 2026.
    'drums.setStepVol': (p) => {
      const t = needTrack(p, 'drum');
      const v = needLetter(p);
      const cur = Project.pattern(t.id, v);
      if (!isInt(p.i) || p.i < 0 || p.i >= cur.length) throw new CmdError('BAD_STEP', `Step must be 0–${cur.length - 1}.`);
      if (!cur[p.i]) throw new CmdError('BAD_STEP', 'There is no hit on that step.');
      if (Project.stepLocked(t.id, v, p.i)) throw new CmdError('LOCKED', 'That step is locked.');
      Project.setStepMix(t.id, v, p.i, { vel: p.value == null ? null : needNum(p.value, 0.05, 1.3, 'value') });
      hitPreview(t);
    },

    // ── piano roll ──
    'notes.set': (p) => {
      const t = needTrack(p, 'synth');
      const v = needLetter(p);
      if (!Array.isArray(p.notes) || p.notes.length > 1024) throw new CmdError('BAD_PAYLOAD', 'notes must be a list (at most 1024).');
      const max = t.bars * Project.STEPS_PER_BAR;
      const notes = p.notes.map(n => {
        if (!n || !isInt(n.s) || !isInt(n.m) || !isInt(n.l) || n.s < 0 || n.s >= max || n.m < 0 || n.m > 127 || n.l < 1) {
          throw new CmdError('BAD_PAYLOAD', 'A note needs whole-number s, m and l inside the pattern.');
        }
        const o = { s: n.s, m: n.m, l: n.l };
        if (typeof n.vel === 'number' && isFinite(n.vel)) o.vel = Math.max(0.05, Math.min(1, n.vel));
        if (n.sl === true) o.sl = true;
        if (typeof n.pan === 'number' && isFinite(n.pan) && n.pan) o.pan = Math.max(-1, Math.min(1, n.pan));
        return o;
      });
      Project.setNotes(t.id, v, notes);
      if (isInt(p.audition)) notePreview(t, p.audition);
    },

    // ── arrangement ──
    'arrange.setCells': (p) => {
      if (!Array.isArray(p.edits) || !p.edits.length || p.edits.length > 512) throw new CmdError('BAD_PAYLOAD', 'edits must be a list of 1–512 bars.');
      const limit = Math.min(400, Project.songBars() + 64);
      const edits = p.edits.map(e => {
        const t = needTrack(e || {});
        if (!isInt(e.bar) || e.bar < 0 || e.bar >= limit) throw new CmdError('BAD_PAYLOAD', 'That bar is outside the song.');
        const v = needCell(e.v);
        if (t.kind === 'audio' && v > 0) throw new CmdError('BAD_PATTERN', 'A recording is on (0) or off (-1).');
        // p: the bar of the pattern (or clip) this bar plays, for a block that remembers its part; none = follow the section.
        if (e.p != null && !(isInt(e.p) && e.p > -1000 && e.p < 1000)) throw new CmdError('BAD_PAYLOAD', 'p must be a whole number.');
        return { track: t.id, bar: e.bar, v, p: e.p == null ? null : e.p };
      });
      Project.setCells(edits);
    },
    'section.setTrack': (p) => {
      const sec = needSection(p); const t = needTrack(p); const v = needCell(p.v);
      if (t.kind === 'audio' && v > 0) throw new CmdError('BAD_PATTERN', 'A recording is on (0) or off (-1).');
      Project.setSectionTrack(sec.id, t.id, v);
    },
    'section.add': (p) => {
      const after = p.after == null ? Project.sections().length - 1 : needIndex({ index: p.after });
      const s = Project.addSection(after);
      return { section: s.id };
    },
    'section.duplicate': (p) => { const s = Project.duplicateSection(needIndex(p)); return { section: s && s.id }; },
    'section.remove': (p) => {
      const i = needIndex(p);
      if (Project.sections().length <= 1) throw new CmdError('LAST_SECTION', 'A song needs at least one section.');
      if (Sequencer.loopedSection() === Project.sections()[i].id) Sequencer.loopSection(null);
      Project.removeSection(i);
    },
    'section.move': (p) => {
      const i = needIndex(p);
      if (p.dir !== -1 && p.dir !== 1) throw new CmdError('BAD_PAYLOAD', 'dir must be -1 or 1.');
      Project.moveSection(i, p.dir);
    },
    'section.setBars': (p) => {
      const sec = needSection(p);
      if (!isInt(p.bars) || p.bars < 1 || p.bars > 64) throw new CmdError('BAD_PAYLOAD', 'A section is 1–64 bars.');
      Project.setSectionBars(sec.id, p.bars);
    },
    'section.rename': (p) => { const sec = needSection(p); Project.renameSection(sec.id, needStr(p.name, 'name', 24)); },

    'project.undo': () => { History.undo(); },
    'project.redo': () => { History.redo(); }
  };

  async function run(msg) {
    const reply = { type: 'command.result', to: msg.from, requestId: msg.requestId };
    try {
      const fn = COMMANDS[msg.command];
      if (!fn) throw new CmdError('UNKNOWN_COMMAND', 'That command is not supported.');
      if (EDITS.has(msg.command) && msg.expectedRevision !== revision) {
        throw new CmdError('REVISION_CONFLICT', 'The song changed since this edit was prepared.');
      }
      const payload = (await fn(msg.payload || {})) || {};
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
    if (LOCAL) {
      // A TV is slower than a PC: schedule further ahead so a busy moment doesn't drop a note.
      Transport.setLookahead(0.3);
      tvCount = 1; sendFull(); paint();
      return;
    }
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
  Transport.onStateChange((st) => { if (!st.playing) lastVis = null; });
  Transport.onVisualStep((ev) => {
    lastVis = ev;
    const pos = $('pos') ? $('pos').textContent : '';
    if (pos !== lastPos) { lastPos = pos; sendScope('transport', transportDto()); }
  });
  const clickBtn = $('clickBtn');
  if (clickBtn) clickBtn.addEventListener('click', () => setTimeout(() => sendScope('transport', transportDto()), 0));
  const nameIn = $('projName');
  if (nameIn) nameIn.addEventListener('change', queueFull);

  const btn = $('tvBtn');
  if (btn) btn.addEventListener('click', () => (on ? stop() : start()));

  /** The TV page hands a command over here when this Studio runs on the TV itself. */
  function fromTv(json) {
    if (!LOCAL || !on) return;
    let m; try { m = JSON.parse(json); } catch (_) { return; }
    if (m && m.type === 'command') run(m);
  }
  /** How well the sound keeps up (for the TV's "Sound" badge and the health report). */
  function health() {
    const out = Object.assign({ lookaheadMs: Math.round(Transport.lookahead() * 1000), light: !!window.BHS_LIGHT }, Transport.health());
    try {
      const ac = typeof Synth808 !== 'undefined' && Synth808.ensureContext ? Synth808.ensureContext() : null;
      if (ac) {
        out.sampleRate = ac.sampleRate; out.state = ac.state;
        out.baseLatencyMs = Math.round((ac.baseLatency || 0) * 1000); out.outputLatencyMs = Math.round((ac.outputLatency || 0) * 1000);
        const ps = ac.playoutStats;
        if (ps && typeof ps.fallbackFramesEvents === 'number') {
          out.glitches = ps.fallbackFramesEvents; out.glitchMs = Math.round(ps.fallbackFramesDuration || 0);
        }
      }
    } catch (_) { /* nothing to report */ }
    return out;
  }
  if (LOCAL) {
    const go = () => start();
    if (document.readyState === 'complete') setTimeout(go, 0); else window.addEventListener('load', go);
  }

  return { start, stop, isOn: () => on, revision: () => revision, snapshot, fromTv, health, local: LOCAL };
})();
// A top-level const is not a property of window: the TV page reaches this one through its
// frame (frame.contentWindow.TvLink) when the Studio runs on the TV itself.
window.TvLink = TvLink;
