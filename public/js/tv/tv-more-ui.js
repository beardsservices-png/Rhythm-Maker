// tv-more-ui.js — the bits every "More on the TV" page shares (Dec 2026):
//   TvNav   — the highlight moves between .f elements with the D-pad / left stick (nearest one that way,
//             the rule StudioView uses), ✕ presses it, ○ goes back. A page can take any action first
//             with TvNav.handler = (action, info) => true-if-handled.
//   TvStore — saved data that follows him between the phone and the TV (/api/kv on this server), with the
//             browser's own storage as a fallback when offline.
//   tvToast — a message at the bottom of the screen.
// Needs tv-input.js first (it hands over the controller, the remote and the keyboard as one set of actions).

const TvNav = (() => {
  const api = { handler: null, onBack: null, root: null };
  const visible = el => { const r = el.getBoundingClientRect(); return (r.width || r.height) && !el.closest('[hidden]') && !el.disabled; };
  function pool() { return Array.from((api.root || document).querySelectorAll('.f')).filter(visible); }
  function centre(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function nextFrom(cur, dir) {
    const a = cur.getBoundingClientRect(), ca = centre(a);
    let best = null, bestScore = Infinity;
    pool().forEach(el => {
      if (el === cur) return;
      const b = el.getBoundingClientRect(), cb = centre(b);
      const dx = cb.x - ca.x, dy = cb.y - ca.y;
      let along, across;
      // a candidate must really lie that way: past the edge, or its middle a quarter of a box beyond ours
      if (dir === 'left') { if (!(b.right <= a.left + 2 || -dx > a.width / 4)) return; along = -dx; across = Math.abs(dy); }
      else if (dir === 'right') { if (!(b.left >= a.right - 2 || dx > a.width / 4)) return; along = dx; across = Math.abs(dy); }
      else if (dir === 'up') { if (!(b.bottom <= a.top + 2 || -dy > a.height / 4)) return; along = -dy; across = Math.abs(dx); }
      else { if (!(b.top >= a.bottom - 2 || dy > a.height / 4)) return; along = dy; across = Math.abs(dx); }
      if (along <= 0) return;
      const score = along + across * 2.2;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    return best;
  }
  function focus(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function current() { const a = document.activeElement; return a && a.classList && a.classList.contains('f') && pool().includes(a) ? a : null; }
  function move(dir) { const c = current(); if (!c) return focus(pool()[0]); const n = nextFrom(c, dir); if (n) focus(n); }
  function first(sel) { focus(sel ? document.querySelector(sel) : pool()[0]); }
  TvInput.on((action, info) => {
    if (api.handler && api.handler(action, info || {})) return;
    if (action === 'up' || action === 'down' || action === 'left' || action === 'right') return move(action);
    if (action === 'fast-up' || action === 'fast-down' || action === 'fast-left' || action === 'fast-right') return move(action.slice(5));
    if (action === 'select') { const c = current(); if (c) c.click(); else first(); return; }
    if (action === 'back' && api.onBack) return api.onBack();
  });
  // A tap or a mouse click on the TV page works too (a phone or a laptop opening the same page).
  return Object.assign(api, { move, focus, first, current, pool });
})();

const TvStore = (() => {
  let remote = null;                       // null = not asked yet
  async function get(key, def) {
    try {
      const r = await fetch('/api/kv/' + encodeURIComponent(key), { cache: 'no-store' });
      if (r.ok) { remote = true; const d = await r.json(); if (d.value !== null && d.value !== undefined) { try { localStorage.setItem(key, JSON.stringify(d.value)); } catch (_) {} return d.value; } return def; }
    } catch (_) { /* offline */ }
    remote = false;
    try { const v = localStorage.getItem(key); return v === null ? def : JSON.parse(v); } catch (_) { return def; }
  }
  async function set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
    try {
      const r = await fetch('/api/kv/' + encodeURIComponent(key), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
      remote = r.ok; return r.ok;
    } catch (_) { remote = false; return false; }
  }
  return { get, set, remote: () => remote };
})();

function tvToast(text, bad) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'mt-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = text; t.classList.toggle('bad', !!bad); t.hidden = false;
  clearTimeout(tvToast.t); tvToast.t = setTimeout(() => { t.hidden = true; }, 3200);
}

const tvEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
