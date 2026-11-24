// voice-notes.js — turn a few seconds of mouth sounds into pattern content.
//
//   VoiceNotes.humToNotes(buffer, { stepSec, steps, range })  -> [{ s, m, l, vel }]   a hummed / sung / whistled line
//   VoiceNotes.tapsToSteps(buffer, { stepSec, steps })        -> [0|1|2|3 …]          taps, clicks, beatbox hits
//
// The buffer starts exactly on a bar line (the Recorder snaps the take to one), so time 0 is step 0.
// Both are deliberately forgiving: a bathroom, a noisy room or an off-key hum still gives something
// useful to fix up, and what could not be heard is left out rather than invented.
//
// The pitch tracker is the same McLeod one Practice Mode and Tune use (pitch-detector.js).

const VoiceNotes = (() => {
  const mono = (b) => b.getChannelData(0);

  /** Half-rate copy (average of pairs): the pitch tracker is far cheaper there and a voice is under 1 kHz. */
  function half(x) {
    const out = new Float32Array(Math.floor(x.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = 0.5 * (x[2 * i] + x[2 * i + 1]);
    return out;
  }

  /** Fractional MIDI per frame (NaN = nothing pitched), plus each frame's loudness. */
  function pitchTrack(buffer) {
    const x = half(mono(buffer));
    const r2 = buffer.sampleRate / 2;
    const win = 1024, hop = Math.max(64, Math.round(r2 * 0.0133));
    const minLag = Math.floor(r2 / 600), maxLag = Math.ceil(r2 / 55);
    const frames = Math.max(0, Math.floor((x.length - win) / hop) + 1);
    const midi = new Float32Array(frames).fill(NaN), rms = new Float32Array(frames);
    const buf = new Float32Array(win);
    for (let k = 0; k < frames; k++) {
      const a = k * hop;
      for (let i = 0; i < win; i++) buf[i] = x[a + i];
      const r = PitchDetector.detectPitch(buf, r2, minLag, maxLag);
      rms[k] = r.rms;
      if (r.freq > 0 && r.clarity > 0.8) midi[k] = 69 + 12 * Math.log2(r.freq / 440);
    }
    // a lone pitched frame between silences is almost always a mis-read
    for (let k = 1; k < frames - 1; k++) {
      if (!Number.isNaN(midi[k]) && Number.isNaN(midi[k - 1]) && Number.isNaN(midi[k + 1])) midi[k] = NaN;
    }
    return { midi, rms, hopSec: hop / r2, winSec: win / r2 };
  }

  const median = (a) => { const s = a.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };

  function humToNotes(buffer, opts) {
    const { stepSec, steps, range } = opts;
    const { midi, rms, hopSec, winSec } = pitchTrack(buffer);
    // frame k is centred half a window in
    const timeOf = (k) => k * hopSec + winSec / 2;
    const segs = [];
    let cur = null;
    for (let k = 0; k < midi.length; k++) {
      if (Number.isNaN(midi[k])) {
        if (cur && k - cur.last > 3) { segs.push(cur); cur = null; }
        continue;
      }
      if (!cur) cur = { first: k, last: k, p: [midi[k]], e: [rms[k]] };
      else if (Math.abs(midi[k] - median(cur.p)) > 0.8) { segs.push(cur); cur = { first: k, last: k, p: [midi[k]], e: [rms[k]] }; }
      else { cur.p.push(midi[k]); cur.e.push(rms[k]); cur.last = k; }
    }
    if (cur) segs.push(cur);

    const peak = Math.max(1e-6, ...segs.map(s => Math.max(...s.e)));
    const by = new Map();
    segs.forEach(sg => {
      const dur = (sg.last - sg.first + 1) * hopSec;
      if (dur < 0.07 || sg.p.length < 4) return;
      let m = Math.round(median(sg.p));
      if (range) { while (m < range[0]) m += 12; while (m > range[1]) m -= 12; }   // fold into what the instrument can play
      const s = Math.round((timeOf(sg.first) - winSec / 2) / stepSec);
      if (s < 0 || s >= steps) return;
      const l = Math.max(1, Math.min(steps - s, Math.round(dur / stepSec)));
      const vel = Math.max(0.45, Math.min(1, 0.45 + 0.55 * (sg.e.reduce((a, b) => a + b, 0) / sg.e.length) / peak));
      const old = by.get(s);
      if (!old || l > old.l) by.set(s, { s, m, l, vel: Math.round(vel * 20) / 20 });
    });
    const notes = Array.from(by.values()).sort((a, b) => a.s - b.s);
    for (let i = 0; i < notes.length - 1; i++) notes[i].l = Math.max(1, Math.min(notes[i].l, notes[i + 1].s - notes[i].s));
    return notes;
  }

  function tapsToSteps(buffer, opts) {
    const { stepSec, steps } = opts;
    const x = mono(buffer), rate = buffer.sampleRate;
    const hop = Math.max(32, Math.round(rate * 0.004));
    const n = Math.floor(x.length / hop);
    // sharpness: how much the signal changes sample to sample (a click is, a hum is not)
    const E = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let s = 0;
      for (let i = k * hop + 1; i < (k + 1) * hop; i++) s += Math.abs(x[i] - x[i - 1]);
      E[k] = s / hop;
    }
    const L = Array.from(E, v => Math.log(1 + 200 * v));
    const flux = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let m = 0, c = 0;
      for (let j = Math.max(0, k - 8); j < k; j++) { m += L[j]; c++; }
      flux[k] = Math.max(0, L[k] - (c ? m / c : 0));
    }
    const top = Math.max(1e-6, ...flux);
    const thr = Math.max(0.2 * top, 0.2);          // a room's own noise flutters below this
    const minGap = Math.round(0.06 / (hop / rate));
    const hits = [];
    for (let k = 0; k < n; k++) {
      // a tap right on the bar line is in the very first frame, so the edges count too
      if (flux[k] < thr || (k > 0 && flux[k] < flux[k - 1]) || (k < n - 1 && flux[k] < flux[k + 1])) continue;
      if (hits.length && k - hits[hits.length - 1].k < minGap) { if (flux[k] > hits[hits.length - 1].f) hits[hits.length - 1] = { k, f: flux[k] }; continue; }
      hits.push({ k, f: flux[k] });
    }
    const out = new Array(steps).fill(0);
    // how hard each tap was: its peak level just after the click (the detection above works on a log scale)
    const peakAfter = (k) => { let m = 0; const a = k * hop, z = Math.min(x.length, a + Math.round(rate * 0.02)); for (let i = a; i < z; i++) m = Math.max(m, Math.abs(x[i])); return m; };
    hits.forEach(h => { h.a = peakAfter(h.k); });
    const loud = Math.max(1e-6, ...hits.map(h => h.a));
    // anything under ~a fifth of the loudest tap is room noise, not a tap
    hits.splice(0, hits.length, ...hits.filter(h => h.a >= 0.2 * loud));
    hits.forEach(h => {
      const s = Math.round((h.k * hop / rate) / stepSec);
      if (s < 0 || s >= steps) return;
      const v = h.a / loud;
      out[s] = Math.max(out[s], v > 0.75 ? 3 : v < 0.3 ? 1 : 2);        // accent / normal / soft
    });
    return out;
  }

  return { humToNotes, tapsToSteps, pitchTrack };
})();
