// flute-songs.js — Flute Hero's songbook (Dec 2026): well-known tunes written out for a beginner flute, with a
// small band (piano chords, a bass, a click). PUBLIC DOMAIN ONLY: folk songs, nursery tunes, hymns, carols and
// classical themes old enough to be free in the US. This repo is public; a copyrighted song (even simplified) does
// not go here — it goes into his own password-protected library through the song-to-studio skill.
//
// Notation: notes "E5 D5 C5:8 | …" — pitch (C4 = middle C; r = rest), then :steps (a sixteenth = 1, quarter = 4,
// default 4); a "~" ties into the next note of the same pitch. "|" is a bar line and is CHECKED (tests): every bar
// adds up to the bar, except a pickup (pickup: true = the first group is the lead-in before bar 1).
// Chords: one group per full bar ("C | F:8 C:8 | G7 | …"); a chord without :steps fills the rest of its bar.
// bar = steps per bar (16 for 4/4, 12 for 3/4 and 6/8); beat = steps per click (4, or 6 for 6/8).
//
// bookSpec(song) turns one into a Studio song spec (the Templates.fromSpec shape): a one-bar click count-in, then
// tracks Flute / Chords / Bass / Click (numbered "Flute 2"… past 16 Studio bars, like the long Bach pieces).

