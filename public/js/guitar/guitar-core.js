// guitar-core.js — the guitar lessons' ear and music facts (Dec 2026), no DOM and no audio, so it can be tested alone.
//
//   STRINGS               the six strings, thickest (6, low E) to thinnest (1, high E): MIDI note when played open
//   tabOf(midi)           where to play a note in first position: { string (0 = low E … 5 = high E), fret }
//   fitTransposition(ns)  how far to move a tune (written for flute in the songbook) so it sits in first position
//   nearestString(freq)   which string a tuner is hearing, and how many cents off it is
//   detect(buf, rate)     pitch of a guitar note: the McLeod finder (Practice Mode's) on a copy slowed down 4x, so the low
//                         E (82 Hz) fits in the window and a phone can run it every frame
//   createNoteTracker()   turns a stream of pitches into "she plucked a note" events: a new note, or the same note again
//   sameNote(a, b)        did she play the note asked for? (same name, at most an octave out: the ear can hear a low
//                         string's first overtone; the low E and the high E, two octaves apart, stay different)
//   scoreEcho(want, got)  "I play, you play": which notes of the phrase she played back, in order
//   coachCue(want, got)   a plain-words tip for whoever sits with her: what a wrong note most likely means
//
// Needs PitchDetector (js/practice/pitch-detector.js) loaded first, or required in Node.

