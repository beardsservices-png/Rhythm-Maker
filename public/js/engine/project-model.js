// project-model.js — the song itself: tracks, their patterns, and the sections
// that say what each track does over time.
//
// THE MODEL (the groovebox / Ableton-session / FL-playlist idea):
//
//   TRACK   one instrument — a drum lane, a melodic instrument, or an audio
//           clip. Every drum lane is its own track, so the hats and the snare
//           can be arranged separately.
//   PATTERN each track owns four: A, B, C, D. A pattern is 1, 2 or 4 bars.
//   SECTION a named stretch of the song ("Verse", 8 bars). For EVERY track,
//           every bar of a section holds which pattern plays there, or OFF.
//           So one section can be Kick A + Clap C + Hat B, and the snare can
//           sit out bars 3–4 and come back. A section can also SOLO tracks.
//
// The old studio flipped every instrument to the same letter at once — "A then
// B" — which made two beats, not a song. Storing a letter per track per bar is
// what fixes that, and keeping it inside sections means moving, resizing or
// duplicating a section carries its whole layout with it.
//
// Two ways to play: PATTERN mode loops whatever each track is set to live
// (jamming, building parts); SONG mode plays the sections in order.

const Project = (() => {
  const STEPS_PER_BAR = 16;
  const NAMES = ['A', 'B', 'C', 'D'];
  const COUNT = 4;
  // Longest section / audio clip, in bars. A whole symphony movement is hundreds of bars at a slow tempo.
  const MAX_LONG_BARS = 400;
  const OFF = -1;

  let state = null;
  const audio = new Map();      // audioId -> AudioBuffer (never serialised)
  const processed = new Map();  // trackId -> pitch-corrected copy of its take (rebuilt, never saved)
  const listeners = new Set();

  function emit(reason, detail) {
    listeners.forEach(fn => { try { fn(reason, detail); } catch (e) { console.error(e); } });
  }
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, Number(x) || 0));
  function newId() { return 't' + (state.nextId++); }

  function blankPattern(kind, bars) {
    return kind === 'drum' ? new Array(bars * STEPS_PER_BAR).fill(false) : [];
  }

  // ── tracks ─────────────────────────────────────────────────────────
  function tracks() { return state.tracks; }
  function track(id) { return state.tracks.find(t => t.id === id) || null; }

  function makeTrack(spec) {
    const kind = spec.kind;
    const bars = spec.bars || 1;
    const t = {
      id: spec.id || newId(),
      kind,
      name: spec.name || 'Track',
      bars,
      live: kind === 'audio' && spec.live == null ? 0 : (spec.live == null ? 0 : spec.live),
      pending: null,
      edit: 0
    };
    if (kind === 'drum') t.sound = Object.assign({ kit: state.kit, role: 'kick' }, spec.sound || {});
    if (kind === 'synth') {
      t.instrument = spec.instrument || '808';
      t.params = Object.assign(Instruments.defaults(t.instrument), spec.params || {});
    }
    if (kind === 'audio') {
      t.audioId = spec.audioId;
      t.gain = spec.gain == null ? 1 : spec.gain;
    }
    if (kind !== 'audio') t.patterns = Array.from({ length: COUNT }, () => blankPattern(kind, bars));
    return t;
  }

  function addTrack(spec) {
    const t = makeTrack(spec);
    // Drum lanes stay together at the top, like a drum machine.
    if (t.kind === 'drum') {
      let at = -1;
      state.tracks.forEach((x, i) => { if (x.kind === 'drum') at = i; });
      state.tracks.splice(at + 1, 0, t);
    } else {
      state.tracks.push(t);
    }
    const fill = spec.cell == null ? 0 : spec.cell;
    state.sections.forEach(s => { s.cells[t.id] = new Array(s.bars).fill(fill); });
    emit('tracks', { added: t.id });
    return t;
  }

  function removeTrack(id) {
    const i = state.tracks.findIndex(t => t.id === id);
    if (i < 0) return;
    const [t] = state.tracks.splice(i, 1);
    state.sections.forEach(s => { delete s.cells[id]; if (s.from) delete s.from[id]; s.solo = s.solo.filter(x => x !== id); });
    if (t.kind === 'audio' && !state.tracks.some(x => x.audioId === t.audioId)) audio.delete(t.audioId);
    emit('tracks', { removed: id });
  }

  function renameTrack(id, name) {
    const t = track(id); if (!t) return;
    t.name = String(name || '').slice(0, 40) || t.name;
    emit('tracks');
  }

  function moveTrack(id, dir) {
    const i = state.tracks.findIndex(t => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= state.tracks.length) return;
    [state.tracks[i], state.tracks[j]] = [state.tracks[j], state.tracks[i]];
    emit('tracks');
  }

  /** Pattern length in bars. Growing repeats what's there, so it keeps playing the same. */
  function setTrackBars(id, bars) {
    const t = track(id); if (!t) return;
    bars = Math.max(1, Math.min(t.kind === 'audio' ? MAX_LONG_BARS : 4, bars | 0));
    if (bars === t.bars) return;
    if (t.patterns) {
      const oldSteps = t.bars * STEPS_PER_BAR, newSteps = bars * STEPS_PER_BAR;
      t.patterns = t.patterns.map(p => {
        if (t.kind === 'drum') {
          const out = new Array(newSteps).fill(false);
          for (let i = 0; i < newSteps; i++) out[i] = p[i % oldSteps] || false;
          return out;
        }
        const out = [];
        for (let rep = 0; rep * oldSteps < newSteps; rep++) {
          p.forEach(n => { const s = n.s + rep * oldSteps; if (s < newSteps) out.push(Object.assign({}, n, { s, l: Math.min(n.l, newSteps - s) })); });
        }
        return out;
      });
    }
    t.bars = bars;
    emit('pattern', { track: id });
  }

  function setSound(id, sound) {
    const t = track(id); if (!t || t.kind !== 'drum') return;
    t.sound = Object.assign({}, t.sound, sound);
    emit('sound', { track: id });
  }

  function setInstrument(id, instrument) {
    const t = track(id); if (!t || t.kind !== 'synth') return;
    t.instrument = instrument;
    t.params = Instruments.defaults(instrument);
    emit('sound', { track: id });
  }

  function setParam(id, key, value) {
    const t = track(id); if (!t || !t.params) return;
    t.params[key] = value;
    emit('param', { track: id, key });
  }

  function setKit(kit) {
    if (!DrumKits.KITS[kit]) return;
    state.kit = kit;
    state.tracks.forEach(t => { if (t.kind === 'drum' && t.sound.kit !== 'lib') t.sound.kit = kit; });
    emit('sound', { kit });
  }

  // ── patterns ───────────────────────────────────────────────────────
  function pattern(id, v) {
    const t = track(id);
    return t && t.patterns ? t.patterns[v] : null;
  }

  function toggleStep(id, v, i) {
    const p = pattern(id, v); if (!p) return false;
    const t = track(id); if (t && t.kind === 'drum' && stepLocked(t, v, i)) return p[i];
    p[i] = !p[i];
    emit('pattern', { track: id });
    return p[i];
  }

  // ── locks: a locked note, row, step or lane can't be changed by anything —
  // the editor, Clear, Copy to…, Write notes, MIDI or Ask Claude. They all
  // write through setNotes / setPatternSteps, so the rule lives there. ──
  const rowLocked = (t, m) => !!(t.lockRows && t.lockRows.includes(m));
  const noteLocked = (t, n) => !!n.lk || rowLocked(t, n.m);
  const stepLocked = (t, v, i) => !!t.lockLane || !!(t.lockSteps && t.lockSteps[v] && t.lockSteps[v].includes(i));
  /** Old locked notes stay exactly; new notes can't land in a locked row or on a locked note. */
  function mergeNotes(t, v, fresh) {
    const kept = (t.patterns[v] || []).filter(n => noteLocked(t, n));
    const same = (a, b) => a.s === b.s && a.m === b.m;
    return kept.concat(fresh.filter(n => !rowLocked(t, n.m) && !n.lk && !kept.some(k => same(k, n))));
  }

  function setNotes(id, v, notes) {
    const t = track(id); if (!t || t.kind !== 'synth') return;
    const max = t.bars * STEPS_PER_BAR;
    const fresh = notes
      .filter(n => n && n.s >= 0 && n.s < max)
      .map(n => ({ s: n.s | 0, m: n.m | 0, l: Math.max(1, Math.min(max - n.s, n.l | 0 || 1)), sl: !!n.sl,
                   vel: n.vel == null ? undefined : clamp(n.vel, 0.05, 1), pan: n.pan ? clamp(n.pan, -1, 1) : undefined }));
    t.patterns[v] = mergeNotes(t, v, fresh);
    emit('pattern', { track: id });
  }

  function lockedSteps(t, v) { return (t.lockSteps && t.lockSteps[v]) || []; }
  /** Lock or unlock one note (matched by start + pitch). */
  function toggleNoteLock(id, v, s, m) {
    const t = track(id); if (!t || t.kind !== 'synth') return;
    const n = (t.patterns[v] || []).find(x => x.s === s && x.m === m);
    if (!n) return;
    if (n.lk) delete n.lk; else n.lk = true;
    emit('pattern', { track: id, lock: true });
  }
  /** Lock or unlock a whole row (one pitch) of a track's piano roll — every pattern. */
  function toggleRowLock(id, m) {
    const t = track(id); if (!t || t.kind !== 'synth') return;
    const rows = new Set(t.lockRows || []);
    if (rows.has(m)) rows.delete(m); else rows.add(m);
    t.lockRows = rows.size ? Array.from(rows).sort((a, b) => a - b) : undefined;
    emit('pattern', { track: id, lock: true });
  }
  /** Lock or unlock one step of a drum lane's pattern. */
  function toggleStepLock(id, v, i) {
    const t = track(id); if (!t || t.kind !== 'drum') return;
    const all = t.lockSteps ? t.lockSteps.map(a => (a || []).slice()) : Array.from({ length: COUNT }, () => []);
    const cur = new Set(all[v] || []);
    if (cur.has(i)) cur.delete(i); else cur.add(i);
    all[v] = Array.from(cur).sort((a, b) => a - b);
    t.lockSteps = all.some(a => a.length) ? all : undefined;
    emit('pattern', { track: id, lock: true });
  }
  /** Lock or unlock a whole drum lane. */
  function toggleLaneLock(id) {
    const t = track(id); if (!t || t.kind !== 'drum') return;
    if (t.lockLane) delete t.lockLane; else t.lockLane = true;
    emit('pattern', { track: id, lock: true });
  }
  function hasLocks(t) { return !!t && !!(t.lockLane || t.lockRows || t.lockSteps || (t.patterns || []).some(p => Array.isArray(p) && p.some(n => n && n.lk))); }

  function setPatternSteps(id, v, steps) {
    const t = track(id); if (!t || t.kind !== 'drum') return;
    const n = t.bars * STEPS_PER_BAR;
    const out = new Array(n).fill(false);
    // levels, rolls, and per-hit volume/pan survive
    const keep = (x) => (x && typeof x === 'object' ? (x.c > 0 ? x : false) : typeof x === 'number' ? (x > 0 ? x : false) : !!x);
    const old = t.patterns[v] || [];
    for (let i = 0; i < n; i++) out[i] = stepLocked(t, v, i) ? (old[i] || false) : keep(steps[i % Math.max(1, steps.length)]);
    t.patterns[v] = out;
    emit('pattern', { track: id });
  }

  function clearPattern(id, v) {
    const t = track(id); if (!t || !t.patterns) return;
    const blank = blankPattern(t.kind, t.bars);
    if (t.kind === 'synth') t.patterns[v] = mergeNotes(t, v, []);
    else { const old = t.patterns[v] || []; t.patterns[v] = blank.map((x, i) => (stepLocked(t, v, i) ? (old[i] || false) : x)); }
    emit('pattern', { track: id });
  }

  function copyPattern(id, from, to) {
    const t = track(id); if (!t || !t.patterns || from === to) return;
    const src = clone(t.patterns[from]);
    if (t.kind === 'synth') t.patterns[to] = mergeNotes(t, to, src.map(n => { const c = Object.assign({}, n); delete c.lk; return c; }));
    else { const old = t.patterns[to] || []; t.patterns[to] = src.map((x, i) => (stepLocked(t, to, i) ? (old[i] || false) : x)); }
    emit('pattern', { track: id });
  }

  /**
   * Copy one pattern of a track onto a letter of ANOTHER track of the same kind
   * (piano roll -> piano roll, drum lane -> drum lane). It lands through
   * setNotes / setPatternSteps, so locks are respected, notes past the end of a
   * shorter target are dropped, and a shorter drum pattern repeats to fill a longer lane.
   */
  function copyPatternTo(fromId, from, toId, to) {
    const a = track(fromId), b = track(toId);
    if (!a || !b || a === b || a.kind !== b.kind || !a.patterns || !b.patterns) return false;
    if (!(to >= 0 && to < COUNT) || !a.patterns[from]) return false;
    const src = clone(a.patterns[from]);
    if (a.kind === 'synth') setNotes(toId, to, src.map(n => { const c = Object.assign({}, n); delete c.lk; return c; }));
    else setPatternSteps(toId, to, src);
    return true;
  }

  /**
   * Move chosen notes of a pattern: `picks` is [{s, m}] (start step + pitch), `ds` steps
   * later (negative = earlier), `dm` semitones up (negative = down; 12 = an octave).
   * Locked notes and notes that would land in a locked row, before the start, past the
   * end or off the keyboard stay where they are. A moved note that lands exactly on a
   * note that stayed becomes one note (the longer). Returns {moved, skippedLocked,
   * skippedRange, keys} where keys are the "s:m" of the notes that were picked, after the move.
   */
  function moveNotesBy(id, v, picks, ds, dm) {
    const t = track(id);
    const res = { moved: 0, skippedLocked: 0, skippedRange: 0, keys: [] };
    if (!t || t.kind !== 'synth') return res;
    ds = ds | 0; dm = dm | 0;
    const max = t.bars * STEPS_PER_BAR;
    const want = new Set((picks || []).map(p => p.s + ':' + p.m));
    const old = t.patterns[v] || [];
    const out = [];
    old.forEach(n => {
      const key = n.s + ':' + n.m;
      if (!want.has(key)) { out.push(n); return; }
      if (noteLocked(t, n)) { res.skippedLocked++; res.keys.push(key); out.push(n); return; }
      const s = n.s + ds, m = n.m + dm;
      if (m < 0 || m > 127 || s < 0 || s >= max) { res.skippedRange++; res.keys.push(key); out.push(n); return; }
      if (rowLocked(t, m)) { res.skippedLocked++; res.keys.push(key); out.push(n); return; }
      const c = Object.assign({}, n, { s, m, l: Math.min(n.l, max - s) });
      if (ds || dm) res.moved++;
      res.keys.push(s + ':' + m);
      out.push(c);
    });
    if (!res.moved) return res;
    // Same step and pitch twice: keep one, the longer.
    const seen = new Map();
    out.forEach(n => {
      const k = n.s + ':' + n.m, o = seen.get(k);
      if (!o) seen.set(k, n); else if (n.l > o.l) seen.set(k, n);
    });
    t.patterns[v] = Array.from(seen.values());
    emit('pattern', { track: id });
    return res;
  }

  /** Move the notes that START in steps [from, to) up or down `semis` semitones. */
  function transposeNotes(id, v, from, to, semis) {
    const t = track(id);
    if (!t || t.kind !== 'synth' || !semis) return { moved: 0, skippedLocked: 0, skippedRange: 0 };
    const picks = (t.patterns[v] || []).filter(n => n.s >= from && n.s < to).map(n => ({ s: n.s, m: n.m }));
    return moveNotesBy(id, v, picks, 0, semis);
  }

  // ── live (pattern mode) and edit selection ─────────────────────────
  /**
   * In pattern mode this is "switch what this track plays" — queued to the
   * next bar while playing so it never lands mid-beat. It also sets which
   * pattern the editor shows, so what you hear is what you're editing.
   * In song mode the arrangement decides what plays; this only picks what to edit.
   */
  function setLive(id, v) {
    const t = track(id); if (!t) return;
    if (t.kind !== 'audio') t.edit = Math.max(0, v);
    if (state.mode === 'pattern') {
      const playing = typeof Transport !== 'undefined' && Transport.isPlaying;
      if (!playing || t.live === v) { t.live = v; t.pending = null; }
      else t.pending = v;
    }
    emit('live', { track: id });
  }

  function setEdit(id, v) {
    const t = track(id); if (!t || t.kind === 'audio') return;
    t.edit = v;
    emit('live', { track: id });
  }

  function setAllLive(v) {
    state.tracks.forEach(t => { if (t.kind !== 'audio') setLive(t.id, v); });
  }

  /** Called by the sequencer on each bar line. */
  function applyPending() {
    let changed = false;
    state.tracks.forEach(t => {
      if (t.pending != null) { t.live = t.pending; t.pending = null; changed = true; }
    });
    if (changed) emit('live');
  }

  // ── sections ───────────────────────────────────────────────────────
  function sections() { return state.sections; }
  function section(id) { return state.sections.find(s => s.id === id) || null; }

  /** The letter a track mostly plays in a section — what an unmuted bar goes back to. */
  function mainLetter(sec, trackId) {
    const cells = sec.cells[trackId] || [];
    const counts = [0, 0, 0, 0];
    cells.forEach(v => { if (v >= 0) counts[v]++; });
    let best = OFF, n = 0;
    counts.forEach((c, v) => { if (c > n) { n = c; best = v; } });
    if (best === OFF && sec.last && sec.last[trackId] != null) return sec.last[trackId];
    return best;
  }

  function makeSection(name, bars, from) {
    const s = { id: 's' + (state.nextId++), name, bars, solo: [], cells: {} };
    state.tracks.forEach(t => {
      const v = from ? mainLetter(from, t.id) : 0;
      s.cells[t.id] = new Array(bars).fill(v);
    });
    if (from) s.solo = from.solo.slice();
    return s;
  }

  function addSection(afterIndex, name, bars) {
    const i = afterIndex == null ? state.sections.length - 1 : afterIndex;
    const from = state.sections[i] || null;
    const s = makeSection(name || ('Section ' + (state.sections.length + 1)), bars || (from ? from.bars : 4), from);
    state.sections.splice(i + 1, 0, s);
    emit('sections');
    return s;
  }

  function duplicateSection(index) {
    const src = state.sections[index]; if (!src) return null;
    const s = clone(src);
    s.id = 's' + (state.nextId++);
    s.name = src.name + ' 2';
    state.sections.splice(index + 1, 0, s);
    emit('sections');
    return s;
  }

  function removeSection(index) {
    if (state.sections.length <= 1) return;
    state.sections.splice(index, 1);
    emit('sections');
  }

  function moveSection(index, dir) {
    const j = index + dir;
    if (j < 0 || j >= state.sections.length) return;
    const a = state.sections;
    [a[index], a[j]] = [a[j], a[index]];
    emit('sections');
  }

  function renameSection(id, name) {
    const s = section(id); if (!s) return;
    s.name = String(name || '').slice(0, 24) || s.name;
    emit('sections');
  }

  function setSectionBars(id, bars) {
    const s = section(id); if (!s) return;
    bars = Math.max(1, Math.min(MAX_LONG_BARS, bars | 0));
    if (bars === s.bars) return;
    Object.keys(s.cells).forEach(tid => {
      const c = s.cells[tid];
      const fill = mainLetter(s, tid);
      if (bars > c.length) while (c.length < bars) c.push(fill);
      else c.length = bars;
    });
    if (s.from) Object.keys(s.from).forEach(tid => Object.keys(s.from[tid]).forEach(b => { if (+b >= bars) setFrom(s, tid, +b, null); }));
    s.bars = bars;
    emit('sections');
  }

  function setCell(secId, trackId, bar, v) {
    const s = section(secId); if (!s || !s.cells[trackId]) return;
    if (bar < 0 || bar >= s.bars) return;
    remember(s, trackId);
    s.cells[trackId][bar] = v;
    setFrom(s, trackId, bar, null);
    emit('cells', { section: secId, track: trackId });
  }

  // Remember the last letter a track played in a section, so muting every bar
  // and unmuting one brings back the right pattern rather than A.
  function remember(s, trackId) {
    const m = mainLetter(s, trackId);
    if (m >= 0) { s.last = s.last || {}; s.last[trackId] = m; }
  }

  /** Set the letter a track plays for a whole section. Muted bars stay muted. */
  function setSectionTrack(secId, trackId, v) {
    const s = section(secId); if (!s || !s.cells[trackId]) return;
    remember(s, trackId);
    const c = s.cells[trackId];
    const anyOn = c.some(x => x >= 0);
    for (let i = 0; i < c.length; i++) {
      if (v === OFF) { c[i] = OFF; setFrom(s, trackId, i, null); }
      else if (!anyOn || c[i] >= 0) c[i] = v;
    }
    emit('cells', { section: secId, track: trackId });
  }

  function toggleBarMute(secId, trackId, bar) {
    const s = section(secId); if (!s || !s.cells[trackId]) return;
    const c = s.cells[trackId];
    if (c[bar] >= 0) { remember(s, trackId); c[bar] = OFF; }
    else { const m = mainLetter(s, trackId); c[bar] = m >= 0 ? m : 0; }
    emit('cells', { section: secId, track: trackId });
  }

  function toggleSolo(secId, trackId) {
    const s = section(secId); if (!s) return;
    const i = s.solo.indexOf(trackId);
    if (i >= 0) s.solo.splice(i, 1); else s.solo.push(trackId);
    emit('cells', { section: secId, track: trackId });
  }

  /** Replace the whole structure at once. list: [{ name, bars, cells: {trackId: [v…]}, solo: [ids] }] */
  function replaceSections(list) {
    if (!list || !list.length) return;
    state.sections = list.map((x, i) => {
      const bars = Math.max(1, Math.min(MAX_LONG_BARS, x.bars | 0 || 4));
      const s = { id: 's' + (state.nextId++), name: String(x.name || ('Section ' + (i + 1))).slice(0, 24), bars, solo: (x.solo || []).filter(id => track(id)), cells: {} };
      state.tracks.forEach(t => {
        const src = (x.cells || {})[t.id];
        s.cells[t.id] = Array.from({ length: bars }, (_, b) => (src && src[b] != null ? src[b] : OFF));
        const fr = x.from && x.from[t.id];
        if (fr) Object.keys(fr).forEach(b => { if (+b < bars && fr[b] != null) setFrom(s, t.id, +b, fr[b]); });
      });
      return s;
    });
    emit('sections');
  }

  // ── timeline view: the song as one long row of bars per track ───────
  //
  // Sections still hold the data, but the timeline edits by absolute song bar
  // (0 = first bar of the song), like a video editor's time ruler.

  function cellAt(trackId, gbar) {
    let b = gbar;
    for (const s of state.sections) {
      if (b < s.bars) { const c = s.cells[trackId]; return c && c[b] != null ? c[b] : OFF; }
      b -= s.bars;
    }
    return OFF;
  }

  /** Make the song at least `total` bars long by stretching the last section. */
  function extendTo(total) {
    const have = songBars();
    if (total <= have || !state.sections.length) return;
    const last = state.sections[state.sections.length - 1];
    const add = total - have;
    Object.keys(last.cells).forEach(id => { for (let i = 0; i < add; i++) last.cells[id].push(OFF); });
    state.tracks.forEach(t => { if (!last.cells[t.id]) last.cells[t.id] = new Array(last.bars + add).fill(OFF); });
    last.bars += add;
  }

  /** Apply many cell edits at once: [{ track, bar (song bar), v }]. One undo step, one redraw. */
  function setCells(edits) {
    if (!edits || !edits.length) return;
    const maxBar = Math.max(...edits.map(e => e.bar));
    if (maxBar >= songBars()) extendTo(maxBar + 1);
    edits.forEach((e) => {
      const { track: id, bar, v } = e;
      if (bar < 0) return;
      let b = bar;
      for (const s of state.sections) {
        if (b < s.bars) {
          if (s.cells[id]) { s.cells[id][b] = v; setFrom(s, id, b, v >= 0 && e.p != null ? e.p : null); }
          break;
        }
        b -= s.bars;
      }
    });
    emit('sections');
  }

  /** The clips on a track: runs of the same pattern across consecutive bars. */
  function runs(trackId) {
    const out = [];
    const total = songBars();
    let cur = null;
    let prev = null;
    for (let b = 0; b < total; b++) {
      const v = cellAt(trackId, b);
      const ph = phaseAt(trackId, b);
      const joins = cur && v === cur.v && !((ph.fixed || prev.fixed) && ph.p !== prev.p + 1);
      prev = ph;
      if (joins) { cur.len++; continue; }
      if (cur) out.push(cur);
      cur = v >= 0 ? (ph.fixed ? { start: b, len: 1, v, from: ph.p } : { start: b, len: 1, v }) : null;
    }
    if (cur) out.push(cur);
    return out;
  }

  function songBars() { return state.sections.reduce((n, s) => n + s.bars, 0); }

  function sectionStart(index) {
    let b = 0;
    for (let i = 0; i < index; i++) b += state.sections[i].bars;
    return b;
  }

  /** Which section an absolute song bar falls in. Wraps, since the song loops. */
  function locate(bar) {
    const total = songBars();
    if (!total) return null;
    let b = ((bar % total) + total) % total;
    for (let i = 0; i < state.sections.length; i++) {
      const s = state.sections[i];
      if (b < s.bars) return { index: i, section: s, barIn: b };
      b -= s.bars;
    }
    return null;
  }

  /**
   * What a track plays at a song bar: { v, phase } where v is the pattern
   * index or OFF, and phase is the bar within the section — patterns and
   * audio restart at each section, so a 2-bar riff lines up with its section.
   */
  function songStateAt(t, bar) {
    const loc = locate(bar);
    if (!loc) return { v: OFF, phase: 0 };
    const s = loc.section;
    const cells = s.cells[t.id];
    let v = cells ? cells[loc.barIn] : 0;
    if (v == null) v = 0;
    if (s.solo.length && !s.solo.includes(t.id)) v = OFF;
    return { v, phase: phaseIn(s, t.id, loc.barIn), section: s, sectionIndex: loc.index };
  }

  // ── which bar of its pattern a block plays ─────────────────────────
  //
  // By default a pattern follows the section's bar count: bar 3 of a section plays bar 3 of a 4-bar pattern.
  // A block that was trimmed from its left edge, moved or copied remembers the part it played instead
  // (Brian, 13 Dec 2026: "only the beginning ever plays"), in s.from[trackId][barIn] = the pattern bar (or
  // audio-clip bar) to play there. Missing = follow the section, as every song before this did.
  function phaseIn(s, trackId, barIn) {
    const f = s.from && s.from[trackId];
    return f && f[barIn] != null ? f[barIn] : barIn;
  }
  function hasFrom(s, trackId, barIn) { const f = s.from && s.from[trackId]; return !!(f && f[barIn] != null); }
  function setFrom(s, trackId, barIn, p) {
    if (p == null) { if (s.from && s.from[trackId]) { delete s.from[trackId][barIn]; if (!Object.keys(s.from[trackId]).length) delete s.from[trackId]; } return; }
    s.from = s.from || {};
    (s.from[trackId] = s.from[trackId] || {})[barIn] = p;
  }
  /** The pattern bar a track plays at song bar `gbar`, and whether a block remembers it. */
  function phaseAt(trackId, gbar) {
    let b = gbar;
    for (const s of state.sections) {
      if (b < s.bars) return { p: phaseIn(s, trackId, b), fixed: hasFrom(s, trackId, b) };
      b -= s.bars;
    }
    return { p: gbar, fixed: false };
  }

  // ── drum steps: off, soft, normal, accent, and rolls ───────────────
  //
  // A drum step is false/0 (off), true (a normal hit — what every project
  // before accents stored), or a number: the ones digit is the level
  // (1 soft, 2 normal, 3 accent) and the tens digit is a roll (2, 3 or 4
  // hits squeezed into the sixteenth — the trap hi-hat roll). So 32 is a
  // normal-level triplet roll, 3 a plain accent.
  //
  // A hit whose volume or left/right has been set by hand is an object
  // { c: code, v: volume 0.05–1.3, p: pan −1…1 } — the code still carries
  // the roll, the v replaces the level's volume.
  const LEVEL_VEL = [0, 0.5, 1, 1.3];
  function stepInfo(v) {
    if (!v) return null;
    if (v === true) return { level: 2, vel: 1, roll: 1, pan: 0 };
    if (typeof v === 'object') {
      const base = stepInfo(v.c || 2);
      if (!base) return null;
      if (v.v != null) {
        base.vel = clamp(v.v, 0.05, 1.3);
        base.level = base.vel < 0.75 ? 1 : base.vel < 1.15 ? 2 : 3;
      }
      base.pan = v.p ? clamp(v.p, -1, 1) : 0;
      return base;
    }
    const level = Math.max(1, Math.min(3, v % 10 || 2));
    const roll = Math.max(1, Math.min(4, Math.floor(v / 10) || 1));
    return { level, vel: LEVEL_VEL[level], roll, pan: 0 };
  }
  function stepCode(level, roll) {
    return (roll > 1 ? roll * 10 : 0) + (level || 2);
  }
  /** The plain code of a step (what kind of hit), ignoring hand-set volume/pan. */
  function codeOf(v) {
    if (!v) return 0;
    if (v === true) return 2;
    return typeof v === 'object' ? (v.c || 2) : v;
  }
  /** Set one hit's volume and/or left-right. Steps that are off stay off. */
  function setStepMix(id, v, i, mix) {
    const t = track(id); if (!t || t.kind !== 'drum') return;
    if (stepLocked(t, v, i)) return;
    const p = t.patterns[v];
    const cur = p && p[i];
    if (!cur) return;
    const o = typeof cur === 'object' ? Object.assign({}, cur) : { c: codeOf(cur) };
    if (mix.vel !== undefined) { if (mix.vel == null) delete o.v; else o.v = +clamp(mix.vel, 0.05, 1.3).toFixed(3); }
    if (mix.pan !== undefined) { if (!mix.pan) delete o.p; else o.p = +clamp(mix.pan, -1, 1).toFixed(3); }
    p[i] = (o.v == null && o.p == null) ? o.c : o;
    emit('pattern', { track: id, mixOnly: true });
  }
  /** Set a note's volume and/or left-right (notes are matched by start + pitch). */
  function setNoteMix(id, v, s, m, mix) {
    const t = track(id); if (!t || t.kind !== 'synth') return;
    const n = (t.patterns[v] || []).find(x => x.s === s && x.m === m);
    if (!n || noteLocked(t, n)) return;
    if (mix.vel !== undefined) { if (mix.vel == null) delete n.vel; else n.vel = +clamp(mix.vel, 0.05, 1).toFixed(3); }
    if (mix.pan !== undefined) { if (!mix.pan) delete n.pan; else n.pan = +clamp(mix.pan, -1, 1).toFixed(3); }
    emit('pattern', { track: id, mixOnly: true });
  }

  // ── global ─────────────────────────────────────────────────────────
  function setMode(mode) {
    state.mode = mode === 'song' ? 'song' : 'pattern';
    emit('mode');
  }
  function mode() { return state.mode; }

  /** Swing: how far every second sixteenth is pushed late (0 straight – 0.6 heavy shuffle). */
  function setSwing(v) {
    state.swing = Math.max(0, Math.min(0.6, Number(v) || 0));
    emit('swing');
  }
  function swing() { return state.swing || 0; }

  /** The song's key, for the piano roll's highlighting and chord helper. null = off. */
  function setKey(k) {
    state.key = k && k.scale ? { root: ((k.root | 0) % 12 + 12) % 12, scale: k.scale === 'major' ? 'major' : 'minor' } : null;
    emit('key');
  }
  function key() { return state.key || null; }

  /** Character: a one-knob tone flavour for the track (character.js). */
  function setCharacter(id, preset, amount) {
    const t = track(id); if (!t) return;
    if (!preset || preset === 'none') delete t.character;
    else t.character = { id: preset, amount: clamp(amount == null ? 0.6 : amount, 0, 1) };
    emit('character', { track: id });
  }

  /** Pump: how much this track ducks every time a kick plays (sidechain). */
  function setPump(id, amount) {
    const t = track(id); if (!t) return;
    t.pump = Math.max(0, Math.min(0.9, Number(amount) || 0));
    emit('pump', { track: id });
  }

  function setBpm(bpm) {
    state.bpm = Math.max(40, Math.min(220, Math.round(bpm)));
    if (typeof Transport !== 'undefined') Transport.setBpm(state.bpm);
    emit('bpm');
  }
  function bpm() { return state.bpm; }

  function setAudio(id, buffer) { audio.set(id, buffer); emit('audio', { id }); }
  /** Pitch correction for an audio track: 'natural', 'hard', or off. */
  function setTune(id, mode) {
    const t = track(id); if (!t || t.kind !== 'audio') return;
    if (mode === 'natural' || mode === 'hard') t.tune = mode; else delete t.tune;
    processed.delete(id);
    emit('tune', { track: id });
  }
  function setProcessed(trackId, buffer) { processed.set(trackId, buffer); emit('audio', { track: trackId, processed: true }); }
  function hasProcessed(trackId) { return processed.has(trackId); }
  /**
   * Keep in time: the tempo an audio clip was made at (a loop cut at 150 BPM). While it is set and differs from
   * the song's tempo, the clip plays a copy stretched to the song's tempo, pitch kept (engine/stretch.js), so it
   * still covers the same number of bars. Unset = the clip plays as it is, whatever the tempo (as before).
   */
  function setClipTempo(id, bpm) {
    const t = track(id); if (!t || t.kind !== 'audio') return;
    const v = Number(bpm);
    if (v >= 20 && v <= 400) t.bpm = Math.round(v * 100) / 100; else delete t.bpm;
    processed.delete(id);
    emit('cliptempo', { track: id });
  }
  /** How much longer (>1) or shorter (<1) the clip must play to stay in time; 1 = as it is. */
  function clipStretch(t) { return t && t.kind === 'audio' && t.bpm ? t.bpm / state.bpm : 1; }
  /** What an audio track actually plays: its stretched and/or tuned copy when that is ready, else the take itself. */
  function playbackAudio(t) {
    const raw = audio.get(t.audioId) || null;
    const f = clipStretch(t);
    const needs = t.tune || Math.abs(f - 1) > 0.001;
    if (!needs || !raw) return raw;
    const p = processed.get(t.id);
    // A copy made for another tempo is the wrong length: play the take until the right copy is ready.
    if (!p || Math.abs(p.duration - raw.duration * f) > 0.02) return raw;
    return p;
  }
  function getAudio(id) { return audio.get(id) || null; }
  function newAudioId() { return state.nextAudioId++; }

  function serialize() {
    const s = clone(state);
    s.tracks.forEach(t => { t.pending = null; });
    return s;
  }

  // ── starting point ─────────────────────────────────────────────────
  function demo() {
    state = { version: 3, bpm: 90, mode: 'pattern', kit: 'trap', tracks: [], sections: [], nextId: 1, nextAudioId: 1 };
    const steps = (arr, n = 16) => { const p = new Array(n).fill(false); arr.forEach(i => p[i] = true); return p; };
    const eighths = [0, 2, 4, 6, 8, 10, 12, 14];
    const all16 = Array.from({ length: 16 }, (_, i) => i);

    const lane = (name, role, a, b) => {
      const t = makeTrack({ kind: 'drum', name, sound: { kit: 'trap', role } });
      t.patterns[0] = steps(a); t.patterns[1] = steps(b);
      state.tracks.push(t);
      return t;
    };
    const kick = lane('Kick', 'kick', [0, 6, 10], [0, 6, 10, 14]);
    const snare = lane('Snare', 'snare', [4, 12], [4, 12, 15]);
    const clap = lane('Clap', 'clap', [], [4, 12]);
    const hat = lane('Hi-hat', 'hat', eighths, all16);
    const ohat = lane('Open hat', 'openhat', [14], [6, 14]);
    const perc = lane('Perc', 'perc', [2, 6, 10, 14], [2, 6, 10, 13, 14]);

    const bass = makeTrack({ kind: 'synth', name: '808', instrument: '808' });
    // A slide only works from a note still sounding, so each slide sits on
    // the step right after one — otherwise it just retriggers.
    bass.patterns[0] = [[0, 36], [3, 36], [4, 43, 1], [7, 41], [10, 39], [12, 36], [13, 31, 1]]
      .map(([s, m, sl]) => ({ s, m, l: 1, sl: !!sl }));
    bass.patterns[1] = [[0, 36], [2, 36], [4, 36], [6, 43, 1], [8, 41], [10, 41], [12, 39], [14, 34, 1]]
      .map(([s, m, sl]) => ({ s, m, l: 1, sl: !!sl }));
    state.tracks.push(bass);

    const keys = makeTrack({ kind: 'synth', name: 'Keys', instrument: 'epiano', bars: 2 });
    const chord = (s, l, ms) => ms.map(m => ({ s, m, l }));
    const cm = [60, 63, 67], ab = [56, 60, 63];
    keys.patterns[0] = [...chord(0, 14, cm), ...chord(16, 14, ab)];
    keys.patterns[1] = [0, 3, 6, 10].flatMap(s => [...chord(s, 2, cm), ...chord(s + 16, 2, ab)]);
    state.tracks.push(keys);

    const sec = (name, bars, map) => {
      const s = { id: 's' + (state.nextId++), name, bars, solo: [], cells: {} };
      state.tracks.forEach(t => {
        const spec = map[t.id];
        s.cells[t.id] = Array.isArray(spec) ? spec.slice() : new Array(bars).fill(spec == null ? OFF : spec);
      });
      state.sections.push(s);
    };
    sec('Intro', 4, { [hat.id]: [OFF, OFF, 0, 0], [keys.id]: 0 });
    sec('Verse', 8, { [kick.id]: 0, [snare.id]: 0, [hat.id]: 0, [ohat.id]: 0, [bass.id]: 0, [keys.id]: 0 });
    sec('Hook', 8, { [kick.id]: 1, [snare.id]: 1, [clap.id]: 1, [hat.id]: 1, [ohat.id]: 1, [perc.id]: 0,
                     [bass.id]: [1, 1, 1, 1, 1, 1, 1, OFF], [keys.id]: 1 });
    sec('Outro', 4, { [kick.id]: [0, 0, OFF, OFF], [hat.id]: 0, [keys.id]: 0 });
  }

  // ── loading, including projects saved by the old studio ────────────
  function migrateV2(d) {
    state = { version: 3, bpm: d.bpm || 90, mode: 'pattern', kit: 'classic', tracks: [], sections: [], nextId: 1, nextAudioId: 10 };
    const ROLES = [['Kick', 'kick'], ['Snare', 'snare'], ['Hi-hat', 'hat'], ['Open hat', 'openhat'], ['Clap', 'clap'], ['Shaker', 'perc']];
    const parts = Array.isArray(d.drumParts) && d.drumParts.length ? d.drumParts
      : (Array.isArray(d.drums) ? d.drums.map(l => ({ current: 0, banks: [l] })) : []);
    ROLES.forEach(([name, role], li) => {
      // Old mixer strips were keyed 'drum:N' — keeping that id means the
      // saved faders still land on the right lane.
      const t = makeTrack({ id: 'drum:' + li, kind: 'drum', name, sound: { kit: 'classic', role } });
      const p = parts[li];
      if (p && Array.isArray(p.banks)) {
        p.banks.forEach((b, v) => { if (Array.isArray(b) && v < COUNT) t.patterns[v] = new Array(16).fill(false).map((_, i) => !!b[i]); });
        t.live = t.edit = Math.max(0, Math.min(3, p.current | 0));
      }
      state.tracks.push(t);
    });
    const bass = makeTrack({ id: 'bass', kind: 'synth', name: '808', instrument: '808', params: d.voice || {} });
    const bp = d.bass || (Array.isArray(d.pattern) ? { current: 0, banks: [d.pattern] } : null);
    if (bp && Array.isArray(bp.banks)) {
      bp.banks.forEach((b, v) => {
        if (!Array.isArray(b) || v >= COUNT) return;
        bass.patterns[v] = b.map((n, i) => (n && typeof n.midi === 'number') ? { s: i, m: n.midi, l: 1, sl: !!n.slide } : null).filter(Boolean);
      });
      bass.live = bass.edit = Math.max(0, Math.min(3, bp.current | 0));
    }
    state.tracks.push(bass);
    (d.loops || []).forEach(l => {
      state.tracks.push(makeTrack({ id: 'loop:' + l.index, kind: 'audio', name: 'Loop ' + (l.index + 1),
        audioId: l.index, bars: l.bars || 1, gain: typeof l.volume === 'number' ? l.volume / 0.9 : 1 }));
    });
    const blocks = d.song && Array.isArray(d.song.blocks) && d.song.blocks.length ? d.song.blocks : [{ v: 0, bars: 4 }];
    blocks.forEach((b, i) => {
      const s = { id: 's' + (state.nextId++), name: 'Section ' + (i + 1), bars: Math.max(1, b.bars | 0), solo: [], cells: {} };
      state.tracks.forEach(t => { s.cells[t.id] = new Array(s.bars).fill(t.kind === 'audio' ? 0 : (b.v | 0)); });
      state.sections.push(s);
    });
    if (d.song && d.song.enabled) state.mode = 'song';
  }

  /**
   * Load a project. opts.keep (undo, autosave) keeps the audio clips and
   * announces the change as ordinary edits rather than a new song, so the
   * mixer strips and their faders stay put.
   */
  function restore(d, opts) {
    const keep = opts && opts.keep;
    if (!keep) { audio.clear(); processed.clear(); }
    if (!d || !d.version || d.version < 3) migrateV2(d || {});
    else {
      state = clone(d);
      state.mode = state.mode === 'song' ? 'song' : 'pattern';
      state.tracks.forEach(t => {
        t.pending = null;
        if (t.edit == null) t.edit = 0;
        if (t.kind === 'synth') t.params = Object.assign(Instruments.defaults(t.instrument), t.params || {});
      });
      state.sections.forEach(s => {
        s.solo = s.solo || [];
        state.tracks.forEach(t => { if (!s.cells[t.id]) s.cells[t.id] = new Array(s.bars).fill(0); });
      });
      if (!state.sections.length) state.sections.push(makeSection('Section 1', 4, null));
    }
    if (typeof Transport !== 'undefined') Transport.setBpm(state.bpm);
    if (keep) ['tracks', 'sections', 'mode', 'bpm', 'swing', 'key', 'pattern'].forEach(r => emit(r));
    else emit('load');
  }

  function reset() {
    audio.clear();
    processed.clear();
    demo();
    if (typeof Transport !== 'undefined') Transport.setBpm(state.bpm);
    emit('load');
  }

  demo();

  return {
    STEPS_PER_BAR, NAMES, COUNT, OFF, on,
    tracks, track, addTrack, removeTrack, renameTrack, moveTrack, setTrackBars,
    setSound, setInstrument, setParam, setKit, kit: () => state.kit,
    pattern, toggleStep, setNotes, setPatternSteps, clearPattern, copyPattern, copyPatternTo, transposeNotes, moveNotesBy,
    setLive, setEdit, setAllLive, applyPending,
    sections, section, addSection, duplicateSection, removeSection, moveSection, renameSection,
    setSectionBars, setCell, setSectionTrack, replaceSections, toggleBarMute, toggleSolo, mainLetter,
    songBars, sectionStart, locate, songStateAt, cellAt, setCells, runs, extendTo, phaseAt,
    setMode, mode, setBpm, bpm, setSwing, swing, setKey, key, setPump, setCharacter,
    stepInfo, stepCode, codeOf, setStepMix, setNoteMix,
    toggleNoteLock, toggleRowLock, toggleStepLock, toggleLaneLock, hasLocks,
    noteLocked: (id, n) => { const t = track(id); return !!t && noteLocked(t, n); },
    rowLocked: (id, m) => { const t = track(id); return !!t && rowLocked(t, m); },
    stepLocked: (id, v, i) => { const t = track(id); return !!t && stepLocked(t, v, i); },
    setAudio, getAudio, newAudioId, setTune, setProcessed, hasProcessed, playbackAudio, setClipTempo, clipStretch,
    serialize, restore, reset
  };
})();
