// tv-input.js — BHS StudioView: TV remote, keyboard and DualShock 4 → one set of
// actions. The remote's D-pad / OK / Back arrive as keys; the controller arrives
// through the Gamepad API (standard mapping) and, on some Android builds, ALSO as
// keys — so a key that repeats an action the pad just fired is dropped, and one
// press is always one action. The PS button is left to Android.
//
// Inside the StudioView TV app (tv-app/, window.StudioViewApp) the app reads the remote
// and the controller itself and hands each press over through TvInput.press(), so the
// Gamepad API is not polled there (a press must never arrive twice).
//
// Actions: up down left right select back square triangle l1 r1 l2 r2 options share playpause

const TvInput = (() => {
  const listeners = new Set();
  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const lastPad = {};                         // action -> time the gamepad fired it
  const DUP_MS = 150;
  const inApp = !!window.StudioViewApp;

  function fire(action, source, repeat) {
    if (source === 'key' && performance.now() - (lastPad[action] || -1e9) < DUP_MS) return;
    if (source === 'pad') lastPad[action] = performance.now();
    listeners.forEach(fn => { try { fn(action, { source, repeat: !!repeat }); } catch (e) { console.error(e); } });
  }

  const KEYS = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'select', ' ': 'select', NumpadEnter: 'select',
    Escape: 'back', Backspace: 'back', BrowserBack: 'back', GoBack: 'back',
    MediaPlayPause: 'playpause', MediaPlay: 'playpause', MediaStop: 'playpause',
    '[': 'l1', ']': 'r1', '-': 'l2', '=': 'r2', '+': 'r2',
    p: 'options', P: 'options', Tab: 'share', x: 'square', X: 'square', y: 'triangle', Y: 'triangle'
  };
  window.addEventListener('keydown', (e) => {
    const a = KEYS[e.key];
    if (!a) return;
    e.preventDefault();
    // Held arrows / L2 R2 repeat on purpose (scrolling, adjusting); held buttons don't.
    if (e.repeat && !['up', 'down', 'left', 'right', 'l2', 'r2'].includes(a)) return;
    fire(a, 'key', e.repeat);
  });

  // ── Gamepad API, standard mapping (DualShock 4: 0 ✕, 1 ○, 2 □, 3 △, 4 L1, 5 R1,
  // 6 L2, 7 R2, 8 Share, 9 Options, 12–15 D-pad). Left stick acts as a D-pad. ──
  const BUTTONS = { 0: 'select', 1: 'back', 2: 'square', 3: 'triangle', 4: 'l1', 5: 'r1', 6: 'l2', 7: 'r2',
                    8: 'share', 9: 'options', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
  const REPEATS = new Set(['up', 'down', 'left', 'right', 'l2', 'r2']);
  const held = {};                            // action -> { since, last }
  let padCount = 0;

  function poll() {
    const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);
    if (pads.length !== padCount) {
      const had = padCount; padCount = pads.length;
      listeners.forEach(fn => fn(padCount > had ? 'pad-connected' : 'pad-disconnected', { source: 'pad' }));
    }
    const now = performance.now();
    const down = new Set();
    pads.forEach(p => {
      Object.keys(BUTTONS).forEach(i => {
        const b = p.buttons[i];
        if (b && (b.pressed || b.value > 0.5)) down.add(BUTTONS[i]);
      });
      const x = p.axes[0] || 0, y = p.axes[1] || 0;
      if (x < -0.6) down.add('left'); if (x > 0.6) down.add('right');
      if (y < -0.6) down.add('up'); if (y > 0.6) down.add('down');
    });
    down.forEach(a => {
      const h = held[a];
      if (!h) { held[a] = { since: now, last: now }; fire(a, 'pad', false); }
      else if (REPEATS.has(a) && now - h.since > 380 && now - h.last > 90) { h.last = now; fire(a, 'pad', true); }
    });
    Object.keys(held).forEach(a => { if (!down.has(a)) delete held[a]; });
    requestAnimationFrame(poll);
  }
  if (!inApp) requestAnimationFrame(poll);

  // The TV app's way in: one call per press, already de-duplicated and repeat-throttled.
  const press = (action, repeat) => fire(String(action), 'app', repeat);

  return { on, press, inApp, padCount: () => padCount };
})();
// A top-level const is not a property of window. The StudioView TV app looks for
// window.TvInput before it hands the controller's presses over (and only then sends
// □ △ L1 R1 L2 R2 Share Options and ○ here) — without this line it never found it.
window.TvInput = TvInput;
