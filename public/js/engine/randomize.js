// randomize.js — the 🎲 buttons (Brian, 2 Dec 2026: "a randomized note generator for the drums' individual
// rows … and possibly an instrument's piano roll melody").
//
// Random, but shaped like music: every drum has its own odds for every step of the bar (a kick leans on the
// beat, a snare on 2 and 4, hats on the eighths), and a melody is a short idea in the song's key that comes
// back with small changes. The first bar is made, later bars repeat it with a few changes, and the last bar
// of a 2- or 4-bar pattern gets a little fill — so it sounds written, not like noise.
//
// Pure: it returns steps / notes and changes nothing. The callers write them with Project.setPatternSteps /
// Project.setNotes, which keep locked steps and notes, and which Undo takes back like any edit.

const Randomize = (() => {
  const SPB = 16;
  const rnd = Math.random;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const chance = (p) => rnd() < p;

  // ── drums ──
  // Odds of a hit on each sixteenth of a bar (step 0 = the "1", 4 = the "2", …).
  const ODDS = {
    kick:    [0.95, 0.02, 0.15, 0.22, 0.04, 0.02, 0.32, 0.16, 0.55, 0.03, 0.35, 0.22, 0.04, 0.03, 0.22, 0.14],
    '808':   [0.95, 0.00, 0.08, 0.20, 0.00, 0.00, 0.25, 0.10, 0.35, 0.00, 0.35, 0.10, 0.00, 0.00, 0.20, 0.06],
    snare:   [0.00, 0.02, 0.02, 0.03, 0.92, 0.03, 0.04, 0.16, 0.02, 0.14, 0.03, 0.06, 0.95, 0.04, 0.12, 0.16],
    clap:    [0.00, 0.00, 0.00, 0.02, 0.85, 0.00, 0.02, 0.06, 0.00, 0.04, 0.02, 0.03, 0.88, 0.00, 0.06, 0.06],
    snap:    [0.00, 0.00, 0.00, 0.02, 0.80, 0.00, 0.02, 0.06, 0.00, 0.04, 0.02, 0.03, 0.85, 0.00, 0.06, 0.06],
    rim:     [0.05, 0.05, 0.10, 0.20, 0.10, 0.10, 0.25, 0.20, 0.05, 0.10, 0.30, 0.10, 0.10, 0.15, 0.25, 0.15],
    hat:     [0.92, 0.30, 0.88, 0.30, 0.92, 0.30, 0.88, 0.35, 0.92, 0.30, 0.88, 0.30, 0.92, 0.30, 0.88, 0.40],
    openhat: [0.00, 0.00, 0.35, 0.00, 0.00, 0.00, 0.20, 0.00, 0.00, 0.00, 0.35, 0.00, 0.00, 0.00, 0.30, 0.00],
    shaker:  [0.60, 0.40, 0.60, 0.40, 0.60, 0.40, 0.60, 0.45, 0.60, 0.40, 0.60, 0.40, 0.60, 0.40, 0.60, 0.45],
    tamb:    [0.10, 0.05, 0.30, 0.05, 0.50, 0.05, 0.30, 0.10, 0.10, 0.05, 0.30, 0.05, 0.50, 0.05, 0.30, 0.10],
    crash:   [0.80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    tom:     [0.05, 0.05, 0.05, 0.10, 0.05, 0.05, 0.10, 0.15, 0.05, 0.10, 0.15, 0.15, 0.10, 0.20, 0.25, 0.25],
    perc:    [0.10, 0.10, 0.25, 0.15, 0.10, 0.10, 0.25, 0.20, 0.10, 0.15, 0.30, 0.15, 0.10, 0.10, 0.25, 0.20],
    cowbell: [0.40, 0.05, 0.10, 0.20, 0.30, 0.05, 0.25, 0.05, 0.35, 0.05, 0.10, 0.20, 0.30, 0.05, 0.20, 0.05],
    conga:   [0.20, 0.10, 0.30, 0.25, 0.15, 0.10, 0.35, 0.25, 0.20, 0.10, 0.30, 0.25, 0.15, 0.20, 0.35, 0.25],
    bongo:   [0.20, 0.15, 0.25, 0.30, 0.15, 0.15, 0.30, 0.30, 0.20, 0.15, 0.25, 0.30, 0.15, 0.20, 0.30, 0.30]
  };
  const GENERIC = [0.20, 0.05, 0.20, 0.10, 0.20, 0.05, 0.20, 0.10, 0.20, 0.05, 0.20, 0.10, 0.20, 0.05, 0.20, 0.10];
  const MUST = { kick: 0, '808': 0, snare: 4, clap: 4, snap: 4, hat: 0, openhat: 2, crash: 0 };   // never an empty lane

  /** Hit, accent, soft ghost or (hats) a roll — loud on the beat, softer between. */
  function hitCode(role, i) {
    const onBeat = i % 4 === 0;
    if (role === 'hat' && !onBeat && chance(0.07)) return pick([22, 32, 42, 32]);        // the trap hi-hat roll
    if ((role === 'snare' || role === 'clap') && i % 4 !== 0) return chance(0.7) ? 1 : 2; // ghost notes between the backbeats
    if (onBeat && chance(0.3)) return 3;
    if (!onBeat && chance(0.3)) return 1;
    return 2;
  }
  function drumBar(role) {
    const odds = ODDS[role] || GENERIC;
    const bar = odds.map((p, i) => chance(p) ? hitCode(role, i) : 0);
    if (!bar.some(Boolean)) bar[MUST[role] != null ? MUST[role] : 0] = 2;
    if (role === 'snare' || role === 'clap' || role === 'snap') { if (!bar[4]) bar[4] = 2; if (!bar[12]) bar[12] = 2; }   // the backbeat always lands
    if (role === 'kick' || role === '808') {                                    // a kick needs more than the "1"
      bar[0] = bar[0] || 3;
      while (bar.filter(Boolean).length < (role === 'kick' ? 3 : 2)) bar[pick([6, 8, 10, 3, 14])] = 2;
    }
    if (role === 'hat' && bar.filter(Boolean).length < 6) [0, 2, 4, 6, 8, 10, 12, 14].forEach(i => { if (!bar[i]) bar[i] = 2; });
    return bar;
  }
  /**
   * A drum pattern for one lane: `role` is the drum (kick, snare, hat, 808 …), `bars` 1/2/4.
   * Returns step codes (0 off · 1 soft · 2 hit · 3 accent · tens = roll), Project.setPatternSteps-ready.
   */
  function drums(role, bars) {
    bars = Math.max(1, bars | 0);
    const first = drumBar(role);
    const out = [];
    for (let b = 0; b < bars; b++) {
      let bar = first.slice();
      if (b > 0 && role !== 'crash') {
        // later bars: the same groove with a change or two (the odds decide what's allowed to move)
        const odds = ODDS[role] || GENERIC;
        for (let k = 0; k < 2; k++) { const i = Math.floor(rnd() * SPB); if (odds[i] > 0.04 && i !== MUST[role]) bar[i] = bar[i] ? 0 : hitCode(role, i); }
      }
      if (role === 'crash' && b > 0) bar = new Array(SPB).fill(0);
      if (bars > 1 && b === bars - 1 && role !== 'crash') {                            // a little fill to round it off
        if (role === 'snare' || role === 'tom') { [13, 14, 15].forEach(i => { if (chance(0.55)) bar[i] = chance(0.5) ? 2 : 1; }); }
        if (role === 'hat' && chance(0.6)) bar[14] = pick([32, 42]);
      }
      out.push(...bar);
    }
    return out;
  }

  // ── notes ──
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const PROG = { major: [[0, 4, 5, 3], [0, 3, 4, 4], [0, 5, 3, 4]], minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 4]] };
  /** Rhythms of one beat (4 sixteenths) as note lengths; 0 = rest for that long. */
  const BEATS = { busy: [[4], [2, 2], [2, 1, 1], [1, 1, 2], [3, 1], [-2, 2], [-1, 1, 2]], calm: [[4], [4], [2, 2], [-4], [3, 1], [-2, 2]] };

  function keyOf(k) { return k && SCALES[k.scale] ? k : { root: 0, scale: 'minor' }; }
  /** The note for scale degree d (any whole number; 7 = an octave up) on top of the octave note `base`. */
  function degNote(k, base, d) {
    const sc = SCALES[k.scale];
    const oct = Math.floor(d / 7), i = ((d % 7) + 7) % 7;
    return base + k.root + oct * 12 + sc[i];
  }
  /** The C (octave note) to build on so the line sits in [lo, hi]. */
  function baseFor(lo, hi, centre) { return Math.floor(Math.min(Math.max(centre, lo + 6), hi - 6) / 12) * 12; }

  function rhythm(bars, style) {
    const out = [];                                                 // [{ s, l }]
    for (let s = 0; s < bars * SPB; s += 4) {
      let at = s;
      pick(BEATS[style]).forEach(len => { if (len > 0) out.push({ s: at, l: len }); at += Math.abs(len); });
    }
    return out;
  }

  /** A tune: a one-bar idea, said again with changes, ending at home on the key note. */
  function melodyLine(k, bars, lo, hi, mono) {
    const base = baseFor(lo, hi, 64);
    const idea = rhythm(1, 'busy');
    let d = pick([0, 2, 4]);
    const ideaPitch = idea.map(() => {
      const r = rnd();
      d += r < 0.35 ? 1 : r < 0.7 ? -1 : r < 0.85 ? pick([2, -2]) : pick([3, -3, 4, -4]);
      d = Math.max(-3, Math.min(10, d));
      return d;
    });
    const notes = [];
    for (let b = 0; b < bars; b++) {
      const last = b === bars - 1 && bars > 1;
      const shift = b % 2 === 1 ? pick([0, 0, 1, -1, 2]) : 0;          // the answer to the idea sits a little higher or lower
      idea.forEach((n, i) => {
        let deg = ideaPitch[i] + shift;
        if (b > 0 && chance(0.2)) deg += pick([1, -1]);                 // a passing change
        if (last && i === idea.length - 1) deg = deg > 3 ? 7 : 0;      // end at home
        let m = degNote(k, base, deg);
        while (m < lo) m += 12; while (m > hi) m -= 12;
        notes.push({ s: b * SPB + n.s, m: m, l: last && i === idea.length - 1 ? Math.max(n.l, SPB - n.s) : n.l, vel: n.s % 4 === 0 ? 0.9 : 0.72 });
      });
    }
    return mono ? oneAtATime(notes) : notes;
  }

  /** A bass line: the chord's root on the 1, a few pushes and octave jumps; the 808 can glide between them. */
  function bassLine(k, bars, lo, hi, slide) {
    const base = baseFor(lo, hi, 40);
    const prog = pick(PROG[k.scale]);
    const style = pick([[[0, 6], [8, 4], [14, 2]], [[0, 3], [3, 3], [6, 2], [10, 6]], [[0, 10], [10, 2], [12, 4]], [[0, 8], [8, 8]]]);
    const notes = [];
    for (let b = 0; b < bars; b++) {
      const deg = prog[b % prog.length];
      style.forEach(([s, l], i) => {
        let m = degNote(k, base, deg + (i > 0 && chance(0.25) ? pick([7, 4, 2]) : 0));
        while (m < lo) m += 12; while (m > hi) m -= 12;
        const n = { s: b * SPB + s, m: m, l: l, vel: i === 0 ? 0.95 : 0.8 };
        if (slide && i > 0 && chance(0.35)) n.sl = true;
        notes.push(n);
      });
    }
    return oneAtATime(notes);
  }

  /** Held chords: the progression's triads, a bar or half a bar each. */
  function chordLine(k, bars, lo, hi) {
    const base = baseFor(lo, hi, 60);
    const prog = pick(PROG[k.scale]);
    const half = chance(0.4);
    const notes = [];
    for (let b = 0; b < bars; b++) {
      const parts = half ? [[0, 8, prog[b % 4]], [8, 8, prog[(b + 1) % 4]]] : [[0, SPB, prog[b % 4]]];
      parts.forEach(([s, l, deg]) => [0, 2, 4].forEach(x => {
        let m = degNote(k, base, deg + x);
        while (m < lo) m += 12; while (m > hi) m -= 12;
        notes.push({ s: b * SPB + s, m: m, l: l, vel: 0.7 });
      }));
    }
    return notes;
  }

  /** A mono instrument can't play two notes at once: keep the first at each step and end each before the next. */
  function oneAtATime(notes) {
    notes.sort((a, b) => a.s - b.s);
    const out = [];
    notes.forEach(n => { if (out.length && out[out.length - 1].s === n.s) return; out.push(n); });
    out.forEach((n, i) => { const next = out[i + 1]; if (next) n.l = Math.max(1, Math.min(n.l, next.s - n.s)); });
    return out;
  }

  /**
   * Notes for an instrument track: a drum kit gets a beat on its rows, a bass a bass line, a held sound
   * (pad, strings, organ, choir) chords, anything else a tune. `key` is Project.key() (C minor if none).
   */
  function notes(t, key) {
    const k = keyOf(key);
    const bars = Math.max(1, t.bars | 0);
    const id = t.instrument;
    const [lo, hi] = Instruments.range(id) || [36, 84];
    if (Instruments.isKit && Instruments.isKit(id)) {
      const out = [];
      ['kick', 'snare', 'hat', 'openhat', '808'].forEach(role => {
        let row = -1;
        for (let m = lo; m <= hi; m++) if (Instruments.rowRole(id, m) === role) row = m;
        if (row < 0 || (role === 'openhat' && chance(0.5)) || (role === '808' && chance(0.4))) return;
        drums(role, bars).forEach((c, s) => { if (c) out.push({ s: s, m: row, l: 1, vel: c % 10 === 3 ? 1 : c % 10 === 1 ? 0.45 : 0.8 }); });
      });
      return out;
    }
    const p = Instruments.get(id) || {};
    const group = String(p.group || '').toLowerCase();
    const isBass = id === '808' || /bass/.test(group) || /bass/.test(String(p.label || '').toLowerCase()) || (hi <= 64);
    if (isBass) return bassLine(k, bars, lo, hi, Instruments.hasSlide(id));
    const held = /pad|string|organ|choir|ensemble|voice/.test(String(p.label || '').toLowerCase() + ' ' + group) && !Instruments.isMono(id);
    if (held && chance(0.75)) return chordLine(k, bars, lo, hi);
    return melodyLine(k, bars, lo, hi, Instruments.isMono(id));
  }

  return { drums, notes };
})();
