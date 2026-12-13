// The Studio running hidden inside the TV app (studio.html?tvhost=1) is never seen, but its display loops
// (what's-sounding lights, the playhead) asked the browser for a new frame 60 times a second, even when
// stopped. Every frame made the TV re-send each drawn preview on its own screen: with six screens open that
// took most of the TV's processor and notes went late (30 Nov 2026). Hidden, those loops run on a plain
// timer instead, which asks for no frames. Everywhere else (phone, laptop) nothing changes.
(function () {
  let hidden = false;
  try { hidden = window.parent !== window && /[?&]tvhost=1(&|$)/.test(location.search); } catch (_) { hidden = false; }
  // Light sound (Dec 2026): a big song (18 tracks) was more sound processing than the TV's chip could do in
  // time. On the TV, each track's Character keeps its EQ but skips its compressor and saturation, and the
  // reverb tail is shorter (engine/character.js, engine/effects.js). Set before those load. Phone, laptop and
  // every exported file keep the full sound.
  if (hidden && window.BHS_LIGHT == null) window.BHS_LIGHT = true;
  // Nobody ever sees this Studio's editor or timeline: they are not redrawn here (studio-editor.js,
  // studio-arrange.js), which on a big song was seconds of the TV's processor for every change.
  window.BHS_TVHOST = hidden;
  if (!hidden) return;
  const timers = new Map();
  let next = 1;
  window.requestAnimationFrame = function (cb) {
    const id = next++;
    timers.set(id, setTimeout(() => { timers.delete(id); cb(performance.now()); }, 50));
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    const t = timers.get(id);
    if (t != null) { clearTimeout(t); timers.delete(id); }
  };
})();
