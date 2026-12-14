// flute-chart.js — the brains of Flute Hero (Dec 2026), with no DOM and no audio, so it can be tested on its own.
//
//   parts(P)              which parts of a song could be the flute's (one per instrument; "Right hand 1/2/3",
//                         the 16-bar split the Studio uses for long pieces, count as one part)
//   defaultPart(list)     the likeliest tune: a part named flute / melody / soprano / right hand…, else the highest
//   melody(P, key)        that part as ONE line of notes: where two notes start together the top one is the tune,
//                         and a note ends where the next begins (a flute plays one note at a time)
//   simplify(notes, diff) Easy = notes on the beat, Normal = on the eighths, Hard = every note
//   lanes(notes)          one lane per note name used, low to high (C, C#, D … B)
//   createJudge(notes)    scores what the microphone hears against the notes: how much of each note you held
//   learnTuning(data)     "Tune to my flute": from a quiet moment and each note held, how sharp or flat this flute
//                         plays each note, how clear this mic hears it and how loud the room is (all within limits)
//   presetSpec(preset)    a Practice Mode tune (letters only) as a Studio song: quarter notes, a half note at the
//                         end of each phrase, a click on the beat, one bar of click first
//
// P is a small view of a Studio project, so this file does not need the Studio loaded:
//   { tracks: [...], bars: songBars, stateAt(track, bar) -> { v, phase }, isKit(instrument) -> bool }
// The flute is judged by note NAME, any octave (the same rule as Practice Mode's flute): beginners slip octaves,
// and the fingering picture already says which one.

