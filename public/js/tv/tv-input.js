// tv-input.js — BHS StudioView: TV remote, keyboard and DualShock 4 → one set of actions.
//
// One controller model, fed by whatever is there:
//  · the StudioView TV app, v2: every button down / up (TvInput.key) and both sticks + the
//    triggers (TvInput.axes) — so taps and holds, the right stick and L3 / R3 all work;
//  · the TV app, v1 (until it's updated): presses it has already turned into actions
//    (TvInput.press) — no holds, no right stick, no L3 / R3;
//  · a browser: the Gamepad API (standard mapping), polled; on some Android builds the pad
//    ALSO arrives as keys, so a key that repeats what the pad just did is dropped;
//  · the TV remote / a keyboard: keys.
//
// Actions (Brian, 1 Dec 2026: "the right thumb should speed scroll like Minecraft's item menu while
// the left thumb does the individual item scroll"; LT / RT tap = jump left / right, LT hold = drag,
// RT hold = record; L3 / R3 = mute / solo):
//   up down left right                          one item (D-pad, left stick, arrows)
//   fast-up fast-down fast-left fast-right      several items — right stick, faster the further it's pushed
//   select back square triangle                 ✕ ○ □ △
//   l1 r1                                       L1 R1 (copy / paste)
//   l2 r2                                       LT / RT tapped (jump left / right)
//   hold-l2 release-l2                          LT held (grab and drag) / let go
//   hold-r2 release-r2                          RT held (record) / let go
//   l3 r3                                       stick clicks (mute / solo)
//   options share playpause
//   pad-connected pad-disconnected raw          (raw: an unknown button, for the controller check)