const FluteSongs = (() => {
  const SONGS = [
    // ── level 1: a few notes, mostly quarter notes ──
    { id: 'hot-cross', label: 'Hot Cross Buns', level: 1, bpm: 90, bar: 16,
      notes: 'E5 D5 C5:8 | E5 D5 C5:8 | C5:2 C5:2 C5:2 C5:2 D5:2 D5:2 D5:2 D5:2 | E5 D5 C5:8',
      chords: 'C | C | C:8 G:8 | C:4 G:4 C:8' },
    { id: 'mary', label: 'Mary Had a Little Lamb', sub: 'also Merrily We Roll Along', level: 1, bpm: 96, bar: 16,
      notes: 'E5 D5 C5 D5 | E5 E5 E5:8 | D5 D5 D5:8 | E5 G5 G5:8 | E5 D5 C5 D5 | E5 E5 E5 E5 | D5 D5 E5 D5 | C5:16',
      chords: 'C | C | G | C | C | C | G | C' },
    { id: 'au-clair', label: 'Au Clair de la Lune', level: 1, bpm: 92, bar: 16,
      notes: 'C5 C5 C5 D5 | E5:8 D5:8 | C5 E5 D5 D5 | C5:16 | C5 C5 C5 D5 | E5:8 D5:8 | C5 E5 D5 D5 | C5:16 | D5 D5 D5 D5 | A4:8 A4:8 | D5 C5 B4 A4 | G4:16 | C5 C5 C5 D5 | E5:8 D5:8 | C5 E5 D5 D5 | C5:16',
      chords: 'C | C:8 G:8 | C:8 G:8 | C | C | C:8 G:8 | C:8 G:8 | C | G | D | G:8 D:8 | G | C | C:8 G:8 | C:8 G:8 | C' },
    { id: 'lightly-row', label: 'Lightly Row', level: 1, bpm: 100, bar: 16,
      notes: 'G5 E5 E5:8 | F5 D5 D5:8 | C5 D5 E5 F5 | G5 G5 G5:8 | G5 E5 E5 E5 | F5 D5 D5 D5 | C5 E5 G5 G5 | E5 E5 E5:8 | D5 D5 D5 D5 | D5 E5 F5:8 | E5 E5 E5 E5 | E5 F5 G5:8 | G5 E5 E5:8 | F5 D5 D5:8 | C5 E5 G5 G5 | C5:16',
      chords: 'C | G7 | C | C | C | G | C | C | G | G7 | C | C | C | G7 | C | C' },
    { id: 'canon', label: 'Canon in D (the famous part)', sub: 'Pachelbel, slow half notes', level: 1, bpm: 72, bar: 16,
      notes: 'F#5:8 E5:8 | D5:8 C#5:8 | B4:8 A4:8 | B4:8 C#5:8 | F#5:8 E5:8 | D5:8 C#5:8 | B4:8 A4:8 | B4:8 C#5:8 | D5:16',
      chords: 'D:8 A:8 | Bm:8 F#m:8 | G:8 D:8 | G:8 A:8 | D:8 A:8 | Bm:8 F#m:8 | G:8 D:8 | G:8 A:8 | D' },
    // ── level 2: longer tunes, eighth notes, a wider range ──
    { id: 'twinkle', label: 'Twinkle, Twinkle, Little Star', level: 2, bpm: 96, bar: 16,
      notes: 'C5 C5 G5 G5 | A5 A5 G5:8 | F5 F5 E5 E5 | D5 D5 C5:8 | G5 G5 F5 F5 | E5 E5 D5:8 | G5 G5 F5 F5 | E5 E5 D5:8 | C5 C5 G5 G5 | A5 A5 G5:8 | F5 F5 E5 E5 | D5 D5 C5:8',
      chords: 'C | F:8 C:8 | F:8 C:8 | G:8 C:8 | C:8 F:8 | C:8 G:8 | C:8 F:8 | C:8 G:8 | C | F:8 C:8 | F:8 C:8 | G:8 C:8' },
    { id: 'frere-jacques', label: 'Frère Jacques', sub: 'Are You Sleeping', level: 2, bpm: 100, bar: 16,
      notes: 'C5 D5 E5 C5 | C5 D5 E5 C5 | E5 F5 G5:8 | E5 F5 G5:8 | G5:2 A5:2 G5:2 F5:2 E5 C5 | G5:2 A5:2 G5:2 F5:2 E5 C5 | C5 G4 C5:8 | C5 G4 C5:8',
      chords: 'C | C | C | C | C | C | C:4 G:4 C:8 | C:4 G:4 C:8' },
    { id: 'london-bridge', label: 'London Bridge', level: 2, bpm: 100, bar: 16,
      notes: 'G5:6 A5:2 G5 F5 | E5 F5 G5:8 | D5 E5 F5:8 | E5 F5 G5:8 | G5:6 A5:2 G5 F5 | E5 F5 G5:8 | D5:8 G5:8 | E5 C5:12',
      chords: 'C | C | G | C | C | C | G | C' },
    { id: 'ode', label: 'Ode to Joy', sub: 'Beethoven, Symphony No. 9', level: 2, bpm: 104, bar: 16,
      notes: 'E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | E5:6 D5:2 D5:8 | E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | D5:6 C5:2 C5:8 | D5 D5 E5 C5 | D5 E5:2 F5:2 E5 C5 | D5 E5:2 F5:2 E5 D5 | C5 D5 G4:8 | E5 E5 F5 G5 | G5 F5 E5 D5 | C5 C5 D5 E5 | D5:6 C5:2 C5:8',
      chords: 'C | G | C | C:8 G:8 | C | G | C | G:8 C:8 | G:8 C:8 | G:8 C:8 | G | C:8 G:8 | C | G | C | G:8 C:8' },
    { id: 'yankee-doodle', label: 'Yankee Doodle', level: 2, bpm: 112, bar: 16,
      notes: 'C5 C5 D5 E5 | C5 E5 D5 G4 | C5 C5 D5 E5 | C5:8 B4:8 | C5 C5 D5 E5 | F5 E5 D5 C5 | B4 G4 A4 B4 | C5:8 C5:8',
      chords: 'C | C:8 G:8 | C | C:8 G:8 | C | F:8 C:8 | G | C' },
    { id: 'row-boat', label: 'Row, Row, Row Your Boat', sub: 'in 6/8: two beats a bar', level: 2, bpm: 90, bar: 12, beat: 6,
      notes: 'C5:6 C5:6 | C5:4 D5:2 E5:6 | E5:4 D5:2 E5:4 F5:2 | G5:12 | C6:2 C6:2 C6:2 G5:2 G5:2 G5:2 | E5:2 E5:2 E5:2 C5:2 C5:2 C5:2 | G5:4 F5:2 E5:4 D5:2 | C5:12',
      chords: 'C | C | C | C | C | C | G | C' },
    { id: 'happy-birthday', label: 'Happy Birthday', sub: 'in 3/4, starts on a lead-in', level: 2, bpm: 100, bar: 12, pickup: true,
      notes: 'G4:3 G4:1 | A4 G4 C5 | B4:8 G4:3 G4:1 | A4 G4 D5 | C5:8 G4:3 G4:1 | G5 E5 C5 | B4 A4 F5:3 F5:1 | E5 C5 D5 | C5:12',
      chords: 'C | G | G | C | C | F | C:8 G:4 | C' },
    { id: 'merry-christmas', label: 'We Wish You a Merry Christmas', sub: 'in 3/4', level: 2, bpm: 112, bar: 12, pickup: true,
      notes: 'G4 | C5 C5:2 D5:2 C5:2 B4:2 | A4 A4 A4 | D5 D5:2 E5:2 D5:2 C5:2 | B4 G4 G4 | E5 E5:2 F5:2 E5:2 D5:2 | C5 A4 G4:2 G4:2 | A4 D5 B4 | C5:12',
      chords: 'C | F | D7 | G | E7 | Am | F:4 G:8 | C' },
    { id: 'jingle-bells', label: 'Jingle Bells (chorus)', level: 2, bpm: 112, bar: 16,
      notes: 'E5 E5 E5:8 | E5 E5 E5:8 | E5 G5 C5:6 D5:2 | E5:16 | F5 F5 F5:6 F5:2 | F5 E5 E5 E5:2 E5:2 | E5 D5 D5 E5 | D5:8 G5:8 | E5 E5 E5:8 | E5 E5 E5:8 | E5 G5 C5:6 D5:2 | E5:16 | F5 F5 F5 F5 | F5 E5 E5 E5:2 E5:2 | G5 G5 F5 D5 | C5:16',
      chords: 'C | C | C | C | F | C | D7 | G7 | C | C | C | C | F | C | G7 | C' },
    // ── level 3: long notes held through, dotted rhythms, F major (B-flat) ──
    { id: 'amazing-grace', label: 'Amazing Grace', sub: 'in 3/4, starts on a lead-in', level: 3, bpm: 84, bar: 12, pickup: true,
      notes: 'D5 | G5:8 B5:2 G5:2 | B5:8 A5:4 | G5:8 E5:4 | D5:8 D5:4 | G5:8 B5:2 G5:2 | B5:8 A5:4 | D6:12~ | D6:8 B5:4 | D6:8 B5:2 G5:2 | B5:8 A5:4 | G5:8 E5:4 | D5:8 D5:4 | G5:8 B5:2 G5:2 | B5:8 A5:4 | G5:12',
      chords: 'G | G | C | G | G | G | D | D:8 G:4 | G | G | C | G | G | D | G' },
    { id: 'silent-night', label: 'Silent Night', sub: 'in 6/8, F major (B-flat)', level: 3, bpm: 76, bar: 12, beat: 6,
      notes: 'C5:3 D5:1 C5:2 A4:6 | C5:3 D5:1 C5:2 A4:6 | G5:4 G5:2 E5:6 | F5:4 F5:2 C5:6 | D5:4 D5:2 F5:3 E5:1 D5:2 | C5:3 D5:1 C5:2 A4:6 | D5:4 D5:2 F5:3 E5:1 D5:2 | C5:3 D5:1 C5:2 A4:6 | G5:4 G5:2 Bb5:3 G5:1 E5:2 | F5:6 A5:6 | F5:3 C5:1 A4:2 C5:3 Bb4:1 G4:2 | F4:12',
      chords: 'F | F | C | F | Bb | F | Bb | F | C | F | F:6 C:6 | F' },
    { id: 'auld-lang-syne', label: 'Auld Lang Syne', sub: 'the verse, starts on a lead-in', level: 3, bpm: 84, bar: 16, pickup: true,
      notes: 'G4 | C5:6 B4:2 C5 E5 | D5:6 C5:2 D5 E5 | C5:6 C5:2 E5 G5 | A5:12 A5:4 | G5:6 E5:2 E5 C5 | D5:6 C5:2 D5 E5 | C5:6 A4:2 A4 G4 | C5:16',
      chords: 'C | G | C | F | C | G | F:8 G:8 | C' }
  ];

  const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function midiOf(p) {
    const m = String(p).match(/^([A-G])([#b]?)(\d)$/);
    if (!m) return null;
    return (+m[3] + 1) * 12 + LETTER[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  }
  /** [[{ p, midi, len, tie }...] per bar] — the written bars, for checking and for building. */
  function bars(text) {
    return String(text).split('|').map(b => b.trim()).filter(Boolean).map(b => b.split(/\s+/).map(tok => {
      const m = tok.match(/^(r|[A-G][#b]?\d)(?::(\d+))?(~)?$/);
      if (!m) throw new Error('Bad note "' + tok + '"');
      return { p: m[1], midi: m[1] === 'r' ? null : midiOf(m[1]), len: m[2] ? +m[2] : 4, tie: !!m[3] };
    }));
  }
  function chordBars(text, barLen) {
    return String(text).split('|').map(b => b.trim()).filter(Boolean).map(b => {
      const toks = b.split(/\s+/).map(t => { const m = t.match(/^([A-G][#b]?)(m7|m|7|maj7)?(?::(\d+))?$/); if (!m) throw new Error('Bad chord "' + t + '"'); return { root: m[1], q: m[2] || '', len: m[3] ? +m[3] : null }; });
      const fixed = toks.reduce((n, t) => n + (t.len || 0), 0), free = toks.filter(t => !t.len).length;
      toks.forEach(t => { if (!t.len) t.len = free ? (barLen - fixed) / free : 0; });
      return toks;
    });
  }
  /** Problems with a song's writing: bars that do not add up, chords that do not match the bars. */
  function check(song) {
    const out = [], bs = bars(song.notes), barLen = song.bar;
    bs.forEach((b, i) => {
      const sum = b.reduce((n, x) => n + x.len, 0);
      if (i === 0 && song.pickup) { if (sum >= barLen) out.push('the lead-in is a whole bar'); return; }
      if (sum !== barLen) out.push(`bar ${i + (song.pickup ? 0 : 1)} adds up to ${sum}, not ${barLen}`);
    });
    const full = bs.length - (song.pickup ? 1 : 0), cb = chordBars(song.chords, barLen);
    if (cb.length !== full) out.push(`${cb.length} chord bars for ${full} bars`);
    cb.forEach((b, i) => { const s = b.reduce((n, x) => n + x.len, 0); if (s !== barLen) out.push(`chord bar ${i + 1} adds up to ${s}`); });
    return out;
  }

  function triad(root, q, shift) {
    const pc = (LETTER[root[0]] + (root[1] === '#' ? 1 : root[1] === 'b' ? -1 : 0) + (shift || 0) % 12 + 24) % 12;
    let r = 48 + pc; if (r < 52) r += 12;                      // voiced around middle C, under the flute
    const third = q === 'm' || q === 'm7' ? 3 : 4;
    const notes = [r, r + third, r + 7];
    if (q === '7' || q === 'm7') notes.push(r + 10); else if (q === 'maj7') notes.push(r + 11);
    return { pc, notes };
  }

  /** opts (guitar lessons): transpose = semitones for the tune (chords follow, re-voiced); lead = { name, instrument }. */
  function bookSpec(song, opts) {
    const o = opts || {}, T = o.transpose || 0, part = o.lead || { name: 'Flute', instrument: 'real-flute' };
    const barLen = song.bar, beat = song.beat || 4, bs = bars(song.notes);
    const lead = song.pickup ? bs[0].reduce((n, x) => n + x.len, 0) : 0;
    let s = barLen - lead;                                     // one bar of click first; a lead-in sits at its end
    const mel = [];
    bs.forEach(b => b.forEach(x => {
      const prev = mel[mel.length - 1];
      if (x.midi != null && prev && prev.tie && prev.midi === x.midi + T && prev.s + prev.l === s) { prev.l += x.len; prev.tie = x.tie; }
      else if (x.midi != null) mel.push({ s, midi: x.midi + T, l: x.len, tie: x.tie });
      s += x.len;
    }));
    const end = s;
    const chords = [], bass = [];
    let cs = barLen;
    chordBars(song.chords, barLen).forEach(b => b.forEach(c => {
      const t = triad(c.root, c.q, T);
      t.notes.forEach(m => chords.push([cs, m, c.len]));
      bass.push([cs, 36 + t.pc, c.len]);
      cs += c.len;
    }));
    const clicks = [];
    for (let t = 0; t < end; t += beat) clicks.push([t, t % barLen === 0 ? 3 : 2]);
    // pack into the Studio's shape: 4 patterns of 4 bars per track, a new numbered track every 16 bars
    const GROUP = 256, BLOCK = 64, groups = Math.max(1, Math.ceil(end / GROUP)), L = 'ABCD';
    const nm = (base, g) => groups > 1 ? `${base} ${g + 1}` : base;
    const synth = (base, instrument, events) => Array.from({ length: groups }, (_, g) => {
      const t = { name: nm(base, g), instrument, bars: 4, A: [], B: [], C: [], D: [] };
      events.forEach(([st, m, l]) => { if (st >= g * GROUP && st < (g + 1) * GROUP) { const k = Math.floor((st - g * GROUP) / BLOCK); t[L[k]].push([st - g * GROUP - k * BLOCK, m, l]); } });
      return t;
    });
    const lane = (base, role, hits) => Array.from({ length: groups }, (_, g) => {
      const t = { name: nm(base, g), role, bars: 4 };
      for (let k = 0; k < 4; k++) {
        const arr = new Array(BLOCK).fill('.');
        hits.forEach(([st, lv]) => { const o = st - g * GROUP - k * BLOCK; if (o >= 0 && o < BLOCK) arr[o] = lv === 3 ? 'X' : lv === 1 ? 'o' : 'x'; });
        t[L[k]] = arr.join('');
      }
      return t;
    });
    let drums = lane('Click', 'rim', clicks);
    const drumNames = ['Click'];
    if (o.beat === 'rock' && barLen === 16) {
      // a plain rock beat under the count-in and the song (guitar jams): kick on 1 and 3, snare on 2 and 4, hats on the eighths
      const kick = [], snare = [], hat = [];
      for (let t = barLen; t < end; t += 4) { const b = (t - barLen) % 16; if (b === 0 || b === 8) kick.push([t, 2]); else snare.push([t, 2]); }
      for (let t = barLen; t < end; t += 2) hat.push([t, (t - barLen) % 4 ? 1 : 2]);
      drums = drums.concat(lane('Kick', 'kick', kick), lane('Snare', 'snare', snare), lane('Hat', 'hat', hat));
      drumNames.push('Kick', 'Snare', 'Hat');
    }
    const synths = [].concat(synth(part.name, part.instrument, mel.map(n => [n.s, n.midi, n.l])), synth('Chords', 'real-piano', chords), synth('Bass', 'real-cello', bass));
    const sections = Array.from({ length: groups }, (_, g) => {
      const nb = Math.min(16, Math.ceil((end - g * GROUP) / 16));
      const letters = Array.from({ length: nb }, (_, b) => L[Math.floor(b / 4)]).join('');
      const play = {}; [part.name, 'Chords', 'Bass'].concat(drumNames).forEach(base => { play[nm(base, g)] = letters; });
      return { name: groups > 1 ? `Part ${g + 1}` : song.label, bars: nb, play };
    });
    return { id: 'book-' + song.id, label: song.label, bpm: song.bpm, kit: 'acoustic', swing: 0, key: null, drums, synths, sections };
  }

  /** The chords as they fall in bookSpec's song (after its one-bar count-in): [{ s, len, chord }] in sixteenths. */
  function chordTimeline(song) {
    let cs = song.bar; const out = [];
    chordBars(song.chords, song.bar).forEach(b => b.forEach(c => { out.push({ s: cs, len: c.len, chord: c.root + c.q }); cs += c.len; }));
    return out;
  }
  /** Every note of the tune, as written (for fitting it to another instrument's range). */
  const tuneMidis = song => bars(song.notes).flat().filter(x => x.midi != null).map(x => x.midi);
  return { SONGS, bars, check, bookSpec, chordTimeline, tuneMidis, midiOf, byId: id => SONGS.find(s => s.id === id) || null };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FluteSongs;
