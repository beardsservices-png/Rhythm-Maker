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
//   CHORDS, createChromaEar(), classifyChord / chordMatches / chordHints, createStrumDetector()   chords (Level 2+): the
//                         12 note names heard (an FFT folded onto C…B), which shape fits, what's not ringing, each strum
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
  // ── chords (Level 2+) ──
  // A shape: frets per string, low E first (-1 = don't play it, 0 = open); fingers the same way (0 = none).
  // Easy C / G / G7 use one finger on the thin strings; the rest are the standard open chords.
  const CHORDS = {
    easyC:  { name: 'C',  label: 'Easy C',  frets: [-1, -1, -1, 0, 1, 0], fingers: [0, 0, 0, 0, 1, 0], tones: [0, 4, 7],      strum: 'the 3 thinnest strings' },
    easyG:  { name: 'G',  label: 'Easy G',  frets: [-1, -1, 0, 0, 0, 3],  fingers: [0, 0, 0, 0, 0, 3], tones: [7, 11, 2],     strum: 'the 4 thinnest strings' },
    easyG7: { name: 'G7', label: 'Easy G7', frets: [-1, -1, 0, 0, 0, 1],  fingers: [0, 0, 0, 0, 0, 1], tones: [7, 11, 2, 5],  strum: 'the 4 thinnest strings' },
    Em:     { name: 'Em', label: 'E minor', frets: [0, 2, 2, 0, 0, 0],    fingers: [0, 2, 3, 0, 0, 0], tones: [4, 7, 11],     strum: 'all six strings' },
    Am:     { name: 'Am', label: 'A minor', frets: [-1, 0, 2, 2, 1, 0],   fingers: [0, 0, 2, 3, 1, 0], tones: [9, 0, 4],      strum: 'five strings (not the low E)' },
    E:      { name: 'E',  label: 'E major', frets: [0, 2, 2, 1, 0, 0],    fingers: [0, 2, 3, 1, 0, 0], tones: [4, 8, 11],     strum: 'all six strings' },
    D:      { name: 'D',  label: 'D major', frets: [-1, -1, 0, 2, 3, 2],  fingers: [0, 0, 0, 1, 3, 2], tones: [2, 6, 9],      strum: 'the 4 thinnest strings' },
    A:      { name: 'A',  label: 'A major', frets: [-1, 0, 2, 2, 2, 0],   fingers: [0, 0, 1, 2, 3, 0], tones: [9, 1, 4],      strum: 'five strings (not the low E)' }
  };
  /** A song's chord name (C, G, G7, Em…) -> the shape she plays for it. */
  const SHAPE_FOR = { C: 'easyC', G: 'easyG', G7: 'easyG7', Em: 'Em', Am: 'Am', E: 'E', D: 'D', A: 'A' };
  const chordMidis = id => CHORDS[id].frets.map((f, s) => f < 0 ? null : STRINGS[s].midi + f).filter(m => m != null);

  // A real FFT (radix 2) of a Hann-windowed buffer -> magnitudes. The chroma folds 75-2000 Hz onto the 12 note names.
  const FFTC = {};
  function spectrum(buf) {
    const n = buf.length;
    let c = FFTC[n];
    if (!c) {
      const bits = Math.log2(n), rev = new Uint32Array(n), win = new Float32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
      for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); }
      for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
      c = FFTC[n] = { rev, win, cos, sin, re: new Float32Array(n), im: new Float32Array(n) };
    }
    const re = c.re, im = c.im;
    for (let i = 0; i < n; i++) { re[c.rev[i]] = buf[i] * c.win[i]; im[i] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0; j < half; j++) {
        const k = j * step, tr = re[i + j + half] * c.cos[k] - im[i + j + half] * c.sin[k], ti = re[i + j + half] * c.sin[k] + im[i + j + half] * c.cos[k];
        re[i + j + half] = re[i + j] - tr; im[i + j + half] = im[i + j] - ti; re[i + j] += tr; im[i + j] += ti;
      }
    }
    const mag = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    return mag;
  }
  /** A listener with memory (for the strum flux): hear(buf, rate) -> { chroma[12] (max 1), flux, energy }. */
  function createChromaEar(opts) {
    const skip = (opts && opts.skipHz) || [];
    let prev = null, map = null, mapKey = '', skipMask = null;
    return function hear(buf, rate) {
      const mag = spectrum(buf), n = buf.length, key = n + ':' + rate;
      if (key !== mapKey) {
        mapKey = key; map = [];
        for (let k = Math.ceil(75 * n / rate); k <= Math.floor(2000 * n / rate); k++) {
          const m = midiOfFreq(k * rate / n), dev = Math.abs(m - Math.round(m));
          if (dev < 0.4) map.push([k, pcOf(m), 1 - dev * 2]);
        }
        skipMask = new Uint8Array(mag.length);
        skip.forEach(([a, b]) => { for (let k = Math.floor(a * n / rate); k <= Math.ceil(b * n / rate) && k < mag.length; k++) skipMask[k] = 1; });
      }
      const c = new Array(12).fill(0); let energy = 0, flux = 0;
      for (const [k, pc, w] of map) { c[pc] += mag[k] * w; energy += mag[k]; }
      if (prev) for (let k = 2; k < mag.length && k * rate / n < 7000; k++) { if (skipMask[k]) continue; const d = Math.log1p(mag[k] * 20) - Math.log1p(prev[k] * 20); if (d > 0) flux += d; }
      prev = mag;
      const mx = Math.max.apply(null, c) || 1;
      return { chroma: c.map(v => +(v / mx).toFixed(3)), flux, energy };
    };
  }
  function cosine(a, tones) {
    let dot = 0, na = 0; const t = new Array(12).fill(0); tones.forEach(p => { t[p] = 1; });
    for (let i = 0; i < 12; i++) { dot += a[i] * t[i]; na += a[i] * a[i]; }
    return na ? dot / (Math.sqrt(na) * Math.sqrt(tones.length)) : 0;
  }
  /** How well what's heard fits each candidate shape: { best, sims: { id: 0..1 } }. */
  function classifyChord(chroma, ids) {
    const sims = {}; let best = null;
    ids.forEach(id => { sims[id] = cosine(chroma, CHORDS[id].tones); if (!best || sims[id] > sims[best]) best = id; });
    return { best, sims };
  }
  /** Is she playing this chord? Close enough to its notes, and nothing else on the list fits better. */
  function chordMatches(chroma, id, ids) {
    const r = classifyChord(chroma, Array.from(new Set(ids.concat(id))));
    return r.sims[id] >= 0.78 && r.sims[id] >= r.sims[r.best] - 0.015;
  }
  /** What's wrong with a chord, in plain words (for her, and for the coach): missing notes, strings that shouldn't ring. */
  function chordHints(id, chroma) {
    const ch = CHORDS[id], out = [];
    const played = ch.frets.map((f, s) => ({ s, f, pc: f < 0 ? null : pcOf(STRINGS[s].midi + f), finger: ch.fingers[s] })).filter(x => x.pc != null);
    const explained = new Set();
    ch.tones.forEach(pc => {
      if (chroma[pc] >= 0.22) return;
      const x = played.find(p => p.pc === pc && p.f > 0) || played.find(p => p.pc === pc);
      if (!x) return;
      const sn = STRINGS[x.s].say.split(':')[0], openPc = pcOf(STRINGS[x.s].midi);
      if (x.f > 0 && !ch.tones.includes(openPc) && chroma[openPc] >= 0.5) {          // that string rang open instead
        explained.add(openPc);
        out.push(`The ${sn} rang open instead of fret ${x.f}: finger ${x.finger} isn't pressing hard enough, or it's on top of the fret wire.`);
      } else out.push(x.f > 0 ? `The ${sn} (fret ${x.f}) isn't ringing: press finger ${x.finger} harder, right behind the fret.` : `The open ${sn} isn't ringing: a finger is probably leaning on it. Curl your fingers up more.`);
    });
    for (let pc = 0; pc < 12; pc++) {
      if (ch.tones.includes(pc) || chroma[pc] < 0.55 || explained.has(pc)) continue;
      const xs = ch.frets.map((f, s) => f < 0 && pcOf(STRINGS[s].midi) === pc ? s : -1).filter(s => s >= 0);
      out.push(xs.length ? `The ${STRINGS[xs[0]].say.split(':')[0]} is ringing but shouldn't: strum only ${ch.strum}.` : `A wrong note (${NAMES[pc]}) is ringing: check each finger is on the right fret.`);
    }
    return out;
  }
  /** Strums: push(timeMs, flux, rms) -> true at a new strum (a jump in the sound's spectrum), up-strums too. */
  function createStrumDetector(opts) {
    const o = Object.assign({ refractory: 130, minFlux: 6, ratio: 2.6, minLevel: 0.008, rearm: 0.5 }, opts || {});
    const hist = []; let last = -1e9, armed = true, peak = 0, prev = 0, recent = 0, lastT = null;
    return {
      push(t, flux, rms) {
        const sorted = hist.slice().sort((a, b) => a - b), med = sorted.length ? sorted[sorted.length >> 1] : 0;
        hist.push(flux); if (hist.length > 30) hist.shift();
        // a recent big strum raises the bar for a moment (fading by half every 0.3 s): the tail of one strum is not the next
        recent = lastT == null ? flux : Math.max(flux, recent * Math.pow(0.5, (t - lastT) / 300)); lastT = t;
        const thr = Math.max(o.minFlux, med * o.ratio, (recent === flux ? 0 : recent * 0.3));
        // a strum's sound keeps rising for a moment while it fills the listening window: one strum, one count, so the
        // next strum only counts once the rise has settled (below half its peak)
        if (!armed) { peak = Math.max(peak, flux); if (flux < peak * o.rearm || t - last > 600) armed = true; }
        const rising = flux > prev * 1.3; prev = flux;                 // a strum is a jump up; a fading sound is not
        if (armed && rising && rms >= o.minLevel && flux > thr && t - last >= o.refractory) { last = t; armed = false; peak = flux; return true; }
        return false;
      },
      reset() { hist.length = 0; last = -1e9; armed = true; peak = 0; prev = 0; recent = 0; lastT = null; }
    };
  }

  /**
   * Chord songs: blocks [{ t, d, shape }] (shape null = a chord she hasn't learned: shown, not judged). Feed it what's heard
   * with frame(time, chroma, loud, dt); settle(time) rates finished blocks by how much of each the right chord rang
   * (55% perfect, 25% good; the first 0.35 s is for getting the fingers there). Same shape as Flute Hero's judge.
   */
  function createChordJudge(blocks, shapes, opts) {
    const o = Object.assign({ perfect: 0.55, good: 0.25, slack: 0.35 }, opts || {});
    let next = 0;
    blocks.forEach(b => { b.got = 0; b.res = null; b.on = false; });
    function active(time) { for (let i = next; i < blocks.length; i++) { const b = blocks[i]; if (b.t - 0.15 > time) break; if (time < b.t + b.d) return b; } return null; }
    return {
      frame(time, chroma, loud, dt) {
        const b = active(time); if (!b || !b.shape) return { block: b, matched: false };
        const ok = !!(loud && chroma && chordMatches(chroma, b.shape, shapes));
        b.on = ok; if (ok) b.got += Math.min(0.08, Math.max(0, dt || 0)); else if (loud && chroma) b.heard = chroma;
        return { block: b, matched: ok };
      },
      settle(time) {
        const done = [];
        while (next < blocks.length && time > blocks[next].t + blocks[next].d + 0.06) {
          const b = blocks[next]; b.on = false;
          if (b.shape && !b.res) { b.cov = Math.min(1, b.got / Math.max(0.3, b.d - o.slack)); b.res = b.cov >= o.perfect ? 'perfect' : b.cov >= o.good ? 'good' : 'miss'; done.push(b); }
          next++;
        }
        return done;
      },
      restartFrom(i) { next = i; for (let k = i; k < blocks.length; k++) { blocks[k].got = 0; blocks[k].res = null; blocks[k].on = false; } },
      get next() { return next; }
    };
  }
  /** A song's chord timeline -> blocks, the same chord in a row joined into one. */
  function chordBlocks(timeline) {
    const out = [];
    timeline.forEach(c => { const last = out[out.length - 1]; if (last && last.chord === c.chord && last.s + last.len === c.s) last.len += c.len; else out.push({ s: c.s, len: c.len, chord: c.chord, shape: SHAPE_FOR[c.chord] || null }); });
    return out;
  }
  /** Strumming on the clicks: expected strum times vs heard strums [{ t, clean }]: each expected one hit once, within win. */
  function scoreStrums(expected, heard, win) {
    const w = win == null ? 0.13 : win, used = new Set(); let hits = 0, clean = 0;
    const res = expected.map(t => {
      let bi = -1, bd = Infinity;
      heard.forEach((h, i) => { if (used.has(i)) return; const d = Math.abs(h.t - t); if (d <= w && d < bd) { bd = d; bi = i; } });
      if (bi < 0) return { t, hit: false };
      used.add(bi); hits++; if (heard[bi].clean) clean++;
      return { t, hit: true, clean: !!heard[bi].clean, off: heard[bi].t - t };
    });
    return { res, hits, clean, extra: heard.length - used.size, score: expected.length ? Math.round(((clean + (hits - clean) * 0.5) / expected.length) * 100) : 0 };
  }

  const nameOf = m => NAMES[pcOf(m)];
  const where = m => { const t = tabOf(m); return t.fret === 0 ? `${STRINGS[t.string].say}, open` : `${STRINGS[t.string].say}, fret ${t.fret}`; };
  return { STRINGS, NAMES, pcOf, freqOf, midiOfFreq, tabOf, fitTransposition, nearestString, halve, detect, sameNote, createNoteTracker, scoreEcho, coachCue, nameOf, where,
    CHORDS, SHAPE_FOR, chordMidis, spectrum, createChromaEar, classifyChord, chordMatches, chordHints, createStrumDetector,
    createChordJudge, chordBlocks, scoreStrums };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GuitarCore;