const GuitarCore = (() => {
  const PD = typeof PitchDetector !== 'undefined' ? PitchDetector : (typeof require === 'function' ? require('../practice/pitch-detector.js') : null);
  const STRINGS = [
    { n: 6, name: 'E', midi: 40, say: 'low E: the thickest string' },
    { n: 5, name: 'A', midi: 45, say: 'A: the 5th string' },
    { n: 4, name: 'D', midi: 50, say: 'D: the 4th string' },
    { n: 3, name: 'G', midi: 55, say: 'G: the 3rd string' },
    { n: 2, name: 'B', midi: 59, say: 'B: the 2nd string' },
    { n: 1, name: 'E', midi: 64, say: 'high E: the thinnest string' }
  ];
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const pcOf = m => ((Math.round(m) % 12) + 12) % 12;
  const freqOf = m => 440 * Math.pow(2, (m - 69) / 12);
  const midiOfFreq = f => 69 + 12 * Math.log2(f / 440);

  function tabOf(midi, maxFret) {
    const top = maxFret == null ? 4 : maxFret;
    for (let s = 5; s >= 0; s--) { const f = midi - STRINGS[s].midi; if (f >= 0 && f <= top) return { string: s, fret: f }; }
    for (let s = 5; s >= 0; s--) { const f = midi - STRINGS[s].midi; if (f >= 0 && f <= 12) return { string: s, fret: f }; }
    return { string: midi < 40 ? 0 : 5, fret: Math.max(0, midi - (midi < 40 ? 40 : 64)) };
  }
  // First choice: the three top strings, open to 4th fret (55-68), where Level 1 lives; then down to the D string.
  const SHIFTS = [-12, -17, -24, -5, -10, -14, -19, -7, -15, -20, -22, 0, -3, -8];
  function fitTransposition(midis, lo, hi) {
    const ranges = lo != null ? [[lo, hi]] : [[55, 68], [50, 68], [40, 68]];
    for (const [a, b] of ranges) for (const s of SHIFTS) if (midis.every(m => m + s >= a && m + s <= b)) return s;
    return -12;
  }
  function nearestString(freq) {
    if (!(freq > 0)) return null;
    let best = null;
    STRINGS.forEach((s, i) => { const c = 1200 * Math.log2(freq / freqOf(s.midi)); if (!best || Math.abs(c) < Math.abs(best.cents)) best = { index: i, cents: c }; });
    return best;
  }

  // ── the ear ──
  // Two halvings, each after a small smoothing filter (1 4 6 4 1), keep everything a guitar plays (up to ~1.4 kHz)
  // and cut what would fold back down.
  function halve(x) {
    const n = x.length >> 1, y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = i * 2, a = x[j - 2] || 0, b = x[j - 1] || 0, c = x[j], d = x[j + 1] || 0, e = x[j + 2] || 0;
      y[i] = (a + 4 * b + 6 * c + 4 * d + e) / 16;
    }
    return y;
  }
  function detect(buf, rate) {
    const y = halve(halve(buf)), r = rate / 4;
    const out = PD.detectPitch(y, r, r / 1400, r / 70);
    let rms = 0; for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    out.rms = Math.sqrt(rms / buf.length);
    return out;
  }

  function sameNote(heard, want) { return pcOf(heard) === pcOf(want) && Math.abs(Math.round(heard) - want) <= 12; }

  /**
   * push(timeMs, freq, rms) -> { midi, t } when a note starts (a new pitch held minMs, or the same pitch plucked again:
   * the level jumps well above where it had died down to), else null. A silence of quietMs ends the note.
   */
  function createNoteTracker(opts) {
    const o = Object.assign({ minMs: 60, quietMs: 140, jump: 2.2, minLevel: 0.012 }, opts || {});
    let cur = null, cand = null, floor = 1, quietSince = null, lastRms = 0;
    return {
      push(t, freq, rms) {
        let ev = null;
        if (freq > 0 && rms >= o.minLevel) {
          quietSince = null;
          const m = Math.round(midiOfFreq(freq));
          if (cur != null && (m === cur || Math.abs(m - cur) === 12)) {              // same note (or the ear flipped an octave)
            cand = null;
            if (rms > floor * o.jump && rms - floor > 0.02 && rms > lastRms * 1.4) { ev = { midi: cur, t }; floor = rms; }
            else floor = Math.min(floor, rms);
          } else if (cand && cand.midi === m) {
            if (t - cand.t >= o.minMs) { cur = m; floor = rms; ev = { midi: m, t: cand.t }; cand = null; }
          } else cand = { midi: m, t };
        } else {
          cand = null;
          if (quietSince == null) quietSince = t;
          if (cur != null && t - quietSince >= o.quietMs) { cur = null; floor = 1; }
        }
        lastRms = rms;
        return ev;
      },
      get note() { return cur; },
      reset() { cur = null; cand = null; floor = 1; quietSince = null; }
    };
  }

  /** In-order match (longest common run): { hit: [bool per wanted note], extra, ok }. ok = every note, at most one extra. */
  function scoreEcho(want, got) {
    const a = want, b = got, n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = sameNote(b[j], a[i]) ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
    const hit = new Array(n).fill(false);
    let i = 0, j = 0;
    while (i < n && j < m) { if (sameNote(b[j], a[i]) && L[i][j] === 1 + L[i + 1][j + 1]) { hit[i] = true; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
    const count = L[0][0], extra = m - count;
    return { hit, count, extra, ok: count === n && extra <= 1 };
  }

  /**
   * A live tip for the person sitting with her (the coach panel): what a wrong note most likely means, in plain words.
   * want / got are MIDI notes (got null = nothing heard in time).
   */
  function coachCue(want, got) {
    const w = tabOf(want), sw = STRINGS[w.string];
    if (got == null) return 'Nothing heard in time: check the amp or adapter volume, that the phone is close, and that she picks firmly enough to ring.';
    const g = tabOf(Math.round(got)), sg = STRINGS[g.string];
    if (sameNote(got, want)) return '';
    if (w.fret > 0 && Math.round(got) === sw.midi) return `The ${sw.name} string rang open: her finger is not pressing hard enough, or it is sitting on top of the fret wire. Fingertip just behind fret ${w.fret}.`;
    if (g.string === w.string) return `Right string, wrong fret: that was fret ${g.fret}, it should be fret ${w.fret}${w.fret ? ` (finger ${Math.min(4, w.fret)})` : ' (open)'}.`;
    if (g.fret === w.fret) return `Right fret, wrong string: she played the ${sg.say.split(':')[0]}, it should be the ${sw.say.split(':')[0]}. Count from the thinnest string.`;
    // a note on the next string with the same finger is the classic slip
    if (Math.abs(g.string - w.string) === 1) return `One string off: that was on the ${sg.say.split(':')[0]}. It should be the ${sw.say.split(':')[0]}, ${w.fret ? 'fret ' + w.fret : 'open'}.`;
    return `She played ${nameOf(got)} (${where(Math.round(got))}); the note is ${nameOf(want)} (${where(want)}).`;
  }
  const nameOf = m => NAMES[pcOf(m)];
  const where = m => { const t = tabOf(m); return t.fret === 0 ? `${STRINGS[t.string].say}, open` : `${STRINGS[t.string].say}, fret ${t.fret}`; };
  return { STRINGS, NAMES, pcOf, freqOf, midiOfFreq, tabOf, fitTransposition, nearestString, halve, detect, sameNote, createNoteTracker, scoreEcho, coachCue, nameOf, where };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GuitarCore;
