// studio-voice-in.js — hum or tap a pattern in, with the microphone.
//
// 🎤 Hum in (piano roll) / 🎤 Tap in (drum lane): a one-bar count-in, then the take runs for exactly
// the pattern's length while the song plays, and what you did lands in the letter you have picked
// (A, B, C or D) of the instrument you have open. A hum becomes notes (voice-notes.js), taps and
// beatbox hits become steps of that lane. Locked notes and steps are left alone, and Undo
// (Ctrl+Z) takes it back. "+ Add instrument -> From my voice" makes a new, named one first.
//
// The recording itself is the Recorder's (bar-snapped, latency-trimmed, raw mic with no speech
// clean-up). Its take is kept OUT of the timeline here: studio-record.js skips it while
// window.__bhsVoiceCapture is set. Headphones on, or the mic hears the beat too.

const VoiceIn = (() => {
  let busy = false;
  const msg = (t, bad) => App.msg(t, bad);

  /** Record `bars` bars of the mic. Resolves a mono AudioBuffer starting on a bar line, or null.
   *  (A separate function so a test can stand in for the microphone.) */
  async function record(bars) {
    const ac = App.ensureAudio();
    if (!ac) return null;
    const prev = Recorder.getSource();
    const set = await Recorder.setSource('mic');
    if (!set.ok) { msg('Microphone unavailable: ' + set.error, true); return null; }
    const wasPlaying = Transport.isPlaying;
    window.__bhsVoiceCapture = true;
    let off = () => {};
    const taken = new Promise(res => {
      off = Recorder.onChange(s => { if (s.done && s.take) res(s.take); else if (s.error) res(null); });
    });
    try {
      const st = await Recorder.start(bars);
      if (!st.ok) { msg('Could not record: ' + st.error, true); return null; }
      const ts = Transport.getState();
      const barSec = ts.secondsPerStep * ts.stepsPerBar;
      const take = await Promise.race([taken, new Promise(r => setTimeout(() => r(null), (bars * barSec + barSec + 10) * 1000))]);
      return take ? take.buffer : null;
    } finally {
      off();
      window.__bhsVoiceCapture = false;
      if (!wasPlaying && Transport.isPlaying) Transport.stop();
      await Recorder.setSource(prev);
    }
  }

  /** Record into the open instrument's current letter. */
  async function fill(trackId) {
    if (busy) return;
    const t = Project.track(trackId);
    if (!t || (t.kind !== 'synth' && t.kind !== 'drum')) return;
    busy = true;
    document.body.classList.add('voicing');
    try {
      const ts = Transport.getState();
      const stepSec = ts.secondsPerStep, steps = t.bars * ts.stepsPerBar;
      const L = Project.NAMES[t.edit], letter = t.edit;
      msg(`Headphones on. After the 1 · 2 · 3 · 4, ${t.kind === 'drum' ? 'tap, click or beatbox' : 'hum or sing'} for ${t.bars} bar${t.bars === 1 ? '' : 's'}. It goes into ${L} of ${t.name}.`);
      const buffer = await VoiceIn.record(t.bars);
      const now = Project.track(trackId);
      if (!buffer || !now) { msg('Nothing was recorded. Check the microphone is allowed, then try again.', true); return; }
      if (t.kind === 'drum') {
        const arr = VoiceNotes.tapsToSteps(buffer, { stepSec, steps });
        const n = arr.filter(Boolean).length;
        if (!n) { msg('I could not hear any taps. Tap a little harder or closer to the mic, then try again.', true); return; }
        Project.setPatternSteps(trackId, letter, arr);
        msg(`Put ${n} hit${n === 1 ? '' : 's'} into ${L} of ${t.name}. Press Play to hear it; Undo (Ctrl+Z) takes it back. Change its sound in the box beside the lane.`);
      } else {
        const notes = VoiceNotes.humToNotes(buffer, { stepSec, steps, range: Instruments.range(t.instrument) });
        if (!notes.length) { msg('I could not make out a tune. Hum a little louder, one note at a time, then try again.', true); return; }
        Project.setNotes(trackId, letter, notes);
        msg(`Put ${notes.length} note${notes.length === 1 ? '' : 's'} into ${L} of ${t.name}. Press Play to hear it; fix any wrong notes in the grid, and Undo (Ctrl+Z) takes it back. Change the Sound with the box at the top.`);
      }
    } finally {
      busy = false;
      document.body.classList.remove('voicing');
    }
  }

  // ── hold to record (the TV's RT): starts at once, stops when let go, rounded to whole bars ──
  let hold = null;
  /** Start listening to the mic for this track's letter. Resolves { ok } or { ok:false, error }. */
  async function begin(trackId) {
    if (busy || hold) return { ok: false, error: 'Already recording.' };
    const t = Project.track(trackId);
    if (!t || (t.kind !== 'synth' && t.kind !== 'drum')) return { ok: false, error: 'Pick a drum lane or an instrument to record into.' };
    if (!App.ensureAudio()) return { ok: false, error: 'This browser has no Web Audio.' };
    const prev = Recorder.getSource();
    const set = await Recorder.setSource('mic');
    if (!set.ok) return { ok: false, error: 'No microphone here: ' + set.error };
    window.__bhsVoiceCapture = true;
    const st = await Recorder.start(0);                 // no set length: it ends when let go
    if (!st.ok) { window.__bhsVoiceCapture = false; await Recorder.setSource(prev); return { ok: false, error: st.error }; }
    busy = true; document.body.classList.add('voicing');
    hold = { trackId: trackId, letter: t.edit, prev: prev };
    msg(`Recording into ${Project.NAMES[t.edit]} of ${t.name} — ${t.kind === 'drum' ? 'tap or beatbox' : 'hum or sing'}, let go to stop.`);
    return { ok: true };
  }
  /** Stop, and put what was heard into the pattern (it keeps looping). */
  async function end() {
    if (!hold) return { ok: false, error: 'Not recording.' };
    const h = hold; hold = null;
    try {
      const take = await Recorder.stop();
      if (!take || !take.ok) return { ok: false, error: 'Nothing was recorded.' };
      const t = Project.track(h.trackId);
      if (!t) return { ok: false, error: 'That track is gone.' };
      const ts = Transport.getState();
      const want = [1, 2, 4].find(b => b >= Math.min(4, take.bars)) || 4;
      if (want > t.bars) Project.setTrackBars(t.id, want);
      const now = Project.track(h.trackId);
      const steps = now.bars * ts.stepsPerBar, L = Project.NAMES[h.letter];
      if (now.kind === 'drum') {
        const arr = VoiceNotes.tapsToSteps(take.buffer, { stepSec: ts.secondsPerStep, steps: steps });
        const n = arr.filter(Boolean).length;
        if (!n) return { ok: false, error: 'No taps heard — tap a little harder or closer to the mic.' };
        Project.setPatternSteps(now.id, h.letter, arr);
        msg(`Put ${n} hit${n === 1 ? '' : 's'} into ${L} of ${now.name}.`);
        return { ok: true, count: n, kind: 'drum', letter: h.letter, track: now.id, bars: take.bars };
      }
      const notes = VoiceNotes.humToNotes(take.buffer, { stepSec: ts.secondsPerStep, steps: steps, range: Instruments.range(now.instrument) });
      if (!notes.length) return { ok: false, error: 'No tune heard — hum a little louder, one note at a time.' };
      Project.setNotes(now.id, h.letter, notes);
      msg(`Put ${notes.length} note${notes.length === 1 ? '' : 's'} into ${L} of ${now.name}.`);
      return { ok: true, count: notes.length, kind: 'synth', letter: h.letter, track: now.id, bars: take.bars };
    } finally {
      window.__bhsVoiceCapture = false; busy = false; document.body.classList.remove('voicing');
      await Recorder.setSource(h.prev);
    }
  }

  return { fill, record, begin, end, isBusy: () => busy };
})();
