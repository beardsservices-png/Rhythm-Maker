// sequencer.js — turns the Project into sound, one sixteenth at a time.
//
// One PLAYER walks every track on every step: drum lanes fire hits, melodic
// tracks start notes, audio tracks queue a bar of their clip. The same player
// runs live (driven by the Transport, into the mixer strips) and offline
// (driven by a plain loop, into an OfflineAudioContext for the .wav export) —
// so the file you download is the arrangement you heard, by construction.
//
// What plays where is decided per bar:
//   pattern mode — each track's live pattern, looping at its own length
//   song mode    — the section's cell for that track and bar (or OFF), with
//                  the section's solo applied. Patterns restart at each
//                  section, so a 2-bar riff always starts on its section.
//
// Audio tracks are queued ONE BAR AT A TIME (buffer offset = where that bar
// sits in the clip). That makes bar mutes, section changes and pause/resume
// trivially exact — there is no long-running source to keep in phase.

const Sequencer = (() => {
  const SPB = 16;

  function cut(h, when) {
    if (!h) return;
    if (h.cut) h.cut(when); else if (!h.stopped) h.release(when);
  }

  /**
   * @param target {ac, out(trackId) -> AudioNode, live?: bool, audible?(trackId) -> bool}
   */
  function createPlayer(target) {
    const ac = target.ac;
    let abs = 0;
    let fresh = true;
    const mono = new Map();      // trackId -> { h, end }
    const poly = [];             // { h, end(time) }
    const sources = new Set();

    /** A hit or note set left/right by hand goes through its own panner. */
    function panned(dest, pan) {
      if (!pan || !ac.createStereoPanner) return dest;
      const p = ac.createStereoPanner();
      p.pan.value = pan;
      p.connect(dest);
      return p;
    }

    function stateFor(t, ev) {
      if (ev.songMode) return Project.songStateAt(t, ev.bar);
      return { v: t.live, phase: ev.bar };
    }

    function playAudioBar(t, st, ev) {
      const buf = Project.playbackAudio(t);
      if (!buf) return;
      const barSec = SPB * ev.stepDur;
      const into = ev.stepInBar * ev.stepDur;
      const offset = (((st.phase % t.bars) + t.bars) % t.bars) * barSec + into;
      if (offset >= buf.duration) return;
      const src = ac.createBufferSource();
      src.buffer = buf;
      const g = ac.createGain();
      g.gain.value = t.gain == null ? 1 : t.gain;
      src.connect(g).connect(target.out(t.id));
      src.start(ev.time, offset, Math.min(barSec - into, buf.duration - offset));
      if (target.onHit) target.onHit(t.id, ev.time);
      sources.add(src);
      src.onended = () => sources.delete(src);
    }

    function playNotes(t, pat, idx, ev) {
      const out = target.out(t.id);
      if (t.instrument === '808' || Instruments.isMono(t.instrument)) {
        const n = pat.find(x => x.s === idx);
        if (!n) return;
        const cur = mono.get(t.id);
        const vel = n.vel == null ? 0.9 : n.vel;
        if (n.sl && cur && !cur.h.stopped && cur.end >= abs) {
          // Glide the note that's still sounding instead of restarting it —
          // the 808 slide.
          cur.h.slideTo(n.m, Math.min(0.12, ev.stepDur * 0.7), ev.time);
          cur.end = abs + n.l;
        } else {
          if (cur && !cur.h.stopped) cur.h.release(ev.time);
          const h = Instruments.noteOn(ac, panned(out, n.pan), t.instrument, n.m, vel, ev.time, t.params);
          if (h) mono.set(t.id, { h, end: abs + n.l });
          if (target.onHit) target.onHit(t.id, ev.time);
        }
        return;
      }
      for (const n of pat) {
        if (n.s !== idx) continue;
        const h = Instruments.noteOn(ac, panned(out, n.pan), t.instrument, n.m, n.vel == null ? 0.85 : n.vel, ev.time, t.params);
        if (!h) continue;
        if (target.onHit) target.onHit(t.id, ev.time);
        // ev.time is already swung; a note ending on an off-beat ends swung too.
        const endStep = idx + n.l;
        const end = ev.time - swingOf(ev, idx % 16) + n.l * ev.stepDur + swingOf(ev, endStep % 16);
        h.release(end);
        poly.push({ h, end });
      }
    }

    /** Swing pushes every second sixteenth late. */
    function swingOf(ev, stepInBar) {
      return (stepInBar % 2 === 1) ? Project.swing() * ev.stepDur : 0;
    }

    /** Sidechain pump: every kick ducks the tracks that have Pump turned up. */
    function pump(at) {
      if (!target.duck) return;
      for (const t of Project.tracks()) {
        if (!t.pump) continue;
        const g = target.duck(t.id);
        if (!g) continue;
        g.gain.setTargetAtTime(1 - t.pump, at, 0.004);
        g.gain.setTargetAtTime(1, at + 0.035, 0.09);
      }
    }

    /**
     * @param ev {time, bar, stepInBar, stepDur, songMode}
     */
    function step(ev) {
      if (target.live && ev.stepInBar === 0 && !ev.songMode) Project.applyPending();
      for (const t of Project.tracks()) {
        if (target.audible && !target.audible(t.id)) continue;
        const st = stateFor(t, ev);
        if (t.kind === 'audio') {
          if (st.v >= 0 && (ev.stepInBar === 0 || fresh)) playAudioBar(t, st, ev);
          continue;
        }
        if (st.v < 0 || !t.patterns) continue;
        const pat = t.patterns[st.v];
        if (!pat) continue;
        const len = t.bars * SPB;
        const idx = ((((st.phase % t.bars) + t.bars) % t.bars) * SPB + ev.stepInBar) % len;
        if (t.kind === 'drum') {
          const info = Project.stepInfo(pat[idx]);
          if (info) {
            const t0 = ev.time + swingOf(ev, ev.stepInBar);
            // A roll squeezes 2–4 hits into the sixteenth; the follow-ups a
            // touch softer so it rolls rather than machine-guns.
            const dest = panned(target.out(t.id), info.pan);
            for (let k = 0; k < info.roll; k++) {
              DrumKits.hit(ac, dest, t.sound, t0 + k * ev.stepDur / info.roll, info.vel * (k ? 0.8 : 1));
            }
            if (target.onHit) target.onHit(t.id, t0);
            if (t.sound.role === 'kick') pump(t0);
          }
        } else {
          playNotes(t, pat, idx, Object.assign({}, ev, { time: ev.time + swingOf(ev, ev.stepInBar) }));
        }
      }
      // Mono notes end when their length runs out — unless a slide on this
      // very step picked them up, which playNotes has already done.
      mono.forEach((m) => {
        if (!m.h.stopped && m.end <= abs) m.h.release(ev.time - ev.stepDur * 0.08);
      });
      if (poly.length > 64) {
        const now = ac.currentTime;
        for (let i = poly.length - 1; i >= 0; i--) if (poly[i].end < now) poly.splice(i, 1);
      }
      if (target.click && ev.stepInBar % 4 === 0) target.click(ev.time, ev.stepInBar === 0);
      fresh = false;
      abs++;
    }

    function stopAll() {
      const now = ac.currentTime;
      mono.forEach(m => cut(m.h, now));
      mono.clear();
      poly.forEach(p => cut(p.h, now));
      poly.length = 0;
      sources.forEach(s => { try { s.stop(now + 0.01); } catch (_) {} });
      sources.clear();
      abs = 0;
      fresh = true;
    }

    return { step, stopAll };
  }

  // ── live wiring ────────────────────────────────────────────────────
  let ctx = null;
  let live = null;
  let liveBus = null;                 // everything played by hand, for recording
  const liveIns = new Map();          // trackId -> GainNode
  const history = [];                 // recent scheduled steps, for note recording
  let wasPlaying = false;

  function syncMixer() {
    if (!ctx) return;
    const ids = new Set(Project.tracks().map(t => t.id));
    Project.tracks().forEach(t => {
      if (!Mixer.get(t.id)) {
        Mixer.addTrack(t.id, t.name, { volume: t.kind === 'drum' ? 0.85 : 0.8 });
      } else {
        Mixer.setLabel(t.id, t.name);
      }
      const ch = t.character || {};
      Mixer.setCharacter(t.id, ch.id || 'none', ch.amount);
    });
    Mixer.ids().forEach(id => {
      if (!ids.has(id)) {
        Mixer.removeTrack(id);
        const li = liveIns.get(id);
        if (li) { li.disconnect(); liveIns.delete(id); }
      }
    });
    Mixer.setOrder(Project.tracks().map(t => t.id));
  }

  // "Loop just this section": in song mode, play one section round and round
  // instead of the whole song. Not saved with the song — it's how you listen.
  let loopSec = null;
  const loopFns = new Set();
  function loopedIndex() {
    if (!loopSec) return -1;
    return Project.sections().findIndex(s => s.id === loopSec);
  }
  function syncLoop() {
    const i = loopedIndex();
    if (loopSec && i < 0) { loopSec = null; loopFns.forEach(fn => fn(null)); }
    if (Project.mode() === 'song' && i >= 0) {
      Transport.setLoop(Project.sectionStart(i) * SPB, Project.sections()[i].bars * SPB, true);
    } else if (Project.mode() === 'song') Transport.setLoop(0, Math.max(1, Project.songBars()) * SPB, true);
    else Transport.setLoop(0, SPB, false);
  }
  function loopSection(id) {
    loopSec = id || null;
    syncLoop();
    const i = loopedIndex();
    const from = i >= 0 ? Project.sectionStart(i) * SPB : 0;
    // Jump there now rather than finishing the bar you're in somewhere else.
    if (Transport.isPlaying && i >= 0) { Transport.stop(); Transport.seekTo(from); Transport.play(); }
    else if (!Transport.isPlaying) Transport.seekTo(from);
    loopFns.forEach(fn => fn(loopSec));
  }

  // ── "what's making sound": hits surface on screen when they're heard ──
  const hitQueue = [];
  const hitFns = new Set();
  let hitRaf = 0;
  function drainDueHits() {
    if (ctx && hitQueue.length) {
      const now = ctx.currentTime;
      const due = new Set();
      for (let i = hitQueue.length - 1; i >= 0; i--) {
        if (hitQueue[i].time <= now) { due.add(hitQueue[i].id); hitQueue.splice(i, 1); }
      }
      if (due.size) hitFns.forEach(fn => { try { fn(due); } catch (e) { console.error(e); } });
    }
  }
  function drainHits() {
    hitRaf = performance.now();
    drainDueHits();
    requestAnimationFrame(drainHits);
  }
  requestAnimationFrame(drainHits);
  // A page that isn't drawn (the Studio running hidden on the TV) gets no animation
  // frames: drain on a timer then, or the queue only ever grows.
  setInterval(() => { if (hitQueue.length && performance.now() - hitRaf > 150) drainDueHits(); }, 60);

  // ── metronome ──
  // Straight to the speakers, not through the mixer: a click should never end
  // up in a bounce or an export.
  let metronome = false;
  let clickOut = null;
  function click(time, downbeat) {
    if (!ctx) return;
    if (!clickOut) { clickOut = ctx.createGain(); clickOut.gain.value = 0.35; clickOut.connect(ctx.destination); }
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = downbeat ? 1760 : 1175;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(1, time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.connect(g).connect(clickOut);
    o.start(time); o.stop(time + 0.06);
  }

  function init() {
    if (ctx) return ctx;
    ctx = Synth808.ensureContext();
    if (!ctx) return null;
    Mixer.init(ctx);
    liveBus = ctx.createGain();
    syncMixer();
    live = createPlayer({
      ac: ctx, out: (id) => Mixer.input(id), live: true,
      duck: (id) => { const m = Mixer.get(id); return m ? m.duck : null; },
      click: (time, downbeat) => { if (metronome) api.click(time, downbeat); },
      onHit: (id, time) => { hitQueue.push({ id, time }); }
    });

    Transport.onStep((ev) => {
      const st = Transport.getState();
      const e = { time: ev.time, bar: ev.bar, stepInBar: ev.stepInBar, stepDur: st.secondsPerStep, songMode: Project.mode() === 'song' };
      live.step(e);
      history.push(e);
      if (history.length > 48) history.shift();
    });
    Transport.onStateChange((s) => {
      if (wasPlaying && !s.playing) { live.stopAll(); history.length = 0; hitQueue.length = 0; }
      wasPlaying = s.playing;
    });

    Project.on((reason) => {
      if (reason === 'load') {
        // A different song: start every strip from its defaults rather than
        // inheriting the last song's faders.
        Mixer.ids().forEach(id => Mixer.removeTrack(id));
        liveIns.forEach(g => g.disconnect());
        liveIns.clear();
      }
      if (reason === 'tracks' || reason === 'load' || reason === 'character') syncMixer();
      // Fetch any recorded instruments and drums the song now uses.
      if (['tracks', 'load', 'sound'].includes(reason) && typeof Samples !== 'undefined') Samples.preloadFor(Project.tracks());
      if (reason === 'mode' || reason === 'sections' || reason === 'load') syncLoop();
    });
    syncLoop();
    Transport.setBpm(Project.bpm());
    if (typeof Samples !== 'undefined') Samples.preloadFor(Project.tracks());
    return ctx;
  }

  /**
   * Where hand-played notes for a track go in: through the track's own mixer
   * strip (so its fader and effects apply) and also to the live bus the
   * recorder can capture — "record what I'm playing" without the beat.
   */
  function liveInput(trackId) {
    if (!init()) return null;
    let g = liveIns.get(trackId);
    if (!g) {
      g = ctx.createGain();
      g.connect(Mixer.input(trackId));
      g.connect(liveBus);
      liveIns.set(trackId, g);
    }
    return g;
  }

  /** The scheduled step nearest an audio-clock time — for quantising recorded notes. */
  function stepAt(time) {
    let best = null, d = Infinity;
    history.forEach(e => { const x = Math.abs(e.time - time); if (x < d) { d = x; best = e; } });
    return best;
  }

  /** Which pattern + step index a track is on during a scheduled step. */
  function trackPosition(t, e) {
    const st = e.songMode ? Project.songStateAt(t, e.bar) : { v: t.live, phase: e.bar };
    const idx = ((((st.phase % t.bars) + t.bars) % t.bars) * SPB + e.stepInBar);
    return { v: st.v, idx };
  }

  const api = {
    createPlayer, init, liveInput, stepAt, trackPosition, click,
    setMetronome: (on) => { metronome = !!on; },
    /** fn(Set of track ids) each frame something becomes audible. */
    onHit: (fn) => { hitFns.add(fn); return () => hitFns.delete(fn); },
    /** Light a track up right now (something played by hand). */
    flash: (id) => { hitQueue.push({ id, time: 0 }); },
    metronome: () => metronome,
    loopSection,
    loopedSection: () => (loopedIndex() >= 0 ? loopSec : null),
    onLoopSection: (fn) => { loopFns.add(fn); return () => loopFns.delete(fn); },
    liveBus: () => liveBus,
    context: () => ctx
  };
  return api;
})();
