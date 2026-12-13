// mixer.js — per-track volume, pan, mute and solo.
//
// Until now every instrument ran at a fixed level straight into the master,
// so "turn the kick down" was impossible. Each part now gets its own strip:
//
//   voice -> [track gain] -> [pan] -> master -> limiter -> speakers
//
// The routing this needs already existed for a different reason. Making
// export work meant teaching both engines to build voices into a stated
// context and destination (RhythmAudio.renderVoice, Synth808.renderNote), so
// the same seam serves live playback into per-track strips — no second code
// path for the voices themselves.
//
// Solo is subtractive rather than a separate flag on the graph: any track
// soloed silences every track that isn't, which is what people expect and
// what makes several solos at once behave sensibly.

const Mixer = (() => {
  let ctx = null;
  let master = null;
  let limiter = null;
  const tracks = new Map();
  let order = null;           // display order, set by the project

  const listeners = new Set();
  function orderedIds() {
    const ids = Array.from(tracks.keys());
    if (!order) return ids;
    const rank = new Map(order.map((id, i) => [id, i]));
    return ids.sort((a, b) => (rank.has(a) ? rank.get(a) : 1e9) - (rank.has(b) ? rank.get(b) : 1e9));
  }
  function emit() {
    const snap = [];
    orderedIds().forEach((id) => { const t = tracks.get(id); snap.push({
      id, label: t.label, volume: t.volume, pan: t.pan,
      reverb: t.reverb, delay: t.delay,
      muted: t.muted, soloed: t.soloed, audible: isAudible(id)
    }); });
    listeners.forEach(fn => { try { fn(snap); } catch (e) { console.error(e); } });
  }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  function init(audioCtx) {
    if (ctx) return ctx;
    ctx = audioCtx;

    // Catches the sum of everything. Not a true brickwall — a compressor has
    // no lookahead and can overshoot — but it stops a stack of loud tracks
    // from tearing on the way out.
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 3;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.14;
    limiter.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(limiter);

    // Effects come up with the mixer so every track added afterwards can be
    // given its sends at creation time.
    if (typeof Effects !== 'undefined') Effects.init(ctx, master);
    return ctx;
  }

  function addTrack(id, label, opts = {}) {
    if (!ctx) return null;
    if (tracks.has(id)) return tracks.get(id);

    const gain = ctx.createGain();
    // The duck node sits in front of the fader: the sequencer pulls it down on
    // every kick for tracks with Pump turned up, without fighting the fader.
    const duck = ctx.createGain();
    duck.connect(gain);
    const pan = ctx.createStereoPanner
      ? ctx.createStereoPanner()
      : null;   // very old Safari: fall through to plain gain

    if (pan) { gain.connect(pan); pan.connect(master); }
    else gain.connect(master);

    // Sends tap the track's own gain, so a fader move carries the effect
    // with it — turning a track down turns down its reverb too, which is
    // what you expect.
    let revSend = null, delSend = null;
    if (typeof Effects !== 'undefined' && Effects.ready()) {
      revSend = ctx.createGain(); revSend.gain.value = opts.reverb || 0;
      gain.connect(revSend); revSend.connect(Effects.reverbInput());
      delSend = ctx.createGain(); delSend.gain.value = opts.delay || 0;
      gain.connect(delSend); delSend.connect(Effects.delayInput());
    }

    const t = {
      id, label,
      volume: opts.volume == null ? 0.85 : opts.volume,
      pan: 0, muted: false, soloed: false,
      reverb: opts.reverb || 0, delay: opts.delay || 0,
      gain, duck, panner: pan, revSend, delSend,
      chain: null, charId: 'none', charAmt: 0
    };
    gain.gain.value = t.volume;
    tracks.set(id, t);
    applyGains();
    // Must announce itself: the loop strips are added when the mic is armed,
    // long after the mixer UI first rendered, and without this they never
    // appear.
    emit();
    return t;
  }

  function removeTrack(id) {
    const t = tracks.get(id);
    if (!t) return;
    [t.duck, t.gain, t.panner, t.revSend, t.delSend].forEach(n => { if (n) n.disconnect(); });
    if (t.chain) t.chain.dispose();
    tracks.delete(id);
    applyGains();
    emit();
  }

  /**
   * The track's Character (character.js) between the pump and the fader.
   * Changing only the amount retunes the chain in place; a different flavour
   * rebuilds it.
   */
  function setCharacter(id, preset, amount) {
    const t = tracks.get(id);
    if (!t || typeof Character === 'undefined') return;
    const pid = preset || 'none';
    const amt = amount == null ? 0.6 : amount;
    if (pid === t.charId) {
      if (t.chain && amt !== t.charAmt) t.chain.set(amt);
      t.charAmt = amt;
      return;
    }
    t.duck.disconnect();
    if (t.chain) t.chain.dispose();
    t.chain = Character.build(ctx, pid, amt);
    if (t.parked) park(t); else wire(t);
    t.charId = pid; t.charAmt = amt;
  }

  function setLabel(id, label) {
    const t = tracks.get(id);
    if (!t || t.label === label) return;
    t.label = label;
    emit();
  }

  function setOrder(ids) { order = ids.slice(); emit(); }

  /** Where a voice should connect to land on this track. */
  function input(id) {
    const t = tracks.get(id);
    return t ? t.duck : master;
  }

  function anySoloed() {
    for (const t of tracks.values()) if (t.soloed) return true;
    return false;
  }

  function isAudible(id) {
    const t = tracks.get(id);
    if (!t) return false;
    if (t.muted) return false;
    return anySoloed() ? t.soloed : true;
  }

  // A track you can't hear (muted, or another track soloed) is unplugged from the sound chain once it has
  // faded, so its Character and filters stop processing silence. Muting then really lightens the load, which
  // is what a slow device (the TV) needs. Plugged back in before it fades up.
  function wire(t) {
    try { t.duck.disconnect(); } catch (_) {}
    if (t.chain) { try { t.chain.output.disconnect(); } catch (_) {} t.duck.connect(t.chain.input); t.chain.output.connect(t.gain); }
    else t.duck.connect(t.gain);
  }
  function park(t) {
    try { t.duck.disconnect(); } catch (_) {}
    if (t.chain) { try { t.chain.output.disconnect(); } catch (_) {} }
  }

  /** Recompute every track's real gain — solo is only meaningful in context. */
  function applyGains() {
    const solo = anySoloed();
    tracks.forEach(t => {
      const on = t.muted ? false : (solo ? t.soloed : true);
      if (on && t.parked) { clearTimeout(t.parkTimer); t.parkTimer = null; wire(t); t.parked = false; }
      // A short ramp instead of a jump: an instant gain change on a sounding
      // voice is a click.
      const target = on ? t.volume : 0;
      const now = ctx ? ctx.currentTime : 0;
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setTargetAtTime(target, now, 0.008);
      if (on) { clearTimeout(t.parkTimer); t.parkTimer = null; }
      else if (!t.parked && !t.parkTimer) {
        t.parkTimer = setTimeout(() => {
          t.parkTimer = null;
          const still = t.muted ? true : (anySoloed() ? !t.soloed : false);
          if (still && tracks.get(t.id) === t) { park(t); t.parked = true; }
        }, 80);
      }
    });
  }

  function setVolume(id, v) {
    const t = tracks.get(id);
    if (!t) return;
    t.volume = Math.min(1.5, Math.max(0, v));
    applyGains();
    emit();
  }

  function setPan(id, v) {
    const t = tracks.get(id);
    if (!t || !t.panner) return;
    t.pan = Math.min(1, Math.max(-1, v));
    t.panner.pan.setTargetAtTime(t.pan, ctx.currentTime, 0.01);
    emit();
  }

  function setSend(id, which, v) {
    const t = tracks.get(id);
    if (!t) return;
    const amt = Math.min(1, Math.max(0, v));
    const node = which === 'reverb' ? t.revSend : t.delSend;
    t[which] = amt;
    if (node) node.gain.setTargetAtTime(amt, ctx.currentTime, 0.02);
    emit();
  }

  function setMuted(id, on) {
    const t = tracks.get(id);
    if (!t) return;
    t.muted = !!on;
    applyGains();
    emit();
  }

  function setSoloed(id, on) {
    const t = tracks.get(id);
    if (!t) return;
    t.soloed = !!on;
    applyGains();
    emit();
  }

  function clearSolo() {
    tracks.forEach(t => t.soloed = false);
    applyGains();
    emit();
  }

  function setMasterVolume(v) {
    if (!master) return;
    master.gain.setTargetAtTime(Math.min(1.5, Math.max(0, v)), ctx.currentTime, 0.01);
  }
  function getMasterVolume() { return master ? master.gain.value : 0.9; }
  function masterNode() { return master; }

  function serialize() {
    const out = { master: getMasterVolume(), tracks: {} };
    tracks.forEach((t, id) => {
      out.tracks[id] = { volume: t.volume, pan: t.pan, muted: t.muted, soloed: t.soloed,
                         reverb: t.reverb, delay: t.delay };
    });
    return out;
  }

  function restore(data) {
    if (!data) return;
    if (typeof data.master === 'number') setMasterVolume(data.master);
    Object.entries(data.tracks || {}).forEach(([id, s]) => {
      const t = tracks.get(id);
      if (!t) return;
      t.volume = typeof s.volume === 'number' ? s.volume : t.volume;
      t.muted = !!s.muted;
      t.soloed = !!s.soloed;
      if (typeof s.reverb === 'number') setSend(id, 'reverb', s.reverb);
      if (typeof s.delay === 'number') setSend(id, 'delay', s.delay);
      if (typeof s.pan === 'number' && t.panner) {
        t.pan = s.pan;
        t.panner.pan.value = s.pan;
      }
    });
    applyGains();
    emit();
  }

  return {
    init, addTrack, removeTrack, setLabel, setCharacter, setOrder, input, masterNode,
    setVolume, setPan, setSend, setMuted, setSoloed, clearSolo,
    setMasterVolume, getMasterVolume,
    isAudible, onChange, serialize, restore,
    get(id) { return tracks.get(id); },
    ids: () => orderedIds(),
    snapshot: () => { const out = []; orderedIds().forEach(id => { const t = tracks.get(id);
      out.push({ id, label: t.label, volume: t.volume, pan: t.pan, reverb: t.reverb, delay: t.delay,
                 muted: t.muted, soloed: t.soloed, audible: isAudible(id) }); }); return out; }
  };
})();