const TvInput = (() => {
  const listeners = new Set();
  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const inApp = !!window.StudioViewApp;
  const HOLD_MS = 320;                         // LT / RT: shorter is a tap, longer is a hold
  const REPEAT_START = 380, REPEAT_EVERY = 110;
  const DUP_MS = 150;
  const lastPad = {};                          // action -> when the pad fired it (drops a key echo)

  function fire(action, info) {
    info = info || {};
    if (info.source === 'key' && performance.now() - (lastPad[action] || -1e9) < DUP_MS) return;
    if (info.source === 'pad' || info.source === 'app') lastPad[action] = performance.now();
    listeners.forEach(fn => { try { fn(action, info); } catch (e) { console.error(e); } });
  }

  // ── buttons, whatever sent them: name -> { down, at, holdFired } ──
  const btn = {};
  const DIRS = { up: 1, down: 1, left: 1, right: 1 };
  const TAPHOLD = { l2: 1, r2: 1 };
  const ACTION = { a: 'select', ok: 'select', b: 'back', back: 'back', x: 'square', y: 'triangle', l1: 'l1', r1: 'r1',
                   l3: 'l3', r3: 'r3', start: 'options', select: 'share', playpause: 'playpause' };
  function buttonDown(name, source) {
    const b = btn[name] || (btn[name] = {});
    if (b.down) return;
    b.down = true; b.at = performance.now(); b.holdFired = false; b.source = source;
    if (DIRS[name] || TAPHOLD[name]) return;       // directions repeat in the tick; LT/RT wait for tap or hold
    const a = ACTION[name];
    if (a) fire(a, { source: source });
  }
  function buttonUp(name) {
    const b = btn[name]; if (!b || !b.down) return;
    b.down = false;
    if (TAPHOLD[name]) { if (b.holdFired) fire('release-' + name, { source: b.source }); else fire(name, { source: b.source }); }
  }

  // ── sticks and triggers (the app, v2, or the Gamepad API) ──
  const stick = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
  const byAxis = {};                           // triggers pressed through the axis alone
  function triggers() {
    [['l2', stick.lt], ['r2', stick.rt]].forEach(([n, v]) => {
      if (v > 0.55 && !(btn[n] && btn[n].down)) { byAxis[n] = true; buttonDown(n, 'app'); }
      else if (v < 0.3 && byAxis[n]) { byAxis[n] = false; buttonUp(n); }
    });
  }

  // ── the tick: holds, repeats, the right stick, the Gamepad API ──
  const rep = {};
  const fastAt = {};
  function tick() {
    if (!inApp) pollPads();
    const now = performance.now();
    Object.keys(TAPHOLD).forEach(n => {
      const b = btn[n];
      if (b && b.down && !b.holdFired && now - b.at >= HOLD_MS) { b.holdFired = true; fire('hold-' + n, { source: b.source }); }
    });
    const want = {};
    Object.keys(DIRS).forEach(d => { if (btn[d] && btn[d].down) want[d] = btn[d].source; });
    if (stick.lx < -0.55) want.left = 'pad'; if (stick.lx > 0.55) want.right = 'pad';
    if (stick.ly < -0.55) want.up = 'pad'; if (stick.ly > 0.55) want.down = 'pad';
    Object.keys(want).forEach(d => {
      const r = rep[d];
      if (!r) { rep[d] = { since: now, last: now }; fire(d, { source: want[d] }); }
      else if (now - r.since > REPEAT_START && now - r.last > REPEAT_EVERY) { r.last = now; fire(d, { source: want[d], repeat: true }); }
    });
    Object.keys(rep).forEach(d => { if (!want[d]) delete rep[d]; });
    // Right stick: a flick moves a few items; held, it keeps going — slowly near the middle, fast at the edge.
    [['fast-left', -stick.rx], ['fast-right', stick.rx], ['fast-up', -stick.ry], ['fast-down', stick.ry]].forEach(([a, v]) => {
      if (v > 0.3) {
        const every = 300 - 240 * Math.min(1, (v - 0.3) / 0.7);
        if (!fastAt[a] || now - fastAt[a] >= every) { fastAt[a] = now; fire(a, { source: 'pad', amount: v }); }
      } else delete fastAt[a];
    });
  }
  setInterval(tick, 16);

  // ── the Gamepad API (a browser; inside the app the app reads the pad itself) ──
  const PAD = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'l1', 5: 'r1', 6: 'l2', 7: 'r2', 8: 'select', 9: 'start',
                10: 'l3', 11: 'r3', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
  const padHeld = {};
  let padCount = 0;
  function pollPads() {
    const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);
    if (pads.length !== padCount) {
      const had = padCount; padCount = pads.length;
      fire(padCount > had ? 'pad-connected' : 'pad-disconnected', { source: 'pad' });
    }
    if (!pads.length) return;
    const down = {};
    let lx = 0, ly = 0, rx = 0, ry = 0;
    pads.forEach(p => {
      Object.keys(PAD).forEach(i => { const b = p.buttons[i]; if (b && (b.pressed || b.value > 0.5)) down[PAD[i]] = true; });
      lx = lx || p.axes[0] || 0; ly = ly || p.axes[1] || 0; rx = rx || p.axes[2] || 0; ry = ry || p.axes[3] || 0;
    });
    Object.keys(PAD).forEach(i => {
      const n = PAD[i];
      if (down[n] && !padHeld[n]) { padHeld[n] = true; buttonDown(n, 'pad'); }
      else if (!down[n] && padHeld[n]) { padHeld[n] = false; buttonUp(n); }
    });
    stick.lx = lx; stick.ly = ly; stick.rx = rx; stick.ry = ry;
  }

  // ── keys: the TV remote, a keyboard ──
  const KEYS = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'select', ' ': 'select', NumpadEnter: 'select',
    Escape: 'back', Backspace: 'back', BrowserBack: 'back', GoBack: 'back',
    MediaPlayPause: 'playpause', MediaPlay: 'playpause', MediaStop: 'playpause',
    '[': 'l1', ']': 'r1', p: 'options', P: 'options', Tab: 'share', x: 'square', X: 'square', y: 'triangle', Y: 'triangle',
    ',': 'l3', '.': 'r3', PageUp: 'fast-up', PageDown: 'fast-down', Home: 'fast-left', End: 'fast-right'
  };
  const KEY_BUTTONS = { '-': 'l2', '=': 'r2', '+': 'r2' };       // LT / RT on a keyboard: tap or hold
  const MOVES = { up: 1, down: 1, left: 1, right: 1, 'fast-up': 1, 'fast-down': 1, 'fast-left': 1, 'fast-right': 1 };
  window.addEventListener('keydown', (e) => {
    if (KEY_BUTTONS[e.key]) { e.preventDefault(); if (!e.repeat) buttonDown(KEY_BUTTONS[e.key], 'key'); return; }
    let a = KEYS[e.key];
    if (!a) return;
    e.preventDefault();
    if (e.shiftKey && DIRS[a]) a = 'fast-' + a;                    // Shift + arrow = the right stick
    if (e.repeat && !MOVES[a]) return;                             // held arrows repeat on purpose; buttons don't
    fire(a, { source: 'key', repeat: e.repeat });
  });
  window.addEventListener('keyup', (e) => { if (KEY_BUTTONS[e.key]) { e.preventDefault(); buttonUp(KEY_BUTTONS[e.key]); } });

  // ── the TV app's ways in ──
  /** v1: an action already worked out by the app. LT / RT come through as taps (v1 sends no let-go). */
  function press(action, repeat) {
    action = String(action);
    if ((action === 'l2' || action === 'r2') && repeat) return;
    fire(action, { source: 'app', repeat: !!repeat });
  }
  /** v2: a button went down (true) or up (false). Names: a b x y l1 r1 l2 r2 l3 r3 start select up down left right ok back playpause. */
  function key(name, down) { name = String(name); if (down) buttonDown(name, 'app'); else buttonUp(name); }
  /** v2: both sticks (-1..1) and the triggers (0..1). */
  function axes(lx, ly, rx, ry, lt, rt) {
    stick.lx = +lx || 0; stick.ly = +ly || 0; stick.rx = +rx || 0; stick.ry = +ry || 0;
    stick.lt = +lt || 0; stick.rt = +rt || 0;
    triggers();
  }
  /** v2: a button the app has no name for — shown by the controller check, so a new mapping can be read off. */
  function raw(code, info) { fire('raw', { source: 'app', code: code, info: info || '' }); }

  return { on, press, key, axes, raw, inApp, held: (n) => !!(btn[n] && btn[n].down), padCount: () => padCount };
})();
// A top-level const is not a property of window. The StudioView TV app looks for
// window.TvInput before it hands the controller's presses over (and only then sends
// □ △ L1 R1 L2 R2 Share Options and ○ here) — without this line it never found it.
window.TvInput = TvInput;