const FluteChart = (() => {
  const SPB = 16;
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const MELODY_WORDS = /flute|melody|tune|lead|soprano|recorder|right hand|violin|voice|vocal|whistle|piccolo|oboe/i;
  const baseName = (n) => String(n || '').replace(/\s+\d+$/, '').trim() || String(n || 'Part');
  const pcOf = (m) => ((Math.round(m) % 12) + 12) % 12;

  function eachNote(P, t, fn) {
    for (let b = 0; b < P.bars; b++) {
      const st = P.stateAt(t, b);
      if (st.v == null || st.v < 0) continue;
      const pat = t.patterns && t.patterns[st.v];
      if (!Array.isArray(pat)) continue;
      const base = (((st.phase % t.bars) + t.bars) % t.bars) * SPB;
      pat.forEach(n => { if (n && n.s >= base && n.s < base + SPB) fn(b * SPB + (n.s - base), n); });
    }
  }

  function parts(P) {
    const groups = new Map();
    P.tracks.forEach(t => {
      if (t.kind !== 'synth' || (P.isKit && P.isKit(t.instrument))) return;
      const key = baseName(t.name);
      const g = groups.get(key) || { key, label: key, ids: [], sum: 0, count: 0 };
      eachNote(P, t, (step, n) => { g.sum += n.m; g.count++; });
      g.ids.push(t.id); groups.set(key, g);
    });
    return [...groups.values()].filter(g => g.count).map(g => ({ key: g.key, label: g.label, ids: g.ids, avg: g.sum / g.count, count: g.count }));
  }

  function defaultPart(list) {
    if (!list.length) return null;
    const named = list.filter(g => MELODY_WORDS.test(g.key));
    const pool = named.length ? named : list;
    return pool.slice().sort((a, b) => b.avg - a.avg)[0].key;
  }

  function melody(P, key) {
    const byStep = new Map();
    P.tracks.forEach(t => {
      if (t.kind !== 'synth' || baseName(t.name) !== key) return;
      eachNote(P, t, (step, n) => {
        const cur = byStep.get(step);
        if (!cur || n.m > cur.midi) byStep.set(step, { step, len: Math.max(1, n.l || 1), midi: n.m });
      });
    });
    const out = [...byStep.values()].sort((a, b) => a.step - b.step);
    for (let i = 0; i < out.length - 1; i++) out[i].len = Math.min(out[i].len, out[i + 1].step - out[i].step);
    return out.filter(n => n.len > 0);
  }

  function simplify(notes, diff) {
    if (diff === 'hard') return notes.map(n => Object.assign({}, n));
    const grid = diff === 'easy' ? 4 : 2, longest = diff === 'easy' ? 4 : 2;
    let kept = notes.filter(n => n.step % grid === 0);
    if (diff === 'easy' && kept.length < Math.max(4, notes.length * 0.35)) return simplify(notes, 'normal');   // too few left: Normal
    if (!kept.length) kept = notes;
    kept = kept.map(n => Object.assign({}, n));
    // a kept note may stretch into the gap a dropped one left, so the tune still sings (never past the next)
    for (let i = 0; i < kept.length; i++) {
      const gap = i < kept.length - 1 ? kept[i + 1].step - kept[i].step : Math.max(kept[i].len, longest);
      kept[i].len = Math.max(1, Math.min(gap, Math.max(kept[i].len, longest)));
    }
    return kept;
  }

  function lanes(notes) { return [...new Set(notes.map(n => pcOf(n.midi)))].sort((a, b) => a - b); }

  /** Signed cents from a heard frequency to the nearest note of that name, any octave. */
  function centsToName(freq, pc, a4) {
    if (!(freq > 0)) return Infinity;
    const heard = 69 + 12 * Math.log2(freq / (a4 || 440));
    const x = heard - pc;
    return (x - 12 * Math.round(x / 12)) * 100;
  }
  function nameOf(freq, a4) {
    if (!(freq > 0)) return null;
    const m = 69 + 12 * Math.log2(freq / (a4 || 440));
    return { pc: pcOf(m), cents: Math.round((m - Math.round(m)) * 100), midi: m };
  }

  /**
   * notes: [{ t, d, pc }] in seconds (game time). Feed it what was heard with frame(time, freq, dt); settle(time)
   * returns the notes that just finished, each rated:
   *   perfect = held the right note for 70% of it, good = 30%, miss = less.
   * A note's first 0.12 s is not counted against you (the time a beginner takes to start a note),
   * and it can be started up to EARLY seconds before it lands.
   */
  function createJudge(notes, opts) {
    const o = Object.assign({ tolerance: 60, a4: 440, early: 0.1, slack: 0.12, perfect: 0.7, good: 0.3, offset: () => 0 }, opts || {});
    let next = 0;
    notes.forEach(n => { n.got = 0; n.res = null; n.on = false; });
    function active(time) {
      for (let i = next; i < notes.length; i++) {
        const n = notes[i];
        if (n.t - o.early > time) break;
        if (time < n.t + n.d) { let j = i; while (j + 1 < notes.length && notes[j + 1].t - o.early <= time && time < notes[j + 1].t + notes[j + 1].d) j++; return notes[j]; }
      }
      return null;
    }
    function frame(time, freq, dt) {
      const n = active(time);
      if (!n) return { note: null, matched: false };
      const matched = Math.abs(centsToName(freq, n.pc, o.a4) - o.offset(n.pc)) <= o.tolerance;   // offset: this flute's own tuning
      n.on = matched;
      if (matched) n.got += Math.min(0.08, Math.max(0, dt || 0));
      return { note: n, matched };
    }
    function rate(n) {
      const need = Math.max(0.1, n.d - o.slack), cov = Math.min(1, n.got / need);
      n.cov = cov; n.res = cov >= o.perfect ? 'perfect' : cov >= o.good ? 'good' : 'miss';
      return n;
    }
    function settle(time) {
      const done = [];
      while (next < notes.length && time > notes[next].t + notes[next].d + 0.06) { if (!notes[next].res) done.push(rate(notes[next])); notes[next].on = false; next++; }
      return done;
    }
    function restartFrom(i) { next = i; for (let k = i; k < notes.length; k++) { notes[k].got = 0; notes[k].res = null; notes[k].on = false; } }
    return { frame, settle, active, restartFrom, get next() { return next; } };
  }

  // ── Tune to my flute ──
  // Brian (14 Dec 2026): "if it doesn't accept a played note that we think accurate we can calibrate it by playing
  // our notes and it accept those... to an extent". data = { quiet: [levels while silent], notes: { pc: [[Hz, level,
  // clarity], ...] } }. Only sounds within a semitone and a half of the asked note are learned from, so a wrong note
  // teaches nothing. Limits: a note moves at most MAX_SHIFT cents; the clarity it asks for never drops below 0.65.
  const MAX_SHIFT = 45, CLARITY = { std: 0.82, min: 0.65, max: 0.85 };
  const median = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  const pct = (a, p) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * p))] : 0; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function learnTuning(data, a4) {
    const offs = {}, report = [], clar = [], lev = [];
    Object.keys(data.notes || {}).forEach(k => {
      const pc = +k, fr = (data.notes[k] || []).filter(x => x[0] > 0 && Math.abs(centsToName(x[0], pc, a4)) <= 150);
      if (fr.length < 10) { report.push({ pc, heard: false }); return; }
      const cents = median(fr.map(x => centsToName(x[0], pc, a4)));
      offs[pc] = Math.round(clamp(cents, -MAX_SHIFT, MAX_SHIFT));
      clar.push(pct(fr.map(x => x[2] == null ? 1 : x[2]), 0.2)); lev.push(median(fr.map(x => x[1] || 0)));
      report.push({ pc, heard: true, cents: Math.round(cents), capped: Math.abs(cents) > MAX_SHIFT });
    });
    const learned = Object.values(offs);
    const avg = learned.length ? Math.round(median(learned)) : 0;               // a note not played: the flute's usual lean
    const clarity = clar.length ? +clamp(Math.min.apply(null, clar) - 0.03, CLARITY.min, CLARITY.max).toFixed(2) : CLARITY.std;
    const ambient = (data.quiet || []).length ? pct(data.quiet, 0.8) : 0;
    const level = lev.length ? +Math.min(ambient * 1.6, Math.min.apply(null, lev) * 0.5).toFixed(3) : 0;   // above the room, below your softest note
    return { offs, avg, clarity, level, report, ambient: +ambient.toFixed(3) };
  }

  // ── Practice Mode tunes (letters only, no rhythm) as songs ──
  const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function pcOfToken(tok) {
    const m = String(tok).replace('♯', '#').replace('♭', 'b').match(/^([A-Ga-g])([#b]?)/);
    if (!m) return null;
    return (LETTER[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  }
  function presetSpec(preset, bpm) {
    const phrases = String(preset.notes).trim().split(/\s{2,}/).map(p => p.split(/[\s,]+/).map(pcOfToken).filter(x => x != null)).filter(p => p.length);
    const mel = []; let step = SPB;                                    // one bar of click first, to feel the beat
    phrases.forEach(ph => ph.forEach((pc, i) => { const len = i === ph.length - 1 ? 8 : 4; mel.push([step, 72 + pc, len]); step += len; }));
    const bars = Math.min(16, Math.ceil(step / SPB));
    const pats = { A: [], B: [], C: [], D: [] }, L = 'ABCD';
    mel.forEach(([s, m, l]) => { const k = Math.floor(s / 64); if (k < 4) pats[L[k]].push([s - k * 64, m, l]); });
    const letters = Array.from({ length: bars }, (_, b) => L[Math.floor(b / 4)]).join('');
    return {
      id: 'practice-' + preset.id, label: preset.label, bpm: bpm || 80, kit: 'acoustic', swing: 0, key: null,
      drums: [{ name: 'Click', role: 'rim', bars: 1, A: 'X...x...x...x...' }],
      synths: [Object.assign({ name: 'Flute', instrument: 'real-flute', bars: 4 }, pats)],
      sections: [{ name: preset.label, bars, play: { Flute: letters, Click: 'A' } }]
    };
  }

  return { SPB, NAMES, MAX_SHIFT, CLARITY, baseName, parts, defaultPart, melody, simplify, lanes, centsToName, nameOf, createJudge, learnTuning, presetSpec };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FluteChart;
