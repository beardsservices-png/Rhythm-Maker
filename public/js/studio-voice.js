// studio-voice.js — keeps every audio track's played copy up to date: stretched to
// the song's tempo (Keep in time) and/or pitch-corrected (Tune).
//
// Both work on a whole take at once, so the copy is rebuilt whenever its inputs
// change: Tune switched on or changed, the song's key (the notes it snaps to), the
// song's tempo or the clip's own tempo (Keep in time), or the take's audio arrived
// (e.g. after opening a song). Order: stretch first, then tune. The copy is never
// saved — it's rebuilt from the original, which stays untouched, so switching
// either off always gives you the raw take back.

(function () {
  if (typeof Tune === 'undefined' && typeof Stretch === 'undefined') return;
  const made = new Map();     // trackId -> signature of the copy it has (or is making)
  const ready = new Map();    // trackId -> signature of the copy that is finished

  const keySig = () => { const k = Project.key(); return k ? k.root + k.scale : 'chromatic'; };

  function check(delay) {
    Project.tracks().forEach(t => {
      const f = t.kind === 'audio' ? Project.clipStretch(t) : 1;
      const stretch = typeof Stretch !== 'undefined' && Math.abs(f - 1) > 0.001;
      const tune = t.kind === 'audio' && t.tune && typeof Tune !== 'undefined';
      if (!stretch && !tune) { made.delete(t.id); ready.delete(t.id); return; }
      const raw = Project.getAudio(t.audioId);
      if (!raw) return;
      const sig = t.audioId + '|' + (tune ? t.tune + '|' + keySig() : '') + '|' + (stretch ? f.toFixed(4) : '1');
      if (made.get(t.id) === sig) return;           // made, or being made
      made.set(t.id, sig);
      if (tune) App.msg(`Tuning "${t.name}"…`);
      // Let the message paint (and a tempo drag settle) before the number crunching.
      setTimeout(async () => {
        const cur = Project.track(t.id);
        if (!cur || made.get(t.id) !== sig) return;
        const ac = Sequencer.context() || Synth808.ensureContext();
        try {
          let buf = raw;
          if (stretch) buf = await Stretch.bufferAsync(ac, raw, f);     // background thread: playback never waits
          if (made.get(t.id) !== sig) return;
          let res = null;
          if (tune) { res = Tune.process(ac, buf, { key: Project.key(), mode: cur.tune }); buf = res.buffer; }
          if (made.get(t.id) !== sig) return;
          ready.set(t.id, sig);
          Project.setProcessed(t.id, buf);
          if (res) App.msg(res.voicedShare < 0.05
            ? `"${t.name}" has almost no singing in it to tune — Tune works on a voice or a single melody line.`
            : `"${t.name}" is tuned${Project.key() ? ' to the song\'s key' : ' to the nearest notes (pick a Key in the piano roll to keep it in key)'}.`);
        } catch (e) {
          console.error(e);
          made.delete(t.id);
          App.msg((tune ? 'Tune' : 'Keep in time') + ' failed on this clip: ' + (e && e.message ? e.message : e), true);
        }
      }, delay || 30);
    });
  }

  Project.on((r) => {
    if (r === 'load') { made.clear(); ready.clear(); }   // a new song: nothing it plays has been made yet
    if (r === 'bpm') check(150);                     // a tempo drag: wait for it to settle
    else if (['tune', 'key', 'load', 'audio', 'tracks', 'cliptempo'].includes(r)) check();
  });
  window.__bhsTune = { pending: () => Array.from(made.keys()).some(id => made.get(id) !== ready.get(id)) };
})();
