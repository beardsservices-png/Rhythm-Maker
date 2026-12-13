// stretch.js — make an audio clip longer or shorter without changing its pitch.
//
// Used so a loop cut at one tempo stays in time when the song's tempo changes
// (an audio track with `bpm` = the tempo the clip was made at). WSOLA: the clip
// is rebuilt from short overlapping slices of itself, each slice nudged (within
// ±12 ms) to where it lines up best with the one before, so beats don't smear
// and the pitch stays put. Treated as a loop: the end runs into the start, so a
// seamless loop stays seamless at its new length.
//
// Stretch.samples(channels, factor) works on plain Float32Arrays (no DOM, no
// Web Audio) so it can be tested anywhere; Stretch.buffer(ac, buf, factor) wraps
// it for an AudioBuffer. factor = new length / old length (150 -> 135 BPM = 1.11).

const Stretch = (() => {
  const wins = {};
  const hann = (N) => wins[N] || (wins[N] = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)));

  // Where the level jumps: a pick, a drum hit. The strongest within ~80 ms, well above the usual jump.
  function findAttacks(mono, sr) {
    const H = 256, n = Math.floor(mono.length / H), en = new Float32Array(n), out = [];
    for (let j = 0; j < n; j++) { let e = 0; for (let i = j * H; i < (j + 1) * H; i++) e += mono[i] * mono[i]; en[j] = Math.log(1e-9 + e); }
    const flux = new Float32Array(n);
    for (let j = 1; j < n; j++) flux[j] = Math.max(0, en[j] - Math.max(en[j - 1], j > 1 ? en[j - 2] : -Infinity));
    let mean = 0, sd = 0;
    for (let j = 0; j < n; j++) mean += flux[j] / n;
    for (let j = 0; j < n; j++) sd += (flux[j] - mean) ** 2 / n;
    sd = Math.sqrt(sd);
    const gap = Math.max(1, Math.round(0.08 * sr / H));
    for (let j = 0; j < n; j++) {
      if (flux[j] <= mean + 2.5 * sd) continue;
      let top = true;
      for (let d = -gap; d <= gap && top; d++) if (d && j + d >= 0 && j + d < n && flux[j + d] > flux[j]) top = false;
      if (!top) continue;
      // to the sample: the loudest point just after the jump
      let at = j * H, peak = 0;
      for (let i = Math.max(0, (j - 1) * H); i < Math.min(mono.length, (j + 1) * H); i++) { const v = Math.abs(mono[i]); if (v > peak) { peak = v; at = i; } }
      out.push(at);
    }
    // the clip's very first sample counts as an attack if it starts loud (a loop cut on a hit)
    let e0 = 0; for (let i = 0; i < Math.min(H, mono.length); i++) e0 += mono[i] * mono[i];
    if (n && !out.includes(0) && Math.log(1e-9 + e0) > mean + 2 && Math.log(1e-9 + e0) >= Math.max(...en.slice(0, 4)) - 1) out.unshift(0);
    return out;
  }

  // opts.frame: slice length in samples; opts.seek: how far a slice may move to line up; opts.sampleRate.
  function samples(channels, factor, opts) {
    // 1024-sample slices (~23 ms) kept riff attacks closest to the beat in tests on real loops (Dec 2026).
    const N = (opts && opts.frame) || 1024, HS = N / 2, SEEK = (opts && opts.seek) || N / 4;
    const sr = (opts && opts.sampleRate) || 44100;
    const win = hann(N);
    factor = Math.max(0.25, Math.min(4, factor || 1));
    const inLen = channels[0].length;
    const outLen = Math.max(1, Math.round(inLen * factor));
    if (Math.abs(factor - 1) < 1e-4 || inLen < 2 * N) {
      return channels.map(c => { const o = new Float32Array(outLen); o.set(c.subarray(0, Math.min(inLen, outLen))); return o; });
    }
    const f = outLen / inLen;                     // exact, so the loop closes
    const mono = new Float32Array(inLen);
    channels.forEach(c => { for (let i = 0; i < inLen; i++) mono[i] += c[i] / channels.length; });
    const wrap = (i) => ((i % inLen) + inLen) % inLen;
    const at = (i) => mono[wrap(i)];
    // Attacks are pinned: each lands exactly at its own time on the new beat (input q -> output q*f), and every
    // slice that covers that moment is placed so it does -- two neighbouring slices then carry the same audio there,
    // so the hit is played once and stays sharp. Between attacks the slices line up by ear (best match), which is
    // where the stretching happens.
    const found = (!opts || opts.transients !== false) ? findAttacks(mono, sr) : [];
    // It's a loop: attacks near either end also count one lap before / after, so slices across the wrap agree.
    const attacks = found.filter(q => q > inLen - 2 * N).map(q => q - inLen)
      .concat(found, found.filter(q => q < 2 * N).map(q => q + inLen));
    const ideal = attacks.map(q => q * f);
    const out = channels.map(() => new Float32Array(outLen));
    const wsum = new Float32Array(outLen);
    const first = -1, last = Math.ceil(outLen / HS);
    let prev = null, ai = 0;
    for (let k = first; k <= last; k++) {
      const o0 = k * HS;
      const nominal = Math.round(o0 / f);
      // an attack whose moment falls inside this slice (nearest its middle)
      let pos = null, bestD = Infinity;
      while (ai < ideal.length && ideal[ai] < o0 - HS) ai++;
      for (let j = Math.max(0, ai - 2); j < ideal.length && ideal[j] < o0 + N; j++) {
        if (ideal[j] < o0 - HS / 4) continue;         // a hit just before this slice still rings into it
        const d = Math.abs(ideal[j] - (o0 + HS));
        if (d < bestD) { bestD = d; pos = Math.round(attacks[j] + o0 - ideal[j]); }
      }
      if (pos === null && prev !== null) {
        const tpl = prev + HS;
        const score = (p, step) => {
          let sc = 0, e = 1e-9;
          for (let i = 0; i < HS; i += step) { const v = at(p + i); sc += v * at(tpl + i); e += v * v; }
          return sc / Math.sqrt(e);
        };
        let best = nominal, bs = -Infinity;
        for (let d = -SEEK; d <= SEEK; d += 4) { const sc = score(nominal + d, 4); if (sc > bs) { bs = sc; best = nominal + d; } }
        const coarse = best;
        for (let d = -3; d <= 3; d++) { const sc = score(coarse + d, 1); if (sc > bs) { bs = sc; best = coarse + d; } }
        pos = best;
      }
      if (pos === null) pos = nominal;
      for (let i = 0; i < N; i++) {
        const oi = ((o0 + i) % outLen + outLen) % outLen;
        const si = wrap(pos + i);
        const w = win[i];
        wsum[oi] += w;
        for (let c = 0; c < channels.length; c++) out[c][oi] += w * channels[c][si];
      }
      prev = pos;
    }
    for (let i = 0; i < outLen; i++) {
      const g = wsum[i] > 1e-3 ? 1 / wsum[i] : 0;
      for (let c = 0; c < out.length; c++) out[c][i] *= g;
    }
    return out;
  }

  function buffer(ac, buf, factor) {
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    const res = samples(chans, factor, { sampleRate: buf.sampleRate });
    const b = ac.createBuffer(buf.numberOfChannels, res[0].length, buf.sampleRate);
    res.forEach((d, c) => b.getChannelData(c).set(d));
    return b;
  }

  // Off the main thread: a stretch can take a second on a TV's chip, and the music must not wait for it.
  // Where this file was loaded from, read now (later there is no current script): the worker sits beside it.
  const here = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || '';
  let worker = null, nextId = 1;
  const waiting = new Map();
  function getWorker() {
    if (worker !== null) return worker;
    try {
      worker = new Worker(here ? new URL('stretch-worker.js', here).href : 'js/engine/stretch-worker.js');
      worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w.resolve(e.data.out); } };
      worker.onerror = () => { waiting.forEach(w => w.fallback()); waiting.clear(); worker = false; };
    } catch (_) { worker = false; }
    return worker;
  }
  /** Same as buffer(), on a background thread when there is one. Resolves to the new AudioBuffer. */
  function bufferAsync(ac, buf, factor) {
    const w = typeof Worker !== 'undefined' && typeof document !== 'undefined' ? getWorker() : false;
    if (!w) return Promise.resolve(buffer(ac, buf, factor));
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).slice());
    const id = nextId++;
    return new Promise((resolve) => {
      const done = (out) => {
        const b = ac.createBuffer(out.length, out[0].length, buf.sampleRate);
        out.forEach((d, c) => b.getChannelData(c).set(d));
        resolve(b);
      };
      waiting.set(id, { resolve: done, fallback: () => resolve(buffer(ac, buf, factor)) });
      w.postMessage({ id, channels: chans, factor, sampleRate: buf.sampleRate }, chans.map(c => c.buffer));
    });
  }

  return { samples, buffer, bufferAsync };
})();

if (typeof module !== 'undefined') module.exports = Stretch;
