// tv-app.js — BHS StudioView screens: Arrange, Patterns, Drum machine, Mixer,
// plus the transport strip. Everything is drawn from the host's snapshot
// (TvClient.state()) and every change is a command the Studio on the PC carries
// out — the TV never keeps its own copy of the song.
//
// Focus: every control has class "f" and a stable data-key. Arrows move to the
// nearest control in that direction, so grids, rows and the top bar all work the
// same with a remote, a keyboard or a DualShock 4. A redraw puts focus back on
// the same data-key.

(() => {
  const $ = (id) => document.getElementById(id);
  const LET = ['A', 'B', 'C', 'D'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let ws = 'arrange';
  let selTrack = null;
  let toastTimer = null;

  // ── messages ──
  function toast(text, bad) {
    const t = $('toast');
    t.textContent = text; t.hidden = false; t.classList.toggle('bad', !!bad);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2500);
  }
  async function cmd(command, payload, opts) {
    const r = await TvClient.send(command, payload, opts);
    if (!r.ok && r.error && r.error.code !== 'BUSY') {
      toast(r.error.code === 'REVISION_CONFLICT' ? 'The song changed on the PC — showing the new version. Try again.' : r.error.message, true);
      if (r.error.code === 'REVISION_CONFLICT') TvClient.send('state.get');
    }
    return r;
  }

  // ── connection banner ──
  const CONN = {
    offline: ['Reconnecting… editing is paused.', 'bad'],
    'host-offline': ['Waiting for the PC: open BHS Studio and press TV.', 'warn'],
    waiting: ['Connected — loading the song…', 'warn'],
    connected: ['Connected', 'ok']
  };
  function paintConn() {
    const [text, cls] = CONN[TvClient.status()];
    const c = $('conn'); c.textContent = text; c.className = 'tv-conn ' + cls;
    document.body.classList.toggle('noedit', TvClient.status() !== 'connected');
    $('pcHint').hidden = TvClient.status() !== 'host-offline';   // opened on the PC by mistake? one click to the Studio
  }

  // ── helpers over the snapshot ──
  const S = () => TvClient.state();
  const track = (id) => (S() ? S().tracks.find(t => t.id === id) : null);
  const chan = (id) => (S() ? S().mixer.channels.find(c => c.id === id) : null);
  function songCells(t) {
    const out = [];
    S().sections.forEach(s => { const c = s.cells[t.id] || []; for (let b = 0; b < s.bars; b++) out.push(c[b] == null ? -1 : c[b]); });
    return out;
  }
  function runs(cells) {
    const out = []; let i = 0;
    while (i < cells.length) {
      const v = cells[i]; let j = i + 1;
      while (j < cells.length && cells[j] === v) j++;
      if (v >= 0) out.push({ start: i, len: j - i, v });
      i = j;
    }
    return out;
  }
  function msButtons(t, where) {
    const c = chan(t.id) || {};
    const heard = c.audible === false && !c.muted ? '<span class="quiet" title="Silent because another track is soloed">silent (solo)</span>' : '';
    return `<button class="f ms m${c.muted ? ' on' : ''}" data-key="${where}:m:${t.id}" data-act="mute" data-help="ms" data-track="${t.id}" aria-pressed="${!!c.muted}">M${c.muted ? ' muted' : ''}</button>` +
           `<button class="f ms s${c.soloed ? ' on' : ''}" data-key="${where}:s:${t.id}" data-act="solo" data-help="ms" data-track="${t.id}" aria-pressed="${!!c.soloed}">S${c.soloed ? ' solo' : ''}</button>${heard}`;
  }

  // ── transport strip ──
  function paintTransport() {
    const s = S(); const el = $('transport');
    if (!s) { el.innerHTML = ''; return; }
    const tr = s.transport;
    const loop = tr.loopSection ? (s.sections.find(x => x.id === tr.loopSection) || {}).name : null;
    const html =
      `<button class="f tplay${tr.playing ? ' on' : ''}" data-key="t:play" data-act="play">${tr.playing ? '■ Stop' : '▶ Play'}</button>` +
      `<span class="tpos" aria-label="Position">${esc(tr.position || '1.1')}</span>` +
      `<span class="tmode"><button class="f${tr.mode === 'pattern' ? ' on' : ''}" data-key="t:mp" data-act="mode" data-mode="pattern">Loop parts</button>` +
      `<button class="f${tr.mode === 'song' ? ' on' : ''}" data-key="t:ms" data-act="mode" data-mode="song">Play song</button></span>` +
      `<button class="f tbpm" data-key="t:bpm" data-act="bpm" data-help="bpm">BPM ${tr.bpm}</button>` +
      `<button class="f${tr.metronome ? ' on' : ''}" data-key="t:click" data-act="click" aria-pressed="${tr.metronome}">Click${tr.metronome ? ' on' : ''}</button>` +
      (loop ? `<button class="f on" data-key="t:loop" data-act="unloop">⟲ ${esc(loop)} ✕</button>` : '') +
      `<button class="f" data-key="t:undo" data-act="undo">↶ Undo</button>` +
      `<button class="f" data-key="t:redo" data-act="redo">↷ Redo</button>` +
      `<button class="f primary" data-key="t:save" data-act="save">Save</button>`;
    const key = focusKey();
    el.innerHTML = html;
    if (key && key.startsWith('t:')) refocus(key);
  }

  // ── workspaces ──
  const VIEWS = {
    arrange() {
      const s = S(); const bars = s.songBars;
      const px = Math.max(28, Math.min(90, Math.floor((window.innerWidth * 0.78) / Math.max(1, bars))));
      let secRow = '', x = 0;
      s.sections.forEach(sec => {
        secRow += `<button class="f sec${s.transport.loopSection === sec.id ? ' on' : ''}" style="left:${x * px}px;width:${sec.bars * px - 4}px" data-key="ar:sec:${sec.id}" data-act="loopsec" data-sec="${sec.id}" data-help="sec">${esc(sec.name)} ${s.transport.loopSection === sec.id ? '⟲' : ''}</button>`;
        x += sec.bars;
      });
      let nums = '';
      for (let b = 0; b < bars; b++) nums += `<span style="left:${b * px}px;width:${px}px">${b + 1}</span>`;
      const rows = s.tracks.map(t => {
        const blocks = runs(songCells(t)).map(r =>
          `<button class="f blk v${r.v}" style="left:${r.start * px}px;width:${r.len * px - 4}px" data-key="ar:b:${t.id}:${r.start}" data-act="block" data-track="${t.id}" data-v="${r.v}" data-help="block">${LET[r.v] || ''}</button>`).join('');
        return `<div class="arow${t.id === selTrack ? ' sel' : ''}"><div class="aname"><button class="f tname k-${t.kind}" data-key="ar:t:${t.id}" data-act="track" data-track="${t.id}" data-help="track">${esc(t.name)}</button>${msButtons(t, 'ar')}</div>` +
               `<div class="alane" style="width:${bars * px}px">${blocks}</div></div>`;
      }).join('');
      return `<div class="arr"><div class="ahead"><div class="aname"></div><div class="alane" style="width:${bars * px}px"><div class="secs">${secRow}</div><div class="nums">${nums}</div></div></div>${rows}</div>`;
    },
    patterns() {
      const s = S();
      return '<div class="plist">' + s.tracks.filter(t => t.kind !== 'audio').map(t => {
        const letters = LET.map((L, v) =>
          `<button class="f let v${v}${t.live === v ? ' live' : ''}${t.edit === v ? ' edit' : ''}${t.pending === v ? ' pend' : ''}" data-key="pa:${t.id}:${v}" data-act="letter" data-track="${t.id}" data-v="${v}" data-help="letter" aria-pressed="${t.live === v}">${L}${t.filled[v] ? '' : '<small>empty</small>'}${t.pending === v ? '<small>next bar</small>' : ''}</button>`).join('');
        return `<div class="prow${t.id === selTrack ? ' sel' : ''}"><div class="pname k-${t.kind}"><b>${esc(t.name)}</b><span>${esc(t.sound)}</span></div><div class="plet">${letters}</div><div class="pms">${msButtons(t, 'pa')}</div></div>`;
      }).join('') + '</div><p class="note">Big letter = what plays (in Loop parts). Underline = the one being edited. In Play song the timeline decides what plays.</p>';
    },
    drums() {
      const s = S(); const drums = s.tracks.filter(t => t.kind === 'drum');
      if (!drums.length) return '<p class="empty">This song has no drum tracks.</p>';
      const spb = s.stepsPerBar;
      return '<div class="dgrid">' + drums.map(t => {
        const v = t.edit; const steps = t.patterns[v] || [];
        const cells = steps.map((lv, i) =>
          `<button class="f step lv${lv}${i % 4 === 0 ? ' beat' : ''}${i % spb === 0 && i ? ' bar' : ''}" data-key="dr:${t.id}:${i}" data-act="step" data-track="${t.id}" data-v="${v}" data-i="${i}" data-help="step" aria-pressed="${lv > 0}" aria-label="${esc(t.name)} step ${i + 1}">${lv === 3 ? '●' : lv === 1 ? '·' : ''}</button>`).join('');
        return `<div class="drow${t.id === selTrack ? ' sel' : ''}${t.lockLane ? ' locked' : ''}"><div class="dname"><b>${esc(t.name)}</b><span class="dlet v${v}">${LET[v]}</span>${msButtons(t, 'dr')}</div><div class="steps" style="--n:${steps.length}">${cells}</div></div>`;
      }).join('') + '</div><p class="note">Each row edits the letter shown by its name — change it on Patterns.</p>';
    },
    mixer() {
      const s = S();
      const strips = s.tracks.map(t => {
        const c = chan(t.id); if (!c) return '';
        const pct = Math.round(c.volume * 100);
        return `<div class="mstrip${t.id === selTrack ? ' sel' : ''}"><div class="mname k-${t.kind}">${esc(t.name)}</div>` +
               `<button class="f fader" data-key="mx:v:${t.id}" data-act="vol" data-track="${t.id}" data-help="fader" aria-label="${esc(t.name)} volume ${pct}%"><span class="fill" style="height:${Math.min(100, c.volume / 1.5 * 100)}%"></span><span class="val">${pct}%</span></button>` +
               `<div class="mms">${msButtons(t, 'mx')}</div></div>`;
      }).join('');
      return `<div class="mixer">${strips}</div><div class="mfoot"><button class="f" data-key="mx:clear" data-act="clearsolo">Clear solo</button><span class="note">Master ${Math.round(s.mixer.master * 100)}% (set on the PC)</span></div>`;
    }
  };

  function render() {
    paintConn();
    const s = S();
    document.querySelectorAll('.nav').forEach(b => { b.classList.toggle('on', b.dataset.ws === ws); b.setAttribute('aria-current', b.dataset.ws === ws ? 'page' : 'false'); });
    $('projName').textContent = s ? s.project.name : '—';
    const key = focusKey();
    paintTransport();
    if (!s) { $('main').innerHTML = `<p class="empty">${esc(CONN[TvClient.status()][0])}</p>`; refocus(key); return; }
    if (!track(selTrack)) selTrack = s.selectedTrack || (s.tracks[0] && s.tracks[0].id);
    const main = $('main');
    const keep = main.scrollLeft;
    main.innerHTML = VIEWS[ws]();
    main.scrollLeft = keep;
    refocus(key);
    help();
  }

  // ── focus ──
  function focusKey() { const a = document.activeElement; return a && a.dataset ? a.dataset.key : null; }
  function visibleF() { return Array.from(document.querySelectorAll('.f')).filter(e => !e.disabled && e.offsetParent !== null); }
  function focus(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    help();
  }
  function refocus(key) {
    const el = key && document.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (el) { el.focus({ preventScroll: true }); return; }
    if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected) {
      focus(document.querySelector('#main .f') || document.querySelector('.nav.on'));
    }
  }
  function move(dir) {
    const cur = document.activeElement && document.activeElement.classList.contains('f') ? document.activeElement : null;
    if (!cur) { focus(document.querySelector('#main .f') || document.querySelector('.nav')); return; }
    const r = cur.getBoundingClientRect();
    let best = null, bestScore = Infinity;
    visibleF().forEach(el => {
      if (el === cur) return;
      const c = el.getBoundingClientRect();
      let along, cross;
      if (dir === 'right') { along = c.left - r.right + 1; cross = Math.max(0, Math.max(r.top, c.top) - Math.min(r.bottom, c.bottom)); if (c.left + c.width / 2 <= r.left + r.width / 2) return; }
      if (dir === 'left') { along = r.left - c.right + 1; cross = Math.max(0, Math.max(r.top, c.top) - Math.min(r.bottom, c.bottom)); if (c.left + c.width / 2 >= r.left + r.width / 2) return; }
      if (dir === 'down') { along = c.top - r.bottom + 1; cross = Math.max(0, Math.max(r.left, c.left) - Math.min(r.right, c.right)); if (c.top + c.height / 2 <= r.top + r.height / 2) return; }
      if (dir === 'up') { along = r.top - c.bottom + 1; cross = Math.max(0, Math.max(r.left, c.left) - Math.min(r.right, c.right)); if (c.top + c.height / 2 >= r.top + r.height / 2) return; }
      const centre = (dir === 'left' || dir === 'right') ? Math.abs((c.top + c.bottom) - (r.top + r.bottom)) / 2 : Math.abs((c.left + c.right) - (r.left + r.right)) / 2;
      const score = Math.max(0, along) + cross * 6 + centre * 0.2;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) focus(best);
  }

  // ── contextual help strip ──
  const HELP = {
    step: '✕ Toggle step · □ Mute row · △ Solo row · L1/R1 Track · Options Play/Stop',
    letter: '✕ Play / edit this letter · □ Mute · △ Solo · Options Play/Stop',
    block: '✕ Edit this pattern · □ Mute · △ Solo · Options Play/Stop',
    track: '✕ Select track · □ Mute · △ Solo · L1/R1 Track',
    sec: '✕ Loop this section (again to stop) · Options Play/Stop',
    fader: 'L2 / R2 Volume down / up · □ Mute · △ Solo',
    bpm: 'L2 / R2 Tempo down / up · Options Play/Stop',
    ms: '✕ Switch on / off · □ Mute · △ Solo · L1/R1 Track',
    def: '✕ Select · Share Next tab · Options Play/Stop'
  };
  function help() {
    const a = document.activeElement;
    $('help').textContent = HELP[(a && a.dataset && a.dataset.help) || 'def'] + '   ·   ○ Back to tabs';
  }

  // ── actions ──
  async function activate(el) {
    if (!el) return;
    const d = el.dataset;
    if (d.ws) { ws = d.ws; render(); focus(document.querySelector('#main .f')); return; }
    if (d.track) selTrack = d.track;
    switch (d.act) {
      case 'play': return cmd(S() && S().transport.playing ? 'transport.stop' : 'transport.play');
      case 'mode': return cmd('transport.setMode', { mode: d.mode });
      case 'click': return cmd('transport.setClick', { on: !S().transport.metronome });
      case 'unloop': return cmd('transport.loopSection', { section: null });
      case 'loopsec': return cmd('transport.loopSection', { section: S().transport.loopSection === d.sec ? null : d.sec });
      case 'undo': return cmd('project.undo');
      case 'redo': return cmd('project.redo');
      case 'save': { const r = await cmd('project.save'); if (r.ok) toast('Saving on the PC…'); return r; }
      case 'bpm': return toast('Use L2 / R2 to change the tempo.');
      case 'vol': return toast('Use L2 / R2 to change the volume.');
      case 'mute': return cmd('mixer.setMute', { track: d.track, on: !(chan(d.track) || {}).muted });
      case 'solo': return cmd('mixer.setSolo', { track: d.track, on: !(chan(d.track) || {}).soloed });
      case 'clearsolo': return cmd('mixer.clearSolo');
      case 'letter': case 'block': return cmd('pattern.select', { track: d.track, v: +d.v });
      case 'track': render(); return;
      case 'step': return cmd('drums.toggleStep', { track: d.track, v: +d.v, i: +d.i }, { edit: true });
    }
  }
  function adjust(sign) {
    const a = document.activeElement; if (!a || !a.dataset) return;
    if (a.dataset.act === 'bpm' && S()) return cmd('transport.setBpm', { bpm: Math.max(40, Math.min(220, S().transport.bpm + sign)) });
    if (a.dataset.act === 'vol') {
      const c = chan(a.dataset.track); if (!c) return;
      return cmd('mixer.setVolume', { track: c.id, value: Math.round(Math.max(0, Math.min(1.5, c.volume + sign * 0.05)) * 100) / 100 });
    }
    toast('L2 / R2 adjust a volume fader or the BPM.');
  }
  function stepTrack(dir) {
    const s = S(); if (!s) return;
    const a = document.activeElement;
    const rows = Array.from(document.querySelectorAll('#main [data-track]')).map(e => e.dataset.track).filter((x, i, l) => l.indexOf(x) === i);
    if (!rows.length) return;
    const cur = a && a.dataset && a.dataset.track ? a.dataset.track : selTrack;
    const i = Math.max(0, Math.min(rows.length - 1, rows.indexOf(cur) + dir));
    selTrack = rows[i];
    // Same column on the new row if it has one (e.g. the same drum step), else its first control.
    let target = null;
    if (a && a.dataset && a.dataset.key) {
      const parts = a.dataset.key.split(':'); const at = parts.indexOf(cur);
      if (at >= 0) { parts[at] = selTrack; target = document.querySelector(`[data-key="${CSS.escape(parts.join(':'))}"]`); }
    }
    focus(target || document.querySelector(`#main [data-track="${CSS.escape(selTrack)}"]`));
  }

  TvInput.on((action) => {
    if (action === 'pad-connected') return toast('Controller connected.');
    if (action === 'pad-disconnected') return toast('Controller disconnected — the TV remote still works.', true);
    const a = document.activeElement;
    switch (action) {
      case 'up': case 'down': case 'left': case 'right': return move(action);
      case 'select': return activate(a && a.classList.contains('f') ? a : null);
      case 'back': return focus(document.querySelector('.nav.on'));
      case 'options': case 'playpause': return cmd(S() && S().transport.playing ? 'transport.stop' : 'transport.play');
      case 'share': { const order = ['arrange', 'patterns', 'drums', 'mixer']; ws = order[(order.indexOf(ws) + 1) % order.length]; render(); return focus(document.querySelector('#main .f')); }
      case 'square': if (a && a.dataset && a.dataset.track) return cmd('mixer.setMute', { track: a.dataset.track, on: !(chan(a.dataset.track) || {}).muted }); return;
      case 'triangle': if (a && a.dataset && a.dataset.track) return cmd('mixer.setSolo', { track: a.dataset.track, on: !(chan(a.dataset.track) || {}).soloed }); return;
      case 'l1': return stepTrack(-1);
      case 'r1': return stepTrack(1);
      case 'l2': return adjust(-1);
      case 'r2': return adjust(1);
    }
  });
  // Mouse / touch still work (handy when testing on a PC).
  // A click made by Enter/Space (detail 0) is ignored: TvInput already turned that key into "select".
  document.addEventListener('click', (e) => { const el = e.target.closest('.f'); if (el) { e.preventDefault(); if (e.detail !== 0) activate(el); } });
  document.addEventListener('focusin', help);

  TvClient.on((kind) => { if (kind === 'transport') paintTransport(); else render(); });
  window.addEventListener('resize', render);
  TvClient.connect();
  render();
  focus(document.querySelector('.nav.on') || document.querySelector('.nav'));
})();
